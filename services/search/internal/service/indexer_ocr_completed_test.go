// dms.version.ocr_completed.v1 claim check.
//
// A 276-page PDF (402,540 characters) never got past OCR: the event carried
// the text three times, NATS refused the ~1.2 MB payload (max_payload 1 MiB)
// and nothing downstream — this indexer included — ever saw it. The
// intelligence worker now inlines the text once, as `content`, only for
// small documents; larger ones publish `text_in_store: true` and the
// indexer reads ocr_results for the version under the event's tenant.
package service

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

const (
	ocrTestVersion = "22222222-2222-2222-2222-222222222222"
	seededContent  = "revenue grew twelve percent quarter over quarter"
)

type ocrRead struct{ tenantID, versionID string }

// fakeOCRText stands in for the repository's tenant-scoped ocr_results read.
type fakeOCRText struct {
	mu    sync.Mutex
	text  string
	err   error
	reads []ocrRead
}

func (f *fakeOCRText) OCRText(_ context.Context, tenantID, versionID string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads = append(f.reads, ocrRead{tenantID, versionID})
	return f.text, f.err
}

func newOCRIndexer(t *testing.T, store *fakeOCRText) (*Indexer, *stubOS) {
	t.Helper()
	ix, stub := newStubIndexer(t)
	ix.ocrText = store
	seedFullDoc(t, ix, "doc-1")
	return ix, stub
}

func TestOCRCompleted_InlineContentIndexedWithoutStoreRead(t *testing.T) {
	store := &fakeOCRText{text: "must not be read"}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    ocrTestVersion,
		"content":       "the inline ocr text",
		"text_in_store": false,
	}))

	require.Equal(t, ackDone, out)
	require.Empty(t, store.reads, "inline text must not trigger a store read")
	src := stub.source("doc-1")
	require.Equal(t, "the inline ocr text", src["content"])
	require.Equal(t, "the inline ocr text", src["content_snippet"])
}

func TestOCRCompleted_TextInStoreReadsOCRResultsForTheEventTenant(t *testing.T) {
	big := strings.Repeat("chapter one it was a dark and stormy night ", 10_000) // ~430k chars
	store := &fakeOCRText{text: big}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    ocrTestVersion,
		"text_in_store": true,
		"text_length":   len(big),
	}))

	require.Equal(t, ackDone, out)
	require.Equal(t, []ocrRead{{testTenant, ocrTestVersion}}, store.reads,
		"the read must be scoped to the envelope's tenant and the event's version")
	src := stub.source("doc-1")
	require.Equal(t, big, src["content"])
	require.Equal(t, big[:500], src["content_snippet"])
	// A partial update: the ACL projection survives.
	require.ElementsMatch(t, []any{"user-allowed", "group-fin"}, src["readable_by"])
}

func TestOCRCompleted_LegacyEventWithAliasesUsesContent(t *testing.T) {
	store := &fakeOCRText{}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id": "doc-1",
		"version_id":  ocrTestVersion,
		"content":     "legacy text",
		"full_text":   "legacy text",
		"text":        "legacy text",
	}))

	require.Equal(t, ackDone, out)
	require.Empty(t, store.reads)
	require.Equal(t, "legacy text", stub.source("doc-1")["content"])
}

func TestOCRCompleted_TransientStoreErrorIsRedeliveredLater(t *testing.T) {
	store := &fakeOCRText{err: errors.New("connection refused")}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    ocrTestVersion,
		"text_in_store": true,
	}))

	// A delayed redelivery (NakWithDelay), so a DB blip does not burn all
	// MaxDeliver attempts in milliseconds.
	require.Equal(t, ackRetryLater, out)
	require.Equal(t, seededContent, stub.source("doc-1")["content"])
}

func TestOCRCompleted_MalformedReferenceIsTerminated(t *testing.T) {
	store := &fakeOCRText{err: vdmserr.Validation("version_id", "not a uuid")}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    "not-a-uuid",
		"text_in_store": true,
	}))

	require.Equal(t, ackTerm, out, "redelivering a malformed reference cannot succeed")
	require.Equal(t, seededContent, stub.source("doc-1")["content"])
}

func TestOCRCompleted_EmptyStoreReadDoesNotWipeContent(t *testing.T) {
	store := &fakeOCRText{text: ""}
	ix, stub := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    ocrTestVersion,
		"text_in_store": true,
	}))

	require.Equal(t, ackDone, out)
	require.Len(t, store.reads, 1)
	require.Equal(t, seededContent, stub.source("doc-1")["content"])
}

func TestOCRCompleted_TextInStoreWithoutVersionIsTermed(t *testing.T) {
	store := &fakeOCRText{text: "x"}
	ix, _ := newOCRIndexer(t, store)

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"text_in_store": true,
	}))

	require.Equal(t, ackTerm, out)
	require.Empty(t, store.reads)
}

