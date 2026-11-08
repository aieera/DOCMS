// Regression: the lifecycle facet (Reports, the dashboard) said every
// document was a draft. Postgres knew better: a transition writes
// documents.lifecycle_state and emits an event, but the indexer listened to
// none of those events, so the index kept the state the document was created
// with. These run the handlers the indexer actually subscribes, on the
// payload each publisher really sends.
package service

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/nats-io/nats.go"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/search/internal/model"
)

// deliver hands msg to whichever handler the indexer subscribes to subject,
// so a transition subject that is not subscribed fails here, not in production.
func deliver(t *testing.T, ix *Indexer, subject string, msg *nats.Msg) {
	t.Helper()
	for _, s := range ix.subscriptions() {
		if s.subject == subject {
			s.handler(msg)
			return
		}
	}
	t.Fatalf("the indexer does not subscribe to %s", subject)
}

// fakeDocState stands in for the documents table. onRead, when set, runs after
// a read returns, which is where a transition can commit behind the handler.
type fakeDocState struct {
	mu     sync.Mutex
	docs   map[string]*model.DocumentState
	err    error
	reads  int
	onRead func(reads int)
}

func (f *fakeDocState) DocumentState(_ context.Context, _, documentID string) (*model.DocumentState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads++
	if f.onRead != nil {
		defer f.onRead(f.reads)
	}
	if f.err != nil {
		return nil, f.err
	}
	if d, ok := f.docs[documentID]; ok {
		cp := *d
		return &cp, nil
	}
	return nil, nil
}

// inPostgres wires a documents table to ix, with `state` on every doc listed.
func inPostgres(ix *Indexer, state string, docIDs ...string) *fakeDocState {
	f := &fakeDocState{docs: map[string]*model.DocumentState{}}
	for _, id := range docIDs {
		f.docs[id] = &model.DocumentState{LifecycleState: state}
	}
	ix.docState = f
	return f
}

func seedDraft(t *testing.T, ix *Indexer, docID string) {
	t.Helper()
	ix.onDocCreated(event(t, testTenant, map[string]any{
		"document_id":       docID,
		"title":             "Q3 financial report",
		"content":           "revenue grew twelve percent",
		"lifecycle_state":   "draft",
		"readable_by":       []any{"user-allowed"},
		"readable_by_users": []any{"user-allowed"},
	}))
}

// The document service's and the workflow's dms.document.state_changed.v1.
func TestStateChanged_MovesTheIndexedLifecycleState(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	f := inPostgres(ix, "draft", "doc-1")

	for _, to := range []string{"in_review", "active"} {
		f.docs["doc-1"].LifecycleState = to
		deliver(t, ix, "dms.document.state_changed.v1", event(t, testTenant, map[string]any{
			"document_id": "doc-1",
			"from_state":  "draft",
			"to_state":    to,
			"action":      "approve",
			"changed_by":  "00000000-0000-0000-0000-000000000001",
		}))
		require.Equal(t, to, stub.source("doc-1")["lifecycle_state"])
	}
}

// A transition is a partial update: it must not cost the document its text or
// its ACL, which would drop it from every search.
func TestStateChanged_LeavesTheRestOfTheDocumentAlone(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "active", "doc-1")

	deliver(t, ix, "dms.document.state_changed.v1", event(t, testTenant, map[string]any{
		"document_id": "doc-1",
		"to_state":    "active",
	}))

	src := stub.source("doc-1")
	require.Equal(t, "revenue grew twelve percent", src["content"])
	require.Equal(t, []any{"user-allowed"}, src["readable_by"])
	require.Equal(t, "Q3 financial report", src["title"])
}

// The transition and the created event ride independent durable consumers, so
// the transition can win the race. Acking it would leave the state stale for good.
func TestStateChanged_BeforeTheDocumentIsIndexed_RetriesLater(t *testing.T) {
	ix, stub := newStubIndexer(t)
	inPostgres(ix, "active", "doc-race")
	msg := event(t, testTenant, map[string]any{"document_id": "doc-race", "to_state": "active"})

	require.Equal(t, ackRetryLater, ix.lifecycleChanged(msg))

	seedDraft(t, ix, "doc-race")
	require.Equal(t, ackDone, ix.lifecycleChanged(msg))
	require.Equal(t, "active", stub.source("doc-race")["lifecycle_state"])
}

func TestStateChanged_WithoutADocument_IsTerminated(t *testing.T) {
	ix, _ := newStubIndexer(t)
	require.Equal(t, ackTerm, ix.lifecycleChanged(event(t, testTenant, map[string]any{"to_state": "active"})))
}

