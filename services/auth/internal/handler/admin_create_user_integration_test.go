//go:build integration

// Admin password management — POST /api/v1/admin/users takes an optional
// must_change_password. This proves the JSON field is plumbed to the service:
// with the tenant default ON, an explicit false stores false and an absent
// field stores true (the default). The stored column is read back, so a field
// that is decoded and then dropped would fail here.
package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestCreateUserMustChangeOverHTTP(t *testing.T) {
	f := newPolicyFixture(t)
	env := integrationEnv(t)

	put := f.as("admin", http.MethodPut, policyAdminPath,
		`{"min_length":12,"require_upper":true,"require_lower":true,"require_digit":true,"require_special":true,"require_change_on_admin_set":true}`)
	require.Equal(t, http.StatusOK, put.Code, put.Body.String())

	create := func(t *testing.T, extra string) string {
		t.Helper()
		email := "mustchg-" + uuid.NewString()[:8] + "@example.com"
		body := `{"email":"` + email + `","password":"Correct-Horse-9!","display_name":"Must Change","role":"member"` + extra + `}`
		rec := f.as("admin", http.MethodPost, "/api/v1/admin/users", body)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var resp struct {
			User struct {
				ID string `json:"id"`
			} `json:"user"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp), rec.Body.String())
		require.NotEmpty(t, resp.User.ID)
		return resp.User.ID
	}
	stored := func(t *testing.T, id string) bool {
		t.Helper()
		var must bool
		require.NoError(t, env.Pool.QueryRow(context.Background(),
			`SELECT password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
			f.tenant, id).Scan(&must))
		return must
	}

	t.Run("explicit false overrides the tenant default", func(t *testing.T) {
		require.False(t, stored(t, create(t, `,"must_change_password":false`)))
	})
	t.Run("an absent field takes the tenant default", func(t *testing.T) {
		require.True(t, stored(t, create(t, ``)))
	})
	t.Run("an explicit true is stored", func(t *testing.T) {
		require.True(t, stored(t, create(t, `,"must_change_password":true`)))
	})
}
