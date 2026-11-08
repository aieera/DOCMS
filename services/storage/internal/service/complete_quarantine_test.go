//go:build integration
// +build integration

// A disguised executable is refused and quarantined, and CompleteUpload says
// so. It used to commit the quarantine and then answer success with no blob,
// so the proxy sent 200 with an empty content_blob_id and the browser's only
// clue was "storage did not return a content_blob_id". No test drove the
// quarantine branch at all.
package service

import (
	"bytes"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/storage/internal/model"
)

// peBytes starts like a Windows executable: filetype detects it from "MZ".
func peBytes() []byte {
	return append([]byte("MZ"), bytes.Repeat([]byte{0x90}, 600)...)
}

func newQuarantineHarness(t *testing.T) *completeHarness {
	t.Helper()
	h := newCompleteHarness(t)
	require.NoError(t, h.s3.CreateBucket(h.ctx, "dms-quarantine", "us-east-1"))
	return h
}

func initiateAndPut(t *testing.T, h *completeHarness, filename, mime string, payload []byte) uuid.UUID {
	t.Helper()
	res, err := h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
		TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
		Filename: filename, MimeType: mime, SizeBytes: int64(len(payload)),
	})
	require.NoError(t, err)
	putObject(t, h, res.StorageBucket, res.StorageKey, payload)
	return res.UploadID
}

func TestComplete_DisguisedExecutableIsRefusedWithItsReason(t *testing.T) {
	h := newQuarantineHarness(t)
	id := initiateAndPut(t, h, "invoice.pdf", "application/pdf", peBytes())

	res, err := h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: id})
	require.ErrorIs(t, err, vdmserr.ErrUploadExecutable)
	require.Nil(t, res, "a refused upload has no result to link")

	// The refusal is committed: quarantined, recorded, no blob, nothing left
	// in the hot bucket that a later session could reach.
	blobs, scans, status, _ := h.counts(t, h.svc, id)
	require.Equal(t, 0, blobs)
	require.Equal(t, 1, scans)
	require.Equal(t, string(model.UploadQuarantine), status)
	var result, signature string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT result, signature FROM scan_results WHERE tenant_id = $1 AND upload_id = $2`,
		h.tenant, id).Scan(&result, &signature))
	require.Equal(t, string(model.ScanInfected), result)
	require.Contains(t, signature, "BlockedMIME:")
}

// A client that retries the same complete hears the same reason, rather than a
// bare "upload quarantined" 409 the browser reads as someone else's edit.
func TestComplete_RetryOfQuarantinedUploadRepeatsTheReason(t *testing.T) {
	h := newQuarantineHarness(t)
	id := initiateAndPut(t, h, "invoice.pdf", "application/pdf", peBytes())
	_, err := h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: id})
	require.ErrorIs(t, err, vdmserr.ErrUploadExecutable)

	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: id})
	require.ErrorIs(t, err, vdmserr.ErrUploadExecutable)
}

// Malware the scanner flagged, as opposed to a program by type, says so.
func TestComplete_RetryOfInfectedUploadSaysInfected(t *testing.T) {
	h := newQuarantineHarness(t)
	id := initiateAndPut(t, h, "clean-looking.txt", "text/plain", []byte("placeholder payload"))
	_, err := h.pool.Exec(h.ctx, `UPDATE upload_sessions SET status = 'quarantined' WHERE tenant_id = $1 AND id = $2`, h.tenant, id)
	require.NoError(t, err)
	_, err = h.pool.Exec(h.ctx, `
		INSERT INTO scan_results (tenant_id, id, upload_id, result, signature, scanned_at)
		VALUES ($1, gen_random_uuid(), $2, 'infected', 'Win.Test.EICAR_HDB-1', now())`, h.tenant, id)
	require.NoError(t, err)

	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: id})
	require.ErrorIs(t, err, vdmserr.ErrUploadInfected)
}

// The refusals before the bytes stay where they were.
func TestInitiate_NameTricksAndEmptyFilesStayRefused(t *testing.T) {
	h := newCompleteHarness(t)
	for _, tc := range []struct {
		name, filename, mime string
		size                 int64
		field                string
	}{
		{"right-to-left override hides .exe", "invoice‮fdp.exe", "application/pdf", 10, "filename"},
		{"double extension ending in .exe", "report.pdf.exe", "application/pdf", 10, "filename"},
		{"upper-case extension", "SETUP.EXE", "application/octet-stream", 10, "filename"},
		{"executable mime under a harmless name", "notes.txt", "application/x-msdownload", 10, "mime_type"},
		{"empty file", "empty.txt", "text/plain", 0, "size_bytes"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
				TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
				Filename: tc.filename, MimeType: tc.mime, SizeBytes: tc.size,
			})
			require.Equal(t, vdmserr.KindValidation, vdmserr.KindOf(err), "got %v", err)
			var e *vdmserr.Error
			require.ErrorAs(t, err, &e)
			require.Equal(t, tc.field, e.Field)
		})
	}
}
