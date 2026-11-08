// OCR-results read API + re-OCR trigger (paired with services/intelligence
// which owns the actual OCR work). The intelligence service writes
// rows into ocr_results via its Celery worker after consuming
// dms.version.uploaded.v1 — this handler is the read surface for the
// frontend's "Extracted text" tab.
//
// Routes (mounted on the service root by Mount, with their authentication):
//
//   GET   /api/v1/documents/{id}/versions/{vid}/ocr          session or documents:read key
//   POST  /api/v1/documents/{id}/versions/{vid}/ocr/rerun    session
//   PATCH /api/v1/documents/{id}/versions/{vid}/ocr/{page}   session (see below)
//
// The first returns the persisted OCR rows. The second re-emits the trigger
// event so the intelligence worker re-processes. The third stores a reviewer's
// correction for one page.
//
// The PATCH route is mounted behind a session-or-documents:write chain, but
// the reviewer-role gate (owner, admin or compliance_officer) refuses role
// api_key with 403. So correction is session-only in practice: an API key
// authenticates and then fails the gate.
//
// The read returns the document's full text, and ADR 0124 points event
// receivers at it, so it is authorised like a raw version download
// (DEF-15). The caller must be allowed to download the version
// (EnsureCanDownloadVersion: view on the document, plus view_unredacted when
// the version is the source of a redaction). That check fails closed when
// policy is unavailable. The version must also belong to the document in the
// URL. Before this, any authenticated tenant user who knew a version id could
// read its text.

package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/middleware"
)

// OCRAuthorizer holds the per-document checks the OCR routes run before they
// read or write anything. Each checks the caller against the document in
// the URL and requires the version to belong to it.
// *service.DocumentService implements it.
type OCRAuthorizer interface {
	// Read: view, plus view_unredacted for a redaction source (DEF-15).
	EnsureCanDownloadVersion(ctx context.Context, docID, versionID uuid.UUID) error
	// Re-OCR: edit, the action POST /documents/{id}/reprocess checks.
	AuthorizeOCRRerun(ctx context.Context, docID, versionID uuid.UUID) error
	// Correction: edit, and not under legal hold.
	AuthorizeOCRCorrection(ctx context.Context, docID, versionID uuid.UUID) error
}

type OCRHandler struct {
	pool  *pgxpool.Pool
	authz OCRAuthorizer
	log   zerolog.Logger
}

// NewOCRHandler builds the handler. authz is required: with a nil authz every
// route answers 500 instead of acting unchecked.
func NewOCRHandler(pool *pgxpool.Pool, authz OCRAuthorizer, log zerolog.Logger) *OCRHandler {
	return &OCRHandler{pool: pool, authz: authz, log: log}
}

// Mount puts the OCR routes on the service's root mux with their
// authentication. cmd/server/main.go calls it, so the routes and their
// chains are one unit that can be tested. The PATCH correction route used to
// be registered on the handler's own mux but never mounted, so the web's
// correction call fell through to the gRPC-gateway catch-all.
//   - The read is behind a session or a documents:read API key.
//   - The correction is behind a session or a documents:write API key.
//   - The re-OCR trigger stays session-only.
//
// The re-OCR trigger and the correction are also role-gated in the handler,
// so an API key (role api_key) cannot use them.
func (h *OCRHandler) Mount(root *http.ServeMux, pool *pgxpool.Pool) {
	mux := http.NewServeMux()
	h.Register(mux)
	root.Handle("GET /api/v1/documents/{id}/versions/{vid}/ocr",
		middleware.CorrelationHTTP(OCRReadAuth(pool)(mux)))
	root.Handle("POST /api/v1/documents/{id}/versions/{vid}/ocr/rerun",
		middleware.CorrelationHTTP(middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(mux)))
	root.Handle("PATCH /api/v1/documents/{id}/versions/{vid}/ocr/{page}",
		middleware.CorrelationHTTP(OCRWriteAuth(pool)(mux)))
}