func TestOCRCompleted_NoStoreReaderNaks(t *testing.T) {
	ix, stub := newStubIndexer(t)
	seedFullDoc(t, ix, "doc-1")
	require.Nil(t, ix.ocrText, "a Service without a repository wires no reader")

	out := ix.ocrCompleted(event(t, testTenant, map[string]any{
		"document_id":   "doc-1",
		"version_id":    ocrTestVersion,
		"text_in_store": true,
	}))

	require.Equal(t, ackNak, out)
	require.Equal(t, seededContent, stub.source("doc-1")["content"])
}

// ---- dms.document.reindexed.v1 claim check (DEF-18) ------------------------

func reindexedEvent(t *testing.T, extra map[string]any) map[string]any {
	t.Helper()
	data := map[string]any{
		"document_id":     "doc-2",
		"workspace_id":    "ws-1",
		"title":           "Midnight (novel).pdf",
		"lifecycle_state": "active",
		"readable_by":     []any{"user-allowed"},
	}
	for k, v := range extra {
		data[k] = v
	}
	return data
}

func TestDocReindexed_ContentInStoreIsReadFromOCRResults(t *testing.T) {
	big := strings.Repeat("مرحبا بالعالم ", 60_000) // 840k chars: ~1.5 MB as UTF-8
	store := &fakeOCRText{text: big}
	ix, stub := newStubIndexer(t)
	ix.ocrText = store

	out := ix.docCreated(event(t, testTenant, reindexedEvent(t, map[string]any{
		"version_id":       ocrTestVersion,
		"content_in_store": true,
	})))

	require.Equal(t, ackDone, out)
	require.Equal(t, []ocrRead{{testTenant, ocrTestVersion}}, store.reads)
	src := stub.source("doc-2")
	require.Equal(t, big, src["content"])
	require.Equal(t, contentSnippet(big), src["content_snippet"])
	require.Equal(t, "Midnight (novel).pdf", src["title"])
	require.ElementsMatch(t, []any{"user-allowed"}, src["readable_by"])
}

func TestDocReindexed_EmptyStoreMeansNoContent(t *testing.T) {
	store := &fakeOCRText{text: ""}
	ix, stub := newStubIndexer(t)
	ix.ocrText = store

	out := ix.docCreated(event(t, testTenant, reindexedEvent(t, map[string]any{
		"version_id":       ocrTestVersion,
		"content_in_store": true,
	})))

	require.Equal(t, ackDone, out, "a full replace from source of truth: no OCR rows, no content")
	require.Len(t, store.reads, 1)
	src := stub.source("doc-2")
	require.Equal(t, "Midnight (novel).pdf", src["title"], "the projection is still indexed")
	require.Nil(t, src["content"], "empty content is omitted from the index doc, as before")
}

func TestDocReindexed_InlineContentAndCreatedEventsSkipTheStore(t *testing.T) {
	store := &fakeOCRText{text: "must not be read"}
	ix, stub := newStubIndexer(t)
	ix.ocrText = store

	// A reindexed.v1 from before the claim check.
	require.Equal(t, ackDone, ix.docCreated(event(t, testTenant, reindexedEvent(t, map[string]any{
		"content": "legacy inline content",
	}))))
	require.Equal(t, "legacy inline content", stub.source("doc-2")["content"])

	// A created.v1 (no OCR text yet, no reference).
	require.Equal(t, ackDone, ix.docCreated(event(t, testTenant, map[string]any{
		"document_id": "doc-3", "title": "fresh upload",
	})))
	require.Empty(t, store.reads)
}

func TestDocReindexed_StoreErrorsAreRetriedLaterOrTerminated(t *testing.T) {
	cases := []struct {
		name  string
		err   error
		data  map[string]any
		want  ackOutcome
		reads int
	}{
		{"transient", errors.New("connection refused"),
			map[string]any{"version_id": ocrTestVersion, "content_in_store": true}, ackRetryLater, 1},
		{"malformed", vdmserr.Validation("version_id", "not a uuid"),
			map[string]any{"version_id": "nope", "content_in_store": true}, ackTerm, 1},
		{"no version", nil,
			map[string]any{"content_in_store": true}, ackTerm, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeOCRText{err: tc.err}
			ix, stub := newStubIndexer(t)
			ix.ocrText = store
			out := ix.docCreated(event(t, testTenant, reindexedEvent(t, tc.data)))
			require.Equal(t, tc.want, out)
			require.Len(t, store.reads, tc.reads)
			require.Nil(t, stub.source("doc-2"), "nothing is indexed without the content")
		})
	}
}
