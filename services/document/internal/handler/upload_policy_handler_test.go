package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/aieera/sedoc/pkg/auth"
)

func uploadPolicyAs(role string, r *http.Request) *http.Request {
	ctx := auth.WithUser(r.Context(), auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: role})
	return r.WithContext(ctx)
}

// A limit of zero or less would refuse every upload. Empty means no limit, so
// the only ways to say that are null or leaving the field out.
func TestUploadPolicyPut_RejectsANonPositiveLimit(t *testing.T) {
	mux := http.NewServeMux()
	NewUploadPolicyHandler(nil).Register(mux)
	for _, limit := range []string{"0", "-1"} {
		body := `{"allowed_mime_types":[],"allowed_extensions":[],"max_file_size_bytes":` + limit + `}`
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPut, "/api/v1/admin/tenant/upload-policy", strings.NewReader(body))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, uploadPolicyAs("owner", req.WithContext(context.Background())))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("limit %s: status %d, body %s", limit, rec.Code, rec.Body)
		}
		if !strings.Contains(rec.Body.String(), "max_file_size_bytes") {
			t.Fatalf("limit %s: error should name the field: %s", limit, rec.Body)
		}
	}
}