// OCRWriteAuth is the correction route's authentication: a session, or an
// API key holding documents:write. That is the OCR read's chain with the
// write scope, so a read-only key can never write.
func OCRWriteAuth(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:write")
}

// requireAuthz answers 500 when no authorizer is wired.
func (h *OCRHandler) requireAuthz(w http.ResponseWriter, r *http.Request) bool {
	if h.authz != nil {
		return true
	}
	h.log.Error().Str("path", r.URL.Path).Msg("ocr: no authorizer wired; refusing the request")
	writeErr(w, r, vdmserr.Internal("ocr authorisation is not configured"))
	return false
}

// OCRReadAuth is the authentication the OCR read route is mounted behind:
// a session, or an API key holding documents:read. That is the same as
// GET /api/v1/documents/{id} and the decrypt-stream byte read, so an
// integration that receives dms.version.ocr_completed.v1 (a reference, ADR
// 0124) can fetch the text with its key. An API key acts as its owning user,
// so the per-document check in list applies to it unchanged.
func OCRReadAuth(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:read")
}

func (h *OCRHandler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/documents/{id}/versions/{vid}/ocr", h.list)
	mux.HandleFunc("POST /api/v1/documents/{id}/versions/{vid}/ocr/rerun", h.rerun)
	mux.HandleFunc("PATCH /api/v1/documents/{id}/versions/{vid}/ocr/{page}", h.correct)
}

