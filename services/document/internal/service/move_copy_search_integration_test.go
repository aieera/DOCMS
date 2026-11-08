//go:build integration
// +build integration

// A move and a copy have to reach the search index. Nothing consumed either
// event, so a moved document kept its old folder_id, and with it the old
// folder's readers, and a copy was never indexed at all. Both events name their
// documents by id, which is not enough for the indexer to work with.
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/service"
)

func grantFolder(t *testing.T, h *harness, folderID, userID uuid.UUID) {
	t.Helper()
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO folder_grants (tenant_id, folder_id, grantee_type, grantee_id)
		VALUES ($1, $2, 'user', $3)`, h.tenant, folderID, userID)
	require.NoError(t, err)
}

// The move puts the document under the target folder's ACL. Search matches on
// readable_by*, so the event has to say who that is now, in all three fields.
func TestMoveDocument_EventCarriesTheTargetFoldersReaders(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	from := mustCreateFolder(t, h, wsID, "From")
	to := mustCreateFolder(t, h, wsID, "To")
	oldReader, newReader := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	grantFolder(t, h, from.ID, oldReader)
	grantFolder(t, h, to.ID, newReader)
	doc := mustDocIn(t, h, h.svc, wsID, from.ID, "moved")

	_, err := h.svc.MoveDocument(h.ctx, &service.MoveDocumentInput{
		DocumentID: doc.ID, TargetFolderID: to.ID, UpdatedBy: h.user,
	})
	require.NoError(t, err)

	payload := outboxPayload(t, h, "dms.document.moved.v1", doc.ID)
	require.Equal(t, to.ID.String(), payload["to_folder_id"])
	for _, field := range []string{"readable_by", "readable_by_users"} {
		require.Contains(t, payload[field], newReader.String(), field)
		require.NotContains(t, payload[field], oldReader.String(), field)
	}
	require.Contains(t, payload, "readable_by_groups")
}

// Nobody can read the target: an absent field would leave the old readers in
// the index, so the event has to say so with an empty list.
func TestMoveDocument_EventSaysSoWhenNobodyCanReadTheTarget(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	from := mustCreateFolder(t, h, wsID, "From")
	to := mustCreateFolder(t, h, wsID, "To")
	grantFolder(t, h, from.ID, uuid.Must(uuid.NewV7()))
	doc := mustDocIn(t, h, h.svc, wsID, from.ID, "moved")

	_, err := h.svc.MoveDocument(h.ctx, &service.MoveDocumentInput{
		DocumentID: doc.ID, TargetFolderID: to.ID, UpdatedBy: h.user,
	})
	require.NoError(t, err)

	payload := outboxPayload(t, h, "dms.document.moved.v1", doc.ID)
	for _, field := range []string{"readable_by", "readable_by_users", "readable_by_groups"} {
		value, present := payload[field]
		require.True(t, present, field)
		require.Equal(t, []any{}, value, field)
	}
}

// A copy is a new document, so search needs all of it, in the same transaction.
func TestCopyDocument_ReachesSearchAsAFullProjection(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Copy")
	reader := uuid.Must(uuid.NewV7())
	grantFolder(t, h, f.ID, reader)
	src := mustDocIn(t, h, h.svc, wsID, f.ID, "original")
	mustLinkVersion(t, h, h.svc, src.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))

	cp, err := h.svc.CopyDocument(h.ctx, &service.CopyDocumentInput{
		DocumentID: src.ID, TargetFolderID: f.ID, CopiedBy: h.user,
	})
	require.NoError(t, err)
	require.NotNil(t, cp.CurrentVersionID)

	payload := outboxPayload(t, h, "dms.document.reindexed.v1", cp.ID)
	require.Equal(t, cp.ID.String(), payload["document_id"])
	require.Equal(t, "original", payload["title"])
	require.Equal(t, f.ID.String(), payload["folder_id"])
	require.Equal(t, wsID.String(), payload["workspace_id"])
	require.Equal(t, "draft", payload["lifecycle_state"])
	require.Equal(t, cp.CurrentVersionID.String(), payload["version_id"])
	require.Equal(t, true, payload["content_in_store"])
	require.Equal(t, cp.MimeType, payload["mime_type"])
	require.Contains(t, payload["readable_by"], reader.String())
	require.NotEmpty(t, payload["created_at"])
}
