//go:build integration

// A version restore is something done to the document. The event used to name
// the new version row as its aggregate, so the audit consumer filed it under
// that id: it reached the tenant-wide log, and no view of the document (the
// Activity feed, the audit visualisation, the Merkle proof, the e-discovery
// bundle, all keyed on resource document/<id>) ever showed it.
package service_test

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestRestoreVersion_IsRecordedAgainstTheDocument(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "History")
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, "restored")
	v1 := mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))
	mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))

	restored, err := h.svc.RestoreVersion(h.ctx, doc.ID, v1.ID, "")
	require.NoError(t, err)

	var aggregateType string
	var aggregateID uuid.UUID
	var raw []byte
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT aggregate_type, aggregate_id, payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.version.restored.v1'`, h.tenant).
		Scan(&aggregateType, &aggregateID, &raw))
	require.Equal(t, "document", aggregateType)
	require.Equal(t, doc.ID, aggregateID)

	var payload map[string]any
	require.NoError(t, json.Unmarshal(raw, &payload))
	require.Equal(t, restored.ID.String(), payload["version_id"], "the new version stays in the details")
	require.Equal(t, doc.ID.String(), payload["document_id"])
}
