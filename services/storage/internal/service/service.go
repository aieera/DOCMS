// Package service orchestrates object-storage operations across MinIO/S3,
// ClamAV, and Postgres. Flow for a single-PUT upload:
//
//  1. InitiateUpload → generate presigned PUT URL, persist upload_session
//  2. Client uploads directly to S3 using the presigned URL (bypasses us)
//  3. Client calls CompleteUpload → we fetch object metadata from S3
//     (size, etag), stream it back through ClamAV, record scan_result,
//     flip upload_session.status, emit dms.storage.upload_completed.v1
//  4. If the scan flags infected, we COPY the object to the quarantine
//     bucket, delete from the tier bucket, and set status='quarantined'
//  5. GetDownloadURL issues a short-lived presigned GET URL
package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"path"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/structpb"

	"github.com/aieera/sedoc/pkg/auth"
	pkgcrypto "github.com/aieera/sedoc/pkg/crypto"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/middleware"
	"github.com/aieera/sedoc/pkg/storage"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/storage/internal/model"
	"github.com/aieera/sedoc/services/storage/internal/repository"
	"github.com/aieera/sedoc/services/storage/internal/scanner"
)

// PermissionChecker is the subset of policy's gRPC client used here.
// Declared locally so tests can inject a mock.
type PermissionChecker interface {
	CheckPermission(ctx context.Context, in *sedocv1.CheckPermissionRequest, opts ...grpc.CallOption) (*sedocv1.CheckPermissionResponse, error)
}

// Service is the storage-service facade. Handlers call into it.
type Service struct {
	pool    *pgxpool.Pool
	repos   *repository.Bundle
	s3      *storage.S3Client
	scanner *scanner.Client
	outbox  *database.OutboxRepository
	policy  PermissionChecker
	plans   *PlanLookup
	region  *middleware.RegionEnforcer
	log     zerolog.Logger
	cfg     Config
	now     func() time.Time
}

// Config is DI + tunables. Handlers never see this.
type Config struct {
	Pool             *pgxpool.Pool
	Repos            *repository.Bundle
	S3               *storage.S3Client
	Scanner          *scanner.Client
	Outbox           *database.OutboxRepository
	Policy           PermissionChecker    // nil = permission check skipped (dev only; warn on startup)
	Plans            *PlanLookup          // nil = use MaxUploadSize flat; when set, MaxUploadSize acts as fallback
	KMS              pkgcrypto.KeyManager // required when EncryptAtRest=true
	Logger           zerolog.Logger
	DefaultRegion    string
	QuarantineBucket string
	UploadTTL        time.Duration
	MaxUploadSize    int64 // single-PUT ceiling; multipart lands in B1.1
	PresignTTL       time.Duration
	// PublicUploadBase is now applied at the S3 client layer (the
	// pkg/storage NewS3ClientWithPublicEndpoint constructor takes a
	// publicEndpoint and signs presigned URLs against it). Field kept
	// here for compose-level back-compat with deployments that read
	// it; service code no longer rewrites URLs post-sign because Sig V4
	// signatures are bound to the host header — rewriting after signing
	// produced SignatureDoesNotMatch on every upload.
	PublicUploadBase string
	// EncryptAtRest toggles per-file envelope encryption (AES-256-GCM with
	// KMS-wrapped DEK). Defaults to true when KMS is configured, false
	// otherwise. Bucket-level SSE-AES256 is always on regardless.
	EncryptAtRest bool
	// TenantKEKID is the default KEK identifier used when a per-tenant
	// lookup is not yet wired. Phase A2 follow-up: fetch per-tenant from
	// organizations.settings.
	TenantKEKID string
	// ScanFailOpen controls what happens when a *configured* virus
	// scanner errors out (clamd unreachable, timeout, unparseable
	// response). Default false = fail-closed: the upload is rejected and
	// never becomes an accessible blob. Set true (SEDOC_STORAGE_SCAN_FAIL_OPEN)
	// only for environments that knowingly accept unscanned bytes. Note
	// this is distinct from disabling scanning entirely
	// (SEDOC_STORAGE_SKIP_VIRUS_SCAN), which leaves Scanner nil and is
	// always treated as "scanning intentionally off".
	ScanFailOpen bool
}

// New wires a Service. UploadTTL defaults 60 min, MaxUploadSize 5 GiB,
// PresignTTL 15 min.
func New(cfg Config) *Service {
	if cfg.UploadTTL <= 0 {
		cfg.UploadTTL = 60 * time.Minute
	}
	if cfg.MaxUploadSize <= 0 {
		cfg.MaxUploadSize = 5 * 1024 * 1024 * 1024
	}
	if cfg.PresignTTL <= 0 {
		cfg.PresignTTL = 15 * time.Minute
	}
	if cfg.DefaultRegion == "" {
		cfg.DefaultRegion = "us-east-1"
	}
	if cfg.QuarantineBucket == "" {
		cfg.QuarantineBucket = "dms-quarantine"
	}
	// TenantKEKID is retained only as a last-resort fallback when the
	// caller cannot derive a per-tenant alias (e.g. the health
	// endpoint that smoke-tests crypto without a real tenant in
	// context). In the live upload path, aliasForTenant(session.TenantID)
	// is used instead — see ADR 0022 and Wave 6 Prompt 6.1.
	if cfg.TenantKEKID == "" {
		cfg.TenantKEKID = "vaultdms/system/default"
	}
	// Default EncryptAtRest only when a KeyManager is actually wired.
	if cfg.KMS != nil && !cfg.EncryptAtRest {
		cfg.EncryptAtRest = true
	}
	return &Service{
		pool:    cfg.Pool,
		repos:   cfg.Repos,
		s3:      cfg.S3,
		scanner: cfg.Scanner,
		outbox:  cfg.Outbox,
		policy:  cfg.Policy,
		plans:   cfg.Plans,
		region:  middleware.NewRegionEnforcer(cfg.DefaultRegion),
		log:     cfg.Logger,
		cfg:     cfg,
		now:     time.Now,
	}
}

// ---- InitiateUpload -------------------------------------------------------

// InitiateUploadInput is the service-layer request shape.
type InitiateUploadInput struct {
	TenantID   uuid.UUID
	UserID     uuid.UUID
	RegionPin  string
	Filename   string
	MimeType   string
	SizeBytes  int64
	SHA256Hash string // optional; informational only — never used to look up existing blobs (M-1)

	// Permission-scope fields. Exactly one should be set — the handler
	// extracts it from the gRPC metadata (X-Document-ID, X-Folder-ID,
	// X-Workspace-ID). When all three are zero the permission check is
	// skipped and a warning is logged (dev/testing path).
	DocumentID  *uuid.UUID
	FolderID    *uuid.UUID
	WorkspaceID *uuid.UUID

	// SignedCopy marks the signing pipeline's output (the handler reads it
	// from internal gRPC metadata, never from a client). The tenant's per-file
	// size limit does not apply: a seal makes a file the tenant already holds
	// slightly bigger, and refusing it loses the signature. Nor do the type
	// lists, for a PDF (signedPDFDeclared / signedPDFContent): a list without
	// PDF would lose every seal.
	SignedCopy bool
}

