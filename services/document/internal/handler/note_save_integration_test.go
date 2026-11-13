//go:build integration
// +build integration

// A note's text saved as a document version (owner decision 5, 2026-11-08),
// end to end against real Postgres (full document migrations) + real MinIO +
// the real DocumentService. The storage gRPC surface is the same contract
// fake as office_save_integration_test.go.
//
//	POST /api/v1/notes/{id}/versions        the editor's Save (session)
//	POST /internal/v1/notes/{id}/versions   collaboration's automatic save
package handler

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/service"
)

const noteTestInternalKey = "note-save-internal-key"

type noteHarness struct {
	*officeHarness
	noteID uuid.UUID
	mux    *http.ServeMux
}

func newNoteHarness(t *testing.T) *noteHarness {
	t.Helper()
	h := newOfficeHarness(t)
	t.Setenv("SEDOC_INTERNAL_API_KEY", noteTestInternalKey)

	var ws, folder uuid.UUID
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT workspace_id, folder_id FROM documents WHERE tenant_id=$1 AND id=$2`,
		h.tenant, h.docID).Scan(&ws, &folder))
	req := ztAsRole(httptest.NewRequestWithContext(h.ctx, http.MethodGet, "/", nil), h.tenant, h.user, "admin")
	note, err := h.svc.CreateNote(req.Context(), service.CreateNoteInput{
		WorkspaceID: ws, FolderID: folder, Title: "Meeting notes",
	})
	require.NoError(t, err)

	fake := &fakeStorageClient{pool: h.pool, s3: h.s3, pending: map[string]pendingUpload{}}
	saver := NewDBNoteSaver(h.pool, h.s3, fake, h.svc, zerolog.Nop())
	nh := NewNotesHandler(h.svc, zerolog.Nop()).WithVersions(saver, h.pool)
	mux := http.NewServeMux()
	nh.Register(mux)
	nh.RegisterInternal(mux)
	return &noteHarness{officeHarness: h, noteID: note.ID, mux: mux}
}

// save posts the editor's Save as the harness user.
func (h *noteHarness) save(t *testing.T, docID uuid.UUID, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	req := ztAsRole(httptest.NewRequestWithContext(h.ctx, http.MethodPost,
		"/api/v1/notes/"+docID.String()+"/versions", bytes.NewReader(raw)), h.tenant, h.user, "admin")
	rec := httptest.NewRecorder()
	h.mux.ServeHTTP(rec, req)
	return rec
}

// saveInternal posts collaboration's automatic save with the given headers.
func (h *noteHarness) saveInternal(t *testing.T, headers map[string]string, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequestWithContext(h.ctx, http.MethodPost,
		"/internal/v1/notes/"+h.noteID.String()+"/versions", bytes.NewReader(raw))
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.mux.ServeHTTP(rec, req)
	return rec
}

func (h *noteHarness) internalHeaders() map[string]string {
	return map[string]string{
		"X-Internal-Service-Key": noteTestInternalKey,
		"X-Auth-Tenant-ID":       h.tenant.String(),
		"X-User-ID":              h.user.String(),
	}
}

type noteSaveAnswer struct {
	VersionID     string `json:"version_id"`
	VersionNumber int    `json:"version_number"`
	Created       bool   `json:"created"`
	CreatedAt     string `json:"created_at"`
}

func decodeNoteAnswer(t *testing.T, rec *httptest.ResponseRecorder) noteSaveAnswer {
	t.Helper()
	var a noteSaveAnswer
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &a), rec.Body.String())
	return a
}

func (h *noteHarness) noteVersionCount(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT count(*) FROM document_versions WHERE tenant_id=$1 AND document_id=$2`,
		h.tenant, h.noteID).Scan(&n))
	return n
}

