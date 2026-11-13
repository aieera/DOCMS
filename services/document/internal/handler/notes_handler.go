// Note / wiki creation, and saving a note's text as a version.
//
//	POST /api/v1/notes                      {workspace_id, folder_id, title?, doc_type?}
//	POST /api/v1/notes/{document_id}/versions       {content, base_version_id?}
//	POST /internal/v1/notes/{document_id}/versions  {content, base_version_id?}
//
// A note is a normal document (doc_type = note|wiki) created without a file
// upload — its content is a collaborative markdown version added later
// through the version path, so it inherits versioning, ACL, search, and
// audit. Kept as a thin REST surface (not the gRPC create path) so it needs
// no proto change. SessionAuth populates the caller; CreateNote enforces the
// folder "edit" permission.
//
// The two version routes run the same save (note_save.go). The /api one is
// the editor's Save, as the session's user (SessionAuth, CSRF). The
// /internal one is the collaboration service's automatic save: it presents
// SEDOC_INTERNAL_API_KEY in X-Internal-Service-Key and names the editing
// user in X-Auth-Tenant-ID + X-User-ID, and that user's current status,
// role and groups are read from the database here, as for a WOPI token. The
// key is a deploy secret the gateway strips from inbound requests, and
// /internal/ is not routed from outside, so no client can name a user.
//
// Answers 201 {version_id, version_number, created: true, created_at} for a
// new version, and 200 with created: false when the text is already the
// head version's. Refusals keep their usual codes: 403, 404, 409 (a newer
// version, NOT_A_NOTE), 423 (legal hold, declared record, WORM).
package handler

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/middleware"
	"github.com/aieera/sedoc/services/document/internal/service"
)

type NotesHandler struct {
	svc   *service.DocumentService
	saver NoteVersionSaver
	// pool reads the acting user of an internal save.
	pool *pgxpool.Pool
	log  zerolog.Logger
}

func NewNotesHandler(svc *service.DocumentService, log zerolog.Logger) *NotesHandler {
	return &NotesHandler{svc: svc, log: log}
}

// WithVersions enables the version routes: saver writes them, pool resolves
// the user an internal save acts for.
func (h *NotesHandler) WithVersions(saver NoteVersionSaver, pool *pgxpool.Pool) *NotesHandler {
	h.saver = saver
	h.pool = pool
	return h
}

// Register mounts the session routes: note creation and, with a saver, the
// editor's Save.
func (h *NotesHandler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/notes", h.create)
	if h.saver != nil {
		mux.Handle("POST /api/v1/notes/{document_id}/versions", limitBody(noteSaveBodyLimit, http.HandlerFunc(h.saveVersion)))
	}
}

// RegisterInternal mounts collaboration's automatic save.
func (h *NotesHandler) RegisterInternal(mux *http.ServeMux) {
	if h.saver != nil {
		mux.Handle("POST /internal/v1/notes/{document_id}/versions", limitBody(noteSaveBodyLimit, http.HandlerFunc(h.saveVersionInternal)))
	}
}

