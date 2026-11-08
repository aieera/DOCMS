package handler

// DEF-15: GET /api/v1/documents/{id}/versions/{vid}/ocr returned a version's
// full text to any authenticated tenant user who knew the version id. It had
// no per-document check and no version-to-document binding. These tests run
// without a database: the handler's pool is nil, so they also prove the
// authorisation decision is taken before any read. Allowed reads, the
// version binding, redaction sources and the API-key path run against real
// Postgres in ocr_handler_integration_test.go.

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

// recordingOCRAuthz answers every check with err and records which check
// ran on which (document, version).
type recordingOCRAuthz struct {
	err     error
	calls   [][2]uuid.UUID
	methods []string
}

func (a *recordingOCRAuthz) record(method string, docID, versionID uuid.UUID) error {
	a.calls = append(a.calls, [2]uuid.UUID{docID, versionID})
	a.methods = append(a.methods, method)
	return a.err
}

func (a *recordingOCRAuthz) EnsureCanDownloadVersion(_ context.Context, docID, versionID uuid.UUID) error {
	return a.record("read", docID, versionID)
}

func (a *recordingOCRAuthz) AuthorizeOCRRerun(_ context.Context, docID, versionID uuid.UUID) error {
	return a.record("rerun", docID, versionID)
}

func (a *recordingOCRAuthz) AuthorizeOCRCorrection(_ context.Context, docID, versionID uuid.UUID) error {
	return a.record("correct", docID, versionID)
}