// InitiateUploadResult is what handlers return to clients.
//
// There is deliberately no "already have these bytes" shortcut (M-1): a
// client-supplied SHA-256 is never answered with an existing blob's id,
// bucket or key. Every initiate issues a PUT URL for a fresh session;
// deduplication happens in CompleteUpload, after the server has hashed
// the bytes the caller actually uploaded (proof of possession).
type InitiateUploadResult struct {
	UploadID        uuid.UUID
	PresignedPutURL string
	StorageBucket   string
	StorageKey      string
	ExpiresAt       time.Time
}

// InitiateUpload generates a presigned PUT URL, persists the upload_session,
// and returns everything the client needs to push bytes to S3 directly.
func (s *Service) InitiateUpload(ctx context.Context, in InitiateUploadInput) (*InitiateUploadResult, error) {
	maxSize := s.cfg.MaxUploadSize
	if s.plans != nil && in.TenantID != uuid.Nil {
		maxSize = s.plans.MaxUploadSize(ctx, in.TenantID)
	}
	if err := validateInitiate(in, maxSize); err != nil {
		return nil, err
	}
	// MIME blocklist + extension blocklist at initiate time. This is the
	// cheap pre-check; magic-byte verification runs on complete when we
	// have the actual bytes.
	if scanner.IsBlockedMIME(in.MimeType) {
		return nil, vdmserr.Validation("mime_type", "executable mime types are not accepted")
	}
	if scanner.IsBlockedExtension(in.Filename) {
		return nil, vdmserr.Validation("filename", "executable file extensions are not accepted")
	}
	// Per-tenant policy (migrations 000060, 000116). An empty allowlist or
	// no size limit = not configured = no extra gate; the exec blocklist
	// above still applies. When configured, BOTH the MIME and the extension
	// must be in their respective allowlists. A policy-store read error now
	// fails CLOSED (rejects the upload) — see loadUploadPolicy. NOTE the
	// type and size checked here are the CLIENT-DECLARED ones; the
	// authoritative re-checks against the stored object and its
	// magic-byte-detected type happen in CompleteUpload.
	policy, err := s.loadUploadPolicy(ctx, in.TenantID)
	if err != nil {
		return nil, err
	}
	if in.SignedCopy {
		policy.MaxFileSizeBytes = nil
	}
	if sizeErr := checkUploadSize(policy, in.SizeBytes); sizeErr != nil {
		return nil, sizeErr
	}
	// The signing pipeline's PDF is exempt from the type lists too: a list
	// without PDF would otherwise lose the seal. Complete holds the bytes to it.
	if !signedPDFDeclared(in.SignedCopy, in.MimeType, in.Filename) {
		if typeErr := checkUploadType(policy, in.MimeType, in.Filename); typeErr != nil {
			return nil, typeErr
		}
	}
	// Permission check. The handler populates DocumentID / FolderID /
	// WorkspaceID from gRPC metadata headers (X-Document-ID etc.). At
	// least one must be present in production; dev paths may skip via
	// explicit config (Policy=nil). The preferred resource for the ACL
	// check is the most specific (document > folder > workspace).
	if err := s.ensureUploadPermission(ctx, in); err != nil {
		return nil, err
	}
	// Residency (O-9 / M-7): a deployment serves exactly one region — its
	// buckets are dms-<SEDOC_REGION>-* — so a request pinned anywhere else
	// is refused here rather than signed for a bucket that isn't ours. An
	// empty pin means "this deployment's region". RegionEnforcer.CheckBucket
	// at complete stays as defense in depth.
	region := strings.TrimSpace(in.RegionPin)
	if region == "" {
		region = s.cfg.DefaultRegion
	}
	if err := s.region.CheckBucket(ctx, bucketName(region, "hot"), s.cfg.DefaultRegion); err != nil {
		return nil, &vdmserr.Error{
			Kind:    vdmserr.KindRegionViolation,
			Code:    "REGION_VIOLATION",
			Message: "this deployment stores data only in region " + s.cfg.DefaultRegion + "; requested region " + region,
			Cause:   err,
		}
	}

	// No dedup here (M-1). A hash the caller merely claims to know is not
	// proof it holds the bytes; answering it with an existing blob let any
	// tenant member who knew a file's SHA-256 link and download it. The
	// declared hash is still verified against the uploaded bytes on
	// complete, where proven-possession dedup reuses the stored blob.

	id, err := uuid.NewV7()
	if err != nil {
		return nil, err
	}
	// One clock read for the whole initiate: the key's year/month, the
	// session's created_at and its expiry all derive from it. The bucket
	// and key are persisted on the session (H-9) — complete, abort and
	// download read them back instead of re-deriving from a later clock.
	now := s.now().UTC()
	bucket := bucketName(region, "hot")
	key := contentAddressableKey(in.TenantID, id, in.Filename, now)

	// pkg/storage already signs against the public endpoint when one
	// is configured (see NewS3ClientWithPublicEndpoint in main.go). No
	// post-sign rewrite — that path silently broke uploads via
	// SignatureDoesNotMatch.
	// SECURITY NOTE (Epic 6 #3, TRACKED): this presigned PUT stays valid for the
	// full UploadTTL and is NOT invalidated at CompleteUpload. In EncryptAtRest
	// mode the service re-writes the object under a fresh DEK, so a post-scan
	// overwrite fails the AEAD decrypt on download; but with EncryptAtRest=false
	// the stored bytes are the raw client PUT and the still-valid URL allows a
	// swap-after-clean-scan TOCTOU (download serves swapped bytes while the blob
	// records the benign SHA-256). Fix: single-use/short-TTL the URL or re-hash on
	// download. See docs/security/epic6-storage-followups.md.
	presignURL, err := s.s3.GeneratePresignedPutURL(ctx, bucket, key, s.cfg.UploadTTL)
	if err != nil {
		return nil, fmt.Errorf("presign put: %w", err)
	}

	expires := now.Add(s.cfg.UploadTTL)

	session := &model.UploadSession{
		TenantID:      in.TenantID,
		ID:            id,
		Filename:      sanitizeFilename(in.Filename),
		TotalSize:     in.SizeBytes,
		MimeType:      in.MimeType,
		UploadType:    model.UploadSingle,
		StorageRegion: region,
		Status:        model.UploadInitiated,
		CreatedBy:     in.UserID,
		CreatedAt:     now,
		ExpiresAt:     expires,
		StorageBucket: bucket,
		StorageKey:    key,
	}

	err = database.WithTenantTx(ctx, s.pool, in.TenantID, func(tx pgx.Tx) error {
		if err := s.repos.Uploads.Create(ctx, tx, session); err != nil {
			return err
		}
		return s.emit(ctx, tx, in.TenantID, id, "dms.storage.upload_initiated.v1", map[string]any{
			"upload_id":      id.String(),
			"tenant_id":      in.TenantID.String(),
			"storage_bucket": bucket,
			"storage_key":    key,
			"region":         region,
			"filename":       session.Filename,
			"size_bytes":     in.SizeBytes,
		})
	})
	if err != nil {
		return nil, err
	}
	return &InitiateUploadResult{
		UploadID:        id,
		PresignedPutURL: presignURL,
		StorageBucket:   bucket,
		StorageKey:      key,
		ExpiresAt:       expires,
	}, nil
}

