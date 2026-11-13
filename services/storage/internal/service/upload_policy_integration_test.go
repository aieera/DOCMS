//go:build integration
// +build integration

// The tenant upload policy, end to end over real Postgres and MinIO: what is
// refused, when, what is left behind, and that a tenant with no policy notices
// nothing.
package service

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	pkgstorage "github.com/aieera/sedoc/pkg/storage"
)

const docxMIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

// pngBytes starts with the PNG signature; nothing else about it matters here.
var pngBytes = append([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, bytes.Repeat([]byte{0}, 64)...)

type policy struct {
	mimes, exts []string
	maxSize     *int64
}

func setPolicy(t *testing.T, h *completeHarness, p policy) {
	t.Helper()
	mimes, err := json.Marshal(append([]string{}, p.mimes...))
	require.NoError(t, err)
	exts, err := json.Marshal(append([]string{}, p.exts...))
	require.NoError(t, err)
	_, err = h.pool.Exec(h.ctx, `
		INSERT INTO tenant_upload_policies (tenant_id, allowed_mime_types, allowed_extensions, max_file_size_bytes)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (tenant_id) DO UPDATE
		SET allowed_mime_types = $2, allowed_extensions = $3, max_file_size_bytes = $4
	`, h.tenant, mimes, exts, p.maxSize)
	require.NoError(t, err)
}

func limit(n int64) *int64 { return &n }

func requireValidationError(t *testing.T, err error, contains string) {
	t.Helper()
	require.Error(t, err)
	var ve *vdmserr.Error
	require.True(t, errors.As(err, &ve), "want a validation error the user can read, got %v", err)
	require.Equal(t, vdmserr.KindValidation, ve.Kind)
	require.Contains(t, ve.Message, contains)
}

func (h *completeHarness) initiate(t *testing.T, filename, mime string, size int) (*InitiateUploadResult, error) {
	t.Helper()
	return h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
		TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
		Filename: filename, MimeType: mime, SizeBytes: int64(size),
	})
}

// upload runs initiate, PUT and complete, and reports complete's error.
func (h *completeHarness) upload(t *testing.T, filename, mime string, data []byte) (*InitiateUploadResult, error) {
	t.Helper()
	res, err := h.initiate(t, filename, mime, len(data))
	require.NoError(t, err)
	putObject(t, h, res.StorageBucket, res.StorageKey, data)
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID})
	return res, err
}

func (h *completeHarness) requireRefused(t *testing.T, res *InitiateUploadResult) {
	t.Helper()
	var status string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT status FROM upload_sessions WHERE tenant_id=$1 AND id=$2`, h.tenant, res.UploadID).Scan(&status))
	require.Equal(t, "failed", status)
	_, err := h.s3.GetObjectInfo(h.ctx, res.StorageBucket, res.StorageKey)
	require.Error(t, err, "refused bytes must not stay in the bucket")
	var blobs int
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT count(*) FROM content_blobs WHERE tenant_id=$1`, h.tenant).Scan(&blobs))
	require.Zero(t, blobs)
}

func TestUploadPolicy_NoPolicyLeavesUploadsAlone(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	_, err := h.upload(t, "anything.bin", "application/octet-stream", bytes.Repeat([]byte("x"), 4096))
	require.NoError(t, err)

	// A row with empty lists and no limit, which Clear all saves, is the same.
	setPolicy(t, h, policy{})
	_, err = h.upload(t, "another.bin", "application/octet-stream", bytes.Repeat([]byte("y"), 4096))
	require.NoError(t, err)
}

