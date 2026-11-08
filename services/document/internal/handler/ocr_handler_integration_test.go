//go:build integration

// DEF-15: the OCR read (GET /api/v1/documents/{id}/versions/{vid}/ocr), the
// endpoint ADR 0124 sends event receivers to, over real Postgres and the real
// DocumentService. Only the policy service is stubbed.
package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/testutil"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/document/internal/compliance"
	"github.com/aieera/sedoc/services/document/internal/repository"
	"github.com/aieera/sedoc/services/document/internal/service"
)

// ocrPolicy allows every action except the denied ones; with err set, every
// call fails (the policy service is unavailable).
type ocrPolicy struct {
	denied map[string]bool
	err    error
}

func (p ocrPolicy) CheckPermission(_ context.Context, in *sedocv1.CheckPermissionRequest, _ ...grpc.CallOption) (*sedocv1.CheckPermissionResponse, error) {
	if p.err != nil {
		return nil, p.err
	}
	return &sedocv1.CheckPermissionResponse{Allowed: !p.denied[in.GetAction()]}, nil
}

func (p ocrPolicy) BatchCheckPermission(_ context.Context, in *sedocv1.BatchCheckPermissionRequest, _ ...grpc.CallOption) (*sedocv1.BatchCheckPermissionResponse, error) {
	if p.err != nil {
		return nil, p.err
	}
	out := &sedocv1.BatchCheckPermissionResponse{}
	for _, c := range in.GetChecks() {
		out.Results = append(out.Results, &sedocv1.CheckPermissionResponse{Allowed: !p.denied[c.GetAction()]})
	}
	return out, nil
}

func (h *proxyHarness) ocrHandler(policy service.PermissionChecker) *OCRHandler {
	return NewOCRHandler(h.pool, service.New(h.pool, repository.New(h.pool), policy, zerolog.Nop()), zerolog.Nop())
}

// ensureOCRLedger applies the intelligence migration that owns
// ocr_processed_events, the status the read reports. It is verbatim, as in
// production's shared database; the document track alone does not create it.
func (h *proxyHarness) ensureOCRLedger(t *testing.T) {
	t.Helper()
	ddl, err := os.ReadFile("../../../intelligence/migrations/000001_ocr_processed_events.up.sql")
	require.NoError(t, err)
	_, err = h.pool.Exec(h.ctx, string(ddl))
	require.NoError(t, err)
}

func (h *proxyHarness) seedOCR(t *testing.T, versionID uuid.UUID, pages ...string) {
	t.Helper()
	var exists bool
	require.NoError(t, h.pool.QueryRow(h.ctx, `SELECT to_regclass('ocr_processed_events') IS NOT NULL`).Scan(&exists))
	if !exists {
		h.ensureOCRLedger(t)
	}
	for i, text := range pages {
		_, err := h.pool.Exec(h.ctx, `
			INSERT INTO ocr_results (tenant_id, version_id, page_number, text_content, confidence)
			VALUES ($1, $2, $3, $4, 0.99)`, h.tenant, versionID, i+1, text)
		require.NoError(t, err)
	}
}

