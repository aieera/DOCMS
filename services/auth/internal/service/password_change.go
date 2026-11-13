package service

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
)

// Forced password change at sign-in (spec §6). A user whose
// password_must_change flag is set (an admin chose their temporary password)
// gets no session from finishLogin. Sign-in ends with a change token, which
// the client spends at POST /api/v1/auth/password/change-required with the new
// password; that endpoint completes the login.

// passwordChangeTTL bounds how long a change token minted at sign-in stays
// valid.
const passwordChangeTTL = 10 * time.Minute

// PasswordChangeRequiredError is finishLogin's outcome for a user who must
// change their password: all factors passed, no session issued. The handler
// renders it as a 200 carrying the token, with no cookies.
//
// Error() is a fixed string and never includes the token, because errors get
// logged.
type PasswordChangeRequiredError struct {
	Token string
}

func (e *PasswordChangeRequiredError) Error() string { return "password change required" }

func passwordChangeKey(tenantID uuid.UUID, tokenHash string) string {
	return "pwchange:" + tenantID.String() + ":" + tokenHash
}

// passwordFingerprint ties a change token to the temporary password it was
// minted against. It is the SHA-256 of the stored bcrypt hash, so it never
// reveals the hash itself.
func passwordFingerprint(passwordHash string) string { return sha256Hex(passwordHash) }

// issuePasswordChangeToken mints a change token for the user:
// "<tenant_id>.<64 hex>", the same shape as a reset token. Redis keeps only
// its SHA-256 (pwchange:<tenant>:<sha256>), for passwordChangeTTL, with the
// user it belongs to and the fingerprint of the password hash the sign-in
// passed (pw_fp). An admin re-issuing a temporary password changes that
// hash, which voids every token minted before.
func (s *Service) issuePasswordChangeToken(ctx context.Context, user *model.User) (string, error) {
	secret, err := randomToken(32)
	if err != nil {
		return "", err
	}
	tenantID := user.TenantID
	token := tenantID.String() + "." + secret
	body, err := json.Marshal(map[string]string{
		"user_id":   user.ID.String(),
		"tenant_id": tenantID.String(),
		"pw_fp":     passwordFingerprint(user.PasswordHash),
	})
	if err != nil {
		return "", fmt.Errorf("encode pwchange: %w", err)
	}
	if err := s.rdb.Set(ctx, passwordChangeKey(tenantID, sha256Hex(token)), body, passwordChangeTTL).Err(); err != nil {
		return "", fmt.Errorf("redis set pwchange: %w", err)
	}
	return token, nil
}

// passwordChangeMaxRefusals is how many refused submissions a change token
// takes: the last of them burns it.
const passwordChangeMaxRefusals = 5

func passwordChangeAttemptsKey(tenantID uuid.UUID, tokenHash string) string {
	return "pwchange_attempts:" + tenantID.String() + ":" + tokenHash
}

// ChangeRequiredInput is a forced-change submission: the change token sign-in
// answered with, the password the user chose, and the request metadata the
// completed sign-in records.
type ChangeRequiredInput struct{ Token, NewPassword, IPAddress, UserAgent string }

