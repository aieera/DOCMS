//go:build integration
// +build integration

// QA finding: uploading a new version to an Approved document left it
// Approved, so the approval appeared to cover content nobody approved. Every
// path that moves the head to different content now takes an active document
// back to draft, in the same transaction as the version, and says so with
// dms.document.state_changed.v1. A signed copy of the head is the one
// exception.
package service_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/service"
)

const (
	approvedSHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	newerSHA    = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	sealedSHA   = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
)

type approvedDoc struct {
	callCtx context.Context
	svc     *service.DocumentService
	pool    *pgxpool.Pool
	tenant  uuid.UUID
	ws      uuid.UUID
	folder  uuid.UUID
	user    uuid.UUID
	id      uuid.UUID
	key     string
	first   uuid.UUID // version 1
	newBlob uuid.UUID // bytes newerSHA, uploaded by the caller
}

// newApprovedDoc gives an ERP-keyed document with one version whose state is
// `state`, plus an uploaded blob of different bytes.
func newApprovedDoc(t *testing.T, state string) *approvedDoc {
	t.Helper()
	callCtx, svc, pool, tenant, ws, folder := externalKeyFixture(t)
	ctx := context.Background()
	f := &approvedDoc{callCtx: callCtx, svc: svc, pool: pool, tenant: tenant, ws: ws, folder: folder,
		user: callerUser(t, callCtx), key: "INV-1", newBlob: uuid.Must(uuid.NewV7())}

	seedBlobSHA(ctx, t, pool, tenant, uuid.Must(uuid.NewV7()), approvedSHA, 1024, "application/pdf")
	seedBlobSHA(ctx, t, pool, tenant, f.newBlob, newerSHA, 2048, "application/pdf")
	seedCompletedUpload(ctx, t, pool, tenant, f.newBlob)

	r, err := svc.UpsertDocumentByExternalKey(callCtx, &service.UpsertByExternalKeyInput{
		ExternalID: f.key, WorkspaceID: ws, FolderID: folder, BlobChecksum: approvedSHA, UpdatedBy: f.user,
	})
	require.NoError(t, err)
	f.id, f.first = r.DocumentID, r.CurrentVersionID
	_, err = pool.Exec(ctx, `UPDATE documents SET lifecycle_state = $3 WHERE tenant_id = $1 AND id = $2`, tenant, f.id, state)
	require.NoError(t, err)
	return f
}