// addVersion attaches one more version (over a fresh blob) to docID.
func (h *proxyHarness) addVersion(t *testing.T, docID uuid.UUID, name string) uuid.UUID {
	t.Helper()
	session, blob := uuid.New(), uuid.New()
	key := fmt.Sprintf("%s/2026/11/%s/%s.pdf", h.tenant, session, name)
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO content_blobs (id, tenant_id, sha256_hash, storage_region, storage_bucket, storage_key, size_bytes, mime_type)
		VALUES ($1, $2, $3, 'us-east-1', 'dms-us-east-1-hot', $4, 512, 'application/pdf')`,
		blob, h.tenant, fmt.Sprintf("%064x", blob[:]), key)
	require.NoError(t, err)
	_, err = h.pool.Exec(h.ctx, `
		INSERT INTO upload_sessions (tenant_id, id, filename, total_size, mime_type, upload_type,
		                             storage_region, status, created_by, completed_at, expires_at, content_blob_id)
		VALUES ($1, $2, 'f.pdf', 512, 'application/pdf', 'single', 'us-east-1', 'completed', $3,
		        now(), now() + interval '1 hour', $4)`, h.tenant, session, h.caller.ID, blob)
	require.NoError(t, err)
	v, err := h.svc.CreateVersion(h.callCtx(), &service.CreateVersionInput{DocumentID: docID, ContentBlobID: blob})
	require.NoError(t, err)
	return v.ID
}

func serveOCR(t *testing.T, handler http.Handler, req *http.Request) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func (h *proxyHarness) ocrRequest(docID, versionID uuid.UUID) *http.Request {
	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/documents/%s/versions/%s/ocr", docID, versionID), nil)
	return req.WithContext(auth.WithUser(auth.SetTenantID(h.ctx, h.tenant), h.caller))
}

func ocrMux(handler *OCRHandler) *http.ServeMux {
	mux := http.NewServeMux()
	handler.Register(mux)
	return mux
}

func TestOCRRead_ViewerGetsThePages(t *testing.T) {
	h := newProxyHarness(t)
	doc, version := h.docWithVersion(t, "contract")
	h.seedOCR(t, version, "page one: indemnification", "page two: governing law")
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO ocr_processed_events (tenant_id, event_id, document_id, version_id, status)
		VALUES ($1, $2, $3, $4, 'completed')`, h.tenant, uuid.New(), doc, version)
	require.NoError(t, err)

	rec := serveOCR(t, ocrMux(h.ocrHandler(allowPolicy{})), h.ocrRequest(doc, version))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "page one: indemnification")
	require.Contains(t, rec.Body.String(), `"total_pages":2`)
	require.Contains(t, rec.Body.String(), `"status":"completed"`)
}

func TestOCRRead_NoViewPermissionAndPolicyDownAre404WithoutText(t *testing.T) {
	h := newProxyHarness(t)
	doc, version := h.docWithVersion(t, "secret")
	h.seedOCR(t, version, "the merger closes on friday")

	for name, policy := range map[string]ocrPolicy{
		"no view permission": {denied: map[string]bool{"view": true}},
		"policy unavailable": {err: errors.New("policy service unavailable")},
	} {
		t.Run(name, func(t *testing.T) {
			rec := serveOCR(t, ocrMux(h.ocrHandler(policy)), h.ocrRequest(doc, version))
			require.Equal(t, http.StatusNotFound, rec.Code, "fail closed, and do not reveal the document exists")
			require.NotContains(t, rec.Body.String(), "merger")
		})
	}
}

// The version-to-document binding: view on A must not read the text of B's
// version through /documents/{A}/versions/{versionOfB}/ocr.
func TestOCRRead_VersionOfAnotherDocumentIs404(t *testing.T) {
	h := newProxyHarness(t)
	docA, versionA := h.docWithVersion(t, "a")
	docB, versionB := h.docWithVersion(t, "b")
	h.seedOCR(t, versionA, "text of A")
	h.seedOCR(t, versionB, "text of B")
	mux := ocrMux(h.ocrHandler(allowPolicy{}))

	rec := serveOCR(t, mux, h.ocrRequest(docA, versionB))
	require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
	require.NotContains(t, rec.Body.String(), "text of B")

	rec = serveOCR(t, mux, h.ocrRequest(docB, versionB))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "text of B")
}

