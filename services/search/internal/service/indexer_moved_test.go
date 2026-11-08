// A moved document kept its old folder_id, and with it the old folder's readers,
// because nothing consumed dms.document.moved.v1. A copy reaches the index as
// dms.document.reindexed.v1, so it has no subject of its own here.
package service

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/search/internal/model"
)

func movedTo(folder string, extra map[string]any) map[string]any {
	payload := map[string]any{
		"document_id":       "doc-1",
		"from_folder_id":    "f-1",
		"to_folder_id":      folder,
		"from_workspace_id": "ws-1",
		"to_workspace_id":   "ws-2",
		"moved_by":          "user-mover",
	}
	for k, v := range extra {
		payload[k] = v
	}
	return payload
}

// inPlace wires a documents table with doc-1 in folder, in workspace ws-2.
func inPlace(ix *Indexer, folder string) *fakeDocState {
	f := inPostgres(ix, "active", "doc-1")
	f.docs["doc-1"].FolderID, f.docs["doc-1"].WorkspaceID = folder, "ws-2"
	return f
}

func TestDocMoved_WritesTheNewPlaceAndItsReaders(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	inPlace(ix, "f-2")

	deliver(t, ix, "dms.document.moved.v1", event(t, testTenant, movedTo("f-2", map[string]any{
		"readable_by":        []any{"user-new", "group-new"},
		"readable_by_users":  []any{"user-new"},
		"readable_by_groups": []any{"group-new"},
	})))

	src := stub.source("doc-1")
	require.Equal(t, "f-2", src["folder_id"])
	require.Equal(t, "ws-2", src["workspace_id"])
	// All three, or a reader of the old folder keeps matching (Epic 9 #2).
	require.ElementsMatch(t, []any{"user-new", "group-new"}, src["readable_by"])
	require.ElementsMatch(t, []any{"user-new"}, src["readable_by_users"])
	require.ElementsMatch(t, []any{"group-new"}, src["readable_by_groups"])
}

// A partial update: a move must not cost the document what only the index holds.
func TestDocMoved_LeavesTheRestOfTheDocumentAlone(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	inPlace(ix, "f-2")
	ix.onDocUpdated(event(t, testTenant, map[string]any{
		"document_id": "doc-1",
		"changed":     map[string]any{"custom_metadata": map[string]any{"po": "4711"}},
	}))

	deliver(t, ix, "dms.document.moved.v1", event(t, testTenant, movedTo("f-2", map[string]any{
		"readable_by": []any{"user-new"},
	})))

	src := stub.source("doc-1")
	require.Equal(t, "revenue grew twelve percent quarter over quarter", src["content"])
	require.Equal(t, "Q3 financial report", src["title"])
	require.Equal(t, map[string]any{"po": "4711"}, src["custom_metadata"])
}

// Moved somewhere nobody can read: leaving the old list would keep the document
// open to everyone who could read the folder it left.
func TestDocMoved_ToAFolderNobodyCanRead_EmptiesTheReaders(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	inPlace(ix, "f-2")

	deliver(t, ix, "dms.document.moved.v1", event(t, testTenant, movedTo("f-2", map[string]any{
		"readable_by":        []any{},
		"readable_by_users":  []any{},
		"readable_by_groups": []any{},
	})))

	src := stub.source("doc-1")
	require.Empty(t, src["readable_by"])
	require.Empty(t, src["readable_by_users"])
	require.Empty(t, src["readable_by_groups"])
}

// What a first start replays was published without readers. The folder can be
// repaired; the ACL stays as it was, for the whole-tenant pass.
func TestDocMoved_AnEventFromBeforeTheReaders_KeepsTheACL(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	inPlace(ix, "f-2")

	deliver(t, ix, "dms.document.moved.v1", event(t, testTenant, movedTo("f-2", nil)))

	src := stub.source("doc-1")
	require.Equal(t, "f-2", src["folder_id"])
	require.ElementsMatch(t, []any{"user-allowed", "group-fin"}, src["readable_by"])
}

// Moved twice and redelivered: the older event must not put back the older
// folder's readers. The newer event carries the right ones.
func TestDocMoved_SinceMovedAgain_WritesNothing(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	inPlace(ix, "f-3")

	msg := event(t, testTenant, movedTo("f-2", map[string]any{"readable_by": []any{"user-stale"}}))
	require.Equal(t, ackDone, ix.docMoved(msg))

	src := stub.source("doc-1")
	require.Equal(t, "f-1", src["folder_id"])
	require.ElementsMatch(t, []any{"user-allowed", "group-fin"}, src["readable_by"])
}

func TestDocMoved_BeforeTheDocumentIsIndexed_RetriesLater(t *testing.T) {
	ix, _ := newStubIndexer(t)
	inPlace(ix, "f-2")
	require.Equal(t, ackRetryLater, ix.docMoved(event(t, testTenant, movedTo("f-2", nil))))
}

func TestDocMoved_OfADocumentWithNoLiveRow_IsAcked(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	ix.docState = &fakeDocState{docs: map[string]*model.DocumentState{}}

	require.Equal(t, ackDone, ix.docMoved(event(t, testTenant, movedTo("f-2", nil))))
	require.Equal(t, "f-1", stub.source("doc-1")["folder_id"])
}

func TestDocMoved_WithoutADocumentOrATarget_IsTerminated(t *testing.T) {
	ix, _ := newStubIndexer(t)
	require.Equal(t, ackTerm, ix.docMoved(event(t, testTenant, map[string]any{"to_folder_id": "f-2"})))
	require.Equal(t, ackTerm, ix.docMoved(event(t, testTenant, map[string]any{"document_id": "doc-1"})))
}