// ---- CompleteUpload -------------------------------------------------------

// CompleteUploadInput is the client's "I finished PUTting" signal.
type CompleteUploadInput struct {
	TenantID   uuid.UUID
	UploadID   uuid.UUID
	SHA256Hash string // optional integrity check
	SizeBytes  int64  // claimed size; verified against S3 metadata
	SignedCopy bool   // see InitiateUploadInput.SignedCopy
}

// CompleteUploadResult carries the scan outcome and final metadata.
type CompleteUploadResult struct {
	StorageBucket string
	StorageKey    string
	SizeBytes     int64
	SHA256Hash    string
	ScanResult    model.ScanResult
	Tier          string
}

// CompleteUpload is called by the client after the S3 PUT succeeds. We
// verify the object actually exists in S3, scan it synchronously, and
// move it to the quarantine bucket if ClamAV flags it.
//
// NOTE: synchronous scanning simplifies the flow but couples request
// latency to ClamAV. In B1.2 we'll move to async scanning with a pending
// state — this implementation is the correct observable behavior either way.
func (s *Service) CompleteUpload(ctx context.Context, in CompleteUploadInput) (*CompleteUploadResult, error) {
	if in.UploadID == uuid.Nil {
		return nil, vdmserr.Validation("upload_id", "required")
	}

	// Claim transaction — the state-machine gate (initiated/uploading →
	// scanning → completed) behind a row lock, so a retry or concurrent
	// duplicate can never re-enter the pipeline:
	//
	//   completed  → replay the ORIGINAL success (same blob refs) with
	//                zero validation and zero mutation. The old shape
	//                fell through here and re-ran everything against the
	//                object envelope encryption had ALREADY overwritten
	//                with ciphertext — the plaintext size check failed,
	//                failUpload flipped the completed session to failed,
	//                and the sha branch could even delete the stored
	//                object. Retries after a client timeout are normal.
	//   quarantined→ the refusal the first attempt gave, terminal.
	//   expired    → failed (committed) + 409. Checked BEFORE scanning
	//                (L-6): a claimer that died mid-pipeline leaves the
	//                session in scanning, and only expiry releases it —
	//                checked after, it answered "in progress" forever. A
	//                scanning session expires ScanningGrace after
	//                expires_at, so a live pipeline is never undercut.
	//   scanning   → another live caller holds the claim; 409 so the
	//                client retries.
	//   otherwise  → claim it (flip to scanning) and run the pipeline.
	//
	// GetByIDForUpdate serializes concurrent claims: the loser blocks on
	// the row lock until the winner's claim commits, then sees scanning.
	var session *model.UploadSession
	var replay *CompleteUploadResult
	expired := false
	err := database.WithTenantTx(ctx, s.pool, in.TenantID, func(tx pgx.Tx) error {
		u, err := s.repos.Uploads.GetByIDForUpdate(ctx, tx, in.TenantID, in.UploadID)
		if err != nil {
			return err
		}
		if u.Status == model.UploadCompleted {
			r, rerr := s.replayCompleted(ctx, tx, u)
			if rerr != nil {
				return rerr
			}
			replay = r
			return nil
		}
		if u.Status == model.UploadQuarantine {
			rec, serr := s.repos.Scans.GetByUpload(ctx, tx, u.TenantID, u.ID)
			if serr != nil {
				return serr
			}
			return quarantineRefusal(rec.Signature)
		}
		if sessionExpired(u, s.now()) {
			// A scanning claim gets ScanningGrace past expires_at before it
			// counts as abandoned (its pipeline may still be finishing).
			// Commit the release (returning an error here would roll the
			// status flip back), then report the expiry below.
			expired = true
			return s.repos.Uploads.Fail(ctx, tx, in.TenantID, u.ID)
		}
		if u.Status == model.UploadScanning {
			return vdmserr.Conflict("upload completion already in progress; retry shortly")
		}
		if err := s.repos.Uploads.UpdateStatus(ctx, tx, in.TenantID, u.ID, model.UploadScanning); err != nil {
			return err
		}
		session = u
		return nil
	})
	if err != nil {
		return nil, err
	}
	if expired {
		return nil, vdmserr.Conflict("upload expired; start a new upload")
	}
	if replay != nil {
		return replay, nil
	}
	if session == nil {
		return nil, vdmserr.ErrNotFound
	}

	// The object lives where initiate signed the PUT URL for (persisted on
	// the session) — never re-derived from today's date (H-9).
	bucket, key := sessionObject(session)

	// Residency (O-9 / M-7): the bucket must belong to the session's pinned
	// region before any byte is read or a blob row claims that region.
	if regionErr := s.region.CheckBucket(ctx, bucket, session.StorageRegion); regionErr != nil {
		s.failUpload(ctx, session, "region check: "+regionErr.Error())
		return nil, &vdmserr.Error{
			Kind:    vdmserr.KindRegionViolation,
			Code:    "REGION_VIOLATION",
			Message: "upload bucket is outside the upload's pinned region " + session.StorageRegion,
			Cause:   regionErr,
		}
	}

	// 1. Sanity-check the object landed at the expected location + size.
	//    TotalSize is the client's declared PLAINTEXT size, and this
	//    check only ever sees the raw client-PUT object: the claim above
	//    guarantees single entry, so the ciphertext that step 5 writes
	//    back is never compared against a plaintext expectation.
	info, err := s.s3.GetObjectInfo(ctx, bucket, key)
	if err != nil {
		s.failUpload(ctx, session, "object not found in storage after complete")
		return nil, vdmserr.Conflict("object missing in storage")
	}
	if session.TotalSize > 0 && info.Size != session.TotalSize {
		s.failUpload(ctx, session, fmt.Sprintf("size mismatch: expected %d, got %d", session.TotalSize, info.Size))
		return nil, vdmserr.Conflict("size mismatch with S3 object")
	}

	// Enforce the tenant's policy on what was actually stored, before the
	// object is pulled into memory: initiate only saw what the client
	// declared, and the policy may have changed since. Rejected content is
	// deleted so it does not stay in the bucket.
	reject := func(err error) error {
		s.failUpload(ctx, session, "upload policy: "+err.Error())
		_ = s.s3.DeleteObject(ctx, bucket, key)
		return err
	}
	policy, err := s.loadUploadPolicy(ctx, session.TenantID)
	if err != nil {
		return nil, reject(err)
	}
	if in.SignedCopy {
		policy.MaxFileSizeBytes = nil
	}
	if err = checkUploadSize(policy, info.Size); err != nil {
		return nil, reject(err)
	}

	// 2. Pull object bytes into memory once, then fan out: SHA-256 verify,
	//    MIME magic-byte detection, ClamAV scan, envelope encryption. The
	//    5 GiB single-PUT ceiling bounds worst-case memory use.
	objReader, err := s.s3.GetObject(ctx, bucket, key)
	if err != nil {
		s.failUpload(ctx, session, "fetch object for post-upload checks")
		return nil, vdmserr.Conflict("object fetch failed")
	}
	plainBuf, err := ensureBuffer(objReader)
	_ = objReader.Close()
	if err != nil {
		s.failUpload(ctx, session, "read object bytes")
		return nil, fmt.Errorf("read object: %w", err)
	}
	plainBytes := plainBuf.Bytes()
	// The stat above was the cheap early look. The presigned PUT URL stays
	// valid, so the object can have grown since; these are the bytes that
	// get scanned and stored.
	if err = checkUploadSize(policy, int64(len(plainBytes))); err != nil {
		return nil, reject(err)
	}

	// 2a. SHA-256 verification (optional — only if client declared a hash).
	sha := scanner.NewSHA256TeeReader(bytes.NewReader(plainBytes))
	_, _ = io.Copy(io.Discard, sha)
	actualSHA := sha.Sum()
	if in.SHA256Hash != "" && !scanner.VerifyHash(in.SHA256Hash, actualSHA) {
		s.failUpload(ctx, session, "sha256 mismatch")
		_ = s.s3.DeleteObject(ctx, bucket, key)
		return nil, vdmserr.Validation("sha256_hash",
			"client-declared hash does not match uploaded bytes")
	}

	// 2b. MIME magic-byte detection. If detected type is executable OR
	//     conflicts with declared type and detected is exec → quarantine.
	detected := scanner.DetectContent(plainBytes)
	mimeMismatch := detected.IsKnown && !scanner.MIMEMatchesDeclared(session.MimeType, detected)
	detectedExec := detected.IsKnown && scanner.IsBlockedMIME(detected.MIME)
	mustQuarantineMIME := detectedExec || (mimeMismatch && detectedExec)

	// Re-enforce the per-tenant allowlist against the MAGIC-BYTE-DETECTED type
	// (authoritative), not just the client-declared type checked at initiate.
	// Without this, a tenant allowlist is bypassed by declaring an allowed MIME at
	// InitiateUpload and then PUTting disallowed bytes.
	// The signing pipeline's copy is exempt when its bytes are a PDF (and it
	// was declared one): the sealed copy of a file the tenant already holds.
	// The blocklist, the scan and quarantine below still apply to it.
	exempt := signedPDFContent(in.SignedCopy, session.MimeType, session.Filename, detected)
	if !exempt {
		if err = checkUploadType(policy, scanner.EffectiveMIME(session.MimeType, session.Filename, detected), session.Filename); err != nil {
			return nil, reject(err)
		}
	}
	// The extension list above read the name; hold the bytes to it too, or a
	// tenant that lists only extensions admits anything renamed. An executable
	// stays with the blocklist, which quarantines it below.
	if !exempt && !mustQuarantineMIME && !scanner.ContentExtensionAllowed(policy.AllowedExtensions, session.Filename, detected) {
		return nil, reject(vdmserr.Validation("filename", "this file's content type is not allowed by your organization"))
	}

	// 3. ClamAV stream scan against the in-memory bytes (no second S3 GET).
	scanRes := s.scanBuffer(ctx, bytes.NewReader(plainBytes))
	if mustQuarantineMIME {
		scanRes.result = model.ScanInfected
		scanRes.signature = blockedMIMESignature + detected.MIME
	}
	// Fail-closed on scan errors. A nil scanner means scanning is
	// intentionally disabled (SEDOC_STORAGE_SKIP_VIRUS_SCAN) and stays
	// fail-open; but a *configured* scanner that errors (clamd down,
	// timeout, unparseable response) must not let the bytes through as a
	// clean, downloadable blob — that is exactly how malware slips in
	// during a scanner outage. Reject the upload so the client retries
	// once the scanner is healthy. SEDOC_STORAGE_SCAN_FAIL_OPEN=true
	// restores the old permissive behaviour for operators who accept the
	// risk.
	if scanRes.result == model.ScanError && s.scanner != nil && !s.cfg.ScanFailOpen {
		s.failUpload(ctx, session, "virus scan unavailable: "+scanRes.signature)
		return nil, vdmserr.Internal("virus scan unavailable; upload rejected (fail-closed)")
	}

	scanID, _ := uuid.NewV7()
	rec := &model.ScanRecord{
		TenantID:  session.TenantID,
		ID:        scanID,
		UploadID:  session.ID,
		Result:    scanRes.result,
		Signature: scanRes.signature,
		ScannedAt: s.now().UTC(),
	}

	// 4. If infected / MIME-blocked: COPY to quarantine, delete from hot.
	finalTier := "hot"
	if scanRes.result == model.ScanInfected {
		qKey := path.Join("infected", session.TenantID.String(), key)
		if err := s.s3.CopyObject(ctx, bucket, key, s.cfg.QuarantineBucket, qKey); err != nil {
			s.log.Error().Err(err).Str("upload_id", session.ID.String()).Msg("quarantine copy failed")
		} else {
			_ = s.s3.DeleteObject(ctx, bucket, key)
			bucket = s.cfg.QuarantineBucket
			key = qKey
		}
		finalTier = "quarantine"
	}

	// 5. Envelope encryption. If enabled, rewrap bytes with a fresh DEK and
	//    overwrite the S3 object with the ciphertext. The encrypted DEK +
	//    nonce are stored on the content_blobs row so decrypt-on-download
	//    has everything it needs. Skipped when the object is quarantined
	//    (re-uploading a malware ciphertext doesn't help anyone).
	var envResult *envelopeResult
	if s.cfg.EncryptAtRest && scanRes.result != model.ScanInfected {
		// ADR 0022: per-tenant KEK alias. liveKEKAlias resolves the
		// currently-live alias from tenant_keks (so a `kms rotate` takes
		// effect on new encrypts), falling back to the base
		// aliasForTenant form only when the tenant has no tenant_keks row
		// — a no-op for every tenant that never ran `kms create`. A read
		// error fails the upload rather than guessing a KEK (D-22). The
		// LocalKeyManager HKDF-derives a unique 32-byte KEK per alias;
		// Vault / AWS KMS managers look the alias up in their native
		// stores.
		kekAlias, kerr := s.liveKEKAlias(ctx, session.TenantID)
		if kerr != nil {
			s.failUpload(ctx, session, "resolve live KEK: "+kerr.Error())
			return nil, kerr
		}
		envResult, err = s.encryptAll(ctx, bytes.NewReader(plainBytes), kekAlias)
		if err != nil {
			s.failUpload(ctx, session, "envelope encrypt: "+err.Error())
			return nil, fmt.Errorf("encrypt: %w", err)
		}
		if err := s.s3.PutObject(ctx, bucket, key,
			bytes.NewReader(envResult.Ciphertext), int64(len(envResult.Ciphertext)),
			"application/octet-stream"); err != nil {
			s.failUpload(ctx, session, "re-upload encrypted bytes: "+err.Error())
			return nil, fmt.Errorf("re-upload: %w", err)
		}
	}

	// 6. Persist scan, content_blob, upload_session + emit event.
	var blobID uuid.UUID
	crossRegionDupe := false
	// The duplicate object a dedup match makes redundant. It is deleted
	// only AFTER the transaction commits: deleting it inside the
	// transaction lost the caller's upload whenever the transaction then
	// rolled back.
	var dupBucket, dupKey string
	err = database.WithTenantTx(ctx, s.pool, in.TenantID, func(tx pgx.Tx) error {
		if err := s.repos.Scans.Record(ctx, tx, rec); err != nil {
			return err
		}
		if scanRes.result == model.ScanInfected {
			if err := s.repos.Uploads.UpdateStatus(ctx, tx, session.TenantID, session.ID, model.UploadQuarantine); err != nil {
				return err
			}
			return s.emit(ctx, tx, session.TenantID, session.ID, "dms.storage.upload_quarantined.v1", map[string]any{
				"upload_id":      session.ID.String(),
				"tenant_id":      session.TenantID.String(),
				"signature":      scanRes.signature,
				"storage_bucket": bucket,
				"storage_key":    key,
			})
		}
		// Happy path: insert content_blobs row capturing the final bytes,
		// the verified SHA-256 (not S3's ETag — ETag isn't SHA-256 for
		// multipart uploads), and the envelope encryption metadata.
		blobID, _ = uuid.NewV7()
		finalSize := int64(len(plainBytes))
		finalMime := session.MimeType
		if detected.IsKnown {
			finalMime = detected.MIME
		}
		blob := &model.ContentBlob{
			ID:             blobID,
			TenantID:       session.TenantID,
			SHA256Hash:     actualSHA,
			StorageRegion:  session.StorageRegion,
			StorageBucket:  bucket,
			StorageKey:     key,
			StorageClass:   finalTier,
			SizeBytes:      finalSize,
			MimeType:       finalMime,
			ReferenceCount: 1,
			CreatedAt:      s.now().UTC(),
		}
		if envResult != nil {
			blob.EncryptedDEK = envResult.EncryptedDEK
			blob.DEKNonce = envResult.Nonce
			blob.KEKID = envResult.KEKID
		}
		// Insert inside a SAVEPOINT (pgx tx.Begin creates a nested
		// pseudo-tx) so a duplicate-key violation doesn't abort the
		// outer transaction. Without the savepoint, the failing INSERT
		// leaves the outer tx in state 25P02 and every follow-up
		// query (GetByHash, IncrementRefCount, emit, …) errors out —
		// which is exactly the upload-complete-500 we hit in dev when
		// re-uploading a previously-seen file.
		insertErr := func() error {
			inner, err := tx.Begin(ctx)
			if err != nil {
				return err
			}
			if err := s.repos.ContentBlobs.Insert(ctx, inner, blob); err != nil {
				_ = inner.Rollback(ctx)
				return err
			}
			return inner.Commit(ctx)
		}()
		if insertErr != nil {
			// Dedup: the same content already exists in this tenant.
			// This is the ONLY dedup point (M-1) — the server has just
			// hashed bytes the caller uploaded, so reusing the stored
			// blob discloses nothing the caller didn't already hold.
			// Bump the ref count, reuse the existing blob, surface its
			// ID via the same return path.
			if isIdempotentDupe(insertErr) {
				existing, lookupErr := s.repos.ContentBlobs.GetByHash(ctx, tx, session.TenantID, actualSHA)
				if lookupErr != nil {
					return lookupErr
				}
				// Content is unique per tenant across ALL regions (the
				// constraint has no region). A blob pinned elsewhere
				// can't serve this region's document, and a second copy
				// can't be stored — reject the upload cleanly (L-6).
				if existing.StorageRegion != session.StorageRegion {
					crossRegionDupe = true
					s.log.Warn().Str("upload_id", session.ID.String()).
						Str("upload_region", session.StorageRegion).
						Str("existing_region", existing.StorageRegion).
						Str("existing_blob_id", existing.ID.String()).
						Msg("identical content already stored in another region; upload rejected")
					return &vdmserr.Error{
						Kind:    vdmserr.KindRegionViolation,
						Code:    "REGION_VIOLATION",
						Message: "identical content is already stored in another region for this tenant; it cannot also be stored in " + session.StorageRegion,
					}
				}
				if incErr := s.repos.ContentBlobs.IncrementRefCount(ctx, tx, session.TenantID, existing.ID); incErr != nil {
					return incErr
				}
				// The just-uploaded duplicate object becomes redundant
				// once this commits; it is removed after the commit.
				dupBucket, dupKey = bucket, key
				blob = existing
				blobID = existing.ID
				// Report where the bytes actually live (the reused
				// blob), not the duplicate object just deleted — the
				// same coordinates an idempotent replay returns.
				bucket, key = existing.StorageBucket, existing.StorageKey
			} else {
				return insertErr
			}
		}
		if err := s.repos.Uploads.Complete(ctx, tx, session.TenantID, session.ID, blobID, s.now().UTC()); err != nil {
			return err
		}
		return s.emit(ctx, tx, session.TenantID, session.ID, "dms.storage.upload_completed.v1", map[string]any{
			"upload_id":       session.ID.String(),
			"content_blob_id": blobID.String(),
			"tenant_id":       session.TenantID.String(),
			"storage_bucket":  bucket,
			"storage_key":     key,
			"size_bytes":      finalSize,
			"sha256_hash":     actualSHA,
			"mime_type":       finalMime,
			"scan_result":     string(scanRes.result),
			"encrypted":       envResult != nil,
		})
	})
	if err != nil {
		// Never leave the session in `scanning` (L-6): release it so the
		// client gets a definite failure. Fail only touches in-flight
		// sessions, so an ambiguous commit that actually landed stays
		// completed.
		s.failUpload(ctx, session, "persist completion: "+err.Error())
		if crossRegionDupe {
			// The transaction rolled back and nothing references this
			// object; drop it rather than leak the bytes.
			_ = s.s3.DeleteObject(ctx, bucket, key)
		}
		return nil, err
	}
	if dupKey != "" {
		// Committed onto the existing blob: the duplicate is unreferenced.
		// Best effort — a failure only leaks bytes.
		if derr := s.s3.DeleteObject(ctx, dupBucket, dupKey); derr != nil {
			s.log.Warn().Err(derr).Str("upload_id", session.ID.String()).
				Str("bucket", dupBucket).Str("key", dupKey).
				Msg("dedup: duplicate object cleanup failed; object orphaned")
		}
	}

	// The quarantine is committed. Refused content has no blob for any caller
	// to link, so it ends in an error, never a result.
	if scanRes.result == model.ScanInfected {
		return nil, quarantineRefusal(scanRes.signature)
	}

	return &CompleteUploadResult{
		StorageBucket: bucket,
		StorageKey:    key,
		SizeBytes:     int64(len(plainBytes)),
		SHA256Hash:    actualSHA,
		ScanResult:    scanRes.result,
		Tier:          finalTier,
	}, nil
}

