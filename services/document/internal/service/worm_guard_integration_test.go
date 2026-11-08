//go:build integration

// A WORM lock stops every path that would overwrite or destroy the document
// before its retention date, with the one refusal the wire maps to 423.
package service_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func setWORM(t *testing.T, h *harness, docID uuid.UUID, until time.Time) {
	t.Helper()
	_, err := h.pool.Exec(h.ctx,
		`UPDATE documents SET worm_retain_until = $3 WHERE tenant_id = $1 AND id = $2`,
		h.tenant, docID, until)
	require.NoError(t, err)
}

func versionCount(t *testing.T, h *harness, docID uuid.UUID) int {
	t.Helper()
	return countRows(t, h,
		`SELECT count(*) FROM document_versions WHERE tenant_id = $1 AND document_id = $2`, h.tenant, docID)
}

func TestWORM_BlocksDeleteVersionRestoreAndDispose(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Ledger")
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, "Locked")
	v1 := mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))
	mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))
	setWORM(t, h, doc.ID, time.Now().Add(24*time.Hour))

	require.ErrorIs(t, h.svc.DeleteDocument(h.ctx, doc.ID), vdmserr.ErrWORMLocked)

	_, err := h.svc.CreateVersion(h.ctx, &service.CreateVersionInput{
		DocumentID: doc.ID, ContentBlobID: seedUploadedBlob(t, h, h.user, "us-east-1").ID,
	})
	require.ErrorIs(t, err, vdmserr.ErrWORMLocked)

	_, err = h.svc.RestoreVersion(h.ctx, doc.ID, v1.ID, "")
	require.ErrorIs(t, err, vdmserr.ErrWORMLocked)

	_, err = h.pool.Exec(h.ctx,
		`UPDATE documents SET lifecycle_state = 'archived' WHERE tenant_id = $1 AND id = $2`, h.tenant, doc.ID)
	require.NoError(t, err)
	_, err = h.svc.UpdateLifecycle(h.ctx, &service.UpdateLifecycleInput{
		DocumentID: doc.ID, Action: model.ActionDispose, Reason: "out of retention",
	})
	require.ErrorIs(t, err, vdmserr.ErrWORMLocked)

	require.Equal(t, 2, versionCount(t, h, doc.ID), "no version appeared")
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM documents WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`, h.tenant, doc.ID))
}

// The lock endpoint accepts a document already in the trash. Purging it would
// drop the row that records the retention while the object lock holds the bytes.
func TestWORM_BlocksPurge(t *testing.T) {
	h := newHarness(t, true)
	newRecordingS3(t).install(t, h.svc)
	blob := seedUploadedBlob(t, h, h.user, "us-east-1")
	doc := seedTrashedDoc(t, h, "Trashed then locked", blob)
	setWORM(t, h, doc, time.Now().Add(24*time.Hour))

	require.ErrorIs(t, h.svc.PurgeDocument(h.ctx, doc), vdmserr.ErrWORMLocked)
	require.Equal(t, 1, countRows(t, h, `SELECT count(*) FROM documents WHERE tenant_id = $1 AND id = $2`, h.tenant, doc))

	res, err := h.svc.EmptyTrash(h.ctx)
	require.NoError(t, err)
	require.Zero(t, res.PurgedDocuments)
	require.Len(t, res.Skipped, 1, "Empty Trash reports the locked document and carries on")
}

func TestWORM_ExpiredLockNoLongerBlocks(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Ledger")
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, "Elapsed")
	mustLinkVersion(t, h, h.svc, doc.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))
	setWORM(t, h, doc.ID, time.Now().Add(-time.Hour))

	require.NoError(t, h.svc.DeleteDocument(h.ctx, doc.ID))
}
