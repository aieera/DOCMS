package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
)

// MaxPasswordBytes is the longest password any policy accepts. It is fixed,
// not tenant-configurable: bcrypt rejects input over 72 bytes, so a longer
// password would surface as a 500 instead of a field error.
const MaxPasswordBytes = 72

// minPasswordLength is the lowest MinLength a tenant policy may set.
const minPasswordLength = 8

// PasswordPolicy is a tenant's password rule set. Lengths are in bytes
// (len(pw)), not runes. The special-character set is fixed (specialRE).
type PasswordPolicy struct {
	MinLength               int  `json:"min_length"`
	RequireUpper            bool `json:"require_upper"`
	RequireLower            bool `json:"require_lower"`
	RequireDigit            bool `json:"require_digit"`
	RequireSpecial          bool `json:"require_special"`
	RequireChangeOnAdminSet bool `json:"require_change_on_admin_set"`
}

// DefaultPasswordPolicy is what a tenant with no stored policy gets. It
// matches the rule that applied before policies became configurable, except
// for the 72-byte ceiling.
var DefaultPasswordPolicy = PasswordPolicy{
	MinLength:      12,
	RequireUpper:   true,
	RequireLower:   true,
	RequireDigit:   true,
	RequireSpecial: true,
}

// Validate reports whether the policy itself is acceptable to store.
func (p PasswordPolicy) Validate() error {
	if p.MinLength < minPasswordLength || p.MinLength > MaxPasswordBytes {
		return vdmserr.Validation("min_length",
			fmt.Sprintf("must be between %d and %d bytes", minPasswordLength, MaxPasswordBytes))
	}
	return nil
}

// passwordPolicyCacheTTL bounds how long a saved policy can be served stale
// by a node that missed the cache drop; Save drops the key itself.
const passwordPolicyCacheTTL = 60 * time.Second

func passwordPolicyCacheKey(tenantID uuid.UUID) string {
	return "password_policy:" + tenantID.String()
}

// LoadPasswordPolicy returns the tenant's password policy: its stored row, or
// DefaultPasswordPolicy when the tenant has never saved one. Cached in Redis
// for 60 s.
//
// It fails closed. validatePasswordAgainst trusts its policy, and a
// zero-value policy (MinLength 0) would accept an empty password, so a policy
// that fails Validate, from the cache or from the row, is an error. Any
// other load error, a cancelled context included, is returned as well:
// the defaults stand in only when no row exists.
func (s *Service) LoadPasswordPolicy(ctx context.Context, tenantID uuid.UUID) (PasswordPolicy, error) {
	cacheKey := passwordPolicyCacheKey(tenantID)
	if cached, err := s.rdb.Get(ctx, cacheKey).Bytes(); err == nil {
		// An entry that is not even JSON is not a policy; the row below is
		// authoritative, so fall through to it and overwrite the entry.
		var p PasswordPolicy
		if err := json.Unmarshal(cached, &p); err == nil {
			return checkStoredPasswordPolicy(tenantID, p)
		}
	}

	policy := DefaultPasswordPolicy
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		var p PasswordPolicy
		err := tx.QueryRow(ctx, `
			SELECT min_length, require_upper, require_lower, require_digit,
			       require_special, require_change_on_admin_set
			  FROM tenant_password_policy WHERE tenant_id = $1`, tenantID).
			Scan(&p.MinLength, &p.RequireUpper, &p.RequireLower, &p.RequireDigit,
				&p.RequireSpecial, &p.RequireChangeOnAdminSet)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil // never saved: keep the defaults
			}
			return err
		}
		policy = p
		return nil
	})
	if err != nil {
		return PasswordPolicy{}, err
	}
	policy, err = checkStoredPasswordPolicy(tenantID, policy)
	if err != nil {
		return PasswordPolicy{}, err
	}
	if body, err := json.Marshal(policy); err == nil {
		_ = s.rdb.Set(ctx, cacheKey, body, passwordPolicyCacheTTL).Err()
	}
	return policy, nil
}

// checkStoredPasswordPolicy refuses a stored policy that fails Validate. The
// fault is the server's, not the caller's, so it is an Internal error: the
// Validation error it wraps would blame a form field the user never set.
func checkStoredPasswordPolicy(tenantID uuid.UUID, p PasswordPolicy) (PasswordPolicy, error) {
	if err := p.Validate(); err != nil {
		return PasswordPolicy{}, vdmserr.Wrap(vdmserr.ErrInternal,
			fmt.Errorf("stored password policy for tenant %s is invalid: %w", tenantID, err))
	}
	return p, nil
}