// blockedMIMESignature prefixes the scan signature of content quarantined for
// its detected type, as opposed to one the virus scanner named.
const blockedMIMESignature = "BlockedMIME:"

// quarantineRefusal is why a quarantined upload was refused, from the
// signature its scan recorded.
func quarantineRefusal(signature string) error {
	if strings.HasPrefix(signature, blockedMIMESignature) {
		return vdmserr.ErrUploadExecutable
	}
	return vdmserr.ErrUploadInfected
}

// replayCompleted rebuilds the original CompleteUpload success from the
// blob the session recorded at completion (upload_sessions.content_blob_id,
// migration 000095) and its recorded scan result — no validation, no
// mutation, no S3 traffic. Legacy sessions completed before the
// migration have no blob reference; they return 409 rather than risking
// the old destructive re-run.
func (s *Service) replayCompleted(ctx context.Context, tx pgx.Tx, u *model.UploadSession) (*CompleteUploadResult, error) {
	if u.ContentBlobID == nil {
		return nil, vdmserr.Conflict("upload already completed (session predates idempotent replay)")
	}
	blob, err := s.repos.ContentBlobs.GetByID(ctx, tx, u.TenantID, *u.ContentBlobID)
	if err != nil {
		return nil, fmt.Errorf("replay completed upload %s: load blob: %w", u.ID, err)
	}
	// The scan outcome the original completion recorded. Missing record
	// (shouldn't happen — Record runs in the completion tx) degrades to
	// clean: a completed session cannot have been infected (those
	// terminate as quarantined).
	scanResult := model.ScanClean
	if rec, serr := s.repos.Scans.GetByUpload(ctx, tx, u.TenantID, u.ID); serr == nil && rec != nil {
		scanResult = rec.Result
	}
	return &CompleteUploadResult{
		StorageBucket: blob.StorageBucket,
		StorageKey:    blob.StorageKey,
		SizeBytes:     blob.SizeBytes,
		SHA256Hash:    blob.SHA256Hash,
		ScanResult:    scanResult,
		Tier:          blob.StorageClass,
	}, nil
}

