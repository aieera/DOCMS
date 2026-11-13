package service

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
)

// Admin-issued password reset link (spec §7). An admin asks for a link for
// another user and hands it over; no email goes out. The link is an ordinary
// reset token (mintResetToken), so it is consumed by ResetPassword: single
// use, 30 minutes, and using it signs the user out everywhere.

const (
	// adminResetLinkLimit is how many link requests one admin may make per
	// adminResetLinkWindow.
	adminResetLinkLimit  = 20
	adminResetLinkWindow = time.Hour

	// resetLinkIssuedEvent is the audit event: actor, target and expiry,
	// never the token.
	resetLinkIssuedEvent = "dms.user.password_reset_issued.v1"
)

// IssueResetLinkInput names who asks (ActorID, with the ActorRole the session
// carries), for whom (TargetID), in which tenant, and from which address.
type IssueResetLinkInput struct {
	TenantID, ActorID, TargetID uuid.UUID
	ActorRole, IP               string
}

// ResetLink is the plaintext token and when it stops working. It exists only
// in this return value.
type ResetLink struct {
	Token     string
	ExpiresAt time.Time
}

func adminResetLinkKey(tenantID, actorID uuid.UUID) string {
	return "pwresetlink:" + tenantID.String() + ":" + actorID.String()
}

// IssueAdminResetLink mints a reset link for the target and voids the
// target's earlier unused ones, so the newest link is the only live one.
//
// The per-admin limit (20 an hour) is counted first, before any database
// work, and counts every attempt, refused or not. A limiter that cannot be
// reached refuses the request rather than lifting the limit.
//
// The target must be in the actor's tenant (another tenant's user is hidden
// by row-level security and reads as vdmserr.ErrNotFound), active, have a
// local password, and not be the actor. An owner may target anyone else; an
// admin only a member, guest, viewer or compliance officer; any other actor
// role is refused.
func (s *Service) IssueAdminResetLink(ctx context.Context, in *IssueResetLinkInput) (*ResetLink, error) {
	if err := s.countAdminResetLinkAttempt(ctx, in.TenantID, in.ActorID); err != nil {
		return nil, err
	}
	if in.TargetID == in.ActorID {
		return nil, vdmserr.Conflict("cannot reset your own password this way")
	}

	var link *ResetLink
	err := database.WithTenantTx(ctx, s.pool, in.TenantID, func(tx pgx.Tx) error {
		// The row lock serializes concurrent issues for one user, so the
		// later one voids the link the earlier one minted and only one link
		// stays live.
		target, err := s.users.GetByIDForUpdate(ctx, tx, in.TenantID, in.TargetID)
		if err != nil {
			return err
		}
		if target.Status != model.StatusActive {
			return vdmserr.Conflict("user is not active")
		}
		if target.PasswordHash == "" {
			// Both an invitation not yet accepted and an SSO or LDAP account
			// leave the hash empty, so the message covers both rather than
			// telling the admin to re-send an invitation that never existed.
			return vdmserr.Conflict("user has no local password (a pending invitation, or an SSO or LDAP account)")
		}
		if !mayResetPasswordOf(in.ActorRole, string(target.Role)) {
			return vdmserr.Forbidden("only an owner can reset an owner or admin password")
		}

		if ierr := s.users.InvalidatePasswordResetTokens(ctx, tx, in.TenantID, target.ID); ierr != nil {
			return ierr
		}
		token, expiresAt, err := s.mintResetToken(ctx, tx, in.TenantID, target.ID, in.IP)
		if err != nil {
			return err
		}
		// The event never carries the token: it is relayed to NATS, to the
		// audit log and to webhook subscribers.
		payload, err := json.Marshal(map[string]string{
			"actor_id":   in.ActorID.String(),
			"target_id":  target.ID.String(),
			"expires_at": expiresAt.Format(time.RFC3339),
		})
		if err != nil {
			return err
		}
		evt := database.NewOutboxEvent(in.TenantID, resetLinkIssuedEvent, "user", target.ID, payload)
		if err := s.outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		link = &ResetLink{Token: token, ExpiresAt: expiresAt}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return link, nil
}

// mayResetPasswordOf is the role rule: an owner may reset anyone's password
// (the caller has already excluded the owner's own), an admin only that of a
// member, guest, viewer or compliance officer, and no other role any. The
// roles are compared as strings because the database also holds viewer and
// compliance_officer, which model.Role has no constants for.
func mayResetPasswordOf(actorRole, targetRole string) bool {
	switch actorRole {
	case string(model.RoleOwner):
		return true
	case string(model.RoleAdmin):
		switch targetRole {
		case string(model.RoleMember), string(model.RoleGuest), "viewer", "compliance_officer":
			return true
		}
	}
	return false
}

// countAdminResetLinkAttempt counts one attempt against the admin's hourly
// allowance and refuses the one past the limit. The window opens with the
// first attempt.
func (s *Service) countAdminResetLinkAttempt(ctx context.Context, tenantID, actorID uuid.UUID) error {
	key := adminResetLinkKey(tenantID, actorID)
	n, err := s.rdb.Incr(ctx, key).Result()
	if err != nil {
		s.log.Warn().Err(err).Msg("admin reset link: rate limit unavailable, refusing")
		return vdmserr.Internal("password reset link is unavailable, try again")
	}
	if n == 1 {
		if err := s.rdb.Expire(ctx, key, adminResetLinkWindow).Err(); err != nil {
			// A counter with no expiry would hold the admin at the limit for
			// good: drop it and refuse this attempt.
			_ = s.rdb.Del(ctx, key).Err()
			s.log.Warn().Err(err).Msg("admin reset link: rate limit window not set, refusing")
			return vdmserr.Internal("password reset link is unavailable, try again")
		}
	}
	if n > adminResetLinkLimit {
		return vdmserr.ErrRateLimited
	}
	return nil
}
