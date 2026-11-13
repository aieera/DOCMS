//go:build integration

// Admin-issued password reset link (spec §7): IssueAdminResetLink mints a
// single-use, 30-minute reset token for another user and hands it to the
// admin, with no email. These tests pin the target rules, the role matrix,
// the per-admin limit, the one-live-link rule, and that the token reaches
// nowhere but the return value. Consuming the link goes through the
// existing ResetPassword.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/jackc/pgx/v5"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
	"github.com/aieera/sedoc/services/auth/internal/repository"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

const (
	resetLinkEvent = "dms.user.password_reset_issued.v1"
	resetLinkIP    = "198.51.100.40"

	// Both pass the default policy; they differ from each other so a second
	// password change is visible in the stored hash.
	resetFirstPassword  = "Reset-Passw0rd!one"
	resetSecondPassword = "Reset-Passw0rd!two"
)

// seededHash is a bcrypt hash for users who hold a local password. It is
// minimum cost: nothing here signs in with it.
var seededHash = sync.OnceValue(func() string {
	b, err := bcrypt.GenerateFromPassword([]byte("Seeded-Passw0rd!x"), bcrypt.MinCost)
	if err != nil {
		panic(err)
	}
	return string(b)
})

type resetLinkFixture struct {
	t      *testing.T
	ctx    context.Context
	env    *testenv.Env
	svc    *Service
	tenant uuid.UUID
}

func newResetLinkFixture(t *testing.T) *resetLinkFixture {
	t.Helper()
	env := integrationEnv(t)
	// Generous: ResetPassword bcrypts at cost 12, slow under -race.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	t.Cleanup(cancel)
	return &resetLinkFixture{
		t: t, ctx: ctx, env: env, svc: newIntegrationService(t, env),
		tenant: testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("rlink")),
	}
}

// seed adds an active user with a local password.
func (f *resetLinkFixture) seed(role string) uuid.UUID {
	f.t.Helper()
	return f.seedSpec(f.tenant, testenv.UserSpec{Role: role, PasswordHash: seededHash()})
}

func (f *resetLinkFixture) seedSpec(tenant uuid.UUID, spec testenv.UserSpec) uuid.UUID {
	f.t.Helper()
	spec.Email = "rl-" + uuid.NewString()[:8] + "@example.com"
	return testenv.SeedUser(f.ctx, f.t, f.env.Pool, tenant, spec)
}

func (f *resetLinkFixture) issue(actorRole string, actor, target uuid.UUID) (*ResetLink, error) {
	f.t.Helper()
	return f.svc.IssueAdminResetLink(f.ctx, &IssueResetLinkInput{
		TenantID: f.tenant, ActorID: actor, TargetID: target, ActorRole: actorRole, IP: resetLinkIP,
	})
}

// plant gives the user an unused reset token, as an earlier link or a
// forgot-password request would, and returns its hash.
func (f *resetLinkFixture) plant(tenant, user uuid.UUID) string {
	f.t.Helper()
	hash := sha256Hex("planted-" + uuid.NewString())
	_, err := f.env.Pool.Exec(f.ctx, `
		INSERT INTO password_reset_tokens (tenant_id, user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, now() + interval '20 minutes')`, tenant, user, hash)
	require.NoError(f.t, err)
	return hash
}

// tokens counts the user's reset-token rows: all of them, and the unused.
func (f *resetLinkFixture) tokens(tenant, user uuid.UUID) (total, unused int) {
	f.t.Helper()
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*), count(*) FILTER (WHERE used_at IS NULL)
		  FROM password_reset_tokens WHERE tenant_id = $1 AND user_id = $2`,
		tenant, user).Scan(&total, &unused))
	return total, unused
}

func (f *resetLinkFixture) isUnused(tenant uuid.UUID, hash string) bool {
	f.t.Helper()
	var unused bool
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT used_at IS NULL FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		tenant, hash).Scan(&unused))
	return unused
}

// issuedEvents returns the raw payloads of the issued events about target.
func (f *resetLinkFixture) issuedEvents(target uuid.UUID) [][]byte {
	f.t.Helper()
	rows, err := f.env.Pool.Query(f.ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = $2 AND aggregate_id = $3
		 ORDER BY created_at`, f.tenant, resetLinkEvent, target)
	require.NoError(f.t, err)
	defer rows.Close()
	var out [][]byte
	for rows.Next() {
		var raw []byte
		require.NoError(f.t, rows.Scan(&raw))
		out = append(out, raw)
	}
	require.NoError(f.t, rows.Err())
	return out
}

