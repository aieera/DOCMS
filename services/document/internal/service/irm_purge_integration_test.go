//go:build integration

// A protected export is a copy of the document, so a purge has to reach it. A
// purge revokes the document's containers and wipes their wrapped keys in its
// own transaction, then deletes the sealed objects; while the document is only
// in the trash the copy is refused but kept, so a restore brings it back.
package service_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

// exportedDoc is a document with one protected export for an email recipient.
type exportedDoc struct {
	id, container uuid.UUID
	folder        uuid.UUID
	token         string
	plaintext     []byte
	blob          seededBlob
}

func (r *irmRoundTrip) export(ctx context.Context, t *testing.T, h *harness, title string) exportedDoc {
	t.Helper()
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, title)
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, title)
	blob := seedUploadedBlob(t, h, h.user, "us-east-1")
	plaintext := []byte("%PDF-1.7 " + title)
	r.storeEncryptedBlob(ctx, t, h.pool, h.tenant, blob, plaintext)
	mustLinkVersion(t, h, h.svc, doc.ID, blob)
	res, err := r.irm.ExportProtected(ctx, service.IRMExportInput{
		DocumentID:     doc.ID,
		Recipients:     []service.IRMRecipientInput{{Type: model.IRMRecipientEmail, Ref: "partner@example.com"}},
		ExpiresAt:      time.Now().Add(24 * time.Hour),
		AllowedActions: []string{model.IRMActionView},
	})
	require.NoError(t, err)
	return exportedDoc{
		id: doc.ID, container: res.ContainerID, folder: f.ID,
		token: licenseFor(t, res, model.IRMRecipientEmail).Token, plaintext: plaintext, blob: blob,
	}
}

// requireOpen asserts what a recipient gets from both the check and the content
// path, which validate separately.
func (r *irmRoundTrip) requireOpen(t *testing.T, d exportedDoc, want model.LicenseDenyReason) {
	t.Helper()
	anon := context.Background()
	reason, _, err := r.irm.CheckLicense(anon, d.container, d.token, uuid.Nil, "", "")
	require.NoError(t, err)
	require.Equal(t, want, reason, "check")
	body, _, reason, err := r.irm.OpenContent(anon, d.container, d.token, uuid.Nil)
	require.NoError(t, err)
	require.Equal(t, want, reason, "content")
	if want == model.LicenseOK {
		require.Equal(t, d.plaintext, body)
	} else {
		require.Empty(t, body)
	}
}

func sealedObject(t *testing.T, h *harness, d exportedDoc) (bucket, key string) {
	t.Helper()
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT sealed_bucket, sealed_key FROM irm_containers WHERE tenant_id = $1 AND id = $2`,
		h.tenant, d.container).Scan(&bucket, &key))
	return bucket, key
}

// requireShredded asserts the sealed payload's key is gone for every recipient.
func requireShredded(t *testing.T, h *harness, d exportedDoc) {
	t.Helper()
	require.Zero(t, countRows(t, h,
		`SELECT count(*) FROM irm_licenses WHERE tenant_id = $1 AND container_id = $2 AND length(wrapped_dek) > 0`,
		h.tenant, d.container))
}

func TestIRMPurge_ExportPurgeOpenFails(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)

	d := rt.export(ctx, t, h, "Board minutes")
	rt.requireOpen(t, d, model.LicenseOK)

	require.NoError(t, h.svc.DeleteDocument(h.ctx, d.id))
	require.NoError(t, h.svc.PurgeDocument(h.ctx, d.id))

	rt.requireOpen(t, d, model.LicenseRevoked)

	bucket, key := sealedObject(t, h, d)
	_, err := rt.s3.GetObjectInfo(ctx, bucket, key)
	require.Error(t, err, "the sealed object is gone")
	requireShredded(t, h, d)
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND sealed_purged_at IS NOT NULL`, h.tenant, d.container))
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'revoked'`, h.tenant, d.container))
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.irm.revoked.v1' AND aggregate_id = $2`, h.tenant, d.container))
}

func TestIRMPurge_FolderPurgeReachesItsDocuments(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "In a folder")

	require.NoError(t, h.svc.DeleteFolder(h.ctx, d.folder))
	rt.requireOpen(t, d, model.LicenseDocumentUnavailable)

	_, err := h.svc.PurgeFolder(h.ctx, d.folder)
	require.NoError(t, err)
	rt.requireOpen(t, d, model.LicenseRevoked)
	requireShredded(t, h, d)
	bucket, key := sealedObject(t, h, d)
	_, err = rt.s3.GetObjectInfo(ctx, bucket, key)
	require.Error(t, err, "the sealed object is gone")
}

// The purge is final at commit even when the object store is not listening: the
// keys are gone, and the container stays queued until a sweep removes the object.
func TestIRMPurge_FailedObjectDeleteStaysQueued(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	d := rt.export(ctx, t, h, "Store is down")

	s3 := newRecordingS3(t)
	s3.install(t, h.svc)
	s3.failDeletes.Store(true)
	require.NoError(t, h.svc.DeleteDocument(h.ctx, d.id))
	require.NoError(t, h.svc.PurgeDocument(h.ctx, d.id), "a store outage does not undo a purge")

	rt.requireOpen(t, d, model.LicenseRevoked)
	requireShredded(t, h, d)
	queued := `SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND sealed_purged_at IS NULL`
	require.Equal(t, 1, countRows(t, h, queued, h.tenant, d.container))

	h.svc.SweepPurgedIRMObjects(context.Background())
	require.Equal(t, 1, countRows(t, h, queued, h.tenant, d.container), "still failing, still queued")

	s3.failDeletes.Store(false)
	h.svc.SweepPurgedIRMObjects(context.Background())
	require.Zero(t, countRows(t, h, queued, h.tenant, d.container))
	bucket, key := sealedObject(t, h, d)
	require.Contains(t, s3.deletedObjects(), bucket+"/"+key)

	deletes := len(s3.deletedObjects())
	h.svc.SweepPurgedIRMObjects(context.Background())
	require.Len(t, s3.deletedObjects(), deletes, "a removed object leaves the queue")
}