// ---- Abort, Download, Scan status -----------------------------------------

// AbortUpload cancels an upload that has not started completing: it marks
// the session failed (and closes its validity window so no later
// CompleteUpload can re-claim it), then deletes the uploaded object.
//
// The session row is locked and only initiated/uploading sessions may be
// aborted; anything else is a 409. A `scanning` session belongs to a
// CompleteUpload in flight whose final transaction may commit a blob that
// points at this very object — deleting it would leave a committed blob
// with no bytes. The object is deleted only after the abort has committed.
func (s *Service) AbortUpload(ctx context.Context, tenantID, uploadID uuid.UUID) error {
	var bucket, key string
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		u, err := s.repos.Uploads.GetByIDForUpdate(ctx, tx, tenantID, uploadID)
		if err != nil {
			return err
		}
		switch u.Status {
		case model.UploadInitiated, model.UploadUploading:
		case model.UploadScanning:
			return vdmserr.Conflict("upload completion in progress; it cannot be aborted")
		default:
			return vdmserr.Conflict("upload already finalized (" + string(u.Status) + ")")
		}
		ok, err := s.repos.Uploads.Abort(ctx, tx, tenantID, uploadID, s.now().UTC())
		if err != nil {
			return err
		}
		if !ok { // unreachable under the row lock; fail closed anyway
			return vdmserr.Conflict("upload changed state; it cannot be aborted")
		}
		bucket, key = sessionObject(u)
		return nil
	})
	if err != nil {
		return err
	}
	if derr := s.s3.DeleteObject(ctx, bucket, key); derr != nil {
		s.log.Warn().Err(derr).Str("upload_id", uploadID.String()).
			Str("bucket", bucket).Str("key", key).
			Msg("abort: object delete failed after the session was closed; object orphaned")
	}
	return nil
}