func (h *noteHarness) eventCount(t *testing.T, eventType string, aggregateID uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id=$1 AND event_type=$2 AND aggregate_id=$3`,
		h.tenant, eventType, aggregateID).Scan(&n))
	return n
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func TestNoteSave_FirstSaveCreatesAMarkdownVersion(t *testing.T) {
	h := newNoteHarness(t)
	text := "# Agenda\n\n- budget\n- مرحبا بالجميع\n"

	rec := h.save(t, h.noteID, map[string]any{"content": text})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	a := decodeNoteAnswer(t, rec)
	require.True(t, a.Created)
	require.Equal(t, 1, a.VersionNumber, "an existing note's first save is its first version")
	require.NotEmpty(t, a.CreatedAt)

	var (
		mime, sha, summary, bucket, key, docMime string
		createdBy, currentID                     uuid.UUID
	)
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT v.mime_type, v.sha256_hash, v.change_summary, v.created_by,
		       b.storage_bucket, b.storage_key, d.mime_type, d.current_version_id
		  FROM document_versions v
		  JOIN content_blobs b ON b.tenant_id = v.tenant_id AND b.id = v.content_blob_id
		  JOIN documents d     ON d.tenant_id = v.tenant_id AND d.id = v.document_id
		 WHERE v.tenant_id=$1 AND v.id=$2`, h.tenant, uuid.MustParse(a.VersionID)).
		Scan(&mime, &sha, &summary, &createdBy, &bucket, &key, &docMime, &currentID))
	require.Equal(t, "text/markdown", mime)
	require.Equal(t, "text/markdown", docMime)
	require.Equal(t, sha256Hex(text), sha)
	require.Equal(t, h.user, createdBy, "the saving user is the version's author")
	require.Equal(t, uuid.MustParse(a.VersionID), currentID, "the save is the document's head")
	require.Equal(t, "Note saved", summary)

	// The bytes in object storage are the note's text, as UTF-8: readable as is.
	obj, err := h.s3.GetObject(h.ctx, bucket, key)
	require.NoError(t, err)
	got, err := io.ReadAll(obj)
	_ = obj.Close()
	require.NoError(t, err)
	require.Equal(t, text, string(got))

	// Through the storage upload path, under a name a download can open.
	var filename string
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT filename FROM upload_sessions
		 WHERE tenant_id=$1 AND status='completed' AND created_by=$2
		 ORDER BY completed_at DESC LIMIT 1`, h.tenant, h.user).Scan(&filename))
	require.Equal(t, "Meeting notes.md", filename)

	// The canonical events of a version: indexing / OCR text, and the uploader's notice.
	vid := uuid.MustParse(a.VersionID)
	require.Equal(t, 1, h.eventCount(t, "dms.version.uploaded.v1", vid))
	require.Equal(t, 1, h.eventCount(t, "dms.notify.document.uploaded.v1", h.noteID),
		"an explicit save tells its author like any upload")
}

func TestNoteSave_UnchangedTextMakesNoVersion(t *testing.T) {
	h := newNoteHarness(t)

	rec := h.save(t, h.noteID, map[string]any{"content": "first"})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	v1 := decodeNoteAnswer(t, rec)

	rec = h.save(t, h.noteID, map[string]any{"content": "first"})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	same := decodeNoteAnswer(t, rec)
	require.False(t, same.Created)
	require.Equal(t, v1.VersionID, same.VersionID, "the answer names the version that already holds the text")
	require.Equal(t, 1, h.noteVersionCount(t))

	rec = h.save(t, h.noteID, map[string]any{"content": "second", "base_version_id": v1.VersionID})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	require.Equal(t, 2, decodeNoteAnswer(t, rec).VersionNumber)
}

func TestNoteSave_RefusalsCreateNothing(t *testing.T) {
	h := newNoteHarness(t)

	// Empty text: nothing to keep.
	rec := h.save(t, h.noteID, map[string]any{"content": ""})
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())

	// A file document is not saved from the note editor.
	rec = h.save(t, h.docID, map[string]any{"content": "text over a docx"})
	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "NOT_A_NOTE")

	// A draft based on a version that is no longer the head.
	rec = h.save(t, h.noteID, map[string]any{"content": "x", "base_version_id": uuid.NewString()})
	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())

	// Legal hold and WORM: 423, like any new version.
	_, err := h.pool.Exec(h.ctx,
		`UPDATE documents SET lifecycle_state='legal_hold' WHERE tenant_id=$1 AND id=$2`, h.tenant, h.noteID)
	require.NoError(t, err)
	rec = h.save(t, h.noteID, map[string]any{"content": "held"})
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "LEGAL_HOLD")

	_, err = h.pool.Exec(h.ctx, `
		UPDATE documents SET lifecycle_state='draft', worm_retain_until = now() + interval '1 day'
		 WHERE tenant_id=$1 AND id=$2`, h.tenant, h.noteID)
	require.NoError(t, err)
	rec = h.save(t, h.noteID, map[string]any{"content": "locked"})
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "WORM_LOCKED")

	require.Equal(t, 0, h.noteVersionCount(t), "no refused save may leave a version")
	var blobs int
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT count(*) FROM content_blobs WHERE tenant_id=$1 AND sha256_hash = ANY($2)`,
		h.tenant, []string{sha256Hex("held"), sha256Hex("locked"), sha256Hex("x")}).Scan(&blobs))
	require.Equal(t, 0, blobs, "a refused save uploads no bytes")
}