func (h *NotesHandler) create(w http.ResponseWriter, r *http.Request) {
	var body struct {
		WorkspaceID string `json:"workspace_id"`
		FolderID    string `json:"folder_id"`
		Title       string `json:"title"`
		DocType     string `json:"doc_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, r, vdmserr.Validation("body", "invalid JSON"))
		return
	}
	wsID, err := uuid.Parse(body.WorkspaceID)
	if err != nil {
		writeErr(w, r, vdmserr.Validation("workspace_id", "invalid uuid"))
		return
	}
	folderID, err := uuid.Parse(body.FolderID)
	if err != nil {
		writeErr(w, r, vdmserr.Validation("folder_id", "invalid uuid"))
		return
	}
	doc, err := h.svc.CreateNote(r.Context(), service.CreateNoteInput{
		WorkspaceID: wsID,
		FolderID:    folderID,
		Title:       body.Title,
		DocType:     body.DocType,
	})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	// Minimal snake_case projection — enough for the client to navigate to
	// the new note. model.Document has no JSON tags, so we don't serialise
	// it directly.
	writeJSONStatus(w, http.StatusCreated, map[string]any{
		"id":              doc.ID.String(),
		"workspace_id":    doc.WorkspaceID.String(),
		"folder_id":       doc.FolderID.String(),
		"title":           doc.Title,
		"doc_type":        doc.DocType,
		"lifecycle_state": string(doc.LifecycleState),
	})
}

// noteSaveBody is the request of both version routes.
type noteSaveBody struct {
	Content       *string `json:"content"`
	BaseVersionID string  `json:"base_version_id"`
}

// saveVersion is the editor's Save, as the session's user.
func (h *NotesHandler) saveVersion(w http.ResponseWriter, r *http.Request) {
	if uid, err := auth.GetUserID(r.Context()); err != nil || uid == uuid.Nil {
		writeErr(w, r, vdmserr.ErrUnauthorized)
		return
	}
	h.runSave(w, r, false)
}

// saveVersionInternal is collaboration's automatic save, as the editing user
// it names (see the package comment).
func (h *NotesHandler) saveVersionInternal(w http.ResponseWriter, r *http.Request) {
	if !validInternalServiceKey(r) {
		writeErr(w, r, vdmserr.Unauthorized("internal service key required"))
		return
	}
	tenantID, terr := uuid.Parse(r.Header.Get("X-Auth-Tenant-ID"))
	userID, uerr := uuid.Parse(r.Header.Get("X-User-ID"))
	if terr != nil || uerr != nil || tenantID == uuid.Nil || userID == uuid.Nil {
		writeErr(w, r, vdmserr.Unauthorized("an internal save names its tenant and acting user"))
		return
	}
	if h.pool == nil {
		// No database to read the user from: there is no identity to act as.
		writeErr(w, r, vdmserr.Internal("internal note saves are not configured"))
		return
	}
	user, err := loadActingUser(r.Context(), h.pool, tenantID, userID, "")
	if err != nil {
		if errors.Is(err, errWOPIUserInactive) {
			writeErr(w, r, vdmserr.Forbidden("the acting user is not active in this tenant"))
			return
		}
		writeErr(w, r, err)
		return
	}
	h.runSave(w, r.WithContext(auth.WithUser(r.Context(), user)), true)
}

func (h *NotesHandler) runSave(w http.ResponseWriter, r *http.Request, automatic bool) {
	docID, err := uuid.Parse(r.PathValue("document_id"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("document_id", "invalid uuid"))
		return
	}
	var body noteSaveBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		if middleware.BodyTooLarge(err) {
			writeBodyReadError(w, err)
			return
		}
		writeErr(w, r, vdmserr.Validation("body", "invalid JSON"))
		return
	}
	if body.Content == nil {
		writeErr(w, r, vdmserr.Validation("content", "required"))
		return
	}
	save := NoteSaveInput{DocumentID: docID, Content: *body.Content, Automatic: automatic}
	if body.BaseVersionID != "" {
		base, perr := uuid.Parse(body.BaseVersionID)
		if perr != nil {
			writeErr(w, r, vdmserr.Validation("base_version_id", "invalid uuid"))
			return
		}
		save.BaseVersionID = &base
	}
	res, err := h.saver.SaveNote(r.Context(), save)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	status := http.StatusCreated
	if !res.Created {
		status = http.StatusOK
	}
	writeJSONStatus(w, status, map[string]any{
		"version_id":     res.VersionID.String(),
		"version_number": res.VersionNumber,
		"created":        res.Created,
		"created_at":     res.CreatedAt.UTC().Format(time.RFC3339),
	})
}

// validInternalServiceKey: X-Internal-Service-Key equals SEDOC_INTERNAL_API_KEY,
// compared in constant time (D-23). An unset key never matches.
func validInternalServiceKey(r *http.Request) bool {
	want := os.Getenv("SEDOC_INTERNAL_API_KEY")
	got := r.Header.Get(middleware.InternalServiceKeyHeader)
	if len(want) == 0 || len(got) == 0 { //nolint:gocritic // emptyStringTest: len() keeps the D-23 guard free of ==/!= on the secret
		return false
	}
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}