// PublicPasswordPolicy is the policy the sign-in pages show before anyone is
// signed in. tenant is a slug or a tenant UUID. An empty, unknown or deleted
// tenant gets DefaultPasswordPolicy rather than an error. A policy that
// cannot be loaded also gets the defaults, with a warning: this is display
// only, and every path that sets a password still fails closed on the same
// error through LoadPasswordPolicy.
func (s *Service) PublicPasswordPolicy(ctx context.Context, tenant string) PasswordPolicy {
	tenant = strings.TrimSpace(tenant)
	if tenant == "" {
		return DefaultPasswordPolicy
	}

	var (
		org *model.Organization
		err error
	)
	if id, perr := uuid.Parse(tenant); perr == nil {
		org, err = s.users.GetOrganizationByID(ctx, s.pool, id)
	} else {
		org, err = s.users.FindOrganizationBySlug(ctx, s.pool, tenant)
	}
	if err != nil || org == nil {
		// Unknown and deleted tenants are ordinary; anything else is a fault
		// worth a line, though the page still gets an answer.
		if err != nil && vdmserr.KindOf(err) != vdmserr.KindNotFound {
			s.log.Warn().Err(err).Msg("public password policy: tenant lookup failed, serving defaults")
		}
		return DefaultPasswordPolicy
	}

	p, err := s.LoadPasswordPolicy(ctx, org.ID)
	if err != nil {
		s.log.Warn().Err(err).Str("tenant_id", org.ID.String()).
			Msg("public password policy: stored policy unreadable, serving defaults")
		return DefaultPasswordPolicy
	}
	return p
}

// SavePasswordPolicy validates p and upserts it as the tenant's policy. The
// audit event goes into the outbox in the same transaction as the upsert, so
// a policy change is never saved without its event or the reverse.
func (s *Service) SavePasswordPolicy(ctx context.Context, tenantID, actorID uuid.UUID, p PasswordPolicy) error {
	if err := p.Validate(); err != nil {
		return err
	}
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		// The table has no updated_at trigger, so the upsert sets it.
		if _, err := tx.Exec(ctx, `
			INSERT INTO tenant_password_policy
			       (tenant_id, min_length, require_upper, require_lower, require_digit,
			        require_special, require_change_on_admin_set, updated_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (tenant_id) DO UPDATE
			   SET min_length                  = EXCLUDED.min_length,
			       require_upper               = EXCLUDED.require_upper,
			       require_lower               = EXCLUDED.require_lower,
			       require_digit               = EXCLUDED.require_digit,
			       require_special             = EXCLUDED.require_special,
			       require_change_on_admin_set = EXCLUDED.require_change_on_admin_set,
			       updated_by                  = EXCLUDED.updated_by,
			       updated_at                  = now()`,
			tenantID, p.MinLength, p.RequireUpper, p.RequireLower, p.RequireDigit,
			p.RequireSpecial, p.RequireChangeOnAdminSet, actorID); err != nil {
			return err
		}
		payload, err := json.Marshal(map[string]any{
			"actor_id":                    actorID.String(),
			"min_length":                  p.MinLength,
			"require_upper":               p.RequireUpper,
			"require_lower":               p.RequireLower,
			"require_digit":               p.RequireDigit,
			"require_special":             p.RequireSpecial,
			"require_change_on_admin_set": p.RequireChangeOnAdminSet,
		})
		if err != nil {
			return err
		}
		evt := database.NewOutboxEvent(tenantID, "dms.auth.password_policy_changed.v1", "tenant", tenantID, payload)
		return s.outbox.Insert(ctx, tx, evt)
	})
	if err != nil {
		return err
	}
	_ = s.rdb.Del(ctx, passwordPolicyCacheKey(tenantID)).Err()
	return nil
}

// validatePasswordFor checks pw against the tenant's current policy. A policy
// that cannot be loaded is returned as the error as-is: no password passes on
// a policy that cannot be trusted.
func (s *Service) validatePasswordFor(ctx context.Context, tenantID uuid.UUID, pw string) error {
	p, err := s.LoadPasswordPolicy(ctx, tenantID)
	if err != nil {
		return err
	}
	return validatePasswordAgainst(p, pw)
}

// validatePasswordAgainst checks pw against p and returns a Validation error
// on field "password" naming the rules p actually requires.
func validatePasswordAgainst(p PasswordPolicy, pw string) error {
	if len(pw) < p.MinLength {
		return vdmserr.Validation("password", fmt.Sprintf("must be at least %d bytes", p.MinLength))
	}
	if len(pw) > MaxPasswordBytes {
		return vdmserr.Validation("password", fmt.Sprintf("must be at most %d bytes", MaxPasswordBytes))
	}

	var hasUpper, hasLower, hasDigit bool
	for _, r := range pw {
		switch {
		case unicode.IsUpper(r):
			hasUpper = true
		case unicode.IsLower(r):
			hasLower = true
		case unicode.IsDigit(r):
			hasDigit = true
		}
	}
	hasSpecial := specialRE.MatchString(pw)

	var required []string
	missing := false
	for _, c := range []struct {
		need, have bool
		label      string
	}{
		{p.RequireUpper, hasUpper, "upper"},
		{p.RequireLower, hasLower, "lower"},
		{p.RequireDigit, hasDigit, "digit"},
		{p.RequireSpecial, hasSpecial, "one of !@#$%^&*"},
	} {
		if !c.need {
			continue
		}
		required = append(required, c.label)
		missing = missing || !c.have
	}
	if missing {
		return vdmserr.Validation("password", "must include "+joinRules(required))
	}
	return nil
}

// joinRules renders ["a"] as "a", ["a","b"] as "a and b" and
// ["a","b","c"] as "a, b, and c".
func joinRules(rules []string) string {
	switch len(rules) {
	case 1:
		return rules[0]
	case 2:
		return rules[0] + " and " + rules[1]
	default:
		return strings.Join(rules[:len(rules)-1], ", ") + ", and " + rules[len(rules)-1]
	}
}
