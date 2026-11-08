//go:build integration

// What the Trash page's folder list offers. QA found a row called "Root" from a
// workspace called "hh" with no Restore button: DeleteWorkspace soft-deletes the
// workspace's lone folder in the same transaction, with no cohort and no
// deleter, and the listing took every soft-deleted folder for one somebody had
// trashed. There is no such thing as restoring a workspace, so the row led nowhere.
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func mustCreateWorkspace(t *testing.T, h *harness, name string) *model.Workspace {
	t.Helper()
	ws, err := h.svc.CreateWorkspace(h.ctx, &service.CreateWorkspaceInput{Name: name, RegionPin: "us-east-1"})
	require.NoError(t, err)
	return ws
}

func softDeletedFolders(t *testing.T, h *harness, workspaceID uuid.UUID) int {
	t.Helper()
	return countRows(t, h,
		`SELECT count(*) FROM folders WHERE tenant_id = $1 AND workspace_id = $2 AND deleted_at IS NOT NULL`,
		h.tenant, workspaceID)
}

func TestListTrashFolders_LeavesOutTheRootOfADeletedWorkspace(t *testing.T) {
	h := newHarness(t, true)
	ws := mustCreateWorkspace(t, h, "hh")
	require.NoError(t, h.svc.DeleteWorkspace(h.ctx, ws.ID))

	folders, err := h.svc.ListTrashFolders(h.ctx)
	require.NoError(t, err)
	require.Empty(t, folders)
	// It left the list, not the database: the row is the workspace delete's own.
	require.Equal(t, 1, softDeletedFolders(t, h, ws.ID))
}

// Empty Trash reads the same list, so it says nothing of a row nobody can see,
// and leaves it where it is.
func TestEmptyTrash_DoesNotReportTheRootOfADeletedWorkspace(t *testing.T) {
	h := newHarness(t, true)
	withDummyS3(t, h)
	ws := mustCreateWorkspace(t, h, "hh")
	require.NoError(t, h.svc.DeleteWorkspace(h.ctx, ws.ID))

	res, err := h.svc.EmptyTrash(h.ctx)
	require.NoError(t, err)
	require.Zero(t, res.PurgedFolders)
	require.Empty(t, res.Skipped)
	require.Equal(t, 1, softDeletedFolders(t, h, ws.ID))
}

func TestListTrashFolders_KeepsAFolderTrashedInALiveWorkspace(t *testing.T) {
	h := newHarness(t, true)
	ws := mustCreateWorkspace(t, h, "Legal")
	folder, err := h.svc.CreateFolder(h.ctx, &service.CreateFolderInput{WorkspaceID: ws.ID, Name: "Contracts"})
	require.NoError(t, err)
	require.NoError(t, h.svc.DeleteFolder(h.ctx, folder.ID))

	folders, err := h.svc.ListTrashFolders(h.ctx)
	require.NoError(t, err)
	require.Len(t, folders, 1)
	require.Equal(t, folder.ID, folders[0].ID)
	require.True(t, folders[0].Restorable())
}

// A folder someone trashed, in a workspace deleted afterwards (its files can
// still be purged). It stays listed, because Delete forever is a real action
// and the only way to its documents' bytes; Restore would put it back into a
// workspace nobody can open, so that one is not offered.
func TestListTrashFolders_ACohortInADeletedWorkspaceIsNotRestorable(t *testing.T) {
	h := newHarness(t, true)
	ws := mustCreateWorkspace(t, h, "Gone")
	folder, err := h.svc.CreateFolder(h.ctx, &service.CreateFolderInput{WorkspaceID: ws.ID, Name: "Contracts"})
	require.NoError(t, err)
	require.NoError(t, h.svc.DeleteFolder(h.ctx, folder.ID))
	require.NoError(t, h.svc.DeleteWorkspace(h.ctx, ws.ID))

	folders, err := h.svc.ListTrashFolders(h.ctx)
	require.NoError(t, err)
	require.Len(t, folders, 1)
	require.Equal(t, folder.ID, folders[0].ID)
	require.False(t, folders[0].Restorable())
}
