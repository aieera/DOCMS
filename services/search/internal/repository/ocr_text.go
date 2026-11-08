package repository

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

// OCRTextMaxChars caps the OCR text the indexer writes into `content`: 1,000,000
// characters (not bytes; the SQL uses LEFT). It matches OpenSearch's default
// index.highlight.max_analyzed_offset: highlighting a longer `content` field
// fails the query. The indexer applies it when it reads the store itself, for
// events that carry a reference (`content_in_store` + `version_id`) instead of
// the text.
const OCRTextMaxChars = 1_000_000

// OCRText rebuilds a version's OCR text from ocr_results, which the
// intelligence worker writes one row per page before it publishes
// dms.version.ocr_completed.v1. The indexer reads it when an event carries
// a reference instead of the text (ADR 0124): `text_in_store` on
// ocr_completed, `content_in_store` on document.reindexed. Shipping the text
// put large documents over the NATS max_payload (1 MiB), and copied document
// text into the audit log and tenant event streams.
//
// ocr_results is FORCE ROW LEVEL SECURITY, so the read runs inside
// database.WithTenantTx for the event's tenant; the explicit tenant_id
// predicate stays as defense in depth. Pages are joined in page order with
// the separator the intelligence worker uses. Returns "" when the version
// has no OCR rows.
func (r *Repository) OCRText(ctx context.Context, tenantID, versionID string) (string, error) {
	vid, err := uuid.Parse(versionID)
	if err != nil {
		return "", vdmserr.Validation("version_id", "not a uuid")
	}
	var text string
	err = r.withTenant(ctx, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT COALESCE(LEFT(string_agg(text_content, E'\n\n' ORDER BY page_number), $3), '')
			FROM ocr_results
			WHERE tenant_id = $1 AND version_id = $2
		`, tenantID, vid, OCRTextMaxChars).Scan(&text)
	})
	if err != nil {
		return "", err
	}
	return text, nil
}
