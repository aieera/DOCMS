//go:build integration && prodposture
// +build integration,prodposture

// IRM license-check callback under the production RLS role.
//
// CheckLicense / OpenContent resolve a license by token hash BEFORE the
// tenant is known (the recipient may be external, with no session). The
// lookup used the raw pool and only worked because migration 000089's
// policy was fail-open for an empty tenant context. With the strict
// policy from migration 000109 the lookup goes through the SECURITY
// DEFINER function irm_lookup_license_by_token_hash; every later read and
// write runs in WithTenantTx.
//
// Run:
//
//	go test -tags "integration prodposture" -run '^TestProdPosture_IRMLicenseLookup$' ./internal/service/
package service_test

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
	pkgstorage "github.com/aieera/sedoc/pkg/storage"
	"github.com/aieera/sedoc/pkg/testutil"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func TestProdPosture_IRMLicenseLookup(t *testing.T) {
	testutil.AssertProdPosture(t)

	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	t.Cleanup(cancel)

	db := testutil.NewProdPostureDB(ctx, t, "../../migrations")
	f := seedIRMLicense(ctx, t, db.Super)
	other := seedIRMLicense(ctx, t, db.Super) // a second tenant's license

	repos := repository.New(db.App)
	docSvc := service.New(db.App, repos, stubPolicy{allow: true}, zerolog.Nop())
	irm := service.NewIRMService(db.App, repos, nil, nil, docSvc, zerolog.Nop())

	// Anonymous recipient: no tenant, no user on ctx.
	anon := context.Background()
	reason, res, err := irm.CheckLicense(anon, f.container, f.token, [16]byte{}, "iphash", "ua")
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason, "license must resolve under dms_app NOBYPASSRLS")
	require.NotNil(t, res)
	require.Equal(t, "Sealed", res.Title)

	// The open was counted + logged inside the owning tenant's tx.
	var opens, events int
	require.NoError(t, db.Super.QueryRow(ctx,
		`SELECT open_count FROM irm_licenses WHERE tenant_id = $1 AND id = $2`,
		f.tenant, f.license).Scan(&opens))
	require.Equal(t, 1, opens)
	require.NoError(t, db.Super.QueryRow(ctx,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND license_id = $2 AND event_type = 'opened'`,
		f.tenant, f.license).Scan(&events))
	require.Equal(t, 1, events)

	// Token/container confusion: tenant B's token against tenant A's
	// container id is not_found, never a cross-tenant hit.
	reason, _, err = irm.CheckLicense(anon, f.container, other.token, [16]byte{}, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseDenyReason("not_found"), reason)

	// Unknown token.
	reason, _, err = irm.CheckLicense(anon, f.container, "nope", [16]byte{}, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseDenyReason("not_found"), reason)

	// Revocation is honoured through the same path.
	_, err = db.Super.Exec(ctx,
		`UPDATE irm_licenses SET revoked_at = now() WHERE tenant_id = $1 AND id = $2`, f.tenant, f.license)
	require.NoError(t, err)
	reason, _, err = irm.CheckLicense(anon, f.container, f.token, [16]byte{}, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)
}

// Protect & share under the production role: every write of the export, and
// the reads and writes the recipient's open and the revoke make, pass RLS on
// dms_app with the rows the repository itself writes.
func TestProdPosture_IRMExportRoundTrip(t *testing.T) {
	testutil.AssertProdPosture(t)

	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	t.Cleanup(cancel)
	t.Setenv("SEDOC_IRM_SIGNING_KEY", "irm-prodposture-test-signing-key")

	db := testutil.NewProdPostureDB(ctx, t, "../../migrations")
	f := seedIRMLicense(ctx, t, db.Super)

	endpoint, access, secret, minioClean, err := testutil.NewMinIOContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(minioClean)
	s3c, err := pkgstorage.NewS3Client(endpoint, access, secret, false)
	require.NoError(t, err)
	var bucket, key string
	require.NoError(t, db.Super.QueryRow(ctx, `
		SELECT b.storage_bucket, b.storage_key
		  FROM document_versions v JOIN content_blobs b ON b.tenant_id = v.tenant_id AND b.id = v.content_blob_id
		 WHERE v.tenant_id = $1 AND v.id = $2`, f.tenant, f.version).Scan(&bucket, &key))
	require.NoError(t, s3c.CreateBucket(ctx, bucket, "us-east-1"))
	plaintext := []byte("%PDF-1.7 sealed under dms_app")
	require.NoError(t, s3c.PutObject(ctx, bucket, key, bytes.NewReader(plaintext), int64(len(plaintext)), "application/pdf"))

	repos := repository.New(db.App)
	docSvc := service.New(db.App, repos, stubPolicy{allow: true}, zerolog.Nop())
	kms := newIRMTestKMS(t)
	irm := service.NewIRMService(db.App, repos, s3c, kms, docSvc, zerolog.Nop())

	caller := auth.WithUser(auth.SetTenantID(ctx, f.tenant), auth.UserInfo{ID: f.user, TenantID: f.tenant, Role: "admin"})
	res, err := irm.ExportProtected(caller, service.IRMExportInput{
		DocumentID: f.doc,
		VersionID:  f.version,
		Recipients: []service.IRMRecipientInput{
			{Type: model.IRMRecipientEmail, Ref: "partner@example.com"},
			{Type: model.IRMRecipientUser, Ref: f.user.String()},
		},
		ExpiresAt:      time.Now().Add(24 * time.Hour),
		AllowedActions: []string{model.IRMActionView},
	})
	require.NoError(t, err)

	email := licenseFor(t, res, model.IRMRecipientEmail)
	user := licenseFor(t, res, model.IRMRecipientUser)

	body, _, reason, err := irm.OpenContent(context.Background(), res.ContainerID, email.Token, uuid.Nil)
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)
	require.Equal(t, plaintext, body)
	reason, _, err = irm.CheckLicense(context.Background(), res.ContainerID, user.Token, f.user, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)

	require.NoError(t, irm.RevokeLicense(caller, email.LicenseID))
	reason, _, err = irm.CheckLicense(context.Background(), res.ContainerID, email.Token, uuid.Nil, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)

	// The trash and the purge reach the copy under this role too. The seeded
	// container points at a bucket that does not exist yet, so its delete fails
	// and it stays queued for the sweep, which has to read that queue under RLS.
	_, err = db.Super.Exec(ctx,
		`UPDATE irm_containers SET sealed_bucket = 'irm-late-bucket' WHERE tenant_id = $1 AND id = $2`, f.tenant, f.container)
	require.NoError(t, err)
	docSvc.SetS3Client(s3c)
	require.NoError(t, docSvc.DeleteDocument(caller, f.doc))
	reason, _, err = irm.CheckLicense(context.Background(), res.ContainerID, user.Token, f.user, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseDocumentUnavailable, reason)

	require.NoError(t, docSvc.PurgeDocument(caller, f.doc))
	reason, _, err = irm.CheckLicense(context.Background(), res.ContainerID, user.Token, f.user, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)

	purged := func(id uuid.UUID) bool {
		var done bool
		require.NoError(t, db.Super.QueryRow(ctx,
			`SELECT sealed_purged_at IS NOT NULL FROM irm_containers WHERE tenant_id = $1 AND id = $2`, f.tenant, id).Scan(&done))
		return done
	}
	require.True(t, purged(res.ContainerID))
	require.False(t, purged(f.container))
	require.NoError(t, s3c.CreateBucket(ctx, "irm-late-bucket", "us-east-1"))
	docSvc.SweepPurgedIRMObjects(context.Background())
	require.True(t, purged(f.container))
}
