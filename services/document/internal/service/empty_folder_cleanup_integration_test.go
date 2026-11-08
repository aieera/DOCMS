//go:build integration

// QA 2026-11-04 (seat Y I1): the admin "clean up empty folders" action
// soft-deleted every workspace's auto-created Root folder. CreateWorkspace
// makes an empty parentless "Root" for every new workspace, ListEmptyFolders
// matched it as an "empty leaf", and CleanupEmptyFolders (which re-queries
// after each pass) also swept a Root whose last empty child it had just
// removed. A workspace without its Root has no explorer landing folder and
// no upload target until someone restores the folder from Trash.
//
// These run against a real Postgres (testcontainers) so the SQL itself is
// proven, not just the Go around it:
//
//	go test -tags integration -run EmptyFolder ./services/document/internal/service/...
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

// emptyFolderFixture builds three workspaces through the real
// CreateWorkspace path (so each has its genuine auto-created Root):
//
//	A  Root                                  (a brand-new, still-empty workspace)
//	B  Root > Empty Child > Empty Grandchild (nested empties, aborted ingest)
//	   Root > Has Doc                        (one live document: not empty)
//	C  Root > Fresh Empty                    (one empty child)
type emptyFolderFixture struct {
	h                           *harness
	wsA, wsB, wsC               *model.Workspace
	rootA, rootB, rootC         *model.Folder
	emptyChild, emptyGrandchild *model.Folder
	hasDoc, freshEmpty          *model.Folder
}

func newEmptyFolderFixture(t *testing.T) *emptyFolderFixture {
	t.Helper()
	h := newHarness(t, true)
	f := &emptyFolderFixture{h: h}

	mkWS := func(name string) (*model.Workspace, *model.Folder) {
		ws, err := h.svc.CreateWorkspace(h.ctx, &service.CreateWorkspaceInput{Name: name})
		require.NoError(t, err)
		var rootID uuid.UUID
		require.NoError(t, h.pool.QueryRow(h.ctx, `
			SELECT id FROM folders
			 WHERE tenant_id = $1 AND workspace_id = $2 AND parent_folder_id IS NULL`,
			h.tenant, ws.ID).Scan(&rootID), "CreateWorkspace must have made exactly one parentless Root")
		root, err := h.svc.GetFolder(h.ctx, rootID)
		require.NoError(t, err)
		require.Equal(t, "Root", root.Name)
		require.Nil(t, root.ParentFolderID)
		require.Zero(t, root.Depth)
		return ws, root
	}
	mkChild := func(ws *model.Workspace, parent *model.Folder, name string) *model.Folder {
		c, err := h.svc.CreateFolder(h.ctx, &service.CreateFolderInput{
			WorkspaceID: ws.ID, ParentFolderID: &parent.ID, Name: name,
		})
		require.NoError(t, err)
		return c
	}

	f.wsA, f.rootA = mkWS("Alpha Workspace")
	f.wsB, f.rootB = mkWS("Bravo Workspace")
	f.wsC, f.rootC = mkWS("Charlie Workspace")

	f.emptyChild = mkChild(f.wsB, f.rootB, "Empty Child")
	f.emptyGrandchild = mkChild(f.wsB, f.emptyChild, "Empty Grandchild")
	f.hasDoc = mkChild(f.wsB, f.rootB, "Has Doc")
	_, err := h.svc.CreateDocument(h.ctx, &service.CreateDocumentInput{
		UpdatedBy: h.user, WorkspaceID: f.wsB.ID, FolderID: f.hasDoc.ID,
		Title: "keeps its folder", RegionPin: "us-east-1",
	})
	require.NoError(t, err)
	f.freshEmpty = mkChild(f.wsC, f.rootC, "Fresh Empty")
	return f
}

func folderIDs(fs []model.Folder) []uuid.UUID {
	out := make([]uuid.UUID, 0, len(fs))
	for _, f := range fs {
		out = append(out, f.ID)
	}
	return out
}