func TestUploadPolicy_SizeLimitAtInitiate(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{maxSize: limit(1024 * 1024)})

	_, err := h.initiate(t, "big.pdf", "application/pdf", 1024*1024+1)
	requireValidationError(t, err, "1 MB")

	var sessions int
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT count(*) FROM upload_sessions WHERE tenant_id=$1`, h.tenant).Scan(&sessions))
	require.Zero(t, sessions, "a refused file must not open a session")

	_, err = h.initiate(t, "fits.pdf", "application/pdf", 1024*1024)
	require.NoError(t, err, "a file of exactly the limit is allowed")
}

// A session opened before the limit was set, or one whose bytes outgrow what
// initiate saw, is judged on the stored object.
func TestUploadPolicy_SizeLimitAtComplete(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	data := bytes.Repeat([]byte("x"), 4096)
	res, err := h.initiate(t, "late.bin", "application/octet-stream", len(data))
	require.NoError(t, err)
	putObject(t, h, res.StorageBucket, res.StorageKey, data)

	setPolicy(t, h, policy{maxSize: limit(1024)})
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID})
	requireValidationError(t, err, "1 KB")
	h.requireRefused(t, res)
}

// A seal makes a PDF slightly bigger, so a file just under the limit comes back
// over it. The signing pipeline's copy is exempt at both ends, and only it is.
func TestUploadPolicy_SignedCopyIsNotHeldToTheSizeLimit(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{maxSize: limit(1024)})
	signed := append([]byte("%PDF-1.7\n"), bytes.Repeat([]byte("x"), 2048)...)

	res, err := h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
		TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
		Filename: "signed.pdf", MimeType: "application/pdf", SizeBytes: int64(len(signed)),
		SignedCopy: true,
	})
	require.NoError(t, err)
	putObject(t, h, res.StorageBucket, res.StorageKey, signed)
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID, SignedCopy: true})
	require.NoError(t, err)

	// Without the marker the same bytes are refused at initiate, and at
	// complete for a session the marker did not reach.
	_, err = h.initiate(t, "signed.pdf", "application/pdf", len(signed))
	requireValidationError(t, err, "1 KB")

	res, err = h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
		TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
		Filename: "signed2.pdf", MimeType: "application/pdf", SizeBytes: int64(len(signed)),
		SignedCopy: true,
	})
	require.NoError(t, err)
	putObject(t, h, res.StorageBucket, res.StorageKey, signed)
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID})
	requireValidationError(t, err, "1 KB")
}

// signedUpload runs the signing pipeline's upload: initiate and complete both
// carry the signed-copy marker unless completeUnmarked.
func (h *completeHarness) signedUpload(t *testing.T, filename, mime string, data []byte, completeUnmarked bool) (*InitiateUploadResult, error) {
	t.Helper()
	res, err := h.svc.InitiateUpload(h.ctx, InitiateUploadInput{
		TenantID: h.tenant, UserID: uuid.Must(uuid.NewV7()),
		Filename: filename, MimeType: mime, SizeBytes: int64(len(data)), SignedCopy: true,
	})
	if err != nil {
		return nil, err
	}
	putObject(t, h, res.StorageBucket, res.StorageKey, data)
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID, SignedCopy: !completeUnmarked})
	return res, err
}

// Owner decision 7 follow-up: a tenant whose type lists leave out PDF would
// lose every seal, since the sealed copy is a PDF. The signing pipeline's
// copy is exempt from the lists as it is from the size limit, at both ends,
// and only when it is a PDF: the marker admits nothing else.
func TestUploadPolicy_SignedCopyIsNotHeldToTheTypeLists(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{mimes: []string{"image/png"}, exts: []string{".png"}})
	signed := append([]byte("%PDF-1.7\n"), bytes.Repeat([]byte("x"), 512)...)

	_, err := h.signedUpload(t, "sealed.pdf", "application/pdf", signed, false)
	require.NoError(t, err, "the signed copy must be stored")

	// The same PDF from anyone else is refused, at initiate...
	_, err = h.initiate(t, "sealed.pdf", "application/pdf", len(signed))
	requireValidationError(t, err, "not allowed")
	// ...and at complete for a session the marker did not reach.
	res, err := h.signedUpload(t, "sealed2.pdf", "application/pdf", signed, true)
	requireValidationError(t, err, "not allowed")
	var status string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT status FROM upload_sessions WHERE tenant_id=$1 AND id=$2`, h.tenant, res.UploadID).Scan(&status))
	require.Equal(t, "failed", status)

	// The marker does not admit what is not a PDF: a declared other type...
	_, err = h.signedUpload(t, "notes.txt", "text/plain", []byte("plain text"), false)
	requireValidationError(t, err, "not allowed")
	// ...nor bytes that are not a PDF under a PDF's name and type.
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	f, err := w.Create("payload.bin")
	require.NoError(t, err)
	_, err = f.Write(bytes.Repeat([]byte("x"), 512))
	require.NoError(t, err)
	require.NoError(t, w.Close())
	_, err = h.signedUpload(t, "fake.pdf", "application/pdf", buf.Bytes(), false)
	requireValidationError(t, err, "not allowed")
}

// staleSizeS3 reports one size at the first stat and another from then on, the
// way a bucket does when the still-valid presigned URL overwrites the object
// between CompleteUpload's stat and its read.
func staleSizeS3(t *testing.T, statSize, readSize int) (*pkgstorage.S3Client, *atomic.Int32) {
	t.Helper()
	var deletes, stats atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"0123456789abcdef0123456789abcdef"`)
		w.Header().Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
		w.Header().Set("Content-Type", "application/octet-stream")
		switch r.Method {
		case http.MethodHead:
			size := readSize
			if stats.Add(1) == 1 {
				size = statSize
			}
			w.Header().Set("Content-Length", strconv.Itoa(size))
		case http.MethodDelete:
			deletes.Add(1)
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Content-Length", strconv.Itoa(readSize))
			_, _ = w.Write(bytes.Repeat([]byte("x"), readSize))
		}
	}))
	t.Cleanup(srv.Close)
	c, err := pkgstorage.NewS3Client(strings.TrimPrefix(srv.URL, "http://"), "test", "test", false)
	require.NoError(t, err)
	return c, &deletes
}

// The stat is only the cheap early look: the bytes the pipeline goes on to scan
// and store are the ones held to the limit.
func TestUploadPolicy_SizeLimitJudgesTheBytesRead(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{maxSize: limit(1024)})
	res, err := h.initiate(t, "swapped.bin", "application/octet-stream", 512)
	require.NoError(t, err)

	s3, deletes := staleSizeS3(t, 512, 4096)
	h.svc.s3 = s3
	_, err = h.svc.CompleteUpload(h.ctx, CompleteUploadInput{TenantID: h.tenant, UploadID: res.UploadID})
	requireValidationError(t, err, "1 KB")

	var status string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT status FROM upload_sessions WHERE tenant_id=$1 AND id=$2`, h.tenant, res.UploadID).Scan(&status))
	require.Equal(t, "failed", status)
	require.EqualValues(t, 1, deletes.Load(), "refused bytes must not stay in the bucket")
}

