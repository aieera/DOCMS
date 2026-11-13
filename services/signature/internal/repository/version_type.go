package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// VersionMIMETypeTx returns the type stored for version versionID of document
// documentID ("" when none was recorded). found is false when the version is
// not that document's, does not exist, or RLS hides it. Run it in the
// caller's tenant tx: document_versions is FORCE-RLS.
func (r *Repository) VersionMIMETypeTx(ctx context.Context, q RowQuerier, tenantID, documentID, versionID string) (mime string, found bool, err error) {
	err = q.QueryRow(ctx,
		`SELECT COALESCE(mime_type, '') FROM document_versions WHERE tenant_id = $1 AND document_id = $2 AND id = $3`,
		tenantID, documentID, versionID).Scan(&mime)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return mime, true, nil
}
