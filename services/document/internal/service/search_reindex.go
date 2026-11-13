// Search reconcile — rebuild a document's OpenSearch projection from
// source of truth.
//
// Why this exists: the search index is a projection fed by events, and a
// projection can rot — most recently the indexer's full-replace-on-
// sparse-update bug wiped readable_by + content from every doc whose
// metadata was edited (the doc then matched no user's ACL filter and
// vanished from search). Fixing the indexer stops NEW wipes; this
// reconcile path repairs docs that were already wiped, and doubles as
// the recovery tool for any future projection drift.
//
// Mechanics: for each live document we rebuild the FULL index payload
// from Postgres — the documents row (title/desc/tags/lifecycle/...),
// the current version (mime/size/count) and the folder ACL
// (computeFolderReaders — the same query that stamps readable_by on
// created events). The payload is emitted as dms.document.reindexed.v1
// through the transactional outbox (never direct publish); the search
// indexer full-replaces the index doc from it.
//
// The OCR text is NOT in the payload (ADR 0124, DEF-18): it is a reference
// — `content_in_store: true` + the current `version_id` — and the indexer
// reads ocr_results (which the intelligence worker persists per page)
// under the event's tenant. The payload used to carry up to 1,000,000
// characters of text; for large or non-Latin documents that is over the
// NATS max_payload (1 MiB), so the outbox dead-lettered the row and the
// reindex silently skipped exactly the documents that needed it. It also
// kept document text out of the audit log and tenant event streams.
//
// A whole-tenant pass ends with dms.search.reconcile_requested.v1: search
// then removes the index docs whose document is deleted or gone, so the
// pass repairs drift both ways.
//
// Trigger: POST /internal/v1/search/reindex (whole tenant, or one doc
// via {"document_id": "..."}). See docs/runbooks/search-reindex.md.
package service

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/document/internal/model"
)

// reindexBatchSize bounds documents per transaction so a whole-tenant
// reindex neither holds a long tx nor builds an unbounded outbox write.
const reindexBatchSize = 200

// ReindexSearch rebuilds the search projection for one document (id
// non-nil) or every live document in the tenant (id nil). Returns the
// number of reindex events emitted. Caller must be tenant-scoped;
// intended for the internal reindex endpoint, not end users.
func (s *DocumentService) ReindexSearch(ctx context.Context, documentID *uuid.UUID) (int, error) {
	tenantID, _, err := mustCaller(ctx)
	if err != nil {
		return 0, err
	}

	total := 0
	var cursor uuid.UUID // keyset: docs with id > cursor, batch-ordered
	for {
		n := 0
		err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
			var innerErr error
			n, cursor, innerErr = s.reindexBatch(ctx, tx, tenantID, documentID, cursor)
			return innerErr
		})
		if err != nil {
			return total, err
		}
		total += n
		if documentID != nil {
			return total, nil
		}
		if n < reindexBatchSize {
			return total, s.requestSearchReconcile(ctx, tenantID)
		}
	}
}

// requestSearchReconcile ends a whole-tenant pass: every live document has
// its reindexed event, and search now removes the index docs whose document
// is deleted or gone, which the pass, reading live rows only, cannot name.
func (s *DocumentService) requestSearchReconcile(ctx context.Context, tenantID uuid.UUID) error {
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		evt, err := model.NewOutboxEvent(tenantID, "dms.search.reconcile_requested.v1", "tenant", tenantID,
			model.SearchReconcileRequestedPayload{Reason: "reindex"})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
}