// GetDownloadURL returns a short-lived presigned GET URL for a completed
// upload. Rejects uploads that are quarantined or unscanned.
// SECURITY NOTE (Epic 6 #9, TRACKED): unlike the upload path (ensureUploadPermission),
// this presigns a GET for any completed upload in the tenant with NO per-user
// read/ownership check — it trusts the calling service (document) to have
// authorized. Add a defense-in-depth policy CheckPermission(view, document) here
// once the caller identity + version→upload resolution are wired (the method is
// still transitional; see the document_id/upload_id note below). Same gap on
// AbortUpload/GetScanStatus (#11). See docs/security/epic6-storage-followups.md.
func (s *Service) GetDownloadURL(ctx context.Context, tenantID, uploadID uuid.UUID, ttlSeconds int) (string, time.Time, error) {
	var (
		session     *model.UploadSession
		bucket, key string
	)
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		u, err := s.repos.Uploads.GetByID(ctx, tx, tenantID, uploadID)
		if err != nil {
			return err
		}
		session = u
		if u.Status != model.UploadCompleted {
			return nil
		}
		// DEC-9 resolution order: the blob the session completed into
		// (its key is authoritative — a late-dedup session points at an
		// earlier upload's object, and WORM/re-encrypt move blobs), then
		// the key persisted at initiate, then — legacy rows only — the
		// key derived from created_at.
		if u.ContentBlobID != nil {
			blob, berr := s.repos.ContentBlobs.GetByID(ctx, tx, tenantID, *u.ContentBlobID)
			if berr != nil {
				return fmt.Errorf("resolve blob for upload %s: %w", u.ID, berr)
			}
			bucket, key = blob.StorageBucket, blob.StorageKey
			return nil
		}
		bucket, key = sessionObject(u)
		return nil
	})
	if err != nil {
		return "", time.Time{}, err
	}
	if session.Status != model.UploadCompleted {
		return "", time.Time{}, vdmserr.Conflict("upload not available for download")
	}
	ttl := time.Duration(ttlSeconds) * time.Second
	if ttl <= 0 || ttl > s.cfg.PresignTTL {
		ttl = s.cfg.PresignTTL
	}
	// Set the mime-type from the upload session so Chrome doesn't fall back
	// to its "what is this?" heuristic. That type is the client's own claim,
	// and the object store may share the app's origin
	// (SEDOC_S3_PUBLIC_BASE on the web server), so only media that cannot
	// run script renders inline. Same rule as the document service's
	// decrypt-stream path.
	mime := session.MimeType
	if mime == "" {
		mime = "application/octet-stream"
	}
	disposition := "attachment"
	if storage.InlineSafeMIME(mime) {
		disposition = "inline"
	}
	url, err := s.s3.GeneratePresignedGetURLWith(ctx, bucket, key, ttl, disposition, session.Filename, mime)
	if err != nil {
		return "", time.Time{}, err
	}
	return url, s.now().Add(ttl), nil
}

