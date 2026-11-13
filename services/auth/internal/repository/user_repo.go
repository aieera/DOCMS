// Package repository is the auth service's Postgres data layer. Every
// method takes a pgx.Tx or *pgxpool.Pool so callers control the transaction.
// All tenant-scoped reads/writes must go through database.WithTenant or
// WithTenantTx so RLS is enforced.
package repository

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
)

// UserRepository exposes user CRUD. Implementations must NEVER log password
// hashes or MFA secrets.
type UserRepository interface {
	FindOrganizationBySlug(ctx context.Context, pool *pgxpool.Pool, slug string) (*model.Organization, error)
	GetOrganizationByID(ctx context.Context, pool *pgxpool.Pool, id uuid.UUID) (*model.Organization, error)
	Create(ctx context.Context, tx pgx.Tx, u *model.User) error
	GetByID(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error)
	// GetByIDForUpdate is GetByID taking a row lock held until tx ends:
	// transactions that lock the same user run one after another, and each
	// sees what the one before it committed.
	GetByIDForUpdate(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error)
	GetByEmail(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, email string) (*model.User, error)
	GetByInviteTokenHash(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, hash string) (*model.User, error)
	UpdateLastLogin(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, at time.Time) error
	SetPasswordHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, hash string) error
	// ReplaceTemporaryPasswordHash is SetPasswordHash for the forced change:
	// it writes only while password_must_change is set and the stored hash
	// is still temporaryHash, and reports whether it did. Of two concurrent
	// forced changes exactly one lands, and a temporary password an admin
	// re-issued meanwhile is never overwritten.
	ReplaceTemporaryPasswordHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, temporaryHash, newHash string) (bool, error)
	ClearInviteToken(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) error
	// SetMFASecret returns ErrMFAEnabled instead of replacing an enabled
	// factor's secret.
	SetMFASecret(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, enc string, recoveryHashes []string) error
	SetMFAEnabled(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, enabled bool) error
	ClearMFA(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) error
	ConsumeRecoveryHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, hashToRemove string) error
	// SetRecoveryHashes replaces ONLY the recovery-code hashes; the TOTP
	// secret and mfa_enabled are untouched (DEF-01 regenerate path).
	SetRecoveryHashes(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, recoveryHashes []string) error
	SetStatus(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, s model.Status) error
	// SetRole updates the user's role. The service layer enforces the
	// "can't demote last owner" rule before calling this.
	SetRole(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, role string) error
	// CountOwners returns how many users still hold the owner role.
	// Used by the change-role flow to refuse demoting the last owner.
	CountOwners(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) (int, error)
	// CountActive returns the number of non-deleted, status='active'
	// users on this tenant. Drives the seat-limit gate (LIC-1) on
	// every user-creation path. Suspended/invited-not-yet-accepted/
	// service users don't count (status != 'active' OR deleted_at IS NOT NULL).
	CountActive(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) (int, error)
	// SetLocale persists the user's preferred UI language. Valid
	// values are gated at the service layer (must match an
	// installed i18next namespace bundle).
	SetLocale(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, locale string) error

	// ---- Password reset (audit-2026-05 Track 2) -------------------------
	// All of them run inside WithTenantTx — the reset token carries its tenant
	// so the caller resolves it before the lookup; no cross-tenant query.
	InsertPasswordResetToken(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, tokenHash string, expiresAt time.Time, ip string) error
	FindPasswordResetToken(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, tokenHash string) (*model.PasswordResetToken, error)
	// ConsumePasswordResetToken is the single-use gate: true for exactly one
	// caller, and only while the token is unused and unexpired at now.
	ConsumePasswordResetToken(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, tokenHash string, now time.Time) (bool, error)
	// InvalidatePasswordResetTokens voids every unused reset token of the
	// user (used_at = now()), so a newly minted one is the only live link.
	InvalidatePasswordResetTokens(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID) error
}

type userRepo struct{}

// NewUserRepo constructs a stateless user repo.
func NewUserRepo() UserRepository { return &userRepo{} }

// FindOrganizationBySlug reads the tenants table directly. No RLS on
// organizations, so it uses the pool with no tenant GUC.
func (r *userRepo) FindOrganizationBySlug(ctx context.Context, pool *pgxpool.Pool, slug string) (*model.Organization, error) {
	row := pool.QueryRow(ctx, `
		SELECT id, slug, name, primary_region, deleted_at
		FROM organizations
		WHERE slug = $1
	`, strings.ToLower(strings.TrimSpace(slug)))

	var (
		o       model.Organization
		deleted *time.Time
	)
	if err := row.Scan(&o.ID, &o.Slug, &o.Name, &o.PrimaryRegion, &deleted); err != nil {
		return nil, mapPgError(err)
	}
	o.DeletedAt = deleted
	if deleted != nil {
		return nil, vdmserr.ErrNotFound
	}
	return &o, nil
}