func (f *resetLinkFixture) passwordHash(user uuid.UUID) string {
	f.t.Helper()
	var h string
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT password_hash FROM users WHERE tenant_id = $1 AND id = $2`, f.tenant, user).Scan(&h))
	return h
}

func (f *resetLinkFixture) passwordChangedEvents(user uuid.UUID) int {
	f.t.Helper()
	var n int
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_changed.v1' AND aggregate_id = $2`,
		f.tenant, user).Scan(&n))
	return n
}

func (f *resetLinkFixture) limitKey(actor uuid.UUID) string {
	return "pwresetlink:" + f.tenant.String() + ":" + actor.String()
}

func requireResetLinkErr(t *testing.T, err error, kind vdmserr.Kind, msg string) {
	t.Helper()
	var e *vdmserr.Error
	require.True(t, errors.As(err, &e), "want a vdmserr error, got %T: %v", err, err)
	require.Equal(t, kind, e.Kind, "error: %v", err)
	if msg != "" {
		require.Equal(t, msg, e.Message)
	}
}

// requireRefused checks a refused call left the target exactly as it was:
// the link already outstanding is still live, and nothing was minted or
// announced.
func (f *resetLinkFixture) requireRefused(tenant, target uuid.UUID, planted string) {
	f.t.Helper()
	total, unused := f.tokens(tenant, target)
	require.Equal(f.t, 1, total, "a refused request mints nothing")
	require.Equal(f.t, 1, unused, "a refused request voids nothing")
	require.True(f.t, f.isUnused(tenant, planted))
	require.Empty(f.t, f.issuedEvents(target), "a refused request announces nothing")
}

// ---- the role matrix --------------------------------------------------------

func TestAdminResetLink_RoleMatrix(t *testing.T) {
	const onlyOwner = "only an owner can reset an owner or admin password"
	const selfMsg = "cannot reset your own password this way"

	cases := []struct {
		name                  string
		actorRole, targetRole string
		self                  bool
		kind                  vdmserr.Kind // KindUnknown: the link is issued
		msg                   string
	}{
		{name: "owner to member", actorRole: "owner", targetRole: "member"},
		{name: "owner to admin", actorRole: "owner", targetRole: "admin"},
		{name: "owner to another owner", actorRole: "owner", targetRole: "owner"},
		{name: "owner to guest", actorRole: "owner", targetRole: "guest"},
		{name: "owner to viewer", actorRole: "owner", targetRole: "viewer"},
		{name: "owner to compliance officer", actorRole: "owner", targetRole: "compliance_officer"},
		{name: "owner to self", actorRole: "owner", self: true, kind: vdmserr.KindConflict, msg: selfMsg},

		{name: "admin to member", actorRole: "admin", targetRole: "member"},
		{name: "admin to guest", actorRole: "admin", targetRole: "guest"},
		{name: "admin to viewer", actorRole: "admin", targetRole: "viewer"},
		{name: "admin to compliance officer", actorRole: "admin", targetRole: "compliance_officer"},
		{name: "admin to admin", actorRole: "admin", targetRole: "admin", kind: vdmserr.KindForbidden, msg: onlyOwner},
		{name: "admin to owner", actorRole: "admin", targetRole: "owner", kind: vdmserr.KindForbidden, msg: onlyOwner},
		{name: "admin to self", actorRole: "admin", self: true, kind: vdmserr.KindConflict, msg: selfMsg},

		// The route already requires admin or owner; the service holds the line itself.
		{name: "member actor", actorRole: "member", targetRole: "viewer", kind: vdmserr.KindForbidden, msg: onlyOwner},
		{name: "compliance officer actor", actorRole: "compliance_officer", targetRole: "member", kind: vdmserr.KindForbidden, msg: onlyOwner},
		{name: "empty actor role", actorRole: "", targetRole: "member", kind: vdmserr.KindForbidden, msg: onlyOwner},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newResetLinkFixture(t)
			actorRole := tc.actorRole
			if actorRole == "" {
				actorRole = "member"
			}
			actor := f.seed(actorRole)
			target := actor
			if !tc.self {
				target = f.seed(tc.targetRole)
			}
			planted := f.plant(f.tenant, target)

			link, err := f.issue(tc.actorRole, actor, target)

			if tc.kind != vdmserr.KindUnknown {
				require.Nil(t, link)
				requireResetLinkErr(t, err, tc.kind, tc.msg)
				f.requireRefused(f.tenant, target, planted)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, link)
			total, unused := f.tokens(f.tenant, target)
			require.Equal(t, 2, total)
			require.Equal(t, 1, unused, "the new link is the only live one")
			require.False(t, f.isUnused(f.tenant, planted), "the earlier link is void")
			require.Len(t, f.issuedEvents(target), 1)
		})
	}
}

