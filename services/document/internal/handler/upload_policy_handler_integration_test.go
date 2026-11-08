//go:build integration
// +build integration

// The admin surface of the tenant upload policy over the real table: migrations
// 000060 and 000116, as the storage service reads them.
package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/testutil"
)

func TestUploadPolicyHandler_MaxFileSizeRoundTrip(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	t.Cleanup(cancel)
	dsn, cleanup, err := testutil.NewPostgresContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(cleanup)
	cfg := database.DefaultPoolConfig()
	cfg.SkipRLSPostureCheck = true
	pool, err := database.NewPool(ctx, dsn, cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	for _, f := range []string{"000060_tenant_upload_policy.up.sql", "000116_upload_policy_max_file_size.up.sql"} {
		up, err := os.ReadFile(filepath.Join("..", "..", "migrations", f))
		require.NoError(t, err)
		_, err = pool.Exec(ctx, string(up))
		require.NoError(t, err)
	}

	mux := http.NewServeMux()
	NewUploadPolicyHandler(pool).Register(mux)
	user := auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "owner"}
	call := func(method, body string) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1/admin/tenant/upload-policy", strings.NewReader(body))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req.WithContext(auth.WithUser(req.Context(), user)))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var out map[string]any
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
		return out
	}

	got := call(http.MethodGet, "")
	require.Contains(t, got, "max_file_size_bytes")
	require.Nil(t, got["max_file_size_bytes"], "a tenant with no row has no limit")

	got = call(http.MethodPut, `{"allowed_mime_types":["application/pdf"],"allowed_extensions":["pdf"],"max_file_size_bytes":10485760}`)
	require.EqualValues(t, 10485760, got["max_file_size_bytes"])

	got = call(http.MethodGet, "")
	require.EqualValues(t, 10485760, got["max_file_size_bytes"])
	require.Equal(t, []any{".pdf"}, got["allowed_extensions"])

	// Clearing the limit leaves the lists; clearing the lists leaves nothing.
	got = call(http.MethodPut, `{"allowed_mime_types":["application/pdf"],"allowed_extensions":[".pdf"],"max_file_size_bytes":null}`)
	require.Nil(t, got["max_file_size_bytes"])
	got = call(http.MethodGet, "")
	require.Nil(t, got["max_file_size_bytes"])
	require.Equal(t, []any{"application/pdf"}, got["allowed_mime_types"])
}
