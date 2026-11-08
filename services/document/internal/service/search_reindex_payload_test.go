package service

// DEF-18: dms.document.reindexed.v1 shipped up to 1,000,000 characters of
// OCR text through the outbox. Over the NATS max_payload (1 MiB) for large or
// non-Latin documents, the row was dead-lettered and the reindex silently
// skipped them. The payload now references the text (content_in_store +
// version_id); the search indexer reads ocr_results itself (ADR 0124).

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func reindexFixture(withVersion bool) reindexDoc {
	folder := uuid.New()
	creator := uuid.New()
	updated := time.Date(2026, 11, 4, 20, 7, 0, 0, time.UTC)
	d := reindexDoc{
		id: uuid.New(), workspaceID: uuid.New(), folderID: &folder,
		title: "Midnight (novel).pdf", description: "276 pages",
		tags: []string{"fiction"}, documentClass: "book", lifecycleState: "active",
		regionPin: "us-east-1", mimeType: "application/pdf", sizeBytes: 1_500_000,
		createdBy: &creator, createdByName: "Owner",
		createdAt: updated.Add(-time.Hour), updatedAt: &updated,
	}
	if withVersion {
		v := uuid.New()
		d.currentVersionID = &v
	}
	return d
}

func TestReindexPayload_ReferencesTheOCRTextInsteadOfShippingIt(t *testing.T) {
	d := reindexFixture(true)
	p := reindexPayload(d, 3, reindexReaders{
		all: []string{"u1", "g1"}, users: []string{"u1"}, groups: []string{"g1"},
	})

	require.NotContains(t, p, "content")
	require.NotContains(t, p, "content_snippet")
	require.Equal(t, true, p["content_in_store"])
	require.Equal(t, d.currentVersionID.String(), p["version_id"])

	// The rest of the full projection is unchanged.
	require.Equal(t, d.id.String(), p["document_id"])
	require.Equal(t, "Midnight (novel).pdf", p["title"])
	require.Equal(t, 3, p["version_count"])
	require.Equal(t, []string{"u1", "g1"}, p["readable_by"])
	require.Equal(t, d.folderID.String(), p["folder_id"])
	require.Equal(t, "2026-11-04T20:07:00Z", p["updated_at"])

	raw, err := json.Marshal(p)
	require.NoError(t, err)
	require.Less(t, len(raw), 4096, "the event no longer grows with the document")
}

func TestReindexPayload_NoVersionNoReference(t *testing.T) {
	p := reindexPayload(reindexFixture(false), 0, reindexReaders{})
	require.NotContains(t, p, "content")
	require.NotContains(t, p, "content_in_store")
	require.NotContains(t, p, "version_id")
}
