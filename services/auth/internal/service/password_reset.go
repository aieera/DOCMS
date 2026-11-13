// Password-reset flow (audit-2026-05 Track 2).
//
// Threat model:
//   - Enumeration oracle: forgot-password ALWAYS reports success and runs to a
//     fixed time floor, so "email exists" leaks neither via body nor timing.
//   - Token theft: the opaque token is 256-bit, single-use, 30-min TTL; only
//     its SHA-256 is stored. The token is "<tenant_id>.<random>" so reset stays
//     tenant-scoped (no cross-tenant lookup).
//   - Stolen-cookie survival: a successful reset revokes EVERY session for the
//     user, so an attacker's existing cookie dies with the reset.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
)

const (
	resetTokenTTL     = 30 * time.Minute
	resetTimingFloor  = 200 * time.Millisecond // forgot-password constant-time floor
	resetMaxPerWindow = 3
	resetWindow       = 15 * time.Minute
)

// ErrResetTokenGone signals a used/expired reset token. The handler maps it to
// 410 Gone (distinct from a malformed/unknown token, which is a generic 401).
var ErrResetTokenGone = errors.New("reset token used or expired")

// RequestPasswordReset never reveals whether the account exists. It always
// returns (the handler always 200s); internal failures are logged, not
// surfaced. When (tenant, email) resolves to an active user it mints + stores a
// token and emits dms.auth.password_reset_requested.v1 for the notification
// service to email.
func (s *Service) RequestPasswordReset(ctx context.Context, email, tenantSlug, ip string) {
	started := time.Now()
	defer func() {
		if d := time.Since(started); d < resetTimingFloor {
			time.Sleep(resetTimingFloor - d)
		}
	}()

	email = strings.ToLower(strings.TrimSpace(email))
	org, err := s.users.FindOrganizationBySlug(ctx, s.pool, tenantSlug)
	if err != nil || org == nil || org.DeletedAt != nil {
		return
	}
	if !s.allowResetRequest(ctx, org.ID, email) {
		return // per-email throttle; still 200 + floor so it's not an oracle
	}

	if err := database.WithTenantTx(ctx, s.pool, org.ID, func(tx pgx.Tx) error {
		user, uerr := s.users.GetByEmail(ctx, tx, org.ID, email)
		if uerr != nil || user == nil || user.Status != model.StatusActive {
			return nil // no active account — silently no-op
		}
		token, expiresAt, merr := s.mintResetToken(ctx, tx, org.ID, user.ID, ip)
		if merr != nil {
			return merr
		}
		// N-1: the outbox event (relayed to NATS and, before the
		// connector fix, to customer webhooks) never carries the token.
		// It carries an opaque reference; the plaintext is parked in Redis
		// for the token's lifetime and the notification service GETDELs
		// pwreset:ref:<reset_ref> to build the email link. If the tx
		// later rolls back, the parked token is useless (its hash was
		// never stored) and simply expires.
		ref := uuid.NewString()
		if serr := s.rdb.Set(ctx, PasswordResetRefKey(ref), token, resetTokenTTL).Err(); serr != nil {
			return fmt.Errorf("park reset token: %w", serr)
		}
		payload, _ := json.Marshal(map[string]any{
			"user_id":    user.ID.String(),
			"email":      user.Email,
			"reset_ref":  ref,
			"expires_at": expiresAt.Format(time.RFC3339),
			"locale":     user.Locale,
		})
		evt := database.NewOutboxEvent(org.ID, "dms.auth.password_reset_requested.v1", "user", user.ID, payload)
		return s.outbox.Insert(ctx, tx, evt)
	}); err != nil {
		s.log.Error().Err(err).Msg("password reset request failed (suppressed to avoid enumeration)")
	}
}

// mintResetToken creates a reset token for the user inside tx: the plaintext
// "<tenant_id>.<64 hex>" is returned to the caller and only its SHA-256 is
// stored, with a resetTokenTTL expiry. It does no delivery: the caller
// decides how the plaintext reaches the user (emailed through a parked
// reference, or handed to an admin) and must never log it or put it in an
// event.
func (s *Service) mintResetToken(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, ip string) (token string, expiresAt time.Time, err error) {
	rnd, err := randomToken(32)
	if err != nil {
		return "", time.Time{}, err
	}
	token = tenantID.String() + "." + rnd
	expiresAt = s.clock().Add(resetTokenTTL)
	if err := s.users.InsertPasswordResetToken(ctx, tx, tenantID, userID, sha256Hex(token), expiresAt, ip); err != nil {
		return "", time.Time{}, err
	}
	return token, expiresAt, nil
}

// PasswordResetRefKey is the Redis key holding the plaintext reset token
// for a dms.auth.password_reset_requested.v1 event's reset_ref. Contract
// with the notification service, which GETDELs it (single read).
func PasswordResetRefKey(ref string) string { return "pwreset:ref:" + ref }

