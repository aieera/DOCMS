//go:build integration

package service

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/signature/internal/repository/repotest"
)

// The PDF check reads the version's stored type under the caller's tenant
// (dms_app, NOBYPASSRLS), and the version must belong to the document.
func TestRequirePDFVersion(t *testing.T) {
	f := newSvcFixture(t)
	ctx := context.Background()
	setMIME := func(ver uuid.UUID, mime any) {
		_, err := f.db.Super.Exec(ctx, `UPDATE document_versions SET mime_type = $1 WHERE tenant_id = $2 AND id = $3`, mime, f.tenant.ID, ver)
		require.NoError(t, err)
	}
	check := func(doc, ver uuid.UUID) error {
		return f.svc.RequirePDFVersion(ctx, f.tenant.ID.String(), doc.String(), ver.String())
	}

	setMIME(f.ver, "application/pdf")
	require.NoError(t, check(f.doc, f.ver))

	for _, mime := range []any{"image/jpeg", "text/plain", nil} {
		setMIME(f.ver, mime)
		err := check(f.doc, f.ver)
		require.True(t, errors.Is(err, ErrNotPDF), "mime %v: err = %v", mime, err)
	}

	setMIME(f.ver, "application/pdf")
	otherDoc, otherVer := repotest.SeedDocument(ctx, t, f.db.Super, f.tenant.ID, f.tenant.Owner)
	require.True(t, errors.Is(check(otherDoc, f.ver), ErrInvalidRequest), "a version of another document")
	require.True(t, errors.Is(check(f.doc, otherVer), ErrInvalidRequest), "a version of another document")
	require.True(t, errors.Is(check(f.doc, uuid.New()), ErrInvalidRequest), "an unknown version")

	// Another tenant's version is invisible under RLS: the same refusal.
	other := repotest.SeedTenant(ctx, t, f.db.Super)
	err := f.svc.RequirePDFVersion(ctx, other.ID.String(), f.doc.String(), f.ver.String())
	require.True(t, errors.Is(err, ErrInvalidRequest), "cross-tenant: err = %v", err)

	require.True(t, errors.Is(f.svc.RequirePDFVersion(ctx, f.tenant.ID.String(), "not-a-uuid", f.ver.String()), ErrInvalidRequest))
}