// The OCR text of a redaction SOURCE is the unredacted original: it follows
// the same view_unredacted rule as downloading that version's bytes.
func TestOCRRead_RedactionSourceNeedsViewUnredacted(t *testing.T) {
	h := newProxyHarness(t)
	doc, source := h.docWithVersion(t, "medical")
	redacted := h.addVersion(t, doc, "medical-redacted")
	h.seedOCR(t, source, "patient SSN 123-45-6789")
	h.seedOCR(t, redacted, "patient SSN [REDACTED]")
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO redaction_jobs (tenant_id, document_id, source_version_id, redacted_version_id, status, applied_by)
		VALUES ($1, $2, $3, $4, 'completed', $5)`, h.tenant, doc, source, redacted, h.caller.ID)
	require.NoError(t, err)

	viewOnly := ocrMux(h.ocrHandler(ocrPolicy{denied: map[string]bool{"view_unredacted": true}}))
	rec := serveOCR(t, viewOnly, h.ocrRequest(doc, source))
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.NotContains(t, rec.Body.String(), "123-45-6789")
	rec = serveOCR(t, viewOnly, h.ocrRequest(doc, redacted))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "[REDACTED]")

	rec = serveOCR(t, ocrMux(h.ocrHandler(allowPolicy{})), h.ocrRequest(doc, source))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "123-45-6789")
}

// A version id of ANOTHER document is 404 on every version read, whatever that
// version is. The redaction-source rule (403 without view_unredacted) judges
// the version id alone, so it used to run before the version was bound to the
// document: a caller with view on A got 403 for /documents/A/versions/{vB}
// when vB was a redaction source and 404 when it was not, which told them one
// bit about a version of a document they cannot see.
func TestVersionOfAnotherDocument_RedactionSourceIs404NotForbidden(t *testing.T) {
	h := newProxyHarness(t)
	docA, versionA := h.docWithVersion(t, "a")
	docB, sourceB := h.docWithVersion(t, "b-medical")
	redactedB := h.addVersion(t, docB, "b-medical-redacted")
	plainB := h.addVersion(t, docB, "b-plain")
	h.seedOCR(t, versionA, "text of A")
	h.seedOCR(t, sourceB, "patient SSN 123-45-6789")
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO redaction_jobs (tenant_id, document_id, source_version_id, redacted_version_id, status, applied_by)
		VALUES ($1, $2, $3, $4, 'completed', $5)`, h.tenant, docB, sourceB, redactedB, h.caller.ID)
	require.NoError(t, err)

	// The caller may view documents but holds no view_unredacted.
	policy := ocrPolicy{denied: map[string]bool{"view_unredacted": true}}
	mux := ocrMux(h.ocrHandler(policy))
	svc := service.New(h.pool, repository.New(h.pool), policy, zerolog.Nop())

	for name, vid := range map[string]uuid.UUID{
		"redaction source of another document": sourceB,
		"redacted version of another document": redactedB,
		"plain version of another document":    plainB,
	} {
		t.Run(name, func(t *testing.T) {
			rec := serveOCR(t, mux, h.ocrRequest(docA, vid))
			require.Equal(t, http.StatusNotFound, rec.Code, "OCR read: %s", rec.Body.String())
			require.NotContains(t, rec.Body.String(), "123-45-6789")

			err := svc.EnsureCanDownloadVersion(auth.WithUser(auth.SetTenantID(h.ctx, h.tenant), h.caller), docA, vid)
			require.ErrorIs(t, err, vdmserr.ErrNotFound, "EnsureCanDownloadVersion")
		})
	}

	// Through its own document the same source version is still the
	// view_unredacted rule's to judge: 403 without it, 200 for the redacted copy.
	rec := serveOCR(t, mux, h.ocrRequest(docB, sourceB))
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	rec = serveOCR(t, mux, h.ocrRequest(docB, redactedB))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
}