// OCRPage is the wire shape returned to the frontend. Mirrors the
// ocr_results columns plus a denormalized engine string so the UI
// can show "Surya · 96.2%" without joining anything else.
type OCRPage struct {
	ID            string          `json:"id"`
	VersionID     string          `json:"version_id"`
	PageNumber    int             `json:"page_number"`
	TextContent   string          `json:"text_content"`
	Confidence    float32         `json:"confidence"`
	Language      string          `json:"language,omitempty"`
	BoundingBoxes json.RawMessage `json:"bounding_boxes"`
	// WordBoxes carries the per-word PDF coordinates the entity
	// overlay needs (ADR 0078 follow-up). Empty array when the
	// engine doesn't produce them (Surya line-only path).
	WordBoxes        json.RawMessage `json:"word_boxes"`
	ProcessingTimeMS *int            `json:"processing_time_ms,omitempty"`
	Engine           string          `json:"engine,omitempty"`
	// CorrectedText is the human-corrected transcription when a reviewer
	// has edited this page; null/empty otherwise. The UI shows it in the
	// manual-correction field and prefers it over TextContent.
	CorrectedText *string    `json:"corrected_text,omitempty"`
	CorrectedAt   *time.Time `json:"corrected_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

type ocrListResponse struct {
	Pages         []OCRPage `json:"pages"`
	Status        string    `json:"status"` // pending | running | completed | failed | unknown
	TotalPages    int       `json:"total_pages"`
	AvgConfidence float32   `json:"avg_confidence"`
}

func (h *OCRHandler) list(w http.ResponseWriter, r *http.Request) {
	tenantID, err := auth.GetTenantID(r.Context())
	if err != nil || tenantID == uuid.Nil {
		writeErr(w, r, vdmserr.ErrUnauthorized)
		return
	}
	docID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("document_id", "not a uuid"))
		return
	}
	versionID, err := uuid.Parse(r.PathValue("vid"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("version_id", "not a uuid"))
		return
	}
	// DEF-15: authorise like a raw version download, before any read.
	// No permission, or policy unavailable, gives 404 (the service does not
	// reveal that the document exists). A redaction source the caller may
	// not see unredacted gives 403.
	if !h.requireAuthz(w, r) {
		return
	}
	if err := h.authz.EnsureCanDownloadVersion(r.Context(), docID, versionID); err != nil {
		writeErr(w, r, err)
		return
	}
	pages, status, err := h.queryOCR(r.Context(), tenantID, docID, versionID)
	if err != nil {
		h.log.Error().Err(err).Str("version", versionID.String()).Msg("ocr list query failed")
		writeErr(w, r, err)
		return
	}
	resp := ocrListResponse{
		Pages:      pages,
		Status:     status,
		TotalPages: len(pages),
	}
	if len(pages) > 0 {
		var sum float32
		for _, p := range pages {
			sum += p.Confidence
		}
		resp.AvgConfidence = sum / float32(len(pages))
	}
	writeJSONStatus(w, http.StatusOK, resp)
}

// queryOCR pulls rows from ocr_results plus the most-recent
// ocr_processed_events status row (if any) so the frontend can show
// "OCR queued / running / completed / failed" without polling two
// endpoints.
//
// The version must belong to docID (the document the permission check ran
// on): keyed on the version alone, /documents/{A}/versions/{versionOfB}/ocr
// returned B's text to anyone allowed to see A. A mismatch is ErrNotFound.
// This is the same binding as the storage proxy (M-2) and decrypt-stream.
func (h *OCRHandler) queryOCR(ctx context.Context, tenantID, docID, versionID uuid.UUID) ([]OCRPage, string, error) {
	pages := []OCRPage{}
	status := "unknown"
	err := database.WithTenantTx(ctx, h.pool, tenantID, func(tx pgx.Tx) error {
		var bound bool
		if berr := tx.QueryRow(ctx, `
			SELECT EXISTS (
			    SELECT 1 FROM document_versions
			     WHERE tenant_id = $1 AND document_id = $2 AND id = $3
			)`, tenantID, docID, versionID).Scan(&bound); berr != nil {
			return berr
		}
		if !bound {
			return vdmserr.ErrNotFound
		}
		rows, qerr := tx.Query(ctx, `
			SELECT id::text, version_id::text, page_number,
			       text_content, confidence,
			       COALESCE(language, '') AS language,
			       bounding_boxes,
			       COALESCE(word_boxes, '[]'::jsonb) AS word_boxes,
			       processing_time_ms,
			       COALESCE(engine, '') AS engine,
			       corrected_text, corrected_at,
			       created_at
			FROM ocr_results
			WHERE tenant_id = $1 AND version_id = $2
			ORDER BY page_number ASC
		`, tenantID, versionID)
		if qerr != nil {
			return qerr
		}
		defer rows.Close()
		for rows.Next() {
			var p OCRPage
			if scanErr := rows.Scan(
				&p.ID, &p.VersionID, &p.PageNumber,
				&p.TextContent, &p.Confidence, &p.Language,
				&p.BoundingBoxes, &p.WordBoxes, &p.ProcessingTimeMS,
				&p.Engine, &p.CorrectedText, &p.CorrectedAt, &p.CreatedAt,
			); scanErr != nil {
				return scanErr
			}
			pages = append(pages, p)
		}
		// Status from ocr_processed_events — most recent row wins.
		// Status enum lives in the migration: 'enqueued','completed','failed'.
		var raw string
		serr := tx.QueryRow(ctx, `
			SELECT status FROM ocr_processed_events
			WHERE tenant_id = $1 AND version_id = $2
			ORDER BY processed_at DESC
			LIMIT 1
		`, tenantID, versionID).Scan(&raw)
		if serr != nil && !errors.Is(serr, pgx.ErrNoRows) {
			// Any other failure aborted the transaction: report it
			// instead of reading on, which ended in an opaque "commit
			// unexpectedly resulted in rollback" 500.
			return serr
		}
		if serr == nil {
			switch raw {
			case "enqueued":
				status = "running"
			case "completed":
				status = "completed"
			case "failed":
				status = "failed"
			default:
				status = raw
			}
		} else if len(pages) > 0 {
			status = "completed"
		} else {
			status = "pending"
		}
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	return pages, status, nil
}

// rerun re-emits the OCR trigger event by writing a fresh outbox row
// for dms.version.uploaded.v1 with the same version payload. The
// intelligence service's intel-uploaded consumer picks it up and runs
// OCR again. Idempotency: ocr_processed_events dedupes on
// (tenant_id, event_id), so a fresh event_id forces a re-process.
//
// Permission: the owner / admin / compliance_officer role (re-OCR is
// expensive: Surya can take ~30 s a page, so not every member may trigger
// it). On top of that, the caller needs edit on this document, the same
// action POST /documents/{id}/reprocess checks, and the version must belong
// to the document. Before, any admin could re-OCR any version by id,
// including through another document's URL.
func (h *OCRHandler) rerun(w http.ResponseWriter, r *http.Request) {
	tenantID, err := auth.GetTenantID(r.Context())
	if err != nil || tenantID == uuid.Nil {
		writeErr(w, r, vdmserr.ErrUnauthorized)
		return
	}
	role := auth.GetUserRole(r.Context())
	if role != "owner" && role != "admin" && role != "compliance_officer" {
		writeErr(w, r, vdmserr.ErrForbidden)
		return
	}
	docID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("document_id", "not a uuid"))
		return
	}
	versionID, err := uuid.Parse(r.PathValue("vid"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("version_id", "not a uuid"))
		return
	}
	if !h.requireAuthz(w, r) {
		return
	}
	if err := h.authz.AuthorizeOCRRerun(r.Context(), docID, versionID); err != nil {
		writeErr(w, r, err)
		return
	}
	// Build the SAME event payload shape the document service emits
	// on a real upload (services/document/internal/service/documents.go
	// CreateVersion). The intelligence consumer's _resolve_storage
	// expects storage_uri (or bucket+key), and mime_type is checked
	// against OCR_MIMES. A minimal {tenant,doc,version} payload causes
	// the consumer to msg.term() the event as poisoned — no retry,
	// no row in ocr_processed_events, silent drop.
	//
	// We look up the version's blob to populate storage_uri / mime /
	// size / sha. content_blobs is owned by services/storage but
	// reachable via the shared Postgres.
	eventID, err := uuid.NewV7()
	if err != nil {
		writeErr(w, r, err)
		return
	}
	ctx := r.Context()
	var (
		blobID     string
		mimeType   string
		sizeBytes  int64
		sha256Hash string
		bucket     string
		storageKey string
		versionNum int
	)
	err = database.WithTenantTx(ctx, h.pool, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT v.content_blob_id::text, COALESCE(v.mime_type,''), v.size_bytes,
			       COALESCE(v.sha256_hash,''), b.storage_bucket, b.storage_key,
			       v.version_number
			FROM document_versions v
			JOIN content_blobs b ON b.tenant_id = v.tenant_id AND b.id = v.content_blob_id
			WHERE v.tenant_id = $1 AND v.id = $2 AND v.document_id = $3
		`, tenantID, versionID, docID).Scan(&blobID, &mimeType, &sizeBytes, &sha256Hash,
			&bucket, &storageKey, &versionNum)
	})
	if err != nil {
		h.log.Error().Err(err).Str("version", versionID.String()).Msg("ocr rerun: version+blob lookup failed")
		writeErr(w, r, err)
		return
	}
	storageURI := "s3://" + bucket + "/" + storageKey
	payload := map[string]any{
		"event_id":            eventID.String(),
		"tenant_id":           tenantID.String(),
		"document_id":         docID.String(),
		"version_id":          versionID.String(),
		"version_number":      versionNum,
		"content_blob_id":     blobID,
		"storage_uri":         storageURI,
		"mime_type":           mimeType,
		"size_bytes":          sizeBytes,
		"sha256":              sha256Hash,
		"uploaded_by_user_id": "",
		"uploaded_at":         time.Now().UTC().Format(time.RFC3339),
		"reason":              "manual_rerun",
	}
	// ?force=<engine> overrides engine selection for this re-OCR. surya
	// bypasses the pymupdf text fast path for layout boxes; handwriting
	// routes the doc through TrOCR (ICR) merged with printed OCR; printed
	// forces Surya/Paddle; auto defers to the per-tenant/doc-type config.
	// Unknown values are ignored (the worker then resolves from config).
	switch fe := r.URL.Query().Get("force"); fe {
	case "surya", "printed", "handwriting", "auto":
		payload["force_engine"] = fe
	}
	body, _ := json.Marshal(payload)
	err = database.WithTenantTx(ctx, h.pool, tenantID, func(tx pgx.Tx) error {
		_, ierr := tx.Exec(ctx, `
			INSERT INTO outbox (id, tenant_id, event_type, aggregate_type, aggregate_id, payload)
			VALUES ($1, $2, $3, 'version', $4, $5)
		`, eventID, tenantID, "dms.version.uploaded.v1", versionID, body)
		return ierr
	})
	if err != nil {
		h.log.Error().Err(err).Msg("ocr rerun outbox insert failed")
		writeErr(w, r, err)
		return
	}
	writeJSONStatus(w, http.StatusAccepted, map[string]any{
		"status":   "queued",
		"event_id": eventID.String(),
	})
}