// ---- what a successful call produces ---------------------------------------

func TestAdminResetLink_IssuesAStoredThirtyMinuteToken(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")
	before := f.passwordHash(target)

	start := time.Now()
	link, err := f.issue("owner", actor, target)
	require.NoError(t, err)

	require.Regexp(t, "^"+f.tenant.String()+`\.[0-9a-f]{64}$`, link.Token, "the token names its tenant")
	require.WithinDuration(t, start.Add(resetTokenTTL), link.ExpiresAt, 5*time.Second)

	var (
		storedFor uuid.UUID
		expires   time.Time
		used      *time.Time
		ip        *string
	)
	require.NoError(t, f.env.Pool.QueryRow(f.ctx, `
		SELECT user_id, expires_at, used_at, host(ip_address)
		  FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		f.tenant, sha256Hex(link.Token)).Scan(&storedFor, &expires, &used, &ip),
		"the token is stored by its hash")
	require.Equal(t, target, storedFor)
	require.Nil(t, used)
	require.WithinDuration(t, link.ExpiresAt, expires, time.Second)
	require.NotNil(t, ip)
	require.Equal(t, resetLinkIP, *ip)

	require.Equal(t, before, f.passwordHash(target), "minting a link changes no password")
}

func TestAdminResetLink_OutboxEventCarriesNoToken(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")

	link, err := f.issue("owner", actor, target)
	require.NoError(t, err)

	events := f.issuedEvents(target)
	require.Len(t, events, 1)
	var payload map[string]any
	require.NoError(t, json.Unmarshal(events[0], &payload))

	keys := make([]string, 0, len(payload))
	for k := range payload {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	require.Equal(t, []string{"actor_id", "expires_at", "target_id"}, keys)
	require.Equal(t, actor.String(), payload["actor_id"])
	require.Equal(t, target.String(), payload["target_id"])
	require.Equal(t, link.ExpiresAt.UTC().Format(time.RFC3339), payload["expires_at"])

	for k, v := range payload {
		s, ok := v.(string)
		require.True(t, ok, "%s is a string", k)
		require.NotContains(t, s, f.tenant.String()+".", "no field may embed the token (%s)", k)
	}
	require.NotContains(t, string(events[0]), link.Token)
	_, secret, _ := strings.Cut(link.Token, ".")
	require.NotContains(t, string(events[0]), secret)

	// Nothing else this call wrote carries it either.
	var leaked int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND payload::text LIKE '%' || $2 || '%'`,
		f.tenant, secret).Scan(&leaked))
	require.Zero(t, leaked, "no outbox row of the tenant holds the token")
}

// ---- targets that cannot be reset (RF 5) -----------------------------------

func TestAdminResetLink_SuspendedTargetIsRefused(t *testing.T) {
	f := newResetLinkFixture(t)
	actor := f.seed("owner")
	target := f.seedSpec(f.tenant, testenv.UserSpec{Role: "member", Status: "suspended", PasswordHash: seededHash()})
	planted := f.plant(f.tenant, target)

	link, err := f.issue("owner", actor, target)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindConflict, "user is not active")
	f.requireRefused(f.tenant, target, planted)
}