// newOCRAPIKeyHarness is newProxyHarness plus the auth migration track, which
// owns auth_lookup_api_key_by_hash (APIKeyAuth's lookup). The order is the
// one scripts/migrate-all.sh uses: document, then auth.
func newOCRAPIKeyHarness(t *testing.T) *proxyHarness {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	t.Cleanup(cancel)
	dsn, clean, err := testutil.NewPostgresContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(clean)
	require.NoError(t, database.RunMigrations(dsn, "../../migrations"))
	require.NoError(t, database.RunServiceMigrations(dsn, "../../../auth/migrations", "auth"))
	cfg := database.DefaultPoolConfig()
	cfg.SkipRLSPostureCheck = true
	pool, err := database.NewPool(ctx, dsn, cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	h := &proxyHarness{ctx: ctx, pool: pool, tenant: uuid.Must(uuid.NewV7())}
	h.svc = service.New(pool, repository.New(pool), allowPolicy{}, zerolog.Nop())
	user := uuid.Must(uuid.NewV7())
	h.caller = auth.UserInfo{ID: user, TenantID: h.tenant, Role: "admin"}
	_, err = pool.Exec(ctx, `
		INSERT INTO organizations (id, name, slug, plan, primary_region)
		VALUES ($1, 'OCR Org', $2, 'standard', 'us-east-1')`, h.tenant, "ocr-"+h.tenant.String()[:8])
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		INSERT INTO users (tenant_id, id, email, display_name, role, status)
		VALUES ($1, $2, $3, 'OCR User', 'admin', 'active')`, h.tenant, user, "ocr-"+user.String()[:8]+"@test.local")
	require.NoError(t, err)
	h.wsID = h.seedWorkspace(t, "us-east-1")
	folder, err := h.svc.CreateFolder(h.callCtx(), &service.CreateFolderInput{WorkspaceID: h.wsID, Name: "Root"})
	require.NoError(t, err)
	h.folderID = folder.ID
	return h
}

func (h *proxyHarness) seedAPIKey(t *testing.T, scopes []string) string {
	t.Helper()
	token := "vdms_" + uuid.NewString()
	sum := sha256.Sum256([]byte(token))
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO api_keys (tenant_id, id, user_id, name, key_hash, key_prefix, scopes)
		VALUES ($1, $2, $3, 'erp', $4, $5, $6)`,
		h.tenant, uuid.Must(uuid.NewV7()), h.caller.ID, hex.EncodeToString(sum[:]), token[:12], scopes)
	require.NoError(t, err)
	return token
}

// API keys: the route is mounted behind OCRReadAuth, exactly as
// cmd/server/main.go mounts it. A documents:read key reads the text as its
// owning user, still behind the per-document check. A key without that
// scope, or no credentials, gets nothing.
func TestOCRRead_APIKeyWithDocumentsReadScope(t *testing.T) {
	h := newOCRAPIKeyHarness(t)
	doc, version := h.docWithVersion(t, "erp-invoice")
	h.seedOCR(t, version, "Invoice INV-1001 total 4,200.00")
	readKey := h.seedAPIKey(t, []string{"documents:read"})
	writeKey := h.seedAPIKey(t, []string{"documents:write"})

	route := func(policy service.PermissionChecker) http.Handler {
		return OCRReadAuth(h.pool)(ocrMux(h.ocrHandler(policy)))
	}
	request := func(token string) *http.Request {
		req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/documents/%s/versions/%s/ocr", doc, version), nil)
		req = req.WithContext(h.ctx)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		return req
	}

	rec := serveOCR(t, route(allowPolicy{}), request(readKey))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "INV-1001")

	rec = serveOCR(t, route(ocrPolicy{denied: map[string]bool{"view": true}}), request(readKey))
	require.Equal(t, http.StatusNotFound, rec.Code, "the key acts as its owner: no view, no text")
	require.NotContains(t, rec.Body.String(), "INV-1001")

	rec = serveOCR(t, route(allowPolicy{}), request(writeKey))
	require.Equal(t, http.StatusForbidden, rec.Code, "missing scope documents:read")

	rec = serveOCR(t, route(allowPolicy{}), request(""))
	require.Equal(t, http.StatusUnauthorized, rec.Code)
}

