//go:build integration

// Protect & share from the first click to the revoke, through the real
// repository against real Postgres and real MinIO. The earlier IRM tests
// (irm_policy_integration_test.go, irm_prodposture_test.go) insert the
// container and license rows by hand with an explicit id, so they could not
// see that the repository's own CreateContainer never wrote the id the
// service then pointed every license at (irm_licenses_tenant_id_container_id_fkey).
package service_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	pkgcrypto "github.com/aieera/sedoc/pkg/crypto"
	pkgstorage "github.com/aieera/sedoc/pkg/storage"
	"github.com/aieera/sedoc/pkg/testutil"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
	"github.com/aieera/sedoc/services/document/internal/service"
)

const irmTestKEK = "tenant-test-kek"

// irmRoundTrip is the store and services a protect-and-share run needs.
type irmRoundTrip struct {
	s3  *pkgstorage.S3Client
	kms pkgcrypto.KeyManager
	irm *service.IRMService
}

func newIRMRoundTrip(ctx context.Context, t *testing.T, pool *pgxpool.Pool, repos *repository.Repositories, doc *service.DocumentService) *irmRoundTrip {
	t.Helper()
	t.Setenv("SEDOC_IRM_SIGNING_KEY", "irm-integration-test-signing-key")
	endpoint, access, secret, clean, err := testutil.NewMinIOContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(clean)
	s3c, err := pkgstorage.NewS3Client(endpoint, access, secret, false)
	require.NoError(t, err)
	kms := newIRMTestKMS(t)
	return &irmRoundTrip{s3: s3c, kms: kms, irm: service.NewIRMService(pool, repos, s3c, kms, doc, zerolog.Nop())}
}

func newIRMTestKMS(t *testing.T) pkgcrypto.KeyManager {
	t.Helper()
	kms, err := pkgcrypto.NewLocalKeyManager(base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 32)), nil)
	require.NoError(t, err)
	return kms
}

// storeEncryptedBlob puts plaintext into b's object the way storage leaves it
// after a completed upload: envelope-encrypted, the wrapped DEK on the row.
func (r *irmRoundTrip) storeEncryptedBlob(ctx context.Context, t *testing.T, pool *pgxpool.Pool, tenant uuid.UUID, b seededBlob, plaintext []byte) {
	t.Helper()
	require.NoError(t, r.s3.CreateBucket(ctx, b.Bucket, "us-east-1"))
	dek, err := pkgcrypto.GenerateDEK()
	require.NoError(t, err)
	ciphertext, nonce, err := pkgcrypto.EncryptData(plaintext, dek)
	require.NoError(t, err)
	wrapped, err := r.kms.EncryptDataKey(ctx, irmTestKEK, dek)
	require.NoError(t, err)
	require.NoError(t, r.s3.PutObject(ctx, b.Bucket, b.Key, bytes.NewReader(ciphertext), int64(len(ciphertext)), "application/octet-stream"))
	_, err = pool.Exec(ctx,
		`UPDATE content_blobs SET encrypted_dek = $3, dek_nonce = $4, kek_id = $5 WHERE tenant_id = $1 AND id = $2`,
		tenant, b.ID, wrapped, nonce, irmTestKEK)
	require.NoError(t, err)
}

func licenseFor(t *testing.T, res *service.IRMExportResult, recipientType string) service.IRMIssuedLicense {
	t.Helper()
	for _, l := range res.Licenses {
		if l.RecipientType == recipientType {
			return l
		}
	}
	t.Fatalf("no %s license in %+v", recipientType, res.Licenses)
	return service.IRMIssuedLicense{}
}

