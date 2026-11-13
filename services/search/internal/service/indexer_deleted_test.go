// Regression: deleted documents stayed in the index, so Reports counted them.
//
// created.v1 and deleted.v1 ride independent durable consumers. A document
// deleted right after it was created (delete-test.pdf, 88 ms apart) can have
// its delete handled first: the delete finds nothing and is acked, then the
// created event indexes the document, and nothing ever removes it. The same
// race resurrects a document deleted while a reindex pass is in flight. A full
// projection is therefore only written for a document Postgres still has.
package service

import (
	"context"
	"errors"
	"testing"

	"github.com/nats-io/nats.go"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/search/internal/model"
)

// everyDocLive is a documents table in which every document is live: the
// default for tests about something other than deletes.
type everyDocLive struct{}

func (everyDocLive) DocumentState(context.Context, string, string) (*model.DocumentState, error) {
	return &model.DocumentState{LifecycleState: "draft"}, nil
}

func createdEvent(docID string) map[string]any {
	return map[string]any{
		"document_id":       docID,
		"title":             "delete-test.pdf",
		"content":           "body",
		"lifecycle_state":   "draft",
		"readable_by":       []any{"user-allowed"},
		"readable_by_users": []any{"user-allowed"},
	}
}

func TestDeleteHandledBeforeCreate_LeavesNoGhost(t *testing.T) {
	ix, stub := newStubIndexer(t)
	inPostgres(ix, "draft") // the row is already deleted

	deliver(t, ix, "dms.document.deleted.v1", event(t, testTenant, map[string]any{
		"document_id": "doc-1", "deleted_by": "user-1", "soft_delete": true,
	}))
	deliver(t, ix, "dms.document.created.v1", event(t, testTenant, createdEvent("doc-1")))

	require.Nil(t, stub.source("doc-1"), "a document deleted in Postgres must not be indexed")
}

func TestReindexOfADeletedDocument_RemovesIt(t *testing.T) {
	ix, stub := newStubIndexer(t)
	deliver(t, ix, "dms.document.created.v1", event(t, testTenant, createdEvent("doc-1")))
	require.NotNil(t, stub.source("doc-1"))

	inPostgres(ix, "draft") // deleted since, and its delete was lost
	deliver(t, ix, "dms.document.reindexed.v1", event(t, testTenant, createdEvent("doc-1")))

	require.Nil(t, stub.source("doc-1"))
}

// The delete commits after the handler read a live row but before its write
// lands. The delete's own event may then be handled before that write, so the
// handler looks again once it has written.
func TestDeleteCommittingDuringTheWrite_LeavesNoGhost(t *testing.T) {
	ix, stub := newStubIndexer(t)
	f := inPostgres(ix, "draft", "doc-1")
	f.onRead = func(reads int) {
		if reads == 1 {
			delete(f.docs, "doc-1")
		}
	}

	require.Equal(t, ackDone, ix.docCreated(event(t, testTenant, createdEvent("doc-1"))))
	require.Nil(t, stub.source("doc-1"))
}

func TestCreatedEvent_OfALiveDocument_IsIndexed(t *testing.T) {
	ix, stub := newStubIndexer(t)
	inPostgres(ix, "draft", "doc-1")

	require.Equal(t, ackDone, ix.docCreated(event(t, testTenant, createdEvent("doc-1"))))
	require.Equal(t, "delete-test.pdf", stub.source("doc-1")["title"])
}

// Postgres unavailable: nothing is written on the event's word alone, and the
// event comes back later.
func TestCreatedEvent_WhenPostgresIsUnreadable_RetriesLater(t *testing.T) {
	ix, stub := newStubIndexer(t)
	f := inPostgres(ix, "draft", "doc-1")
	f.err = errors.New("connection refused")

	require.Equal(t, ackRetryLater, ix.docCreated(event(t, testTenant, createdEvent("doc-1"))))
	require.Nil(t, stub.source("doc-1"))
}

// fakeLiveDocs stands in for the documents table in the reconcile pass.
type fakeLiveDocs struct {
	live    map[string]bool
	hasRows bool
	err     error
	pages   [][]string
}

func (f *fakeLiveDocs) LiveDocumentIDs(_ context.Context, _ string, ids []string) (map[string]bool, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.pages = append(f.pages, append([]string(nil), ids...))
	out := map[string]bool{}
	for _, id := range ids {
		if f.live[id] {
			out[id] = true
		}
	}
	return out, nil
}

func (f *fakeLiveDocs) HasDocumentRows(context.Context, string) (bool, error) {
	return f.hasRows, f.err
}

func seedIndexed(t *testing.T, ix *Indexer, ids ...string) {
	t.Helper()
	for _, id := range ids {
		require.Equal(t, ackDone, ix.docCreated(event(t, testTenant, createdEvent(id))))
	}
}

func reconcileRequested(t *testing.T) *nats.Msg {
	t.Helper()
	return event(t, testTenant, map[string]any{"reason": "reindex"})
}

// A reindex pass rebuilds every live document and then asks search to drop
// what Postgres no longer has: deleted rows, and rows that are gone.
func TestReconcile_RemovesIndexDocsWithNoLiveRow(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedIndexed(t, ix, "doc-live", "doc-deleted", "doc-purged")
	ix.liveDocs = &fakeLiveDocs{hasRows: true, live: map[string]bool{"doc-live": true}}

	require.Equal(t, ackDone, ix.reconcile(reconcileRequested(t)))

	require.NotNil(t, stub.source("doc-live"))
	require.Nil(t, stub.source("doc-deleted"))
	require.Nil(t, stub.source("doc-purged"))
}

func TestReconcile_IsSubscribed(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedIndexed(t, ix, "doc-deleted")
	ix.liveDocs = &fakeLiveDocs{hasRows: true}

	deliver(t, ix, "dms.search.reconcile_requested.v1", reconcileRequested(t))
	require.Nil(t, stub.source("doc-deleted"))
}

// If the tenant's rows are invisible to search (a role or tenant-context
// fault), every document would look gone. Nothing is removed on that word.
func TestReconcile_WhenTheTenantShowsNoRowsAtAll_RemovesNothing(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedIndexed(t, ix, "doc-1", "doc-2")
	ix.liveDocs = &fakeLiveDocs{hasRows: false}

	require.Equal(t, ackTerm, ix.reconcile(reconcileRequested(t)))
	require.NotNil(t, stub.source("doc-1"))
	require.NotNil(t, stub.source("doc-2"))
}

func TestReconcile_WhenPostgresIsUnreadable_RetriesLater(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedIndexed(t, ix, "doc-1")
	ix.liveDocs = &fakeLiveDocs{err: errors.New("connection refused")}

	require.Equal(t, ackRetryLater, ix.reconcile(reconcileRequested(t)))
	require.NotNil(t, stub.source("doc-1"))
}

func TestReconcile_ChecksTheIndexPageByPage(t *testing.T) {
	ix, stub := newStubIndexer(t)
	defer func(n int) { reconcilePageSize = n }(reconcilePageSize)
	reconcilePageSize = 2
	seedIndexed(t, ix, "doc-a", "doc-b", "doc-c", "doc-d", "doc-e")
	f := &fakeLiveDocs{hasRows: true, live: map[string]bool{"doc-b": true, "doc-e": true}}
	ix.liveDocs = f

	require.Equal(t, ackDone, ix.reconcile(reconcileRequested(t)))

	require.Len(t, f.pages, 3)
	require.Equal(t, []string{"doc-b", "doc-e"}, stub.ids())
}