// ---- re-OCR trigger and page correction (round 4) ---------------------------

func (h *proxyHarness) asRole(role string) auth.UserInfo {
	u := h.caller
	u.Role = role
	return u
}

func (h *proxyHarness) ocrWrite(method string, user auth.UserInfo, docID, versionID uuid.UUID, suffix, body string) *http.Request {
	var req *http.Request
	path := fmt.Sprintf("/api/v1/documents/%s/versions/%s/ocr%s", docID, versionID, suffix)
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
	}
	return req.WithContext(auth.WithUser(auth.SetTenantID(h.ctx, h.tenant), user))
}

func (h *proxyHarness) manualReruns(t *testing.T, versionID uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.version.uploaded.v1'
		   AND aggregate_id = $2 AND payload->>'reason' = 'manual_rerun'`,
		h.tenant, versionID).Scan(&n))
	return n
}

func (h *proxyHarness) correctedText(t *testing.T, versionID uuid.UUID, page int) *string {
	t.Helper()
	var out *string
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT corrected_text FROM ocr_results WHERE tenant_id = $1 AND version_id = $2 AND page_number = $3`,
		h.tenant, versionID, page).Scan(&out))
	return out
}

// Rerun: the role gate stays, and edit on the document (the action
// POST /documents/{id}/reprocess checks) plus the version binding now apply.
func TestOCRRerun_EditOnTheDocumentAndItsOwnVersion(t *testing.T) {
	h := newProxyHarness(t)
	docA, versionA := h.docWithVersion(t, "a")
	_, versionB := h.docWithVersion(t, "b")
	allow := ocrMux(h.ocrHandler(allowPolicy{}))

	rec := serveOCR(t, allow, h.ocrWrite(http.MethodPost, h.caller, docA, versionA, "/rerun", ""))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	require.Equal(t, 1, h.manualReruns(t, versionA))

	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPost, h.caller, docA, versionB, "/rerun", ""))
	require.Equal(t, http.StatusNotFound, rec.Code, "another document's version: %s", rec.Body.String())
	require.Zero(t, h.manualReruns(t, versionB))

	noEdit := ocrMux(h.ocrHandler(ocrPolicy{denied: map[string]bool{"edit": true}}))
	rec = serveOCR(t, noEdit, h.ocrWrite(http.MethodPost, h.caller, docA, versionA, "/rerun", ""))
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())

	down := ocrMux(h.ocrHandler(ocrPolicy{err: errors.New("policy service unavailable")}))
	rec = serveOCR(t, down, h.ocrWrite(http.MethodPost, h.caller, docA, versionA, "/rerun", ""))
	require.Equal(t, http.StatusForbidden, rec.Code, "fail closed: %s", rec.Body.String())

	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPost, h.asRole("member"), docA, versionA, "/rerun", ""))
	require.Equal(t, http.StatusForbidden, rec.Code, "role gate: %s", rec.Body.String())

	require.Equal(t, 1, h.manualReruns(t, versionA), "only the allowed call queued a re-OCR")
}