func TestNoteSave_NewTextOnAnApprovedNoteGoesBackToDraft(t *testing.T) {
	h := newNoteHarness(t)
	rec := h.save(t, h.noteID, map[string]any{"content": "approved text"})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	_, err := h.pool.Exec(h.ctx,
		`UPDATE documents SET lifecycle_state='active' WHERE tenant_id=$1 AND id=$2`, h.tenant, h.noteID)
	require.NoError(t, err)

	state := func() string {
		var s string
		require.NoError(t, h.pool.QueryRow(h.ctx,
			`SELECT lifecycle_state FROM documents WHERE tenant_id=$1 AND id=$2`, h.tenant, h.noteID).Scan(&s))
		return s
	}
	rec = h.save(t, h.noteID, map[string]any{"content": "approved text"})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "active", state(), "saving the approved text again changes nothing")

	rec = h.save(t, h.noteID, map[string]any{"content": "edited after approval"})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	require.Equal(t, "draft", state())
}

func TestNoteSave_InternalCallerActsAsTheEditingUser(t *testing.T) {
	h := newNoteHarness(t)
	body := map[string]any{"content": "typed, then left idle"}

	// No key, a wrong key, or no acting user: refused before anything is read.
	rec := h.saveInternal(t, map[string]string{"X-Auth-Tenant-ID": h.tenant.String(), "X-User-ID": h.user.String()}, body)
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	bad := h.internalHeaders()
	bad["X-Internal-Service-Key"] = "guessed"
	rec = h.saveInternal(t, bad, body)
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	noUser := h.internalHeaders()
	delete(noUser, "X-User-ID")
	rec = h.saveInternal(t, noUser, body)
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())

	// A user who is not active in the tenant has no identity to save as.
	stranger := h.internalHeaders()
	stranger["X-User-ID"] = uuid.NewString()
	rec = h.saveInternal(t, stranger, body)
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.Equal(t, 0, h.noteVersionCount(t))

	// The editing user, named by collaboration: the version is theirs.
	rec = h.saveInternal(t, h.internalHeaders(), body)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	a := decodeNoteAnswer(t, rec)
	vid := uuid.MustParse(a.VersionID)
	var (
		createdBy uuid.UUID
		summary   string
	)
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT created_by, change_summary FROM document_versions WHERE tenant_id=$1 AND id=$2`,
		h.tenant, vid).Scan(&createdBy, &summary))
	require.Equal(t, h.user, createdBy)
	require.Equal(t, "Note saved automatically", summary)
	require.Equal(t, 1, h.eventCount(t, "dms.version.uploaded.v1", vid), "indexing and text extraction fire")
	require.Equal(t, 0, h.eventCount(t, "dms.notify.document.uploaded.v1", h.noteID),
		"an automatic save does not fill the author's inbox")

	// A suspended user can no longer save, even through collaboration.
	_, err := h.pool.Exec(h.ctx, `UPDATE users SET status='suspended' WHERE tenant_id=$1 AND id=$2`, h.tenant, h.user)
	require.NoError(t, err)
	rec = h.saveInternal(t, h.internalHeaders(), map[string]any{"content": "after suspension"})
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.Equal(t, 1, h.noteVersionCount(t))
}

// The session route never takes the internal headers as an identity.
func TestNoteSave_SessionRouteIgnoresInternalHeaders(t *testing.T) {
	h := newNoteHarness(t)
	raw, _ := json.Marshal(map[string]any{"content": "anonymous"})
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost,
		"/api/v1/notes/"+h.noteID.String()+"/versions", bytes.NewReader(raw))
	for k, v := range h.internalHeaders() {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.mux.ServeHTTP(rec, req)
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	require.Equal(t, 0, h.noteVersionCount(t))
}
