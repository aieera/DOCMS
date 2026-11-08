//go:build integration

// The WORM date has to arrive on the document itself: the explorer lists documents and marks the
// locked ones, and one /documents/{id}/worm call per row would be an N+1 on every folder open.
package service_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
)

func TestWORMDate_OnTheDocumentAndInTheList(t *testing.T) {
	h := newHarness(t, true)
	_, docs := mustCreateTree(t, h)
	until := time.Now().Add(30 * 24 * time.Hour).UTC().Truncate(time.Microsecond)
	_, err := h.pool.Exec(h.ctx,
		`UPDATE documents SET worm_retain_until = $3 WHERE tenant_id = $1 AND id = $2`,
		h.tenant, docs[0].ID, until)
	require.NoError(t, err)

	got, _, err := h.svc.GetDocument(h.ctx, docs[0].ID)
	require.NoError(t, err)
	require.NotNil(t, got.WORMRetainUntil)
	require.True(t, got.WORMRetainUntil.Equal(until))

	page, err := h.svc.ListDocuments(h.ctx, model.DocumentFilter{WorkspaceID: &docs[0].WorkspaceID, PageSize: 10})
	require.NoError(t, err)
	seen := map[string]*time.Time{}
	for i := range page.Items {
		seen[page.Items[i].ID.String()] = page.Items[i].WORMRetainUntil
	}
	require.NotNil(t, seen[docs[0].ID.String()], "the locked document carries its date in the list")
	require.True(t, seen[docs[0].ID.String()].Equal(until))
	require.Nil(t, seen[docs[1].ID.String()], "a document never locked carries none")
}