// GetOrganizationByID is the cross-tenant counterpart to FindOrganizationBySlug;
// invite acceptance needs the slug→id lookup too.
func (r *userRepo) GetOrganizationByID(ctx context.Context, pool *pgxpool.Pool, id uuid.UUID) (*model.Organization, error) {
	row := pool.QueryRow(ctx, `
		SELECT id, slug, name, primary_region, deleted_at
		FROM organizations
		WHERE id = $1
	`, id)
	var (
		o       model.Organization
		deleted *time.Time
	)
	if err := row.Scan(&o.ID, &o.Slug, &o.Name, &o.PrimaryRegion, &deleted); err != nil {
		return nil, mapPgError(err)
	}
	o.DeletedAt = deleted
	if deleted != nil {
		return nil, vdmserr.ErrNotFound
	}
	return &o, nil
}

func (r *userRepo) Create(ctx context.Context, tx pgx.Tx, u *model.User) error {
	settings, _ := json.Marshal(u.Settings)
	if len(settings) == 0 {
		settings = []byte("{}")
	}
	if u.Locale == "" {
		u.Locale = "en"
	}
	if u.Timezone == "" {
		u.Timezone = "UTC"
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO users (
			tenant_id, id, email, display_name, password_hash, password_must_change, avatar_url,
			role, status, mfa_enabled, mfa_secret_encrypted, mfa_recovery_hashes,
			locale, timezone, settings,
			created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7,
			$8, $9, $10, $11, $12,
			$13, $14, $15,
			$16, $16
		)`,
		u.TenantID, u.ID, strings.ToLower(u.Email), u.DisplayName, nullableStr(u.PasswordHash), u.PasswordMustChange, nullableStr(u.AvatarURL),
		string(u.Role), string(u.Status), u.MFAEnabled, nullableStr(u.MFASecretEnc), u.MFARecoveryHashes,
		u.Locale, u.Timezone, settings,
		time.Now().UTC(),
	)
	return mapPgError(err)
}

func (r *userRepo) GetByID(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error) {
	row := tx.QueryRow(ctx, selectUserSQL+` WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`, tenantID, id)
	return scanUser(row)
}

func (r *userRepo) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error) {
	row := tx.QueryRow(ctx, selectUserSQL+` WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`, tenantID, id)
	return scanUser(row)
}

func (r *userRepo) GetByEmail(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, email string) (*model.User, error) {
	row := tx.QueryRow(ctx, selectUserSQL+` WHERE tenant_id = $1 AND lower(email) = lower($2) AND deleted_at IS NULL`,
		tenantID, email)
	return scanUser(row)
}

// GetByInviteTokenHash returns the (single) user in this tenant whose
// settings.invite_token_hash matches. Returns ErrNotFound if no match.
// The hash is sha256-hex of the plaintext token.
func (r *userRepo) GetByInviteTokenHash(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, hash string) (*model.User, error) {
	row := tx.QueryRow(ctx,
		selectUserSQL+` WHERE tenant_id = $1 AND settings->>'invite_token_hash' = $2 AND deleted_at IS NULL`,
		tenantID, hash)
	return scanUser(row)
}

// ClearInviteToken removes the invite-related keys from settings once a
// user has consumed their token. Idempotent.
func (r *userRepo) ClearInviteToken(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		UPDATE users
		   SET settings = (settings - 'invite_token_hash' - 'invite_expires_at' - 'invited_by'),
		       updated_at = now()
		 WHERE tenant_id = $1 AND id = $2`,
		tenantID, id)
	return mapPgError(err)
}

func (r *userRepo) UpdateLastLogin(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, at time.Time) error {
	_, err := tx.Exec(ctx, `UPDATE users SET last_login_at = $3 WHERE tenant_id = $1 AND id = $2`, tenantID, id, at)
	return mapPgError(err)
}

// SetPasswordHash stores a password the user chose themselves (accept-invite,
// reset), so it also clears password_must_change. The forced change uses
// ReplaceTemporaryPasswordHash.
func (r *userRepo) SetPasswordHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, hash string) error {
	_, err := tx.Exec(ctx, `UPDATE users SET password_hash = $3, password_must_change = false, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		tenantID, id, hash)
	return mapPgError(err)
}

func (r *userRepo) ReplaceTemporaryPasswordHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, temporaryHash, newHash string) (bool, error) {
	tag, err := tx.Exec(ctx, `
		UPDATE users SET password_hash = $4, password_must_change = false, updated_at = now()
		WHERE tenant_id = $1 AND id = $2 AND password_must_change AND password_hash = $3`,
		tenantID, id, temporaryHash, newHash)
	if err != nil {
		return false, mapPgError(err)
	}
	return tag.RowsAffected() == 1, nil
}

// SetMFASecret stores a pending TOTP secret + recovery hashes. It never
// replaces the secret of an ENABLED factor (ErrMFAEnabled): doing so locked
// users out of their authenticator app (DEF-01). The guard is in the
// UPDATE itself so a confirm racing a setup cannot be clobbered.
func (r *userRepo) SetMFASecret(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, enc string, recoveryHashes []string) error {
	tag, err := tx.Exec(ctx, `
		UPDATE users SET mfa_secret_encrypted = $3, mfa_recovery_hashes = $4, updated_at = now()
		WHERE tenant_id = $1 AND id = $2 AND NOT COALESCE(mfa_enabled, false)`,
		tenantID, id, enc, recoveryHashes)
	if err != nil {
		return mapPgError(err)
	}
	if tag.RowsAffected() == 0 {
		var enabled bool
		if err = tx.QueryRow(ctx, `SELECT COALESCE(mfa_enabled, false) FROM users WHERE tenant_id = $1 AND id = $2`,
			tenantID, id).Scan(&enabled); err != nil {
			return mapPgError(err)
		}
		if enabled {
			return ErrMFAEnabled
		}
	}
	return nil
}

func (r *userRepo) SetMFAEnabled(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, enabled bool) error {
	_, err := tx.Exec(ctx, `UPDATE users SET mfa_enabled = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		tenantID, id, enabled)
	return mapPgError(err)
}

