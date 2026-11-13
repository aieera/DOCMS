//go:build integration

// Deleted documents left in the index, against a real OpenSearch 2.12: the
// reconcile pass removes what Postgres no longer has, page by page through a
// real scroll, and a created event handled after its document's delete does
// not bring it back. Postgres is a fake here; the search repository's reads
// are plain SQL.
package service

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/search/internal/model"
)

func (h *wipeHarness) indexed(t *testing.T, docID string) bool {
	t.Helper()
	resp, err := http.Get(h.osURL + "/dms-documents-" + h.tenant + "/_doc/" + docID + "?routing=" + h.tenant)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Contains(t, []int{http.StatusOK, http.StatusNotFound}, resp.StatusCode)
	return resp.StatusCode == http.StatusOK
}

func TestReconcile_AgainstOpenSearch_RemovesWhatPostgresNoLongerHas(t *testing.T) {
	h := newWipeHarness(t)
	defer func(n int) { reconcilePageSize = n }(reconcilePageSize)
	reconcilePageSize = 2 // five documents: three scroll pages

	var ids []string
	for range 5 {
		id := uuid.Must(uuid.NewV7()).String()
		ids = append(ids, id)
		require.Equal(t, ackDone, h.ix.docCreated(event(t, h.tenant, createdEvent(id))))
	}
	h.refresh(t)
	live := map[string]bool{ids[1]: true, ids[3]: true}
	h.ix.liveDocs = &fakeLiveDocs{hasRows: true, live: live}

	require.Equal(t, ackDone, h.ix.reconcile(event(t, h.tenant, map[string]any{"reason": "reindex"})))
	h.refresh(t)

	for _, id := range ids {
		require.Equal(t, live[id], h.indexed(t, id), "document %s", id)
	}
	// A second pass finds nothing more to do.
	require.Equal(t, ackDone, h.ix.reconcile(event(t, h.tenant, map[string]any{"reason": "reindex"})))
	require.True(t, h.indexed(t, ids[1]))
}

func TestReconcile_AgainstOpenSearch_ATenantWithoutAnIndexIsDone(t *testing.T) {
	h := newWipeHarness(t)
	h.ix.liveDocs = &fakeLiveDocs{hasRows: true}
	require.Equal(t, ackDone, h.ix.reconcile(event(t, h.tenant, map[string]any{"reason": "reindex"})))
}

func TestDeleteBeforeCreate_AgainstOpenSearch_LeavesNoGhost(t *testing.T) {
	h := newWipeHarness(t)
	keep := uuid.Must(uuid.NewV7()).String()
	require.Equal(t, ackDone, h.ix.docCreated(event(t, h.tenant, createdEvent(keep)))) // the index exists

	gone := uuid.Must(uuid.NewV7()).String()
	h.ix.docState = &fakeDocState{docs: map[string]*model.DocumentState{keep: {LifecycleState: "draft"}}}
	deliver(t, h.ix, "dms.document.deleted.v1", event(t, h.tenant, map[string]any{"document_id": gone, "soft_delete": true}))
	deliver(t, h.ix, "dms.document.created.v1", event(t, h.tenant, createdEvent(gone)))
	h.refresh(t)

	require.False(t, h.indexed(t, gone))
	require.True(t, h.indexed(t, keep))
}