// GetScanStatus returns the most recent scan outcome for an upload.
func (s *Service) GetScanStatus(ctx context.Context, tenantID, uploadID uuid.UUID) (*model.ScanRecord, error) {
	var rec *model.ScanRecord
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		r, err := s.repos.Scans.GetByUpload(ctx, tx, tenantID, uploadID)
		rec = r
		return err
	})
	return rec, err
}

// ---- internals ------------------------------------------------------------

type scanOutcome struct {
	result    model.ScanResult
	signature string
}

// scanObject streams the S3 object through ClamAV. An unreachable scanner
// returns ScanError; the caller decides whether to fail-closed (reject
// upload) or fail-open (warn + proceed). Current policy: log-and-accept
// with result=error, so the system keeps working during a ClamAV outage.
func (s *Service) scanObject(ctx context.Context, bucket, key string) scanOutcome {
	obj, err := s.s3.GetObject(ctx, bucket, key)
	if err != nil {
		return scanOutcome{result: model.ScanError}
	}
	defer obj.Close()
	return s.scanBuffer(ctx, obj)
}

// scanBuffer runs ClamAV against an already-fetched byte source. Used by
// CompleteUpload to avoid a second S3 GET when we already pulled bytes
// into memory for SHA-256 / MIME / envelope-encrypt.
func (s *Service) scanBuffer(ctx context.Context, r io.Reader) scanOutcome {
	if s.scanner == nil {
		return scanOutcome{result: model.ScanError}
	}
	res, err := s.scanner.Scan(ctx, r)
	if err != nil {
		s.log.Error().Err(err).Msg("clamav scan failed")
		return scanOutcome{result: model.ScanError, signature: err.Error()}
	}
	if res.Infected {
		return scanOutcome{result: model.ScanInfected, signature: res.Signature}
	}
	return scanOutcome{result: model.ScanClean}
}

// failUpload flips an in-flight session to failed + records a log entry.
// Best-effort; DB errors are logged and swallowed. Terminal sessions
// (completed / quarantined) are never downgraded.
func (s *Service) failUpload(ctx context.Context, u *model.UploadSession, reason string) {
	s.log.Warn().Str("upload_id", u.ID.String()).Str("reason", reason).Msg("upload failed")
	if err := database.WithTenantTx(ctx, s.pool, u.TenantID, func(tx pgx.Tx) error {
		return s.repos.Uploads.Fail(ctx, tx, u.TenantID, u.ID)
	}); err != nil {
		s.log.Error().Err(err).Str("upload_id", u.ID.String()).Msg("upload failed: could not record failed status")
	}
}

func (s *Service) emit(ctx context.Context, tx pgx.Tx, tenantID, aggregateID uuid.UUID, eventType string, payload map[string]any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	evt := database.NewOutboxEvent(tenantID, eventType, "upload", aggregateID, body)
	return s.outbox.Insert(ctx, tx, evt)
}

// ---- validation + helpers -------------------------------------------------

// loadUploadPolicy reads the tenant's row in tenant_upload_policies. A
// missing row is an empty policy, so prior tenants keep working unchanged.
func (s *Service) loadUploadPolicy(ctx context.Context, tenantID uuid.UUID) (*repository.UploadPolicy, error) {
	if s.repos.UploadPolicies == nil {
		return &repository.UploadPolicy{}, nil
	}
	var pol *repository.UploadPolicy
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		p, gerr := s.repos.UploadPolicies.Get(ctx, tx, tenantID)
		if gerr != nil {
			return gerr
		}
		pol = p
		return nil
	})
	if err != nil {
		// Fail CLOSED: a policy-store error must not silently skip the org
		// allowlist gate (that let disallowed file types through on any transient
		// DB error). Reject the upload instead.
		s.log.Error().Err(err).Str("tenant_id", tenantID.String()).
			Msg("upload policy read failed; failing closed (upload rejected)")
		return nil, fmt.Errorf("upload policy check unavailable: %w", err)
	}
	if pol == nil {
		return &repository.UploadPolicy{}, nil
	}
	return pol, nil
}

// checkUploadSize applies the tenant's per-file limit. Unset = no tenant
// limit; the plan's ceiling in validateInitiate applies either way.
func checkUploadSize(pol *repository.UploadPolicy, size int64) error {
	if pol.MaxFileSizeBytes == nil || size <= *pol.MaxFileSizeBytes {
		return nil
	}
	return vdmserr.Validation("size_bytes", fmt.Sprintf(
		"this file is %s; your organization allows up to %s per file",
		humanBytes(size), humanBytes(*pol.MaxFileSizeBytes)))
}

// humanBytes renders a size for an error message, to one decimal at most.
func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	value, suffix := float64(n)/unit, "KB"
	for _, next := range []string{"MB", "GB", "TB"} {
		if value < unit {
			break
		}
		value, suffix = value/unit, next
	}
	return strings.TrimSuffix(fmt.Sprintf("%.1f", value), ".0") + " " + suffix
}

// signedPDFDeclared reports whether an initiate is the signing pipeline's
// PDF (the x-upload-origin marker, which only an internal caller can set:
// see handler.signedCopyFromMetadata) by what it declares: PDF type, .pdf name.
func signedPDFDeclared(signedCopy bool, mime, filename string) bool {
	return signedCopy && strings.EqualFold(strings.TrimSpace(mime), "application/pdf") &&
		strings.EqualFold(path.Ext(filename), ".pdf")
}

// signedPDFContent is signedPDFDeclared held to the stored bytes: they must
// be detected as a PDF.
func signedPDFContent(signedCopy bool, declared, filename string, detected scanner.DetectedType) bool {
	return signedPDFDeclared(signedCopy, declared, filename) && detected.IsKnown && detected.MIME == "application/pdf"
}