// Correction: role gate, edit on the document, the version binding, and no
// legal hold. Only the allowed call writes.
func TestOCRCorrect_EditVersionBindingAndLegalHold(t *testing.T) {
	h := newProxyHarness(t)
	docA, versionA := h.docWithVersion(t, "a")
	docB, versionB := h.docWithVersion(t, "b")
	h.seedOCR(t, versionA, "teh quick brown fox")
	h.seedOCR(t, versionB, "jumps ovr the dog")
	allow := ocrMux(h.ocrHandler(allowPolicy{}))
	body := `{"corrected_text":"the quick brown fox"}`

	rec := serveOCR(t, allow, h.ocrWrite(http.MethodPatch, h.caller, docA, versionA, "/1", body))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.JSONEq(t, `{"status":"saved","page_number":1}`, rec.Body.String())
	require.Equal(t, "the quick brown fox", *h.correctedText(t, versionA, 1))

	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPatch, h.caller, docA, versionB, "/1", body))
	require.Equal(t, http.StatusNotFound, rec.Code, "another document's version: %s", rec.Body.String())
	require.Nil(t, h.correctedText(t, versionB, 1))

	noEdit := ocrMux(h.ocrHandler(ocrPolicy{denied: map[string]bool{"edit": true}}))
	rec = serveOCR(t, noEdit, h.ocrWrite(http.MethodPatch, h.caller, docB, versionB, "/1", body))
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.Nil(t, h.correctedText(t, versionB, 1))

	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPatch, h.asRole("member"), docB, versionB, "/1", body))
	require.Equal(t, http.StatusForbidden, rec.Code, "role gate: %s", rec.Body.String())
	require.Nil(t, h.correctedText(t, versionB, 1))

	_, err := h.pool.Exec(h.ctx, `UPDATE documents SET lifecycle_state = 'legal_hold' WHERE tenant_id = $1 AND id = $2`,
		h.tenant, docB)
	require.NoError(t, err)
	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPatch, h.caller, docB, versionB, "/1", body))
	require.Equal(t, http.StatusLocked, rec.Code, "a held document's transcription is frozen: %s", rec.Body.String())
	require.Nil(t, h.correctedText(t, versionB, 1))

	rec = serveOCR(t, allow, h.ocrWrite(http.MethodPatch, h.caller, docA, versionA, "/9", body))
	require.Equal(t, http.StatusNotFound, rec.Code, "no such page: %s", rec.Body.String())
}

func (h *proxyHarness) seedSession(t *testing.T) string {
	t.Helper()
	token := "sess-" + uuid.NewString()
	sum := sha256.Sum256([]byte(token))
	_, err := h.pool.Exec(h.ctx, `
		INSERT INTO sessions (tenant_id, user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, now() + interval '1 hour')`,
		h.tenant, h.caller.ID, hex.EncodeToString(sum[:]))
	require.NoError(t, err)
	return token
}

// The routes as cmd/server/main.go mounts them (OCRHandler.Mount). PATCH used
// to be registered only on the handler's own mux and never mounted, so the
// web's correction call (web/src/api/ocr.ts correctOCRPage: PATCH
// /documents/{id}/versions/{vid}/ocr/{page}, {"corrected_text"}) fell through
// to the gRPC-gateway catch-all.
func TestOCRRoutes_MountedWithTheirChains(t *testing.T) {
	h := newOCRAPIKeyHarness(t)
	doc, version := h.docWithVersion(t, "mounted")
	h.seedOCR(t, version, "recieved with thanks")
	root := http.NewServeMux()
	h.ocrHandler(allowPolicy{}).Mount(root, h.pool)
	session := h.seedSession(t)
	readKey := h.seedAPIKey(t, []string{"documents:read"})
	writeKey := h.seedAPIKey(t, []string{"documents:write"})

	csrfPair := true
	patch := func(token string, cookie bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPatch,
			fmt.Sprintf("/api/v1/documents/%s/versions/%s/ocr/1", doc, version),
			strings.NewReader(`{"corrected_text":"received with thanks"}`)).WithContext(h.ctx)
		switch {
		case cookie:
			// A cookie session's mutation carries the CSRF pair, as the
			// web client's does.
			req.AddCookie(&http.Cookie{Name: "dms_session", Value: token})
			if csrfPair {
				req.AddCookie(&http.Cookie{Name: "dms_csrf", Value: "csrf-pair"})
				req.Header.Set("X-CSRF-Token", "csrf-pair")
			}
		case token != "":
			req.Header.Set("Authorization", "Bearer "+token)
		}
		return serveOCR(t, root, req)
	}

	// A live session without the CSRF pair is refused before the handler.
	csrfPair = false
	require.Equal(t, http.StatusForbidden, patch(session, true).Code)
	require.Nil(t, h.correctedText(t, version, 1))
	csrfPair = true

	// The web client: an admin session.
	rec := patch(session, true)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "received with thanks", *h.correctedText(t, version, 1))

	// A read-only key cannot write. A write key authenticates, but an API
	// key is not a reviewer role.
	require.Equal(t, http.StatusForbidden, patch(readKey, false).Code)
	require.Equal(t, http.StatusForbidden, patch(writeKey, false).Code)
	require.Equal(t, http.StatusUnauthorized, patch("", false).Code)

	// The read is mounted behind its chain too.
	get := httptest.NewRequest(http.MethodGet,
		fmt.Sprintf("/api/v1/documents/%s/versions/%s/ocr", doc, version), nil).WithContext(h.ctx)
	get.Header.Set("Authorization", "Bearer "+readKey)
	rec = serveOCR(t, root, get)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "received with thanks", "the correction is served with the page")
}