// reindexBatch emits reindex events for up to reindexBatchSize docs
// after `cursor` (or exactly the one doc when documentID is set) inside
// the caller's tx. Returns (emitted, lastID).
func (s *DocumentService) reindexBatch(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, documentID *uuid.UUID, cursor uuid.UUID) (int, uuid.UUID, error) {
	// LEFT JOIN users for created_by_name — the search service has no
	// users table, so the display name (and the `author` facet built on
	// it) can only reach the index through this projection. Correlated on
	// (tenant_id, created_by) so RLS keeps tenant isolation intact; same
	// join Documents.GetByID uses.
	rows, err := tx.Query(ctx, `
		SELECT d.id, d.workspace_id, d.folder_id, d.title, COALESCE(d.description,''),
		       d.tags, COALESCE(d.document_class,''), d.lifecycle_state, d.region_pin,
		       COALESCE(d.mime_type,''), d.total_size_bytes, d.created_by, d.current_version_id,
		       COALESCE(u.display_name,''), d.created_at, d.updated_at
		FROM documents d
		LEFT JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.created_by
		WHERE d.tenant_id = $1 AND d.deleted_at IS NULL
		  AND ($2::uuid IS NULL OR d.id = $2)
		  AND ($2::uuid IS NOT NULL OR d.id > $3)
		ORDER BY d.id
		LIMIT $4
	`, tenantID, documentID, cursor, reindexBatchSize)
	if err != nil {
		return 0, cursor, fmt.Errorf("list documents: %w", err)
	}
	var batch []reindexDoc
	for rows.Next() {
		var d reindexDoc
		if err := rows.Scan(&d.id, &d.workspaceID, &d.folderID, &d.title, &d.description,
			&d.tags, &d.documentClass, &d.lifecycleState, &d.regionPin,
			&d.mimeType, &d.sizeBytes, &d.createdBy, &d.currentVersionID,
			&d.createdByName, &d.createdAt, &d.updatedAt); err != nil {
			rows.Close()
			return 0, cursor, err
		}
		batch = append(batch, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, cursor, err
	}
	if documentID != nil && len(batch) == 0 {
		return 0, cursor, vdmserr.ErrNotFound
	}

	emitted := 0
	last := cursor
	for _, d := range batch {
		last = d.id

		var versionCount int
		if err := tx.QueryRow(ctx, `
			SELECT count(*) FROM document_versions WHERE tenant_id = $1 AND document_id = $2
		`, tenantID, d.id).Scan(&versionCount); err != nil {
			return emitted, last, fmt.Errorf("version count for %s: %w", d.id, err)
		}

		// ACL projection — identical computation to the one stamped on
		// created events / permission.changed (FIX-4).
		var readers reindexReaders
		if d.folderID != nil {
			readers.all, readers.users, readers.groups, err = s.computeFolderReaders(ctx, tx, tenantID, *d.folderID, d.workspaceID)
			if err != nil {
				return emitted, last, fmt.Errorf("compute readers for %s: %w", d.id, err)
			}
		}

		payload := reindexPayload(d, versionCount, readers)
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.reindexed.v1", "document", d.id, payload)
		if err != nil {
			return emitted, last, err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return emitted, last, err
		}
		emitted++
	}
	return emitted, last, nil
}

// reindexDoc is one live document as reindexBatch reads it.
type reindexDoc struct {
	id, workspaceID     uuid.UUID
	folderID            *uuid.UUID
	title, description  string
	tags                []string
	documentClass       string
	lifecycleState      string
	regionPin, mimeType string
	sizeBytes           int64
	createdBy           *uuid.UUID
	currentVersionID    *uuid.UUID
	createdByName       string
	createdAt           time.Time
	updatedAt           *time.Time
}

// reindexReaders is the document's folder/workspace ACL projection.
type reindexReaders struct {
	all, users, groups []string
}

// reindexPayload builds the dms.document.reindexed.v1 payload: the full
// search projection minus the OCR text, which travels as a reference
// (content_in_store + the current version_id) so the event stays small
// whatever the document's size or script.
func reindexPayload(d reindexDoc, versionCount int, readers reindexReaders) map[string]any {
	payload := map[string]any{
		"document_id":        d.id.String(),
		"workspace_id":       d.workspaceID.String(),
		"title":              d.title,
		"description":        d.description,
		"tags":               d.tags,
		"document_class":     d.documentClass,
		"lifecycle_state":    d.lifecycleState,
		"region_pin":         d.regionPin,
		"mime_type":          d.mimeType,
		"size_bytes":         d.sizeBytes,
		"version_count":      versionCount,
		"readable_by":        readers.all,
		"readable_by_users":  readers.users,
		"readable_by_groups": readers.groups,
	}
	if d.currentVersionID != nil {
		// The search indexer reads this version's ocr_results text.
		payload["version_id"] = d.currentVersionID.String()
		payload["content_in_store"] = true
	}
	if d.folderID != nil {
		payload["folder_id"] = d.folderID.String()
	}
	if d.createdBy != nil {
		payload["created_by"] = d.createdBy.String()
	}
	if d.createdByName != "" {
		payload["created_by_name"] = d.createdByName
	}
	// Temporal fields — the reason this runbook is also the backfill
	// for BUG-04: documents indexed before the events carried dates
	// hold "0001-01-01T00:00:00Z" and are only repaired by a reindex.
	if !d.createdAt.IsZero() {
		payload["created_at"] = d.createdAt.UTC().Format(time.RFC3339)
	}
	if d.updatedAt != nil && !d.updatedAt.IsZero() {
		payload["updated_at"] = d.updatedAt.UTC().Format(time.RFC3339)
	}
	return payload
}
