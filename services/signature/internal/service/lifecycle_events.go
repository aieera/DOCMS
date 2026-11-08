package service

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/services/signature/internal/model"
)

// Outbox events of the signing lifecycle, each written in the transaction of
// the change it reports. Payloads are flat: the outbox publisher wraps them as
// the CloudEvent `data`.
//
// Every domain event names the document as its resource. The audit consumer
// files an event under the payload's resource_type/resource_id, falling back
// to the outbox aggregate, and the document's history and audit filter ask for
// resource document. The aggregate stays the signature request, so without
// these fields an event is in the hash chain and on no document.
const (
	subjectSignatureRequested = "dms.signature.requested.v1"
	subjectSignerSigned       = "dms.signature.signed.v1"
	subjectSignatureCompleted = "dms.signature.completed.v1"
	subjectNotifyCompleted    = "dms.notify.signature_completed.v1"
)

func lifecyclePayload(tenantID, documentID, versionID, requestID string) map[string]any {
	return map[string]any{
		"tenant_id":     tenantID,
		"document_id":   documentID,
		"version_id":    versionID,
		"request_id":    requestID,
		"resource_type": "document",
		"resource_id":   documentID,
	}
}

func newLifecycleEvent(tenantUUID, reqUUID uuid.UUID, subject string, payload map[string]any) *database.OutboxEvent {
	raw, _ := json.Marshal(payload)
	return database.NewOutboxEvent(tenantUUID, subject, "signature_request", reqUUID, raw)
}

// buildSignatureRequestedEvent records who was asked to sign. The notify event
// next to it is delivery, not a record: it names one recipient, and only the
// first signer at that.
func buildSignatureRequestedEvent(tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest) *database.OutboxEvent {
	signers := make([]map[string]any, 0, len(req.Signers))
	for i := range req.Signers {
		sg := &req.Signers[i]
		// Named fields only: a signer's SigningURL carries their token.
		signers = append(signers, map[string]any{"name": sg.Name, "email": sg.Email, "role": sg.Role, "order": sg.Order})
	}
	p := lifecyclePayload(req.TenantID, req.DocumentID, req.VersionID, req.ID)
	p["provider"] = req.Provider
	p["signing_mode"] = req.SigningMode
	p["signers"] = signers
	return newLifecycleEvent(tenantUUID, reqUUID, subjectSignatureRequested, p)
}

// buildSignerSignedEvent records one signer's signature: dms.signature.completed.v1
// says only that the last one arrived. ip_address is the signer's own, which
// is what the audit row should show on the in-person and magic-link paths.
func buildSignerSignedEvent(tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest, sg *model.Signer) *database.OutboxEvent {
	p := lifecyclePayload(req.TenantID, req.DocumentID, req.VersionID, req.ID)
	p["signing_mode"] = req.SigningMode
	p["signer_id"] = sg.ID
	p["signer_name"] = sg.Name
	p["signer_email"] = sg.Email
	p["signer_role"] = sg.Role
	p["device_kind"] = sg.DeviceKind
	p["ip_address"] = sg.IPAddress
	return newLifecycleEvent(tenantUUID, reqUUID, subjectSignerSigned, p)
}

// buildSignatureCompletedEvent is the event the seal consumer acts on.
// initiated_by is mandatory there: it signs as this user, and storage rejects
// an upload with a nil user_id (the field was once missing, and every
// auto-seal failed "user_id: required" in an endless redelivery loop).
func buildSignatureCompletedEvent(tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest) *database.OutboxEvent {
	p := lifecyclePayload(req.TenantID, req.DocumentID, req.VersionID, req.ID)
	p["initiated_by"] = req.CreatedBy
	return newLifecycleEvent(tenantUUID, reqUUID, subjectSignatureCompleted, p)
}

// buildSignatureCompletedNotifyEvent tells the requester. The shape is the
// notification consumer's DeliveryPayload: a user-id recipient gets an in-app
// row, and resource document links it to the document. It goes to the
// requester, who is the one waiting on it and has a user id; signers are
// addressed by email and may have no account. The audit consumer files this
// event under its aggregate: the document's trail has the completion itself.
func buildSignatureCompletedNotifyEvent(tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest, title string) *database.OutboxEvent {
	body := "All signers have signed your document."
	if title != "" {
		body = fmt.Sprintf("All signers have signed %q.", title)
	}
	return newLifecycleEvent(tenantUUID, reqUUID, subjectNotifyCompleted, map[string]any{
		"tenant_id":     req.TenantID,
		"user_ids":      []string{req.CreatedBy},
		"type":          "signature.completed",
		"title":         "Signature completed",
		"body":          body,
		"resource_type": "document",
		"resource_id":   req.DocumentID,
	})
}

// insertCompletionNotice writes the requester's notice in tx.
func (s *Service) insertCompletionNotice(ctx context.Context, tx pgx.Tx, tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest) error {
	title, err := s.repo.DocumentTitleTx(ctx, tx, req.TenantID, req.DocumentID)
	if err != nil {
		return fmt.Errorf("document title: %w", err)
	}
	return s.outbox.Insert(ctx, tx, buildSignatureCompletedNotifyEvent(tenantUUID, reqUUID, req, title))
}