// Sealed objects share the source blob's bucket, so a locked blob's copy sits in
// the WORM bucket, where a delete hides the object but cannot remove its bytes.
// The wiped keys are what end it there.
func TestIRMPurge_SealedObjectInTheWORMBucketIsShredded(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	d := rt.export(ctx, t, h, "Lock expired")
	_, err := h.pool.Exec(h.ctx,
		`UPDATE irm_containers SET sealed_bucket = 'dms-us-east-1-worm' WHERE tenant_id = $1 AND id = $2`, h.tenant, d.container)
	require.NoError(t, err)
	newRecordingS3(t).install(t, h.svc)
	require.NoError(t, h.svc.DeleteDocument(h.ctx, d.id))
	setWORM(t, h, d.id, time.Now().Add(-time.Hour))

	require.NoError(t, h.svc.PurgeDocument(h.ctx, d.id))

	requireShredded(t, h, d)
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND sealed_purged_at IS NOT NULL`, h.tenant, d.container))
}

// A hold or a live WORM lock stops the purge, and with it the revoke: the copy
// stays intact, unopenable while the document is in the trash.
func TestIRMPurge_RefusedPurgeLeavesTheCopyAlone(t *testing.T) {
	for name, freeze := range map[string]func(t *testing.T, h *harness, doc uuid.UUID){
		"legal hold": func(t *testing.T, h *harness, doc uuid.UUID) {
			hold := uuid.Must(uuid.NewV7())
			_, err := h.pool.Exec(h.ctx, `
				INSERT INTO legal_holds (tenant_id, id, name, applied_by, is_active)
				VALUES ($1, $2, 'Matter 42', $3, true)`, h.tenant, hold, h.user)
			require.NoError(t, err)
			_, err = h.pool.Exec(h.ctx, `
				INSERT INTO legal_hold_documents (tenant_id, hold_id, document_id, previous_lifecycle_state)
				VALUES ($1, $2, $3, 'active')`, h.tenant, hold, doc)
			require.NoError(t, err)
		},
		"worm lock": func(t *testing.T, h *harness, doc uuid.UUID) {
			setWORM(t, h, doc, time.Now().Add(24*time.Hour))
		},
	} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, true)
			ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
			t.Cleanup(cancel)
			rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
			h.svc.SetS3Client(rt.s3)
			d := rt.export(ctx, t, h, "Frozen")
			require.NoError(t, h.svc.DeleteDocument(h.ctx, d.id))
			freeze(t, h, d.id)

			require.Error(t, h.svc.PurgeDocument(h.ctx, d.id))

			rt.requireOpen(t, d, model.LicenseDocumentUnavailable)
			require.Equal(t, 1, countRows(t, h,
				`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL AND sealed_purged_at IS NULL`,
				h.tenant, d.container))
			require.Zero(t, countRows(t, h,
				`SELECT count(*) FROM irm_licenses WHERE tenant_id = $1 AND container_id = $2 AND length(wrapped_dek) = 0`,
				h.tenant, d.container))
			bucket, key := sealedObject(t, h, d)
			_, err := rt.s3.GetObjectInfo(ctx, bucket, key)
			require.NoError(t, err, "the sealed object stays")
		})
	}
}

// A document purged before this fix left a live container and its object behind.
// The open is refused at once, and the sweep cleans up.
func TestIRMPurge_ContainerOfAnEarlierPurge(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "Long gone")
	_, err := h.pool.Exec(h.ctx,
		`UPDATE irm_containers SET document_id = $3 WHERE tenant_id = $1 AND id = $2`, h.tenant, d.container, uuid.New())
	require.NoError(t, err)

	rt.requireOpen(t, d, model.LicenseDocumentUnavailable)

	h.svc.SweepPurgedIRMObjects(context.Background())
	rt.requireOpen(t, d, model.LicenseRevoked)
	bucket, key := sealedObject(t, h, d)
	_, err = rt.s3.GetObjectInfo(ctx, bucket, key)
	require.Error(t, err, "the sealed object is gone")
}

// A live document's container is never in the sweep's queue.
func TestIRMPurge_SweepLeavesLiveDocumentsAlone(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	live, trashed := rt.export(ctx, t, h, "Live"), rt.export(ctx, t, h, "Trashed")
	require.NoError(t, h.svc.DeleteDocument(h.ctx, trashed.id))

	h.svc.SweepPurgedIRMObjects(context.Background())

	rt.requireOpen(t, live, model.LicenseOK)
	require.NoError(t, h.svc.RestoreDocument(h.ctx, trashed.id))
	rt.requireOpen(t, trashed, model.LicenseOK)
}

func TestIRMTrash_RefusesWithoutRevoking(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)

	d := rt.export(ctx, t, h, "Trashed by mistake")
	require.NoError(t, h.svc.DeleteDocument(h.ctx, d.id))

	rt.requireOpen(t, d, model.LicenseDocumentUnavailable)
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL`, h.tenant, d.container),
		"the trash is not a revoke")

	require.NoError(t, h.svc.RestoreDocument(h.ctx, d.id))
	rt.requireOpen(t, d, model.LicenseOK)
}
