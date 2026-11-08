//go:build integration

// QA 2026-11-07: GET /documents/duplicates answered 500 on every call. The query joined a table
// called `versions`, which does not exist, so the pre-upload "same content" prompt never appeared
// and each upload from a secure origin raised a server-error toast.
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestFindDuplicates_FindsTheDocumentHoldingTheContent(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	folder := mustCreateFolder(t, h, wsID, "Duplicates")
	doc, version := heldDocWithVersion(t, h, wsID, folder.ID)
	var sha string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT sha256_hash FROM document_versions WHERE tenant_id = $1 AND id = $2`, h.tenant, version.ID).Scan(&sha))

	found, err := h.svc.FindDuplicates(h.ctx, wsID, sha)
	require.NoError(t, err)
	require.Len(t, found, 1)
	require.Equal(t, doc.ID, found[0].DocumentID)
}