func (f *emptyFolderFixture) liveRoots(t *testing.T) int {
	t.Helper()
	return countRows(t, f.h, `
		SELECT count(*) FROM folders
		 WHERE tenant_id = $1 AND parent_folder_id IS NULL AND deleted_at IS NULL`, f.h.tenant)
}

func TestListEmptyFolders_NeverReturnsAWorkspaceRoot(t *testing.T) {
	f := newEmptyFolderFixture(t)
	h := f.h

	// Workspace A has nothing but its empty Root: the scan must find nothing.
	scoped, err := h.svc.ListEmptyFolders(h.ctx, f.wsA.ID, 0, 0)
	require.NoError(t, err)
	require.Empty(t, scoped, "an empty Root is the workspace's upload target, not an orphan")

	// Tenant-wide: only the genuine empty leaves, never a Root. Root B and
	// Root C are not leaves (they have children), Root A is a leaf but a root.
	all, err := h.svc.ListEmptyFolders(h.ctx, uuid.Nil, 0, 0)
	require.NoError(t, err)
	require.ElementsMatch(t,
		[]uuid.UUID{f.emptyGrandchild.ID, f.freshEmpty.ID}, folderIDs(all),
		"empty child folders are still found; Root A is not; Has Doc is not")
	for _, got := range all {
		require.NotNil(t, got.ParentFolderID, "%q is parentless: a root leaked into the scan", got.Name)
	}

	// The same guard holds when the age filter is on (the web passes 7 days;
	// nothing here is that old, so nothing at all comes back).
	aged, err := h.svc.ListEmptyFolders(h.ctx, uuid.Nil, 7, 0)
	require.NoError(t, err)
	require.Empty(t, aged)
}

func TestCleanupEmptyFolders_KeepsWorkspaceRoot(t *testing.T) {
	f := newEmptyFolderFixture(t)
	h := f.h
	require.Equal(t, 3, f.liveRoots(t))

	// A workspace whose only folder is its empty Root: nothing is deleted.
	res, err := h.svc.CleanupEmptyFolders(h.ctx, f.wsA.ID, 0, 0)
	require.NoError(t, err)
	require.Zero(t, res.Deleted)
	require.Empty(t, res.Folders)
	require.False(t, res.MoreRemaining)
	require.Equal(t, 3, f.liveRoots(t), "Root A must survive")

	// Tenant-wide: empty children (and the nested empty parent that only
	// becomes a leaf on the second pass) go; every Root stays, even Root C
	// which becomes an empty leaf once Fresh Empty is gone.
	res, err = h.svc.CleanupEmptyFolders(h.ctx, uuid.Nil, 0, 0)
	require.NoError(t, err)
	require.Equal(t, 3, res.Deleted, "Empty Grandchild, Empty Child, Fresh Empty")
	require.ElementsMatch(t,
		[]uuid.UUID{f.emptyGrandchild.ID, f.emptyChild.ID, f.freshEmpty.ID}, folderIDs(res.Folders))
	require.False(t, res.MoreRemaining)

	require.Equal(t, 3, f.liveRoots(t), "no workspace may lose its Root to the cleanup")
	for _, id := range []uuid.UUID{f.rootA.ID, f.rootB.ID, f.rootC.ID, f.hasDoc.ID} {
		require.Zero(t, countRows(t, h,
			`SELECT count(*) FROM folders WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NOT NULL`,
			h.tenant, id), "folder %s must stay live", id)
	}
	for _, id := range []uuid.UUID{f.emptyChild.ID, f.emptyGrandchild.ID, f.freshEmpty.ID} {
		require.Equal(t, 1, countRows(t, h,
			`SELECT count(*) FROM folders WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NOT NULL`,
			h.tenant, id), "empty folder %s must be in Trash", id)
	}

	// Idempotent: a second run finds nothing left to do.
	res, err = h.svc.CleanupEmptyFolders(h.ctx, uuid.Nil, 0, 0)
	require.NoError(t, err)
	require.Zero(t, res.Deleted)
	require.Equal(t, 3, f.liveRoots(t))
}