// ChangeRequiredPassword spends a change token. It sets the user's own
// password, clears password_must_change, revokes every session the user
// had, and then completes the sign-in through finishLogin like any other
// path.
//
// An unknown, expired, burned or spent token, and a token whose user is no
// longer active, no longer has a change pending or has been given another
// temporary password since, all answer vdmserr.ErrUnauthorized. A refused
// password (one the tenant policy in force now rejects, or the temporary
// password itself) leaves the token usable but counts against it, and the
// fifth refusal burns it.
//
// Single use holds under concurrency twice over. The token is claimed with a
// DEL only one caller can win, and the password UPDATE applies only while
// the flag is still set and the temporary password is still the one looked
// up, so neither another tab holding a second token nor an admin re-issuing
// the temporary password mid-spend can be overtaken.
func (s *Service) ChangeRequiredPassword(ctx context.Context, in ChangeRequiredInput) (*CreatedSession, error) {
	tenantID, ok := changeTokenTenant(in.Token)
	if !ok {
		return nil, vdmserr.ErrUnauthorized
	}
	tokenHash := sha256Hex(in.Token)
	tokenKey := passwordChangeKey(tenantID, tokenHash)

	user, mintedFP, err := s.passwordChangeUser(ctx, tenantID, tokenKey)
	if err != nil {
		return nil, err
	}
	sameTemporary := subtle.ConstantTimeCompare([]byte(mintedFP), []byte(passwordFingerprint(user.PasswordHash))) == 1
	if user.Status != model.StatusActive || !user.PasswordMustChange || !sameTemporary {
		// A sign-in does not void the tokens minted before it, so a token
		// can outlive the change (made with another token), the account, or
		// the temporary password it was minted against (an admin set
		// another one).
		s.dropPasswordChangeToken(ctx, tenantID, tokenHash)
		return nil, vdmserr.ErrUnauthorized
	}

	if err = s.validatePasswordFor(ctx, tenantID, in.NewPassword); err != nil {
		// A policy that cannot be loaded is the server's fault, not a
		// refusal of the user's password: it does not count.
		if vdmserr.KindOf(err) == vdmserr.KindValidation {
			s.countPasswordChangeRefusal(ctx, tenantID, tokenHash)
		}
		return nil, err
	}
	if bcryptCompare(user.PasswordHash, in.NewPassword) {
		s.countPasswordChangeRefusal(ctx, tenantID, tokenHash)
		return nil, vdmserr.Validation("password", "must differ from the temporary password")
	}
	hash, err := bcryptHash(in.NewPassword)
	if err != nil {
		return nil, err
	}

	// Claim the token. Of concurrent submissions only one DEL removes it.
	claimed, err := s.rdb.Del(ctx, tokenKey).Result()
	if err != nil {
		return nil, fmt.Errorf("redis claim pwchange: %w", err)
	}
	if claimed != 1 {
		return nil, vdmserr.ErrUnauthorized
	}

	// The change is the user's own act, so its event is attributed to them
	// (finishLogin does the same for login_success).
	actx := auth.WithUser(ctx, auth.UserInfo{
		ID:       user.ID,
		TenantID: user.TenantID,
		Email:    user.Email,
		Role:     string(user.Role),
	})
	if in.IPAddress != "" {
		actx = auth.WithClientIP(actx, in.IPAddress)
	}
	var revokedHashes []string
	err = database.WithTenantTx(actx, s.pool, tenantID, func(tx pgx.Tx) error {
		changed, rerr := s.users.ReplaceTemporaryPasswordHash(actx, tx, tenantID, user.ID, user.PasswordHash, hash)
		if rerr != nil {
			return rerr
		}
		if !changed {
			// A change made with another token, or a new temporary password
			// from an admin, landed after the lookup.
			return vdmserr.ErrUnauthorized
		}
		// Capture the live sessions before revoking so their cache entries
		// can be dropped after commit, as ResetPassword does.
		active, lerr := s.sessions.ListActiveForUser(actx, tx, tenantID, user.ID)
		if lerr != nil {
			return lerr
		}
		for i := range active {
			revokedHashes = append(revokedHashes, active[i].TokenHash)
		}
		if _, kerr := s.sessions.RevokeAllForUser(actx, tx, tenantID, user.ID, nil); kerr != nil {
			return kerr
		}
		payload, merr := json.Marshal(map[string]string{
			"user_id": user.ID.String(),
			"reason":  "forced_change",
		})
		if merr != nil {
			return merr
		}
		evt := database.NewOutboxEvent(tenantID, "dms.auth.password_changed.v1", "user", user.ID, payload)
		return s.outbox.Insert(actx, tx, evt)
	})
	if err != nil {
		return nil, err
	}
	for _, h := range revokedHashes {
		s.deleteCachedSession(ctx, h)
	}
	_ = s.rdb.Del(ctx, passwordChangeAttemptsKey(tenantID, tokenHash)).Err()
	_ = s.rdb.Del(ctx, loginAttemptsKey(tenantID, strings.ToLower(strings.TrimSpace(user.Email)))).Err()

	var changedUser *model.User
	if err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		u, err := s.users.GetByID(ctx, tx, tenantID, user.ID)
		changedUser = u
		return err
	}); err != nil {
		return nil, err
	}
	return s.finishLogin(ctx, changedUser, "password_change", in.IPAddress, in.UserAgent)
}