func (r *userRepo) ClearMFA(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		UPDATE users SET mfa_enabled = false, mfa_secret_encrypted = NULL,
		                 mfa_recovery_hashes = NULL, updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, tenantID, id)
	return mapPgError(err)
}

func (r *userRepo) ConsumeRecoveryHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, hashToRemove string) error {
	_, err := tx.Exec(ctx, `
		UPDATE users SET mfa_recovery_hashes = array_remove(mfa_recovery_hashes, $3), updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, tenantID, id, hashToRemove)
	return mapPgError(err)
}

func (r *userRepo) SetRecoveryHashes(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, recoveryHashes []string) error {
	_, err := tx.Exec(ctx, `
		UPDATE users SET mfa_recovery_hashes = $3, updated_at = now()
		WHERE tenant_id = $1 AND id = $2`, tenantID, id, recoveryHashes)
	return mapPgError(err)
}

func (r *userRepo) SetStatus(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, s model.Status) error {
	_, err := tx.Exec(ctx, `UPDATE users SET status = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		tenantID, id, string(s))
	return mapPgError(err)
}

// SetRole updates the user's role. CHECK constraint on the users
// table enforces the valid role enum; service layer enforces the
// "can't demote last owner" rule.
func (r *userRepo) SetRole(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, role string) error {
	_, err := tx.Exec(ctx, `UPDATE users SET role = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		tenantID, id, role)
	return mapPgError(err)
}

// SetLocale persists the user's preferred UI language. The DB
// CHECK constraint (000051_user_locale.up.sql) gates allowed values
// — out-of-range locales come back as ErrInvalidArgument via
// mapPgError on the constraint violation.
func (r *userRepo) SetLocale(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, locale string) error {
	_, err := tx.Exec(ctx,
		`UPDATE users SET locale = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
		tenantID, id, locale)
	return mapPgError(err)
}

// CountOwners returns the number of active (non-deleted) users
// holding the owner role for a tenant. Used to refuse demoting
// the last owner.
func (r *userRepo) CountOwners(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) (int, error) {
	var n int
	err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM users
		WHERE tenant_id = $1 AND role = 'owner' AND deleted_at IS NULL
	`, tenantID).Scan(&n)
	return n, mapPgError(err)
}

// CountActive returns the seat-consuming user count for a tenant —
// status='active' AND deleted_at IS NULL. Suspended users, soft-
// deleted users, and invited-but-not-accepted entries (status='pending')
// don't count, matching what most SaaS billing surfaces show as "seats
// in use." Called from EnforceSeatLimit on every user-creation path.
func (r *userRepo) CountActive(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID) (int, error) {
	var n int
	err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM users
		WHERE tenant_id = $1 AND status = 'active' AND deleted_at IS NULL
	`, tenantID).Scan(&n)
	return n, mapPgError(err)
}

const selectUserSQL = `
	SELECT tenant_id, id, email, display_name,
	       COALESCE(password_hash, ''), password_must_change, COALESCE(avatar_url, ''),
	       role, status, mfa_enabled,
	       COALESCE(mfa_secret_encrypted, ''),
	       COALESCE(mfa_recovery_hashes, '{}'::text[]),
	       last_login_at, locale, timezone, settings,
	       created_at, updated_at, deleted_at
	FROM users`

type scanner interface{ Scan(...any) error }

func scanUser(s scanner) (*model.User, error) {
	var (
		u        model.User
		role, st string
		settings []byte
		last     *time.Time
		deleted  *time.Time
	)
	if err := s.Scan(
		&u.TenantID, &u.ID, &u.Email, &u.DisplayName,
		&u.PasswordHash, &u.PasswordMustChange, &u.AvatarURL,
		&role, &st, &u.MFAEnabled,
		&u.MFASecretEnc, &u.MFARecoveryHashes,
		&last, &u.Locale, &u.Timezone, &settings,
		&u.CreatedAt, &u.UpdatedAt, &deleted,
	); err != nil {
		return nil, mapPgError(err)
	}
	u.Role = model.Role(role)
	u.Status = model.Status(st)
	u.LastLoginAt = last
	u.DeletedAt = deleted
	if len(settings) > 0 {
		_ = json.Unmarshal(settings, &u.Settings)
	}
	if u.Settings == nil {
		u.Settings = map[string]any{}
	}
	return &u, nil
}

func nullableStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
