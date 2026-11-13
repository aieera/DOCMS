package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/services/signature/internal/model"
	"github.com/aieera/sedoc/services/signature/internal/repository"
)

// The signing order is each signer's order (signature_signers.order_index).
// Signers who share an order sign in parallel; a higher order waits until
// every lower one has signed. The send form numbers its rows 1, 2, 3, so a
// request made there is sequential; equal numbers through the API make a
// parallel group. Everyone but a cc is asked to act and so takes a place in
// the order; only signers and witnesses gate completion (allRequiredSigned).

// askedToAct reports whether a signer takes part in the signing order.
func askedToAct(sg *model.Signer) bool { return sg.Role != "cc" }

func signerDone(sg *model.Signer) bool { return sg.Status == "signed" || sg.Status == "declined" }

// activeGroup returns the lowest order that still has a pending signer, and
// that order's pending signers: the people whose turn it is. 0 and nil when
// nobody is left to act.
func activeGroup(signers []model.Signer) (int, []*model.Signer) {
	order := 0
	for i := range signers {
		sg := &signers[i]
		if askedToAct(sg) && !signerDone(sg) && (order == 0 || sg.Order < order) {
			order = sg.Order
		}
	}
	if order == 0 {
		return 0, nil
	}
	var group []*model.Signer
	for i := range signers {
		sg := &signers[i]
		if askedToAct(sg) && !signerDone(sg) && sg.Order == order {
			group = append(group, sg)
		}
	}
	return order, group
}

// checkTurn refuses a signer whose turn has not come: someone with a lower
// order has yet to sign.
func checkTurn(req *model.SignatureRequest, sg *model.Signer) error {
	if order, _ := activeGroup(req.Signers); order != 0 && sg.Order > order {
		return fmt.Errorf("%w: signer %q signs after the signers in order %d", ErrNotYourTurn, sg.Email, order)
	}
	return nil
}

// allRequiredSigned reports whether every signer and witness has signed;
// approvers and cc do not gate completion.
func allRequiredSigned(req *model.SignatureRequest) bool {
	for i := range req.Signers {
		if sg := &req.Signers[i]; sg.Status != "signed" && (sg.Role == "signer" || sg.Role == "witness") {
			return false
		}
	}
	return true
}

// invitesSigners reports whether SeDoc itself asks this request's signers to
// sign. A vendor (DocuSign, Adobe Sign) invites its own signers, and an
// in-person ceremony runs on the operator's device, so neither gets a link.
func invitesSigners(req *model.SignatureRequest) bool {
	if req.SigningMode == "in_person" {
		return false
	}
	return req.Provider == "internal" || strings.HasPrefix(req.Provider, "qes_")
}

// recipientsTx addresses each signer for the notification service: the id of
// the active tenant account with the signer's address (an in-app row, and the
// account's mail), else the address itself (mail only). Duplicates collapse.
func (s *Service) recipientsTx(ctx context.Context, tx pgx.Tx, tenantID string, signers []*model.Signer) ([]string, error) {
	emails := make([]string, 0, len(signers))
	for _, sg := range signers {
		emails = append(emails, sg.Email)
	}
	ids, err := s.repo.ActiveUserIDsByEmailTx(ctx, tx, tenantID, emails)
	if err != nil {
		return nil, fmt.Errorf("signer accounts: %w", err)
	}
	seen := make(map[string]bool, len(signers))
	out := make([]string, 0, len(signers))
	for _, sg := range signers {
		to := strings.TrimSpace(sg.Email)
		if id, ok := ids[strings.ToLower(to)]; ok {
			to = id
		}
		if to == "" || seen[to] {
			continue
		}
		seen[to] = true
		out = append(out, to)
	}
	return out, nil
}

// inviteTx asks group to sign, in tx: one notice to all of them.
func (s *Service) inviteTx(ctx context.Context, tx pgx.Tx, tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest, group []*model.Signer) error {
	if len(group) == 0 || !invitesSigners(req) {
		return nil
	}
	to, err := s.recipientsTx(ctx, tx, req.TenantID, group)
	if err != nil || len(to) == 0 {
		return err
	}
	title, err := s.repo.DocumentTitleTx(ctx, tx, req.TenantID, req.DocumentID)
	if err != nil {
		return fmt.Errorf("document title: %w", err)
	}
	return s.outbox.Insert(ctx, tx, buildSignRequestNotifyEvent(tenantUUID, reqUUID, req, to, title))
}

// signTx records the signature of signer (an element of req.Signers, its
// evidence already set) on req, which the caller holds FOR UPDATE in tx. It
// writes the signer's event; on the last required signature it completes the
// request, stamps docHash as the final hash and notifies the requester;
// otherwise, when this signature ends a turn, it asks the next group. The one
// path for the magic link, the signed-in signer, the in-person ceremony and
// the QES return.
func (s *Service) signTx(ctx context.Context, tx pgx.Tx, tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest, signer *model.Signer, docHash string) error {
	turn, _ := activeGroup(req.Signers)
	now := time.Now().UTC()
	signer.Status = "signed"
	signer.SignedAt = &now
	if err := s.repo.MarkSignerSignedTx(ctx, tx, req.TenantID, req.ID, signer); err != nil {
		if errors.Is(err, repository.ErrStateConflict) {
			return ErrAlreadySigned
		}
		return err
	}
	if err := s.outbox.Insert(ctx, tx, buildSignerSignedEvent(tenantUUID, reqUUID, req, signer)); err != nil {
		return err
	}
	if !allRequiredSigned(req) {
		next, group := activeGroup(req.Signers)
		if next == turn {
			return nil
		}
		return s.inviteTx(ctx, tx, tenantUUID, reqUUID, req, group)
	}
	if err := s.repo.CompleteTx(ctx, tx, req.TenantID, req.ID); err != nil {
		if errors.Is(err, repository.ErrStateConflict) {
			return ErrRequestNotSignable
		}
		return err
	}
	if docHash != "" {
		if err := s.repo.SetFinalHashTx(ctx, tx, req.TenantID, req.ID, docHash); err != nil {
			return err
		}
	}
	if err := s.outbox.Insert(ctx, tx, buildSignatureCompletedEvent(tenantUUID, reqUUID, req)); err != nil {
		return err
	}
	return s.insertCompletionNotice(ctx, tx, tenantUUID, reqUUID, req)
}

// findSigner returns the request's signer with id, nil when there is none.
func findSigner(req *model.SignatureRequest, id string) *model.Signer {
	for i := range req.Signers {
		if req.Signers[i].ID == id {
			return &req.Signers[i]
		}
	}
	return nil
}

// isSignerAccount reports whether a signed-in caller with account address
// email is signer: the same identity check QES start makes (S-3).
func isSignerAccount(email string, signer *model.Signer) bool {
	email = strings.TrimSpace(email)
	return email != "" && strings.EqualFold(email, strings.TrimSpace(signer.Email))
}
