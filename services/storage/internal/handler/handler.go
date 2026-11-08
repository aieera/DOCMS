// Package handler implements sedocv1.StorageServiceServer.
package handler

import (
	"context"

	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/google/uuid"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/middleware"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/storage/internal/model"
	"github.com/aieera/sedoc/services/storage/internal/service"
)

// scopeFromMetadata pulls the upload-permission scope keys
// (x-document-id / x-folder-id / x-workspace-id) out of the inbound
// gRPC metadata. The upstream document service's storage proxy is
// responsible for forwarding the JSON-body scope into metadata; the
// keys are the standard ones documented in pkg/middleware. Returns
// nil for any key that's missing or not a valid UUID.
func scopeFromMetadata(ctx context.Context) (*uuid.UUID, *uuid.UUID, *uuid.UUID) {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return nil, nil, nil
	}
	parse := func(key string) *uuid.UUID {
		v := md.Get(key)
		if len(v) == 0 || v[0] == "" {
			return nil
		}
		id, err := uuid.Parse(v[0])
		if err != nil || id == uuid.Nil {
			return nil
		}
		return &id
	}
	return parse("x-document-id"), parse("x-folder-id"), parse("x-workspace-id")
}

// signedCopyFromMetadata reports whether the signing pipeline made this call
// (services/signature PutSignedBlob). Only an internal caller can set the key:
// no gateway fronts this service, and the document service's storage proxy
// builds its outbound metadata from scratch.
func signedCopyFromMetadata(ctx context.Context) bool {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return false
	}
	v := md.Get(middleware.UploadOriginMetadataKey)
	return len(v) > 0 && v[0] == middleware.UploadOriginSignature
}

// Handler is the gRPC boundary.
type Handler struct {
	sedocv1.UnimplementedStorageServiceServer
	svc *service.Service
}

// New constructs a handler.
func New(svc *service.Service) *Handler { return &Handler{svc: svc} }

// InitiateUpload maps the proto to a service call.
func (h *Handler) InitiateUpload(ctx context.Context, req *sedocv1.InitiateUploadRequest) (*sedocv1.InitiateUploadResponse, error) {
	tenantID, err := auth.GetTenantID(ctx)
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.ErrUnauthorized)
	}
	userID, _ := auth.GetUserID(ctx)

	// Permission-scope fields come from gRPC metadata (the upstream
	// document service forwards them as x-document-id / x-folder-id /
	// x-workspace-id). The service layer's ensureUploadPermission
	// requires exactly one to know what to authorize against.
	docID, folderID, workspaceID := scopeFromMetadata(ctx)

	res, err := h.svc.InitiateUpload(ctx, service.InitiateUploadInput{
		TenantID:    tenantID,
		UserID:      userID,
		RegionPin:   req.GetRegionPin(),
		Filename:    req.GetFilename(),
		MimeType:    req.GetMimeType(),
		SizeBytes:   req.GetSizeBytes(),
		SHA256Hash:  req.GetChecksumSha256(),
		DocumentID:  docID,
		FolderID:    folderID,
		WorkspaceID: workspaceID,
		SignedCopy:  signedCopyFromMetadata(ctx),
	})
	if err != nil {
		return nil, vdmserr.ToGRPCError(err)
	}
	// Deduplicated / ExistingBlobId stay at their zero values (false / ""):
	// initiate never deduplicates against a client-supplied hash (M-1), so
	// every caller takes the PUT + CompleteUpload path. The fields remain
	// on the wire for compatibility with clients that still read them.
	return &sedocv1.InitiateUploadResponse{
		UploadId:        res.UploadID.String(),
		PresignedPutUrl: res.PresignedPutURL,
		StorageBucket:   res.StorageBucket,
		StorageKey:      res.StorageKey,
		ExpiresAt:       timestamppb.New(res.ExpiresAt),
		RequiredHeaders: map[string]string{}, // nothing today; wire cache-control here later if needed
	}, nil
}

