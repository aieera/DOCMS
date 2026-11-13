package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
)

// ErrNotPDF — the version a new signature request names is not a PDF (owner
// decision 6, QA hand-back 2026-11-07). PAdES exists only for PDFs, so such a
// ceremony could only end with no seal in the file. → 422
var ErrNotPDF = errors.New("only a PDF can be signed")

// RequirePDFVersion refuses a new signature request (every kind starts with
// one: in-person, remote, e-sign vendor, QES) unless versionID is a version
// of documentID whose stored type is PDF. A version that is not that
// document's is ErrInvalidRequest. Existing requests are not re-checked.
//
// The stored type is the one storage recorded at upload; the seal pipeline
// still checks the bytes themselves (isPDF) before signing anything.
func (s *Service) RequirePDFVersion(ctx context.Context, tenantID, documentID, versionID string) error {
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return fmt.Errorf("tenant_id: %w", err)
	}
	if _, err := uuid.Parse(documentID); err != nil {
		return fmt.Errorf("%w: document_id is not a uuid", ErrInvalidRequest)
	}
	if _, err := uuid.Parse(versionID); err != nil {
		return fmt.Errorf("%w: version_id is not a uuid", ErrInvalidRequest)
	}
	var mime string
	var found bool
	err = database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		var qerr error
		mime, found, qerr = s.repo.VersionMIMETypeTx(ctx, tx, tenantID, documentID, versionID)
		return qerr
	})
	if err != nil {
		return fmt.Errorf("read version type: %w", err)
	}
	if !found {
		return fmt.Errorf("%w: version_id is not a version of document_id", ErrInvalidRequest)
	}
	if !IsPDFMIME(mime) {
		if mime == "" {
			mime = "of unknown type"
		}
		return fmt.Errorf("%w; this version is %s", ErrNotPDF, mime)
	}
	return nil
}

// IsPDFMIME reports whether a stored MIME type names a PDF (parameters and
// case aside).
func IsPDFMIME(mime string) bool {
	base, _, _ := strings.Cut(mime, ";")
	base = strings.ToLower(strings.TrimSpace(base))
	return base == "application/pdf" || base == "application/x-pdf"
}