// changeTokenTenant reads the tenant from a "<tenant_id>.<secret>" token.
func changeTokenTenant(token string) (uuid.UUID, bool) {
	prefix, secret, ok := strings.Cut(token, ".")
	if !ok || secret == "" {
		return uuid.Nil, false
	}
	tenantID, err := uuid.Parse(prefix)
	if err != nil {
		return uuid.Nil, false
	}
	return tenantID, true
}

// passwordChangeUser loads the user a change token's Redis entry names, and
// returns the entry's password fingerprint with it. A missing entry, or one
// that names no user of the tenant, is the generic failure.
func (s *Service) passwordChangeUser(ctx context.Context, tenantID uuid.UUID, tokenKey string) (*model.User, string, error) {
	raw, err := s.rdb.Get(ctx, tokenKey).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, "", vdmserr.ErrUnauthorized
	}
	if err != nil {
		return nil, "", fmt.Errorf("redis get pwchange: %w", err)
	}
	var ref struct {
		UserID     string `json:"user_id"`
		TenantID   string `json:"tenant_id"`
		PasswordFP string `json:"pw_fp"`
	}
	if err = json.Unmarshal(raw, &ref); err != nil || ref.TenantID != tenantID.String() || ref.PasswordFP == "" {
		return nil, "", vdmserr.ErrUnauthorized
	}
	userID, err := uuid.Parse(ref.UserID)
	if err != nil {
		return nil, "", vdmserr.ErrUnauthorized
	}
	var user *model.User
	err = database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		u, gerr := s.users.GetByID(ctx, tx, tenantID, userID)
		user = u
		return gerr
	})
	if err != nil {
		if vdmserr.KindOf(err) == vdmserr.KindNotFound {
			return nil, "", vdmserr.ErrUnauthorized
		}
		return nil, "", err
	}
	return user, ref.PasswordFP, nil
}

// countPasswordChangeRefusal counts a refused submission against its token.
// The counter never outlives the token, and the passwordChangeMaxRefusals-th
// refusal deletes both.
func (s *Service) countPasswordChangeRefusal(ctx context.Context, tenantID uuid.UUID, tokenHash string) {
	attemptsKey := passwordChangeAttemptsKey(tenantID, tokenHash)
	ttl, err := s.rdb.PTTL(ctx, passwordChangeKey(tenantID, tokenHash)).Result()
	if err != nil {
		s.log.Warn().Err(err).Msg("pwchange refusal: redis pttl")
		return
	}
	if ttl <= 0 {
		return // spent, burned or expired meanwhile: nothing left to count against
	}
	pipe := s.rdb.TxPipeline()
	n := pipe.Incr(ctx, attemptsKey)
	pipe.PExpire(ctx, attemptsKey, ttl)
	if _, err := pipe.Exec(ctx); err != nil {
		s.log.Warn().Err(err).Msg("pwchange refusal: redis incr")
		return
	}
	if n.Val() >= passwordChangeMaxRefusals {
		s.dropPasswordChangeToken(ctx, tenantID, tokenHash)
	}
}

// dropPasswordChangeToken deletes a change token and its refusal counter.
func (s *Service) dropPasswordChangeToken(ctx context.Context, tenantID uuid.UUID, tokenHash string) {
	if err := s.rdb.Del(ctx, passwordChangeKey(tenantID, tokenHash), passwordChangeAttemptsKey(tenantID, tokenHash)).Err(); err != nil {
		s.log.Warn().Err(err).Msg("pwchange: redis del")
	}
}