// ---- legal hold freezes OCR re-runs too (round 5) ---------------------------
//
// A legal hold freezes the document, including its reviewed OCR corrections.
// So the re-OCR trigger and POST /documents/{id}/reprocess, which replace a
// version's ocr_results, are refused with the same 423 / "document is under
// legal hold" as the page correction, and nothing is queued.

func (h *proxyHarness) putOnHold(t *testing.T, docID uuid.UUID) {
	t.Helper()
	_, err := h.pool.Exec(h.ctx, `UPDATE documents SET lifecycle_state = 'legal_hold' WHERE tenant_id = $1 AND id = $2`,
		h.tenant, docID)
	require.NoError(t, err)
}

func (h *proxyHarness) uploadedEvents(t *testing.T, versionID uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.version.uploaded.v1' AND aggregate_id = $2`,
		h.tenant, versionID).Scan(&n))
	return n
}

func TestOCRRerun_RefusedUnderLegalHold(t *testing.T) {
	h := newProxyHarness(t)
	doc, version := h.docWithVersion(t, "held")
	mux := ocrMux(h.ocrHandler(allowPolicy{}))
	h.putOnHold(t, doc)

	rec := serveOCR(t, mux, h.ocrWrite(http.MethodPost, h.caller, doc, version, "/rerun", ""))
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "document is under legal hold")
	require.Zero(t, h.manualReruns(t, version), "no re-OCR may be queued for a held document")
}

func TestReprocess_RefusedUnderLegalHoldAllowedOtherwise(t *testing.T) {
	h := newProxyHarness(t)
	free, freeVersion := h.docWithVersion(t, "free")
	held, heldVersion := h.docWithVersion(t, "held")
	mux := http.NewServeMux()
	NewProcessingHandler(h.svc).Register(mux)
	reprocess := func(docID uuid.UUID) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/documents/%s/reprocess", docID), nil)
		return serveOCR(t, mux, req.WithContext(auth.WithUser(auth.SetTenantID(h.ctx, h.tenant), h.caller)))
	}

	before := h.uploadedEvents(t, freeVersion)
	rec := reprocess(free)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	require.Equal(t, before+1, h.uploadedEvents(t, freeVersion), "not held: the pipeline replay is queued")

	h.putOnHold(t, held)
	before = h.uploadedEvents(t, heldVersion)
	var statusBefore string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT COALESCE(processing_status,'') FROM documents WHERE tenant_id = $1 AND id = $2`,
		h.tenant, held).Scan(&statusBefore))

	rec = reprocess(held)
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "document is under legal hold")
	require.Equal(t, before, h.uploadedEvents(t, heldVersion), "nothing queued for a held document")
	var statusAfter string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT COALESCE(processing_status,'') FROM documents WHERE tenant_id = $1 AND id = $2`,
		h.tenant, held).Scan(&statusAfter))
	require.Equal(t, statusBefore, statusAfter, "the refused call changes nothing")
}