func serveOCRAs(t *testing.T, h *OCRHandler, method, path, body, role string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	h.Register(mux)
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
	}
	if role != "" {
		tenant := uuid.Must(uuid.NewV7())
		req = req.WithContext(auth.WithUser(req.Context(), auth.UserInfo{
			ID: uuid.Must(uuid.NewV7()), TenantID: tenant, Role: role,
		}))
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func serveOCRRead(t *testing.T, h *OCRHandler, path string, withUser bool) *httptest.ResponseRecorder {
	t.Helper()
	role := ""
	if withUser {
		role = "member"
	}
	return serveOCRAs(t, h, http.MethodGet, path, "", role)
}

func ocrPath(doc, version string) string {
	return "/api/v1/documents/" + doc + "/versions/" + version + "/ocr"
}

func TestOCRRead_ChecksTheDocumentAndVersionFromThePath(t *testing.T) {
	doc, version := uuid.New(), uuid.New()
	authz := &recordingOCRAuthz{err: vdmserr.ErrNotFound}
	rec := serveOCRRead(t, NewOCRHandler(nil, authz, zerolog.Nop()), ocrPath(doc.String(), version.String()), true)

	require.Equal(t, [][2]uuid.UUID{{doc, version}}, authz.calls)
	require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
}

func TestOCRRead_DeniedOrPolicyDownIsDecidedBeforeAnyRead(t *testing.T) {
	// The service answers ErrNotFound both for "no view permission" and
	// for "policy unavailable" (fail closed), so existence never leaks.
	// ErrForbidden is the redaction-source case: the caller can see the
	// document but not its unredacted original.
	for name, tc := range map[string]struct {
		err  error
		code int
	}{
		"no view / policy unavailable": {vdmserr.ErrNotFound, http.StatusNotFound},
		"no view_unredacted":           {vdmserr.ErrForbidden, http.StatusForbidden},
	} {
		t.Run(name, func(t *testing.T) {
			authz := &recordingOCRAuthz{err: tc.err}
			// pool is nil: reaching queryOCR would panic.
			rec := serveOCRRead(t, NewOCRHandler(nil, authz, zerolog.Nop()),
				ocrPath(uuid.NewString(), uuid.NewString()), true)
			require.Equal(t, tc.code, rec.Code, rec.Body.String())
			require.Len(t, authz.calls, 1)
		})
	}
}

func TestOCRRead_WithoutAnAuthorizerRefusesToServe(t *testing.T) {
	rec := serveOCRRead(t, NewOCRHandler(nil, nil, zerolog.Nop()),
		ocrPath(uuid.NewString(), uuid.NewString()), true)
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
}

func TestOCRRead_RejectsBadInputBeforeTheCheck(t *testing.T) {
	authz := &recordingOCRAuthz{}
	h := NewOCRHandler(nil, authz, zerolog.Nop())

	rec := serveOCRRead(t, h, ocrPath("not-a-uuid", uuid.NewString()), true)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	rec = serveOCRRead(t, h, ocrPath(uuid.NewString(), "not-a-uuid"), true)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	rec = serveOCRRead(t, h, ocrPath(uuid.NewString(), uuid.NewString()), false)
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	require.Empty(t, authz.calls)
}

// ---- re-OCR trigger and page correction (round 4) ---------------------------
//
// Both are role-gated (owner / admin / compliance_officer) and now also run a
// per-document check before any DB work: edit on the document and the version
// belonging to it, plus no legal hold for the correction. pool is nil here,
// so reaching the outbox or the UPDATE would panic.

func TestOCRRerun_RoleRefusedBeforeTheDocumentCheck(t *testing.T) {
	authz := &recordingOCRAuthz{}
	rec := serveOCRAs(t, NewOCRHandler(nil, authz, zerolog.Nop()), http.MethodPost,
		ocrPath(uuid.NewString(), uuid.NewString())+"/rerun", "", "member")
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.Empty(t, authz.calls)
}

func TestOCRRerun_DocumentCheckDecidesBeforeAnyWrite(t *testing.T) {
	doc, version := uuid.New(), uuid.New()
	for name, tc := range map[string]struct {
		err  error
		code int
	}{
		"no edit / policy down":        {vdmserr.ErrForbidden, http.StatusForbidden},
		"version of another / deleted": {vdmserr.ErrNotFound, http.StatusNotFound},
		"legal hold":                   {vdmserr.ErrLegalHold, http.StatusLocked},
	} {
		t.Run(name, func(t *testing.T) {
			authz := &recordingOCRAuthz{err: tc.err}
			rec := serveOCRAs(t, NewOCRHandler(nil, authz, zerolog.Nop()), http.MethodPost,
				ocrPath(doc.String(), version.String())+"/rerun", "", "admin")
			require.Equal(t, tc.code, rec.Code, rec.Body.String())
			require.Equal(t, []string{"rerun"}, authz.methods)
			require.Equal(t, [][2]uuid.UUID{{doc, version}}, authz.calls)
		})
	}
}

func TestOCRCorrect_RoleRefusedBeforeTheDocumentCheck(t *testing.T) {
	authz := &recordingOCRAuthz{}
	rec := serveOCRAs(t, NewOCRHandler(nil, authz, zerolog.Nop()), http.MethodPatch,
		ocrPath(uuid.NewString(), uuid.NewString())+"/2", `{"corrected_text":"x"}`, "member")
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	require.Empty(t, authz.calls)
}

func TestOCRCorrect_DocumentCheckDecidesBeforeAnyWrite(t *testing.T) {
	doc, version := uuid.New(), uuid.New()
	for name, tc := range map[string]struct {
		err  error
		code int
	}{
		"no edit / policy down":        {vdmserr.ErrForbidden, http.StatusForbidden},
		"version of another / deleted": {vdmserr.ErrNotFound, http.StatusNotFound},
		"legal hold":                   {vdmserr.ErrLegalHold, http.StatusLocked},
	} {
		t.Run(name, func(t *testing.T) {
			authz := &recordingOCRAuthz{err: tc.err}
			rec := serveOCRAs(t, NewOCRHandler(nil, authz, zerolog.Nop()), http.MethodPatch,
				ocrPath(doc.String(), version.String())+"/2", `{"corrected_text":"fixed"}`, "admin")
			require.Equal(t, tc.code, rec.Code, rec.Body.String())
			require.Equal(t, []string{"correct"}, authz.methods)
			require.Equal(t, [][2]uuid.UUID{{doc, version}}, authz.calls)
		})
	}
}

func TestOCRCorrect_BadInputIsRejectedBeforeTheCheck(t *testing.T) {
	authz := &recordingOCRAuthz{}
	h := NewOCRHandler(nil, authz, zerolog.Nop())
	for _, path := range []string{
		ocrPath("not-a-uuid", uuid.NewString()) + "/1",
		ocrPath(uuid.NewString(), "not-a-uuid") + "/1",
		ocrPath(uuid.NewString(), uuid.NewString()) + "/0",
	} {
		rec := serveOCRAs(t, h, http.MethodPatch, path, `{"corrected_text":"x"}`, "admin")
		require.Equal(t, http.StatusBadRequest, rec.Code, path)
	}
	require.Empty(t, authz.calls)
}

func TestOCRWrites_WithoutAnAuthorizerRefuse(t *testing.T) {
	h := NewOCRHandler(nil, nil, zerolog.Nop())
	rec := serveOCRAs(t, h, http.MethodPost, ocrPath(uuid.NewString(), uuid.NewString())+"/rerun", "", "admin")
	require.Equal(t, http.StatusInternalServerError, rec.Code)
	rec = serveOCRAs(t, h, http.MethodPatch, ocrPath(uuid.NewString(), uuid.NewString())+"/1", `{"corrected_text":"x"}`, "admin")
	require.Equal(t, http.StatusInternalServerError, rec.Code)
}