func TestAdminResetLink_NeverActivatedTargetIsRefused(t *testing.T) {
	f := newResetLinkFixture(t)
	actor := f.seed("owner")
	// An invited user who has not set a password has an empty hash, and so
	// has an account that signs in through SSO or LDAP: the message fits both.
	target := f.seedSpec(f.tenant, testenv.UserSpec{Role: "member", Status: "active"})
	planted := f.plant(f.tenant, target)

	link, err := f.issue("owner", actor, target)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindConflict, "user has no local password (a pending invitation, or an SSO or LDAP account)")
	f.requireRefused(f.tenant, target, planted)
}

func TestAdminResetLink_UnknownTargetIsNotFound(t *testing.T) {
	f := newResetLinkFixture(t)
	actor := f.seed("owner")

	link, err := f.issue("owner", actor, uuid.New())
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindNotFound, "")
}

func TestAdminResetLink_TargetInAnotherTenantIsNotFound(t *testing.T) {
	f := newResetLinkFixture(t)
	actor := f.seed("owner")
	other := testenv.SeedTenant(f.ctx, t, f.env.Pool, testenv.UniqueSlug("rlink-other"))
	foreign := f.seedSpec(other, testenv.UserSpec{Role: "member", PasswordHash: seededHash()})
	planted := f.plant(other, foreign)

	link, err := f.issue("owner", actor, foreign)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindNotFound, "")

	total, unused := f.tokens(other, foreign)
	require.Equal(t, 1, total, "the other tenant's user got no token")
	require.Equal(t, 1, unused)
	require.True(t, f.isUnused(other, planted), "the other tenant's link is untouched")
	var events int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM outbox WHERE event_type = $1 AND aggregate_id = $2`,
		resetLinkEvent, foreign).Scan(&events))
	require.Zero(t, events)
}

// ---- two links back to back, and replay (RF 5, RF 3) -----------------------

func TestAdminResetLink_SecondLinkVoidsTheFirst(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target, bystander := f.seed("owner"), f.seed("member"), f.seed("member")
	bystanderToken := f.plant(f.tenant, bystander)

	first, err := f.issue("owner", actor, target)
	require.NoError(t, err)
	second, err := f.issue("owner", actor, target)
	require.NoError(t, err)
	require.NotEqual(t, first.Token, second.Token)

	err = f.svc.ResetPassword(f.ctx, first.Token, resetFirstPassword)
	require.ErrorIs(t, err, ErrResetTokenGone, "the first link was voided by the second")
	require.False(t, bcryptCompare(f.passwordHash(target), resetFirstPassword), "the voided link set no password")

	require.NoError(t, f.svc.ResetPassword(f.ctx, second.Token, resetSecondPassword), "the second link works")
	require.True(t, bcryptCompare(f.passwordHash(target), resetSecondPassword))

	require.True(t, f.isUnused(f.tenant, bystanderToken), "another user's link is not touched")
	require.Len(t, f.issuedEvents(target), 2, "each link is announced")
}

// lingeringInvalidate holds each issue open for a while after it has voided
// the earlier links and before it mints its own, so two concurrent issues
// for one target overlap however the scheduler runs them.
type lingeringInvalidate struct {
	repository.UserRepository
	linger time.Duration
}

func (l *lingeringInvalidate) InvalidatePasswordResetTokens(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID) error {
	if err := l.UserRepository.InvalidatePasswordResetTokens(ctx, tx, tenantID, userID); err != nil {
		return err
	}
	time.Sleep(l.linger)
	return nil
}

// Two requests for one user at the same moment must still leave one live
// link: without a lock on the target each would void only what it could see
// and mint its own.
func TestAdminResetLink_ConcurrentIssuesLeaveOneLiveLink(t *testing.T) {
	f := newResetLinkFixture(t)
	ownerA, ownerB, target := f.seed("owner"), f.seed("owner"), f.seed("member")
	f.svc.users = &lingeringInvalidate{UserRepository: f.svc.users, linger: 300 * time.Millisecond}

	var (
		wg    sync.WaitGroup
		start = make(chan struct{})
		links [2]*ResetLink
		errs  [2]error
	)
	for i, actor := range []uuid.UUID{ownerA, ownerB} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			links[i], errs[i] = f.issue("owner", actor, target)
		}()
	}
	close(start)
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])
	require.NotEqual(t, links[0].Token, links[1].Token)

	var total, live int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*), count(*) FILTER (WHERE used_at IS NULL AND expires_at > now())
		  FROM password_reset_tokens WHERE tenant_id = $1 AND user_id = $2`,
		f.tenant, target).Scan(&total, &live))
	require.Equal(t, 2, total)
	require.Equal(t, 1, live, "exactly one link is still live")

	// The later issue voided the earlier one's link: of the two tokens,
	// exactly one works.
	errA := f.svc.ResetPassword(f.ctx, links[0].Token, resetFirstPassword)
	errB := f.svc.ResetPassword(f.ctx, links[1].Token, resetSecondPassword)
	if errA == nil {
		require.ErrorIs(t, errB, ErrResetTokenGone)
		require.True(t, bcryptCompare(f.passwordHash(target), resetFirstPassword))
	} else {
		require.ErrorIs(t, errA, ErrResetTokenGone)
		require.NoError(t, errB)
		require.True(t, bcryptCompare(f.passwordHash(target), resetSecondPassword))
	}
	require.Len(t, f.issuedEvents(target), 2, "each issue is announced")
}