// ---- a compliance-API hold (a legal_hold_documents binding) freezes them too --
//
// Compliance-API holds never change lifecycle_state: the document stays
// draft/active and only a legal_hold_documents binding to an active legal_holds
// row marks it held. That is the common production path, and assertNotHeld has
// a separate branch for it (H-8). The tests above use the in-band legal_hold
// state only.

// bindComplianceHold holds docID the way POST /compliance/holds does and
// returns the hold id. The document's lifecycle_state is left alone.
func (h *proxyHarness) bindComplianceHold(t *testing.T, docID uuid.UUID) uuid.UUID {
	t.Helper()
	hold, err := compliance.NewHoldsService(h.pool).Create(h.ctx, h.tenant, h.caller.ID, compliance.CreateInput{
		Name: "Matter " + uuid.NewString()[:8], DocumentIDs: []uuid.UUID{docID},
	})
	require.NoError(t, err)
	var state string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT lifecycle_state FROM documents WHERE tenant_id = $1 AND id = $2`, h.tenant, docID).Scan(&state))
	require.NotEqual(t, "legal_hold", state, "a compliance-API hold must not change lifecycle_state")
	return hold.ID
}

func (h *proxyHarness) processingStatus(t *testing.T, docID uuid.UUID) string {
	t.Helper()
	var s string
	require.NoError(t, h.pool.QueryRow(h.ctx,
		`SELECT COALESCE(processing_status,'') FROM documents WHERE tenant_id = $1 AND id = $2`,
		h.tenant, docID).Scan(&s))
	return s
}

func TestOCRWrites_RefusedUnderComplianceHoldBinding(t *testing.T) {
	h := newProxyHarness(t)
	doc, version := h.docWithVersion(t, "bound")
	h.seedOCR(t, version, "teh quick brown fox")
	ocr := ocrMux(h.ocrHandler(allowPolicy{}))
	processing := http.NewServeMux()
	NewProcessingHandler(h.svc).Register(processing)
	reprocess := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/documents/%s/reprocess", doc), nil)
		return serveOCR(t, processing, req.WithContext(auth.WithUser(auth.SetTenantID(h.ctx, h.tenant), h.caller)))
	}
	correct := func() *httptest.ResponseRecorder {
		return serveOCR(t, ocr, h.ocrWrite(http.MethodPatch, h.caller, doc, version, "/1",
			`{"corrected_text":"the quick brown fox"}`))
	}
	rerun := func() *httptest.ResponseRecorder {
		return serveOCR(t, ocr, h.ocrWrite(http.MethodPost, h.caller, doc, version, "/rerun", ""))
	}

	holdID := h.bindComplianceHold(t, doc)
	uploadsBefore := h.uploadedEvents(t, version)
	statusBefore := h.processingStatus(t, doc)

	rec := rerun()
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "document is under legal hold")
	rec = reprocess()
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "document is under legal hold")
	rec = correct()
	require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), "document is under legal hold")

	require.Zero(t, h.manualReruns(t, version), "no re-OCR queued for a bound document")
	require.Equal(t, uploadsBefore, h.uploadedEvents(t, version), "nothing queued for a bound document")
	require.Equal(t, statusBefore, h.processingStatus(t, doc), "the refused calls change nothing")
	require.Nil(t, h.correctedText(t, version, 1), "the held transcription is frozen")

	// Releasing the hold through the compliance API unfreezes all three, so
	// the binding was the only reason for the refusals above.
	_, err := compliance.NewHoldsService(h.pool).Release(h.ctx, h.tenant, holdID, h.caller.ID,
		compliance.ReleaseInput{Reason: "matter closed", Approver: h.caller.ID})
	require.NoError(t, err)
	rec = correct()
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "the quick brown fox", *h.correctedText(t, version, 1))
	rec = rerun()
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	require.Equal(t, 1, h.manualReruns(t, version))
	rec = reprocess()
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
}