func (f *approvedDoc) state(t *testing.T) string {
	t.Helper()
	var s string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT lifecycle_state FROM documents WHERE tenant_id = $1 AND id = $2`, f.tenant, f.id).Scan(&s))
	return s
}

// stateChanges is every dms.document.state_changed.v1 this document produced.
func (f *approvedDoc) stateChanges(t *testing.T) []map[string]any {
	t.Helper()
	rows, err := f.pool.Query(context.Background(), `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND aggregate_id = $2 AND event_type = 'dms.document.state_changed.v1'
		 ORDER BY created_at`, f.tenant, f.id)
	require.NoError(t, err)
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var raw []byte
		require.NoError(t, rows.Scan(&raw))
		var m map[string]any
		require.NoError(t, json.Unmarshal(raw, &m))
		out = append(out, m)
	}
	return out
}

func requireReopened(t *testing.T, f *approvedDoc) {
	t.Helper()
	require.Equal(t, "draft", f.state(t), "the approval does not cover this content")
	changes := f.stateChanges(t)
	require.Len(t, changes, 1)
	require.Equal(t, "active", changes[0]["from_state"])
	require.Equal(t, "draft", changes[0]["to_state"])
	require.Equal(t, "revise", changes[0]["action"])
	require.Equal(t, f.user.String(), changes[0]["changed_by"])
	require.NotEmpty(t, changes[0]["reason"])
}

func TestNewVersion_Upload_ReopensAnApprovedDocument(t *testing.T) {
	f := newApprovedDoc(t, "active")
	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
	require.NoError(t, err)
	requireReopened(t, f)
}

func TestNewVersion_Restore_ReopensAnApprovedDocument(t *testing.T) {
	f := newApprovedDoc(t, "active")
	f.seal(t, f.first, f.newBlob)

	_, err := f.svc.RestoreVersion(f.callCtx, f.id, f.first, "")
	require.NoError(t, err)
	requireReopened(t, f)
}

func TestNewVersion_ERPPush_ReopensAnApprovedDocument(t *testing.T) {
	f := newApprovedDoc(t, "active")
	r, err := f.svc.UpsertDocumentByExternalKey(f.callCtx, &service.UpsertByExternalKeyInput{
		ExternalID: f.key, WorkspaceID: f.ws, FolderID: f.folder, BlobChecksum: newerSHA, UpdatedBy: f.user,
	})
	require.NoError(t, err)
	require.True(t, r.VersionCreated)
	requireReopened(t, f)
}

func TestNewVersion_ERPPushOfTheSameBytes_StaysApproved(t *testing.T) {
	f := newApprovedDoc(t, "active")
	r, err := f.svc.UpsertDocumentByExternalKey(f.callCtx, &service.UpsertByExternalKeyInput{
		ExternalID: f.key, WorkspaceID: f.ws, FolderID: f.folder, BlobChecksum: approvedSHA, UpdatedBy: f.user,
	})
	require.NoError(t, err)
	require.False(t, r.VersionCreated)
	require.Equal(t, "active", f.state(t))
}

// seal adds the signing pipeline's copy of version source to the document.
func (f *approvedDoc) seal(t *testing.T, source, blob uuid.UUID) uuid.UUID {
	t.Helper()
	v, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{
		DocumentID: f.id, ContentBlobID: blob, SignedFromVersionID: &source,
	})
	require.NoError(t, err)
	return v.ID
}

// blob uploads other bytes for the caller.
func (f *approvedDoc) blob(t *testing.T, sha string) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	id := uuid.Must(uuid.NewV7())
	seedBlobSHA(ctx, t, f.pool, f.tenant, id, sha, 4096, "application/pdf")
	seedCompletedUpload(ctx, t, f.pool, f.tenant, id)
	return id
}

func (f *approvedDoc) versionCount(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM document_versions WHERE tenant_id = $1 AND document_id = $2`, f.tenant, f.id).Scan(&n))
	return n
}

func (f *approvedDoc) push(t *testing.T, sha string) *service.UpsertByExternalKeyResult {
	t.Helper()
	r, err := f.svc.UpsertDocumentByExternalKey(f.callCtx, &service.UpsertByExternalKeyInput{
		ExternalID: f.key, WorkspaceID: f.ws, FolderID: f.folder, BlobChecksum: sha, UpdatedBy: f.user,
	})
	require.NoError(t, err)
	return r
}

// Sealing an approved contract adds a signed copy of what was approved. It
// must not send the contract back to draft.
func TestNewVersion_SignedCopyOfTheHead_StaysApproved(t *testing.T) {
	f := newApprovedDoc(t, "active")
	f.seal(t, f.first, f.newBlob)
	require.Equal(t, "active", f.state(t))
	require.Empty(t, f.stateChanges(t))
}

// Draft v1 goes out for signature, v2 is uploaded and approved, then v1's seal
// lands. It becomes the head, and nobody approved v1: the approval of v2 does
// not cover it.
func TestNewVersion_SignedCopyOfAnOlderVersion_Reopens(t *testing.T) {
	f := newApprovedDoc(t, "draft")
	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
	require.NoError(t, err)
	_, err = f.pool.Exec(context.Background(),
		`UPDATE documents SET lifecycle_state = 'active' WHERE tenant_id = $1 AND id = $2`, f.tenant, f.id)
	require.NoError(t, err)

	f.seal(t, f.first, f.blob(t, sealedSHA))

	requireReopened(t, f)
}