// CompleteUpload finalizes the upload (incl. ClamAV scan).
func (h *Handler) CompleteUpload(ctx context.Context, req *sedocv1.CompleteUploadRequest) (*sedocv1.CompleteUploadResponse, error) {
	tenantID, err := auth.GetTenantID(ctx)
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.ErrUnauthorized)
	}
	id, err := uuid.Parse(req.GetUploadId())
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.Validation("upload_id", "not a uuid"))
	}
	res, err := h.svc.CompleteUpload(ctx, service.CompleteUploadInput{
		TenantID:   tenantID,
		UploadID:   id,
		SHA256Hash: req.GetChecksumSha256(),
		SizeBytes:  req.GetSizeBytes(),
		SignedCopy: signedCopyFromMetadata(ctx),
	})
	if err != nil {
		return nil, vdmserr.ToGRPCError(err)
	}
	return &sedocv1.CompleteUploadResponse{
		StorageBucket:  res.StorageBucket,
		StorageKey:     res.StorageKey,
		SizeBytes:      res.SizeBytes,
		ChecksumSha256: res.SHA256Hash,
		ScanResult:     protoScanResult(res.ScanResult),
		Tier:           protoTier(res.Tier),
	}, nil
}

// AbortUpload cancels an in-flight upload.
func (h *Handler) AbortUpload(ctx context.Context, req *sedocv1.AbortUploadRequest) (*sedocv1.AbortUploadResponse, error) {
	tenantID, err := auth.GetTenantID(ctx)
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.ErrUnauthorized)
	}
	id, err := uuid.Parse(req.GetUploadId())
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.Validation("upload_id", "not a uuid"))
	}
	if err := h.svc.AbortUpload(ctx, tenantID, id); err != nil {
		return nil, vdmserr.ToGRPCError(err)
	}
	return &sedocv1.AbortUploadResponse{Aborted: true}, nil
}

// GetDownloadURL returns a presigned GET.
func (h *Handler) GetDownloadURL(ctx context.Context, req *sedocv1.GetDownloadURLRequest) (*sedocv1.GetDownloadURLResponse, error) {
	tenantID, err := auth.GetTenantID(ctx)
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.ErrUnauthorized)
	}
	// Today we key by document_id → upload_id resolution is deferred until
	// the document service wires the version_id → upload_id mapping via
	// storage_key. For now we treat document_id as an upload_id to unblock
	// integration testing; production wires the lookup through the
	// document service's version repo.
	id, err := uuid.Parse(req.GetDocumentId())
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.Validation("document_id", "not a uuid"))
	}
	url, expiresAt, err := h.svc.GetDownloadURL(ctx, tenantID, id, int(req.GetExpirySecs()))
	if err != nil {
		return nil, vdmserr.ToGRPCError(err)
	}
	return &sedocv1.GetDownloadURLResponse{
		Url:       url,
		ExpiresAt: timestamppb.New(expiresAt),
	}, nil
}

// GetScanStatus returns the most recent scan outcome.
func (h *Handler) GetScanStatus(ctx context.Context, req *sedocv1.GetScanStatusRequest) (*sedocv1.ScanStatus, error) {
	tenantID, err := auth.GetTenantID(ctx)
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.ErrUnauthorized)
	}
	id, err := uuid.Parse(req.GetUploadId())
	if err != nil {
		return nil, vdmserr.ToGRPCError(vdmserr.Validation("upload_id", "not a uuid"))
	}
	rec, err := h.svc.GetScanStatus(ctx, tenantID, id)
	if err != nil {
		return nil, vdmserr.ToGRPCError(err)
	}
	return &sedocv1.ScanStatus{
		UploadId:  rec.UploadID.String(),
		Result:    protoScanResult(rec.Result),
		Signature: rec.Signature,
		ScannedAt: timestamppb.New(rec.ScannedAt),
	}, nil
}

// ---- enum mappers --------------------------------------------------------

func protoScanResult(r model.ScanResult) sedocv1.ScanResult {
	switch r {
	case model.ScanClean:
		return sedocv1.ScanResult_SCAN_RESULT_CLEAN
	case model.ScanInfected:
		return sedocv1.ScanResult_SCAN_RESULT_INFECTED
	case model.ScanPending:
		return sedocv1.ScanResult_SCAN_RESULT_PENDING
	case model.ScanError:
		return sedocv1.ScanResult_SCAN_RESULT_ERROR
	}
	return sedocv1.ScanResult_SCAN_RESULT_UNSPECIFIED
}

func protoTier(t string) sedocv1.StorageTier {
	switch t {
	case "hot":
		return sedocv1.StorageTier_STORAGE_TIER_HOT
	case "warm":
		return sedocv1.StorageTier_STORAGE_TIER_WARM
	case "cold":
		return sedocv1.StorageTier_STORAGE_TIER_COLD
	case "quarantine":
		return sedocv1.StorageTier_STORAGE_TIER_QUARANTINE
	}
	return sedocv1.StorageTier_STORAGE_TIER_UNSPECIFIED
}