func TestAdminResetLink_UsedLinkCannotBeUsedAgain(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")
	link, err := f.issue("owner", actor, target)
	require.NoError(t, err)

	require.NoError(t, f.svc.ResetPassword(f.ctx, link.Token, resetFirstPassword))
	afterFirst := f.passwordHash(target)
	require.Equal(t, 1, f.passwordChangedEvents(target))

	// A second tab, or the Back button.
	err = f.svc.ResetPassword(f.ctx, link.Token, resetSecondPassword)
	require.ErrorIs(t, err, ErrResetTokenGone)
	require.Equal(t, afterFirst, f.passwordHash(target), "the replay set no password")
	require.Equal(t, 1, f.passwordChangedEvents(target), "the replay made no second password change")
}

// afterFind runs a hook right after ResetPassword has looked its token up
// and found it live, and before it changes anything: the moment a second
// submission, or a newer link, can overtake it.
type afterFind struct {
	repository.UserRepository
	hook func()
}

func (a *afterFind) FindPasswordResetToken(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, tokenHash string) (*model.PasswordResetToken, error) {
	rt, err := a.UserRepository.FindPasswordResetToken(ctx, tx, tenantID, tokenHash)
	a.hook()
	return rt, err
}

// rendezvous blocks each of n callers until all n have arrived (or the wait
// runs out, so a caller that never arrives fails the test and does not hang).
func rendezvous(n int) func() {
	var (
		mu      sync.Mutex
		arrived int
		all     = make(chan struct{})
	)
	return func() {
		mu.Lock()
		arrived++
		if arrived == n {
			close(all)
		}
		mu.Unlock()
		select {
		case <-all:
		case <-time.After(30 * time.Second):
		}
	}
}

// Two submissions of one link at once (a double click, two tabs): both find
// it unused, and exactly one may spend it.
func TestAdminResetLink_ConcurrentUseOfOneLinkChangesPasswordOnce(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")
	link, err := f.issue("owner", actor, target)
	require.NoError(t, err)
	// Both are past the used-or-expired check before either changes anything.
	f.svc.users = &afterFind{UserRepository: f.svc.users, hook: rendezvous(2)}

	passwords := [2]string{resetFirstPassword, resetSecondPassword}
	var (
		wg   sync.WaitGroup
		errs [2]error
	)
	for i := range passwords {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = f.svc.ResetPassword(f.ctx, link.Token, passwords[i])
		}()
	}
	wg.Wait()

	winner := -1
	for i, err := range errs {
		if err == nil {
			require.Equal(t, -1, winner, "only one submission may succeed")
			winner = i
			continue
		}
		require.ErrorIs(t, err, ErrResetTokenGone, "the other finds the link spent")
	}
	require.NotEqual(t, -1, winner, "one submission succeeds")
	require.True(t, bcryptCompare(f.passwordHash(target), passwords[winner]), "the winner's password is the one stored")
	require.False(t, bcryptCompare(f.passwordHash(target), passwords[1-winner]))
	require.Equal(t, 1, f.passwordChangedEvents(target), "one password change")
}