// allowResetRequest throttles to resetMaxPerWindow per (tenant,email).
func (s *Service) allowResetRequest(ctx context.Context, tenantID uuid.UUID, email string) bool {
	key := "pwreset:" + tenantID.String() + ":" + email
	n, err := s.rdb.Incr(ctx, key).Result()
	if err != nil {
		return true // fail-open on a redis blip; per-IP limit at the router still applies
	}
	if n == 1 {
		_ = s.rdb.Expire(ctx, key, resetWindow).Err()
	}
	return n <= resetMaxPerWindow
}

// ResetPassword consumes a token, sets the new password (which also clears the
// must-change flag), revokes all sessions, emits dms.auth.password_changed.v1
// and clears the user's login lockout. Replayed/expired tokens → ErrResetTokenGone.
func (s *Service) ResetPassword(ctx context.Context, token, newPassword string) error {
	parts := strings.SplitN(token, ".", 2)
	if len(parts) != 2 || parts[1] == "" {
		return vdmserr.ErrUnauthorized
	}
	tenantID, err := uuid.Parse(parts[0])
	if err != nil {
		return vdmserr.ErrUnauthorized
	}
	// Validated against the policy in force now, before the token is looked up
	// or consumed: a refused password leaves the single-use token usable.
	if verr := s.validatePasswordFor(ctx, tenantID, newPassword); verr != nil {
		return verr
	}
	hash, err := bcryptHash(newPassword)
	if err != nil {
		return err
	}
	tokenHash := sha256Hex(token)

	var (
		revokedHashes []string
		email         string // the login-attempt counter is keyed on it
	)
	if err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		rt, ferr := s.users.FindPasswordResetToken(ctx, tx, tenantID, tokenHash)
		if ferr != nil {
			return vdmserr.ErrUnauthorized // unknown token — generic
		}
		if rt.UsedAt != nil || s.clock().After(rt.ExpiresAt) {
			return ErrResetTokenGone
		}
		// The user row is locked from here to the commit: a delete that lands
		// first hides the row (deleted_at), and one that comes later waits, so
		// no password is ever written to an account deleted after this read.
		user, uerr := s.users.GetByIDForUpdate(ctx, tx, tenantID, rt.UserID)
		if errors.Is(uerr, vdmserr.ErrNotFound) {
			return vdmserr.ErrUnauthorized // account deleted since the link was issued: same as any unusable token
		}
		if uerr != nil {
			return uerr
		}
		email = strings.ToLower(strings.TrimSpace(user.Email))
		// Single use is decided by the atomic consume below, not by the read
		// of the token: two submissions of one link, or a link a newer one
		// voided meanwhile, all pass that read. The user row is locked first
		// (above), then the token row (the order IssueAdminResetLink takes
		// them in, so the two cannot deadlock); the loser's consume finds the
		// token spent, and returning ErrResetTokenGone rolls its password
		// write back.
		if serr := s.users.SetPasswordHash(ctx, tx, tenantID, rt.UserID, hash); serr != nil {
			return serr
		}
		spent, merr := s.users.ConsumePasswordResetToken(ctx, tx, tenantID, tokenHash, s.clock())
		if merr != nil {
			return merr
		}
		if !spent {
			return ErrResetTokenGone
		}
		// Capture the live sessions before revoking so we can purge their Redis
		// cache entries after commit — RevokeAllForUser only flips revoked_at,
		// but ValidateSession reads a cache, so without this the stolen cookie
		// would survive until the cache TTL.
		active, lerr := s.sessions.ListActiveForUser(ctx, tx, tenantID, rt.UserID)
		if lerr != nil {
			return lerr
		}
		for i := range active {
			revokedHashes = append(revokedHashes, active[i].TokenHash)
		}
		// Kill every session — a stolen cookie must not survive the reset.
		if _, rerr := s.sessions.RevokeAllForUser(ctx, tx, tenantID, rt.UserID, nil); rerr != nil {
			return rerr
		}
		payload, _ := json.Marshal(map[string]any{"user_id": rt.UserID.String()})
		evt := database.NewOutboxEvent(tenantID, "dms.auth.password_changed.v1", "user", rt.UserID, payload)
		return s.outbox.Insert(ctx, tx, evt)
	}); err != nil {
		return err
	}
	// Immediate revocation: drop the cached sessions now, not at TTL.
	for _, h := range revokedHashes {
		s.deleteCachedSession(ctx, h)
	}
	// A user who forgot the password has often locked themselves out first, so a
	// completed reset also clears the login-attempt counter. After the commit,
	// so a refused or lost reset leaves it. The password has already changed:
	// a Redis failure here is logged, not returned.
	if err := s.rdb.Del(ctx, loginAttemptsKey(tenantID, email)).Err(); err != nil {
		s.log.Warn().Err(err).Str("tenant_id", tenantID.String()).
			Msg("clear login-attempt counter after password reset failed")
	}
	return nil
}
