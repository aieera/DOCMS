//go:build integration
// +build integration

// Selective sync: a registered device's saved folder set (sync_device_folders)
// narrows the delta feed served to that device.
//
// The set was stored and shown on the admin page but never read, so every
// device mirrored the whole workspace. Semantics under test:
//
//   - empty set, or no device id on the call -> the whole workspace (unchanged)
//   - non-empty set -> each selected folder, its descendants, and the documents
//     filed in those subtrees (tombstones included)
//   - the selected folders' ancestors are sent as FOLDER rows only, so the
//     client can rebuild full paths without receiving the ancestors' documents
//   - the result carries a hash of the selection so a client can notice the
//     selection changed and re-pull from the start (rows already behind its
//     cursor would otherwise never arrive)
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func TestSyncDelta_SelectiveFolders(t *testing.T) {
	h := newHarness(t, true) // h.user is a tenant admin; reader filtering sees everything

	ws := uuid.Must(uuid.NewV7())
	_, err := h.pool.Exec(h.ctx, `INSERT INTO workspaces (tenant_id, id, name, region_pin, created_by)
		VALUES ($1, $2, 'ws', 'us-east-1', $3)`, h.tenant, ws, h.user)
	require.NoError(t, err)

	folder := func(name, path string, parent *uuid.UUID, depth int) uuid.UUID {
		id := uuid.Must(uuid.NewV7())
		_, err := h.pool.Exec(h.ctx, `
			INSERT INTO folders (tenant_id, id, workspace_id, parent_folder_id, name, path, depth, visibility, owner_id)
			VALUES ($1, $2, $3, $4, $5, $6::ltree, $7, 'shared', NULL)`,
			h.tenant, id, ws, parent, name, path, depth)
		require.NoError(t, err)
		return id
	}
	doc := func(folderID uuid.UUID, title string) uuid.UUID {
		id := uuid.Must(uuid.NewV7())
		_, err := h.pool.Exec(h.ctx, `
			INSERT INTO documents (tenant_id, id, workspace_id, folder_id, title, description,
			                       region_pin, sha256_hash, mime_type, total_size_bytes)
			VALUES ($1, $2, $3, $4, $5, '', 'us-east-1', $6, 'application/pdf', 10)`,
			h.tenant, id, ws, folderID, title, "deadbeef"+id.String())
		require.NoError(t, err)
		return id
	}
	gone := func(id uuid.UUID) uuid.UUID {
		_, err := h.pool.Exec(h.ctx, `UPDATE documents SET deleted_at = now() WHERE tenant_id = $1 AND id = $2`, h.tenant, id)
		require.NoError(t, err)
		return id
	}

	//  a            c        d
	//  └── a.b
	fA := folder("A", "a", nil, 0)
	fB := folder("B", "a.b", &fA, 1)
	fC := folder("C", "c", nil, 0)
	fD := folder("D", "d", nil, 0)

	docA := doc(fA, "in A")
	docB := doc(fB, "in B")
	docC := doc(fC, "in C")
	docD := doc(fD, "in D")
	goneB := gone(doc(fB, "deleted in B"))
	goneC := gone(doc(fC, "deleted in C"))

	everything := []uuid.UUID{fA, fB, fC, fD, docA, docB, docC, docD, goneB, goneC}

	dev, err := h.svc.RegisterSyncDevice(h.ctx, "laptop", "linux", &ws)
	require.NoError(t, err)

	idsOf := func(changes []model.SyncChange) []uuid.UUID {
		out := make([]uuid.UUID, 0, len(changes))
		for _, c := range changes {
			out = append(out, c.ID)
		}
		return out
	}
	pull := func(t *testing.T) *service.SyncDeltaResult {
		t.Helper()
		res, err := h.svc.SyncDelta(h.ctx, &ws, &dev.ID, "", 500)
		require.NoError(t, err)
		return res
	}
	selectFolders := func(t *testing.T, ids ...uuid.UUID) {
		t.Helper()
		require.NoError(t, h.svc.SetSyncDeviceFolders(h.ctx, dev.ID, ids))
	}

	t.Run("empty selection syncs the whole workspace", func(t *testing.T) {
		res := pull(t)
		require.ElementsMatch(t, everything, idsOf(res.Changes))
		require.Empty(t, res.SelectionHash, "no selection -> no hash, so older clients see no change")
	})

	t.Run("a nested folder brings its ancestor as a folder row only", func(t *testing.T) {
		selectFolders(t, fB)
		res := pull(t)
		// A is an ancestor: its folder row is present, its own document is not.
		require.ElementsMatch(t, []uuid.UUID{fA, fB, docB, goneB}, idsOf(res.Changes))
		for _, c := range res.Changes {
			if c.ID == fA {
				require.Equal(t, model.SyncKindFolder, c.Kind)
			}
		}
		require.NotEmpty(t, res.SelectionHash)
	})

	t.Run("a parent folder brings its descendants and their documents", func(t *testing.T) {
		selectFolders(t, fA)
		res := pull(t)
		require.ElementsMatch(t, []uuid.UUID{fA, fB, docA, docB, goneB}, idsOf(res.Changes))
	})

	t.Run("two separate subtrees", func(t *testing.T) {
		selectFolders(t, fB, fC)
		res := pull(t)
		require.ElementsMatch(t, []uuid.UUID{fA, fB, fC, docB, docC, goneB, goneC}, idsOf(res.Changes))
		require.NotContains(t, idsOf(res.Changes), fD)
	})

	t.Run("a call without a device id is not filtered", func(t *testing.T) {
		selectFolders(t, fB)
		res, err := h.svc.SyncDelta(h.ctx, &ws, nil, "", 500)
		require.NoError(t, err)
		require.ElementsMatch(t, everything, idsOf(res.Changes))
		require.Empty(t, res.SelectionHash)
	})

	t.Run("the selection hash tracks the set, not its order", func(t *testing.T) {
		selectFolders(t, fB, fC)
		h1 := pull(t).SelectionHash
		selectFolders(t, fC, fB)
		h2 := pull(t).SelectionHash
		selectFolders(t, fB)
		h3 := pull(t).SelectionHash
		require.NotEmpty(t, h1)
		require.Equal(t, h1, h2, "same set in a different order must hash the same")
		require.NotEqual(t, h1, h3, "a different set must hash differently")
	})

	t.Run("pagination walks exactly the selected set", func(t *testing.T) {
		selectFolders(t, fB, fC)
		var walked []uuid.UUID
		cursor := ""
		for i := 0; i < 30; i++ {
			page, err := h.svc.SyncDelta(h.ctx, &ws, &dev.ID, cursor, 1)
			require.NoError(t, err)
			walked = append(walked, idsOf(page.Changes)...)
			cursor = page.NextCursor
			if !page.HasMore {
				break
			}
		}
		require.ElementsMatch(t, []uuid.UUID{fA, fB, fC, docB, docC, goneB, goneC}, walked)
	})

	t.Run("clearing the selection returns the whole workspace again", func(t *testing.T) {
		selectFolders(t)
		res := pull(t)
		require.ElementsMatch(t, everything, idsOf(res.Changes))
		require.Empty(t, res.SelectionHash)
	})
}