// A link a newer one has just voided cannot finish a submission that had
// already looked it up.
func TestAdminResetLink_LinkVoidedMidSubmissionSetsNoPassword(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")
	old, err := f.issue("owner", actor, target)
	require.NoError(t, err)
	var newer *ResetLink
	f.svc.users = &afterFind{UserRepository: f.svc.users, hook: func() {
		var ierr error
		newer, ierr = f.issue("owner", actor, target)
		require.NoError(t, ierr)
	}}
	before := f.passwordHash(target)

	err = f.svc.ResetPassword(f.ctx, old.Token, resetFirstPassword)
	require.ErrorIs(t, err, ErrResetTokenGone)
	require.Equal(t, before, f.passwordHash(target), "the voided link set no password")
	require.Zero(t, f.passwordChangedEvents(target))

	f.svc.users = f.svc.users.(*afterFind).UserRepository
	require.NoError(t, f.svc.ResetPassword(f.ctx, newer.Token, resetSecondPassword), "the newer link is the live one")
}

// ---- the per-admin limit ----------------------------------------------------

func TestAdminResetLink_TwentyFirstCallInAnHourIsRateLimited(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")

	for i := 1; i <= 20; i++ {
		_, err := f.issue("owner", actor, target)
		require.NoError(t, err, "call %d is within the limit", i)
	}
	ttl, err := f.env.Redis.TTL(f.ctx, f.limitKey(actor)).Result()
	require.NoError(t, err)
	require.Greater(t, ttl, 55*time.Minute, "the window is an hour, set when the first call counted")
	require.LessOrEqual(t, ttl, time.Hour)

	total, _ := f.tokens(f.tenant, target)
	link, err := f.issue("owner", actor, target)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindRateLimited, "")
	require.ErrorIs(t, err, vdmserr.ErrRateLimited)
	after, _ := f.tokens(f.tenant, target)
	require.Equal(t, total, after, "the refused call minted nothing")

	// The limit is per admin: another owner is not held up by this one.
	other := f.seed("owner")
	_, err = f.issue("owner", other, target)
	require.NoError(t, err)
}

// The limit counts attempts, not successes, and it is checked before any
// database work: a flood of requests the rules refuse still runs out the
// allowance.
func TestAdminResetLink_RefusedAttemptsCountTowardTheLimit(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")

	_, err := f.issue("owner", actor, actor)
	requireResetLinkErr(t, err, vdmserr.KindConflict, "cannot reset your own password this way")
	for i := 2; i <= 20; i++ {
		_, err = f.issue("owner", actor, target)
		require.NoError(t, err, "attempt %d is within the limit", i)
	}

	_, err = f.issue("owner", actor, target)
	require.ErrorIs(t, err, vdmserr.ErrRateLimited, "the refused self-reset used one of the 20")
}

func TestAdminResetLink_LimitIsCheckedBeforeAnyDatabaseWork(t *testing.T) {
	f := newResetLinkFixture(t)
	actor := f.seed("owner")
	require.NoError(t, f.env.Redis.Set(f.ctx, f.limitKey(actor), 20, time.Hour).Err())

	// The target does not exist: reaching the database would say NotFound.
	_, err := f.issue("owner", actor, uuid.New())
	require.ErrorIs(t, err, vdmserr.ErrRateLimited)
	_, err = f.issue("owner", actor, actor)
	require.ErrorIs(t, err, vdmserr.ErrRateLimited, "nor does the self rule run first")
}

func TestAdminResetLink_LimitFailsClosedWhenRedisIsDown(t *testing.T) {
	f := newResetLinkFixture(t)
	actor, target := f.seed("owner"), f.seed("member")
	down := redis.NewClient(&redis.Options{
		Addr: "127.0.0.1:1", DialTimeout: 200 * time.Millisecond, MaxRetries: -1,
	})
	t.Cleanup(func() { _ = down.Close() })
	f.svc.rdb = down

	link, err := f.issue("owner", actor, target)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindInternal, "")
	total, _ := f.tokens(f.tenant, target)
	require.Zero(t, total, "no limit, no link")
	require.Empty(t, f.issuedEvents(target))
}