// After a seal the head is the signed copy, so comparing with the head alone
// took the ERP's re-push of the original for new content: an unsigned head on
// top of the seal, and an approval lost to content that was approved.
func TestNewVersion_ERPRepushOfTheSealedOriginal_ChangesNothing(t *testing.T) {
	f := newApprovedDoc(t, "active")
	sealed := f.seal(t, f.first, f.newBlob)

	r := f.push(t, approvedSHA)

	require.False(t, r.VersionCreated)
	require.Equal(t, sealed, r.CurrentVersionID)
	require.Equal(t, 2, f.versionCount(t))
	require.Equal(t, "active", f.state(t))
	require.Empty(t, f.stateChanges(t))
}

func TestNewVersion_ERPRepushThroughTwoSeals_ChangesNothing(t *testing.T) {
	f := newApprovedDoc(t, "active")
	sealed := f.seal(t, f.first, f.newBlob)
	resealed := f.seal(t, sealed, f.blob(t, sealedSHA))

	r := f.push(t, approvedSHA)

	require.False(t, r.VersionCreated)
	require.Equal(t, resealed, r.CurrentVersionID)
	require.Equal(t, "active", f.state(t))
}

func TestNewVersion_ERPPushOfOtherBytesAfterASeal_Reopens(t *testing.T) {
	f := newApprovedDoc(t, "active")
	f.seal(t, f.first, f.newBlob)
	f.blob(t, sealedSHA)

	r := f.push(t, sealedSHA)

	require.True(t, r.VersionCreated)
	requireReopened(t, f)
}

// The no-op covers a head's signed sources and nothing older: the ERP owns the
// content, so going back to earlier bytes is a change it means to make.
func TestNewVersion_ERPPushBackToAnEarlierUnsignedVersion_IsANewVersion(t *testing.T) {
	f := newApprovedDoc(t, "draft")
	require.True(t, f.push(t, newerSHA).VersionCreated)

	r := f.push(t, approvedSHA)

	require.True(t, r.VersionCreated)
	require.Equal(t, 3, f.versionCount(t))
}

// Re-uploading the approved file changes no content.
func TestNewVersion_SameBytes_StaysApproved(t *testing.T) {
	f := newApprovedDoc(t, "active")
	blob := f.sameBlobOfTheHead(t)
	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: blob})
	require.NoError(t, err)
	require.Equal(t, "active", f.state(t))
}

func (f *approvedDoc) sameBlobOfTheHead(t *testing.T) uuid.UUID {
	t.Helper()
	var blob uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT content_blob_id FROM document_versions WHERE tenant_id = $1 AND id = $2`, f.tenant, f.first).Scan(&blob))
	return blob
}

func TestNewVersion_OnADraft_ChangesNoState(t *testing.T) {
	f := newApprovedDoc(t, "draft")
	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
	require.NoError(t, err)
	require.Equal(t, "draft", f.state(t))
	require.Empty(t, f.stateChanges(t))
}

// The hold gate runs first: a refused upload leaves the approval alone.
func TestNewVersion_RefusedByALegalHold_LeavesTheDocumentApproved(t *testing.T) {
	f := newApprovedDoc(t, "active")
	hold := uuid.Must(uuid.NewV7())
	ctx := context.Background()
	_, err := f.pool.Exec(ctx, `
		INSERT INTO legal_holds (tenant_id, id, name, applied_by, is_active)
		VALUES ($1, $2, 'Matter 42', $3, true)`, f.tenant, hold, f.user)
	require.NoError(t, err)
	_, err = f.pool.Exec(ctx, `
		INSERT INTO legal_hold_documents (tenant_id, hold_id, document_id, previous_lifecycle_state)
		VALUES ($1, $2, $3, 'active')`, f.tenant, hold, f.id)
	require.NoError(t, err)

	_, err = f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
	require.Error(t, err)
	require.Equal(t, "active", f.state(t))
	require.Empty(t, f.stateChanges(t))
}