// The retention sweep moves documents without a state_changed event. Its
// payload is a CloudEvent of its own, which the outbox wraps in a second one
// (workflow/internal/activities/retention.go), so document_id sits one level down.
func TestRetentionArchived_ReadsTheDoubleWrappedPayload(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "archived", "doc-1")

	deliver(t, ix, "dms.retention.archived.v1", event(t, testTenant, map[string]any{
		"specversion": "1.0",
		"type":        "dms.retention.archived.v1",
		"source":      "/vaultdms/workflow/retention",
		"data": map[string]any{
			"tenant_id":   testTenant,
			"document_id": "doc-1",
			"new_state":   "archived",
		},
	}))

	require.Equal(t, "archived", stub.source("doc-1")["lifecycle_state"])
}

// Records disposition sets `disposed` directly, in the transaction that writes
// this event. final_state is the RECORD's disposition (destroyed, transferred),
// not the document's lifecycle.
func TestRecordDisposed_MarksTheDocumentDisposed(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "disposed", "doc-1")

	deliver(t, ix, "dms.record.disposed.v1", event(t, testTenant, map[string]any{
		"record_id":          "rec-1",
		"document_id":        "doc-1",
		"disposition_action": "destroy",
		"final_state":        "destroyed",
	}))

	require.Equal(t, "disposed", stub.source("doc-1")["lifecycle_state"])
}

// A document approved Monday and archived Tuesday: the two events ride separate
// durable consumers (DOC_EVENTS, COMPLIANCE_EVENTS) that both replay on a first
// start, so the older transition can land last. The event's own state then put
// the document back to active.
func TestLifecycle_AnOlderTransitionLandingLast_LeavesTheTrueState(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "archived", "doc-1")

	deliver(t, ix, "dms.retention.archived.v1", event(t, testTenant, map[string]any{
		"data": map[string]any{"document_id": "doc-1", "new_state": "archived"},
	}))
	deliver(t, ix, "dms.document.state_changed.v1", event(t, testTenant, map[string]any{
		"document_id": "doc-1", "from_state": "in_review", "to_state": "active",
	}))

	require.Equal(t, "archived", stub.source("doc-1")["lifecycle_state"])
}

// SetDocumentLifecycle commits every hop in one transaction, one event per hop,
// so every one of them must land on the final state, in any order.
func TestLifecycle_HopsOfOneTransition_AllWriteTheFinalState(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "active", "doc-1")

	for _, to := range []string{"active", "in_review"} { // the later hop first
		deliver(t, ix, "dms.document.state_changed.v1", event(t, testTenant, map[string]any{
			"document_id": "doc-1", "to_state": to,
		}))
		require.Equal(t, "active", stub.source("doc-1")["lifecycle_state"])
	}
}

// Two replicas: one reads, a transition commits, the other handles that one and
// writes it, and only then does the first write what it read. Reading again
// after the write is what brings the index back.
func TestLifecycle_ATransitionCommittedDuringTheWrite_IsNotOverwritten(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	f := inPostgres(ix, "in_review", "doc-1")
	f.onRead = func(reads int) {
		if reads == 1 {
			f.docs["doc-1"].LifecycleState = "active"
		}
	}

	msg := event(t, testTenant, map[string]any{"document_id": "doc-1", "to_state": "in_review"})
	require.Equal(t, ackDone, ix.lifecycleChanged(msg))
	require.Equal(t, "active", stub.source("doc-1")["lifecycle_state"])
}

// A reader that cannot answer is a reason to wait, never to fall back on the
// event: that is the state this fix stops trusting.
func TestLifecycle_WhenPostgresCannotBeRead_RetriesLaterAndWritesNothing(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	f := inPostgres(ix, "archived", "doc-1")
	f.err = errors.New("connection refused")

	msg := event(t, testTenant, map[string]any{"document_id": "doc-1", "to_state": "active"})
	require.Equal(t, ackRetryLater, ix.lifecycleChanged(msg))
	require.Equal(t, "draft", stub.source("doc-1")["lifecycle_state"])
}

// A replay brings transitions of documents deleted since. Nothing is left to
// repair, so it must not cost them four delayed redeliveries each.
func TestLifecycle_OfADocumentWithNoLiveRow_IsAcked(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedDraft(t, ix, "doc-1")
	inPostgres(ix, "archived")

	msg := event(t, testTenant, map[string]any{"document_id": "doc-1", "to_state": "active"})
	require.Equal(t, ackDone, ix.lifecycleChanged(msg))
	require.Equal(t, "draft", stub.source("doc-1")["lifecycle_state"])
}

func TestLifecycle_WithAMalformedDocumentID_IsTerminated(t *testing.T) {
	ix, _ := newStubIndexer(t)
	f := inPostgres(ix, "active")
	f.err = vdmserr.Validation("document_id", "not a uuid")

	msg := event(t, testTenant, map[string]any{"document_id": "nope", "to_state": "active"})
	require.Equal(t, ackTerm, ix.lifecycleChanged(msg))
}