// On a stack that keeps plaintext objects the browser fetches a presigned URL
// straight from the object store, which may share the app's origin
// (SEDOC_S3_PUBLIC_BASE on the web server). The declared type is the client's
// word, so only what cannot run script may render there.
func TestGetDownloadURL_OnlySafeTypesRenderInline(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	for mime, want := range map[string]string{
		"text/html":       "attachment",
		"image/svg+xml":   "attachment",
		"text/xml":        "attachment",
		"application/pdf": "inline",
		"image/png":       "inline",
	} {
		t.Run(mime, func(t *testing.T) {
			res, err := h.upload(t, "file.bin", mime, []byte("<script>alert('"+mime+"')</script>"))
			require.NoError(t, err)
			raw, _, err := h.svc.GetDownloadURL(h.ctx, h.tenant, res.UploadID, 60)
			require.NoError(t, err)
			u, err := url.Parse(raw)
			require.NoError(t, err)
			got := u.Query().Get("response-content-disposition")
			require.True(t, strings.HasPrefix(got, want+";"), "disposition = %q, want %s", got, want)
		})
	}
}

func TestUploadPolicy_MimeListJudgesTheBytes(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{mimes: []string{"application/pdf"}})

	res, err := h.upload(t, "fake.pdf", "application/pdf", pngBytes)
	requireValidationError(t, err, "not allowed")
	h.requireRefused(t, res)
}

// A container's name must not let a declared type speak for bytes it cannot
// describe: a PDF has a signature, and this body does not carry it.
func TestUploadPolicy_MimeListNotFooledByAContainerName(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{mimes: []string{"application/pdf"}})

	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	f, err := w.Create("payload.bin")
	require.NoError(t, err)
	_, err = f.Write(bytes.Repeat([]byte("x"), 512))
	require.NoError(t, err)
	require.NoError(t, w.Close())

	res, err := h.upload(t, "x.odt", "application/pdf", buf.Bytes())
	requireValidationError(t, err, "not allowed")
	h.requireRefused(t, res)
}

// The list that used to look only at the name.
func TestUploadPolicy_ExtensionListJudgesTheBytes(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{exts: []string{".pdf"}})

	res, err := h.upload(t, "fake.pdf", "application/pdf", pngBytes)
	requireValidationError(t, err, "not allowed")
	h.requireRefused(t, res)
}

func TestUploadPolicy_ExtensionListStillAdmitsWhatItLists(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{exts: []string{".pdf", ".txt"}})

	_, err := h.upload(t, "real.pdf", "application/pdf", []byte("%PDF-1.7\nbody"))
	require.NoError(t, err)
	_, err = h.upload(t, "notes.txt", "text/plain", []byte("no signature to read"))
	require.NoError(t, err)
}

// An Office-written file is a ZIP whose telling entry sits past the first bytes.
// Before, it read as application/zip and the Documents preset refused it.
func TestUploadPolicy_RealOfficeFilePassesTheDocumentsPreset(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	setPolicy(t, h, policy{mimes: []string{docxMIME}, exts: []string{".docx"}})

	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range []string{"[Content_Types].xml", "_rels/.rels", "word/document.xml"} {
		f, err := w.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
		require.NoError(t, err)
		_, err = f.Write(bytes.Repeat([]byte("<x/>"), 200))
		require.NoError(t, err)
	}
	require.NoError(t, w.Close())

	res, err := h.upload(t, "letter.docx", docxMIME, buf.Bytes())
	require.NoError(t, err)

	var mime string
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT b.mime_type FROM content_blobs b
		JOIN upload_sessions s ON s.tenant_id=b.tenant_id AND s.content_blob_id=b.id
		WHERE s.tenant_id=$1 AND s.id=$2`, h.tenant, res.UploadID).Scan(&mime))
	require.Equal(t, docxMIME, mime)
}

// The built-in blocklist is not part of the tenant policy and does not move.
func TestUploadPolicy_BlocklistStillApplies(t *testing.T) {
	h := newHarness(t, harnessConfig{})
	_, err := h.initiate(t, "setup.exe", "application/octet-stream", 10)
	requireValidationError(t, err, "executable")

	setPolicy(t, h, policy{exts: []string{".exe"}})
	_, err = h.initiate(t, "setup.exe", "application/octet-stream", 10)
	requireValidationError(t, err, "executable")
}