// checkUploadType applies the tenant's format allowlists. Empty lists
// (= unconfigured) short-circuit to nil. When configured, BOTH the MIME and
// the extension must be in their respective lists — a partial match still
// rejects, which matches the admin's mental model ("only PDFs" should not
// let "evil.exe" through just because its sniffed MIME is application/pdf).
func checkUploadType(pol *repository.UploadPolicy, mime, filename string) error {
	if len(pol.AllowedMimeTypes) > 0 {
		ok := false
		for _, m := range pol.AllowedMimeTypes {
			if strings.EqualFold(m, mime) {
				ok = true
				break
			}
		}
		if !ok {
			return vdmserr.Validation("mime_type", "this file type is not allowed by your organization")
		}
	}
	if len(pol.AllowedExtensions) > 0 {
		ext := strings.ToLower(path.Ext(filename))
		ok := false
		for _, e := range pol.AllowedExtensions {
			e = strings.ToLower(e)
			if !strings.HasPrefix(e, ".") {
				e = "." + e
			}
			if e == ext {
				ok = true
				break
			}
		}
		if !ok {
			return vdmserr.Validation("filename", "this file extension is not allowed by your organization")
		}
	}
	return nil
}

// ensureUploadPermission runs CheckPermission against the most-specific
// resource supplied in the input. Returns nil when the user is allowed,
// ErrForbidden on explicit deny, and a policy-service error on transport
// failure (fail closed — never allow on policy outage).
func (s *Service) ensureUploadPermission(ctx context.Context, in InitiateUploadInput) error {
	if s.policy == nil {
		s.log.Warn().Str("tenant_id", in.TenantID.String()).
			Msg("policy client not configured; permission check skipped (dev only)")
		return nil
	}
	resKind, resID := "", ""
	extra := map[string]any{}
	switch {
	case in.DocumentID != nil:
		resKind, resID = "document", in.DocumentID.String()
	case in.FolderID != nil:
		resKind, resID = "folder", in.FolderID.String()
		if in.WorkspaceID != nil {
			extra["workspace_id"] = in.WorkspaceID.String()
		}
	case in.WorkspaceID != nil:
		resKind, resID = "workspace", in.WorkspaceID.String()
	default:
		return vdmserr.Validation("resource_scope",
			"X-Document-ID, X-Folder-ID, or X-Workspace-ID header required for permission check")
	}
	// Forward role into the OPA context so Rule 6 (owner/admin) fires.
	if role := auth.GetUserRole(ctx); role != "" {
		extra["user_role"] = role
	}
	ctxStruct, err := structpb.NewStruct(extra)
	if err != nil {
		return fmt.Errorf("policy ctx build: %w", err)
	}
	// Append outgoing gRPC metadata so the policy service's
	// TenantInterceptor + UserIdentityInterceptor see the caller.
	// Without this every CheckPermission returned Unauthenticated and
	// the fail-closed branch below turned that into a 403.
	pairs := []string{
		"x-tenant-id", in.TenantID.String(),
		"x-user-id", in.UserID.String(),
	}
	if name := auth.GetUserName(ctx); name != "" {
		pairs = append(pairs, "x-user-name", name)
	}
	if role := auth.GetUserRole(ctx); role != "" {
		pairs = append(pairs, "x-user-role", role)
	}
	ctx = metadata.AppendToOutgoingContext(ctx, pairs...)
	resp, err := s.policy.CheckPermission(ctx, &sedocv1.CheckPermissionRequest{
		SubjectType:  "user",
		SubjectId:    in.UserID.String(),
		Action:       "edit",
		ResourceType: resKind,
		ResourceId:   resID,
		Context:      ctxStruct,
	})
	if err != nil {
		s.log.Error().Err(err).Msg("policy service unavailable; denying upload (fail-closed)")
		return vdmserr.ErrForbidden
	}
	if !resp.GetAllowed() {
		return vdmserr.ErrForbidden
	}
	return nil
}

func validateInitiate(in InitiateUploadInput, maxSize int64) error {
	if in.TenantID == uuid.Nil {
		return vdmserr.Validation("tenant_id", "required")
	}
	if in.UserID == uuid.Nil {
		return vdmserr.Validation("user_id", "required")
	}
	if in.SizeBytes <= 0 {
		return vdmserr.Validation("size_bytes", "must be > 0")
	}
	if in.SizeBytes > maxSize {
		return vdmserr.Validation("size_bytes", fmt.Sprintf("exceeds single-PUT ceiling of %d bytes; use multipart", maxSize))
	}
	if strings.TrimSpace(in.Filename) == "" {
		return vdmserr.Validation("filename", "required")
	}
	return nil
}

// bucketName follows the convention dms-{region}-{tier}.
// Keep this tight — the RegionEnforcer middleware parses this pattern too.
func bucketName(region, tier string) string {
	return "dms-" + region + "-" + tier
}

// contentAddressableKey spreads objects across the bucket's key space to
// avoid hot-prefix bottlenecks on S3. Pattern:
//
//	{tenant}/{yyyy}/{mm}/{upload_id}/{sanitized_filename}
//
// tenant first so a partial bucket listing by a compromised tenant key is
// bounded to that tenant's data. yyyy/mm come from `at` — the initiation
// instant — never from the clock of whichever later call needs the key
// (H-9: recomputing from time.Now() broke every operation that crossed a
// month boundary).
func contentAddressableKey(tenantID, uploadID uuid.UUID, filename string, at time.Time) string {
	at = at.UTC()
	return fmt.Sprintf("%s/%04d/%02d/%s/%s",
		tenantID, at.Year(), int(at.Month()), uploadID, sanitizeFilename(filename))
}

// sessionObject returns where an upload session's object lives: the
// bucket/key persisted at initiate (migration 000107), or — for sessions
// created before that migration — the location the legacy initiate
// derived, i.e. the hot bucket of the session's region and the key for
// the month of created_at.
func sessionObject(u *model.UploadSession) (bucket, key string) {
	if u.StorageBucket != "" && u.StorageKey != "" {
		return u.StorageBucket, u.StorageKey
	}
	return bucketName(u.StorageRegion, "hot"), contentAddressableKey(u.TenantID, u.ID, u.Filename, u.CreatedAt)
}

// sanitizeFilename strips path traversal and control characters.
func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "/", "_")
	name = strings.ReplaceAll(name, "\\", "_")
	name = strings.TrimSpace(name)
	var b strings.Builder
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	out := b.String()
	if out == "" {
		return "file"
	}
	if len(out) > 255 {
		out = out[:255]
	}
	return out
}

// rewriteHost replaces the scheme+host of a presigned URL with the
// publicUploadBase override, preserving the path and query string. Used
// when the S3 endpoint is internal but clients reach it via a proxy.
// rewriteHost was the pre-fix approach — broken because Sig V4
// signatures bind to the Host header. Removed; pkg/storage signs
// against the public endpoint directly.

func isIdempotentDupe(err error) bool {
	return err != nil && vdmserr.KindOf(err) == vdmserr.KindAlreadyExists
}

// silence unused imports in minimal builds
var _ io.Reader
