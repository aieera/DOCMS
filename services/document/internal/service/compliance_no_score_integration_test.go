//go:build integration
// +build integration

package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// spaCy gives no score, so a finding built only from its entities has none. The
// column has to take that, and every read of the document's findings has to
// survive it: a scan into a plain float fails the whole list.
func TestComplianceFinding_WithNoScoreIsStoredAndRead(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Scanned")
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, "scanned")
	v := mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))

	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO compliance_findings
		    (tenant_id, document_id, version_id, entity_type, entity_category,
		     occurrence_count, confidence, risk_level, detection_source)
		VALUES ($1, $2, $3, 'ADDRESS', 'pii', 1, NULL, 'medium', 'ner')`,
		h.tenant, doc.ID, v.ID)
	require.NoError(t, err)

	_, findings, err := h.svc.GetComplianceForDocument(h.ctx, doc.ID)
	require.NoError(t, err)
	require.Len(t, findings, 1)
	require.Nil(t, findings[0].Confidence)
}
