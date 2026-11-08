package service

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/services/signature/internal/model"
)

// The wire contract of the signing-lifecycle events, DB-free like the rest of
// this package's event tests. The audit consumer files an event under the
// payload's resource_type/resource_id when it has them, and the document's
// history and audit filter ask for resource document: an event without them
// is in the hash chain and on no document (QA 2026-11-07).

func lifecycleRequest() (*model.SignatureRequest, uuid.UUID, uuid.UUID) {
	tenant, reqID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	return &model.SignatureRequest{
		ID: reqID.String(), TenantID: tenant.String(),
		DocumentID: uuid.Must(uuid.NewV7()).String(), VersionID: uuid.Must(uuid.NewV7()).String(),
		CreatedBy: uuid.Must(uuid.NewV7()).String(), Provider: "internal", SigningMode: "in_person",
		Signers: []model.Signer{
			{ID: "s1", Name: "Ada", Email: "ada@acme.test", Role: "signer", DeviceKind: "tablet", IPAddress: "10.0.0.9"},
			{ID: "s2", Name: "Ben", Email: "ben@acme.test", Role: "witness"},
		},
	}, tenant, reqID
}

func payloadOf(t *testing.T, evt *database.OutboxEvent) map[string]any {
	t.Helper()
	var p map[string]any
	if err := json.Unmarshal(evt.Payload, &p); err != nil {
		t.Fatalf("payload is not a flat JSON object: %v", err)
	}
	if _, nested := p["data"]; nested {
		t.Fatal("payload double-nests under data.*: the audit consumer would not see its fields")
	}
	return p
}

func requireOnDocument(t *testing.T, p map[string]any, req *model.SignatureRequest) {
	t.Helper()
	if p["resource_type"] != "document" || p["resource_id"] != req.DocumentID {
		t.Fatalf("event is not filed under the document: %v", p)
	}
	if p["document_id"] != req.DocumentID || p["tenant_id"] != req.TenantID {
		t.Fatalf("payload: %v", p)
	}
}

func TestSignatureRequestedEvent(t *testing.T) {
	req, tenant, reqID := lifecycleRequest()
	evt := buildSignatureRequestedEvent(tenant, reqID, req)
	if evt.EventType != "dms.signature.requested.v1" || evt.AggregateType != "signature_request" || evt.AggregateID != reqID {
		t.Fatalf("event = %s %s %s", evt.EventType, evt.AggregateType, evt.AggregateID)
	}
	p := payloadOf(t, evt)
	requireOnDocument(t, p, req)
	if p["request_id"] != req.ID || p["version_id"] != req.VersionID || p["signing_mode"] != "in_person" {
		t.Fatalf("payload: %v", p)
	}
	signers, _ := p["signers"].([]any)
	if len(signers) != 2 {
		t.Fatalf("signers = %v", p["signers"])
	}
	first, _ := signers[0].(map[string]any)
	if first["email"] != "ada@acme.test" || first["role"] != "signer" {
		t.Fatalf("signer = %v", first)
	}
	if _, leaked := first["signing_url"]; leaked {
		t.Fatal("the signing token must not reach the audit trail")
	}
}

func TestSignerSignedEvent(t *testing.T) {
	req, tenant, reqID := lifecycleRequest()
	evt := buildSignerSignedEvent(tenant, reqID, req, &req.Signers[0])
	if evt.EventType != "dms.signature.signed.v1" || evt.AggregateID != reqID {
		t.Fatalf("event = %s %s", evt.EventType, evt.AggregateID)
	}
	p := payloadOf(t, evt)
	requireOnDocument(t, p, req)
	for k, want := range map[string]string{
		"request_id": req.ID, "version_id": req.VersionID, "signer_id": "s1", "signer_name": "Ada",
		"signer_email": "ada@acme.test", "signer_role": "signer", "device_kind": "tablet",
		// The audit consumer reads the row's IP from here: the signer's, not the proxy's.
		"ip_address": "10.0.0.9",
	} {
		if p[k] != want {
			t.Fatalf("payload[%q] = %v, want %q", k, p[k], want)
		}
	}
}

func TestSignatureCompletedEvent(t *testing.T) {
	req, tenant, reqID := lifecycleRequest()
	evt := buildSignatureCompletedEvent(tenant, reqID, req)
	if evt.EventType != "dms.signature.completed.v1" || evt.AggregateType != "signature_request" {
		t.Fatalf("event = %s %s", evt.EventType, evt.AggregateType)
	}
	p := payloadOf(t, evt)
	requireOnDocument(t, p, req)
	// The seal consumer needs both, and signs as initiated_by.
	if p["version_id"] != req.VersionID || p["request_id"] != req.ID || p["initiated_by"] != req.CreatedBy {
		t.Fatalf("payload: %v", p)
	}
}

func TestSignatureAppliedEvent_OnTheDocument(t *testing.T) {
	req, tenant, _ := lifecycleRequest()
	ver := uuid.Must(uuid.NewV7())
	evt := buildSignatureAppliedEvent(tenant, ver, req.DocumentID, ver.String(), req.CreatedBy, "Seal", "r", "B-B", "fp")
	requireOnDocument(t, payloadOf(t, evt), req)
}

// The notification consumer takes this shape (model.DeliveryPayload); a
// user-id recipient gets an in-app row, and resource document makes the row a
// link to the document in the notifications menu.
func TestSignatureCompletedNotifyEvent(t *testing.T) {
	req, tenant, reqID := lifecycleRequest()
	evt := buildSignatureCompletedNotifyEvent(tenant, reqID, req, "Contract.pdf")
	if evt.EventType != "dms.notify.signature_completed.v1" {
		t.Fatalf("event type = %q", evt.EventType)
	}
	var p struct {
		TenantID     string   `json:"tenant_id"`
		UserIDs      []string `json:"user_ids"`
		Type         string   `json:"type"`
		Title        string   `json:"title"`
		Body         string   `json:"body"`
		ResourceType string   `json:"resource_type"`
		ResourceID   string   `json:"resource_id"`
	}
	if err := json.Unmarshal(evt.Payload, &p); err != nil {
		t.Fatal(err)
	}
	if p.TenantID != req.TenantID || len(p.UserIDs) != 1 || p.UserIDs[0] != req.CreatedBy {
		t.Fatalf("recipient: %+v", p)
	}
	if p.Type != "signature.completed" || p.Title == "" || p.ResourceType != "document" || p.ResourceID != req.DocumentID {
		t.Fatalf("payload: %+v", p)
	}
	if want := `All signers have signed "Contract.pdf".`; p.Body != want {
		t.Fatalf("body = %q, want %q", p.Body, want)
	}

	untitled := buildSignatureCompletedNotifyEvent(tenant, reqID, req, "")
	if err := json.Unmarshal(untitled.Payload, &p); err != nil {
		t.Fatal(err)
	}
	if want := "All signers have signed your document."; p.Body != want {
		t.Fatalf("body without a title = %q, want %q", p.Body, want)
	}
}