func TestIRMExport_RoundTrip_EmailAndUserRecipients(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	irm := rt.irm

	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Contracts")
	doc := mustDocIn(t, h, h.svc, wsID, f.ID, "Board minutes")
	blob := seedUploadedBlob(t, h, h.user, "us-east-1")
	plaintext := []byte("%PDF-1.7 the sealed board minutes")
	rt.storeEncryptedBlob(ctx, t, h.pool, h.tenant, blob, plaintext)
	mustLinkVersion(t, h, h.svc, doc.ID, blob)
	colleague := seedOtherUser(t, h)

	res, err := irm.ExportProtected(ctx, service.IRMExportInput{
		DocumentID: doc.ID,
		Recipients: []service.IRMRecipientInput{
			{Type: model.IRMRecipientEmail, Ref: "partner@example.com"},
			{Type: model.IRMRecipientUser, Ref: colleague.String()},
		},
		ExpiresAt:      time.Now().Add(24 * time.Hour),
		AllowedActions: []string{model.IRMActionView},
	})
	require.NoError(t, err)
	require.Equal(t, "Board minutes", res.DocumentTitle)
	require.Len(t, res.Licenses, 2)

	// The id the caller is given is the row that exists, and the row's sealed
	// object carries that same id.
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND sealed_key LIKE '%' || $2::text || '%'`,
		h.tenant, res.ContainerID))
	require.Equal(t, 2, countRows(t, h,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.irm.license_issued.v1' AND aggregate_id = $2`,
		h.tenant, res.ContainerID))

	email := licenseFor(t, res, model.IRMRecipientEmail)
	user := licenseFor(t, res, model.IRMRecipientUser)
	anon := context.Background()

	// An email recipient needs nothing but the token.
	reason, check, err := irm.CheckLicense(anon, res.ContainerID, email.Token, uuid.Nil, "iphash", "ua")
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)
	require.Equal(t, "Board minutes", check.Title)
	require.Equal(t, "application/pdf", check.Mime)
	body, mime, reason, err := irm.OpenContent(anon, res.ContainerID, email.Token, uuid.Nil)
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)
	require.Equal(t, "application/pdf", mime)
	require.Equal(t, plaintext, body)

	// A user recipient also needs to be signed in as that user.
	for _, session := range []uuid.UUID{uuid.Nil, h.user} {
		reason, _, err = irm.CheckLicense(anon, res.ContainerID, user.Token, session, "", "")
		require.NoError(t, err)
		require.Equal(t, model.LicenseSessionRequired, reason, "session %s", session)
		_, _, reason, err = irm.OpenContent(anon, res.ContainerID, user.Token, session)
		require.NoError(t, err)
		require.Equal(t, model.LicenseSessionRequired, reason, "session %s", session)
	}
	reason, _, err = irm.CheckLicense(anon, res.ContainerID, user.Token, colleague, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)
	body, _, reason, err = irm.OpenContent(anon, res.ContainerID, user.Token, colleague)
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason)
	require.Equal(t, plaintext, body)

	// A token never opens another container.
	reason, _, err = irm.CheckLicense(anon, uuid.New(), email.Token, uuid.Nil, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseDenyReason("not_found"), reason)

	// The dashboard sees the container and each recipient's opens.
	containers, err := irm.ListContainers(ctx)
	require.NoError(t, err)
	require.Len(t, containers, 1)
	require.Equal(t, res.ContainerID, containers[0].ID)
	require.Equal(t, 2, containers[0].RecipientCount)
	licenses, err := irm.ListLicenses(ctx, res.ContainerID)
	require.NoError(t, err)
	require.Len(t, licenses, 2)
	for _, l := range licenses {
		require.Equal(t, 1, l.OpenCount, "%s", l.RecipientRef)
	}

	// Revoking one license blocks the next open of that license only.
	require.NoError(t, irm.RevokeLicense(ctx, email.LicenseID))
	reason, _, err = irm.CheckLicense(anon, res.ContainerID, email.Token, uuid.Nil, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)
	_, _, reason, err = irm.OpenContent(anon, res.ContainerID, email.Token, uuid.Nil)
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)
	reason, _, err = irm.CheckLicense(anon, res.ContainerID, user.Token, colleague, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseOK, reason, "the other recipient is untouched")

	// The container kill switch blocks everyone.
	require.NoError(t, irm.RevokeContainer(ctx, res.ContainerID))
	reason, _, err = irm.CheckLicense(anon, res.ContainerID, user.Token, colleague, "", "")
	require.NoError(t, err)
	require.Equal(t, model.LicenseRevoked, reason)

	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'denied' AND license_id = $3 AND detail = 'revoked'`,
		h.tenant, res.ContainerID, email.LicenseID))
}

// A refused export leaves no sealed object and no container behind.
func TestIRMExport_RecipientlessIsRefusedBeforeSealing(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	t.Setenv("SEDOC_IRM_SIGNING_KEY", "irm-integration-test-signing-key")
	irm := service.NewIRMService(h.pool, h.repos, nil, nil, h.svc, zerolog.Nop())

	_, err := irm.ExportProtected(ctx, service.IRMExportInput{
		DocumentID: uuid.New(), ExpiresAt: time.Now().Add(time.Hour),
	})
	require.Error(t, err)
	require.Equal(t, 0, countRows(t, h, `SELECT count(*) FROM irm_containers WHERE tenant_id = $1`, h.tenant))
}