// correct stores a human-corrected transcription for one OCR page. The
// engine output in text_content is left untouched; corrected_text +
// corrected_by + corrected_at capture the override.
//
// Gates, in order:
//   - the same roles as rerun (review is an admin/compliance action);
//   - edit on this document;
//   - the version belongs to the document;
//   - the document is not under legal hold. A held document's transcription
//     is as frozen as its content.
//
// Tenant isolation is enforced by RLS.
//
//	PATCH /api/v1/documents/{id}/versions/{vid}/ocr/{page}
//	body: {"corrected_text": "..."}
func (h *OCRHandler) correct(w http.ResponseWriter, r *http.Request) {
	tenantID, err := auth.GetTenantID(r.Context())
	if err != nil || tenantID == uuid.Nil {
		writeErr(w, r, vdmserr.ErrUnauthorized)
		return
	}
	role := auth.GetUserRole(r.Context())
	if role != "owner" && role != "admin" && role != "compliance_officer" {
		writeErr(w, r, vdmserr.ErrForbidden)
		return
	}
	docID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("document_id", "not a uuid"))
		return
	}
	versionID, err := uuid.Parse(r.PathValue("vid"))
	if err != nil {
		writeErr(w, r, vdmserr.Validation("version_id", "not a uuid"))
		return
	}
	pageNo, err := strconv.Atoi(r.PathValue("page"))
	if err != nil || pageNo < 1 {
		writeErr(w, r, vdmserr.Validation("page", "must be a positive integer"))
		return
	}
	if !h.requireAuthz(w, r) {
		return
	}
	if err := h.authz.AuthorizeOCRCorrection(r.Context(), docID, versionID); err != nil {
		writeErr(w, r, err)
		return
	}
	var body struct {
		CorrectedText string `json:"corrected_text"`
	}
	if derr := json.NewDecoder(r.Body).Decode(&body); derr != nil {
		writeErr(w, r, vdmserr.Validation("body", "invalid json"))
		return
	}
	if len(body.CorrectedText) > 1<<20 {
		writeErr(w, r, vdmserr.Validation("corrected_text", "too large (max 1 MiB)"))
		return
	}
	// corrected_by is nullable — record the user when present, else leave null.
	var correctedBy *uuid.UUID
	if uid, uerr := auth.GetUserID(r.Context()); uerr == nil && uid != uuid.Nil {
		correctedBy = &uid
	}
	ctx := r.Context()
	var updated int64
	err = database.WithTenantTx(ctx, h.pool, tenantID, func(tx pgx.Tx) error {
		ct, eerr := tx.Exec(ctx, `
			UPDATE ocr_results
			   SET corrected_text = $3, corrected_by = $4, corrected_at = NOW()
			 WHERE tenant_id = $1 AND version_id = $2 AND page_number = $5
		`, tenantID, versionID, body.CorrectedText, correctedBy, pageNo)
		if eerr != nil {
			return eerr
		}
		updated = ct.RowsAffected()
		return nil
	})
	if err != nil {
		h.log.Error().Err(err).Str("version", versionID.String()).Int("page", pageNo).Msg("ocr correct failed")
		writeErr(w, r, err)
		return
	}
	if updated == 0 {
		writeErr(w, r, vdmserr.NotFound("ocr page not found"))
		return
	}
	writeJSONStatus(w, http.StatusOK, map[string]any{"status": "saved", "page_number": pageNo})
}
