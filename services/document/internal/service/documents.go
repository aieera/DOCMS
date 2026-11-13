package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/known/structpb"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
)

// CreateDocument creates an empty document (no content yet) in state DRAFT.
// Content attaches via CreateVersion.
func (s *DocumentService) CreateDocument(ctx context.Context, in *CreateDocumentInput) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if err := validateTitle(in.Title); err != nil {
		return nil, err
	}
	if err := validateDescription(in.Description); err != nil {
		return nil, err
	}
	if err := validateRegion(in.RegionPin); err != nil {
		return nil, err
	}
	if err := validateExternalID(in.ExternalID); err != nil {
		return nil, err
	}
	if in.WorkspaceID == uuid.Nil {
		return nil, errInvalidInput("workspace_id", "required")
	}
	if in.FolderID == uuid.Nil {
		return nil, errInvalidInput("folder_id", "required")
	}

	if err := s.requirePermission(ctx, userID, "edit", "folder", in.FolderID, map[string]any{
		"workspace_id": in.WorkspaceID.String(),
	}); err != nil {
		return nil, err
	}

	id, err := newExternalID()
	if err != nil {
		return nil, err
	}
	if in.DocType == "" {
		in.DocType = model.DocTypeFile
	}
	if !model.IsValidDocType(in.DocType) {
		return nil, errInvalidInput("doc_type", "must be one of file|note|wiki")
	}
	// The first updater of a new document is its creator. A caller with no
	// separate updater (CreateNote) leaves it unset, and
	// documents_updated_by_fkey rejects the zero UUID.
	updatedBy := in.UpdatedBy
	if updatedBy == uuid.Nil {
		updatedBy = userID
	}

	doc := &model.Document{
		TenantID:       tenantID,
		ID:             id,
		ExternalID:     in.ExternalID,
		WorkspaceID:    in.WorkspaceID,
		FolderID:       in.FolderID,
		Title:          in.Title,
		Description:    in.Description,
		LifecycleState: model.StateDraft,
		CustomMetadata: in.CustomMetadata,
		Tags:           in.Tags,
		DocType:        in.DocType,
		CreatedBy:      userID,
		CreatedAt:      time.Now().UTC(),
		UpdatedBy:      updatedBy,
		UpdatedAt:      time.Now().UTC(),
	}
	if doc.CustomMetadata == nil {
		doc.CustomMetadata = map[string]any{}
	}
	if rejectErr := rejectReservedMetadataKeys(doc.CustomMetadata); rejectErr != nil {
		return nil, rejectErr
	}
	for k := range in.SystemMetadata {
		if !strings.HasPrefix(k, ReservedMetadataPrefix) {
			return nil, errInvalidInput("system_metadata", "keys must begin with "+ReservedMetadataPrefix)
		}
	}

	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Validate metadata against tenant schema.
		schemaJSON, err := s.repos.MetadataSchema.Get(ctx, tx, tenantID)
		if err != nil {
			return err
		}
		if err := validateMetadataAgainstSchema(schemaJSON, doc.CustomMetadata); err != nil {
			return err
		}
		if len(in.SystemMetadata) > 0 {
			doc.CustomMetadata = withReservedFrom(doc.CustomMetadata, in.SystemMetadata)
		}
		// Verify the folder exists and belongs to the given workspace.
		folder, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.FolderID)
		if err != nil {
			return err
		}
		if folder.WorkspaceID != in.WorkspaceID {
			return vdmserr.Validation("folder_id", "folder is not in the given workspace")
		}
		// DEC-11: the pin is inherited (workspace → tenant → deployment),
		// never taken from the request — a caller-chosen label could
		// claim a residency the bytes do not have (M-7).
		region, err := s.newDocumentRegionTx(ctx, tx, tenantID, in.WorkspaceID)
		if err != nil {
			return err
		}
		doc.RegionPin = region

		if err := s.repos.Documents.Create(ctx, tx, doc); err != nil {
			return err
		}
		// FIX-4: materialise readable_by now so the search indexer's
		// onDocCreatedOrUpdated lands the doc with the right ACL on
		// the first event. Failures here log-and-continue — search
		// would otherwise eventually catch up via permission.changed.
		readableBy, readableUsers, readableGroups, rerr := s.computeFolderReaders(ctx, tx, tenantID, doc.FolderID, doc.WorkspaceID)
		if rerr != nil {
			s.log.Warn().Err(rerr).Str("doc", doc.ID.String()).Msg("compute readable_by failed; doc indexed without ACL")
			readableBy, readableUsers, readableGroups = nil, nil, nil
		}
		// Uploader display name for the search projection — the search
		// service has no users table, so `created_by_name` (and the
		// author facet built on it) can only come from here. Best-effort:
		// a missing/soft-deleted user just leaves it empty.
		var createdByName string
		if err := tx.QueryRow(ctx,
			`SELECT COALESCE(display_name, '') FROM users WHERE tenant_id = $1 AND id = $2`,
			tenantID, userID).Scan(&createdByName); err != nil {
			createdByName = ""
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.created.v1", "document", doc.ID,
			model.DocumentCreatedPayload{
				DocumentID:       doc.ID.String(),
				WorkspaceID:      doc.WorkspaceID.String(),
				FolderID:         doc.FolderID.String(),
				Title:            doc.Title,
				Description:      doc.Description,
				Tags:             doc.Tags,
				RegionPin:        doc.RegionPin,
				LifecycleState:   string(doc.LifecycleState),
				CreatedBy:        userID.String(),
				CreatedByName:    createdByName,
				CreatedAt:        doc.CreatedAt.UTC().Format(time.RFC3339),
				UpdatedAt:        doc.UpdatedAt.UTC().Format(time.RFC3339),
				ReadableBy:       readableBy,
				ReadableByUsers:  readableUsers,
				ReadableByGroups: readableGroups,
			})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
	if err != nil {
		return nil, err
	}
	return doc, nil
}

// CreateNote creates a note/wiki document — a normal document with DocType
// set — so it inherits versioning, ACL, search, and audit. Content is added
// later as a markdown version through the normal version path; the document
// exists immediately so the collaborative (Yjs) editor can open on it, and
// it emits dms.document.created.v1 like any other document.
func (s *DocumentService) CreateNote(ctx context.Context, in CreateNoteInput) (*model.Document, error) {
	docType := in.DocType
	if docType == "" {
		docType = model.DocTypeNote
	}
	if docType != model.DocTypeNote && docType != model.DocTypeWiki {
		return nil, errInvalidInput("doc_type", "must be note or wiki")
	}
	title := in.Title
	if title == "" {
		title = "Untitled note"
	}
	return s.CreateDocument(ctx, &CreateDocumentInput{
		WorkspaceID: in.WorkspaceID,
		FolderID:    in.FolderID,
		Title:       title,
		DocType:     docType,
	})
}

// GetDocument loads a document and computes the requesting user's 5-axis
// permission summary with a single BatchCheckPermission call.
// isHex64 reports whether s is a 64-character lowercase hex string (a
// sha256 digest).
func isHex64(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

// FindDuplicates returns existing documents whose content matches the
// given sha256 — the pre-upload "possible duplicate" check. Scoped to a
// workspace when workspaceID is non-nil (the common upload case).
// Non-admin callers only see matches in folders they can access, so a
// duplicate sitting in a private folder isn't leaked through the prompt.
func (s *DocumentService) FindDuplicates(ctx context.Context, workspaceID uuid.UUID, sha256 string) ([]model.DuplicateMatch, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	sha256 = strings.ToLower(strings.TrimSpace(sha256))
	if !isHex64(sha256) {
		return nil, vdmserr.Validation("sha256", "must be a 64-char hex sha256")
	}
	var matches []model.DuplicateMatch
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		found, ferr := s.repos.Documents.FindByContentHash(ctx, tx, tenantID, workspaceID, sha256, 50)
		if ferr != nil {
			return ferr
		}
		if s.callerIsTenantAdmin(ctx) || len(found) == 0 {
			matches = found
			return nil
		}
		// Permission filter: keep only matches in folders the caller can
		// access, reusing the batch ACL check so private-folder titles
		// aren't exposed via the duplicate prompt.
		folderIDs := make([]uuid.UUID, 0, len(found))
		for i := range found {
			if found[i].FolderID != uuid.Nil {
				folderIDs = append(folderIDs, found[i].FolderID)
			}
		}
		accessible, aerr := s.repos.Folders.FilterAccessibleFolderIDs(ctx, tx, tenantID, folderIDs, userID, auth.GetUserGroups(ctx))
		if aerr != nil {
			return aerr
		}
		for i := range found {
			if found[i].FolderID == uuid.Nil || accessible[found[i].FolderID] {
				matches = append(matches, found[i])
			}
		}
		return nil
	})
	return matches, err
}

func (s *DocumentService) GetDocument(ctx context.Context, id uuid.UUID) (*model.Document, *DocumentPermissions, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, nil, err
	}
	var doc *model.Document
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		doc, err = s.repos.Documents.GetByID(ctx, tx, tenantID, id)
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	if doc.DeletedAt != nil {
		return nil, nil, vdmserr.ErrNotFound
	}
	perms, err := s.summarizeDocumentPermissions(ctx, userID, id, map[string]any{
		"workspace_id":     doc.WorkspaceID.String(),
		"lifecycle_state":  string(doc.LifecycleState),
		"region_pin":       doc.RegionPin,
		"classification":   doc.DocumentClass,
		"under_legal_hold": doc.LifecycleState == model.StateLegalHold,
	})
	if err != nil {
		return nil, nil, err
	}
	if !perms.CanView {
		return nil, nil, vdmserr.ErrForbidden
	}
	// §8: ACL grants visibility; apply the classification/clearance gate and
	// surface an explainable 403 on a block.
	if err := s.enforceClassificationView(ctx, tenantID, userID, doc); err != nil {
		return nil, nil, err
	}
	return doc, perms, nil
}

// UpdateDocument mutates only the fields the caller explicitly set. It
// refuses changes that are blocked by legal hold (using the per-operation
// allow-list in model.IsLegalHoldBlocked).
func (s *DocumentService) UpdateDocument(ctx context.Context, in *UpdateDocumentInput) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if in.Title != nil {
		if err := validateTitle(*in.Title); err != nil {
			return nil, err
		}
	}
	if in.Description != nil {
		if err := validateDescription(*in.Description); err != nil {
			return nil, err
		}
	}

	var out *model.Document
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock first: the read-modify-write below must not interleave
		// with a concurrent writer on this document (M-4).
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, in.DocumentID); lockErr != nil {
			return lockErr
		}
		cur, err := s.repos.Documents.GetByID(ctx, tx, tenantID, in.DocumentID)
		if err != nil {
			return err
		}
		if cur.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		if err := s.requirePermission(ctx, userID, "edit", "document", cur.ID, map[string]any{
			"workspace_id":     cur.WorkspaceID.String(),
			"lifecycle_state":  string(cur.LifecycleState),
			"under_legal_hold": cur.LifecycleState == model.StateLegalHold,
		}); err != nil {
			return err
		}

		// Records immutability: a declared record's metadata is frozen until
		// disposition.
		if err := s.blockedByRecord(ctx, tenantID, cur.ID); err != nil {
			return err
		}

		changed := []string{}
		// changedVals mirrors `changed` with the NEW values — the search
		// indexer applies them as a partial update (a name-only diff
		// used to full-replace the index doc and wipe content + ACL).
		changedVals := map[string]any{}
		// DEC-7: each changed field is judged by the hold allow-list
		// (state or binding): title and custom_metadata edits stay
		// allowed under hold, description and tag edits are not on the
		// list and are refused.
		if in.Title != nil && *in.Title != cur.Title {
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, cur.ID, "update_title"); assertErr != nil {
				return assertErr
			}
			cur.Title = *in.Title
			changed = append(changed, "title")
			changedVals["title"] = cur.Title
		}
		if in.Description != nil && *in.Description != cur.Description {
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, cur.ID, "update_description"); assertErr != nil {
				return assertErr
			}
			cur.Description = *in.Description
			changed = append(changed, "description")
			changedVals["description"] = cur.Description
		}
		if in.CustomMetadata != nil {
			if rejectErr := rejectReservedMetadataKeys(in.CustomMetadata); rejectErr != nil {
				return rejectErr
			}
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, cur.ID, "update_metadata"); assertErr != nil {
				return assertErr
			}
			schemaJSON, err := s.repos.MetadataSchema.Get(ctx, tx, tenantID)
			if err != nil {
				return err
			}
			if err := validateMetadataAgainstSchema(schemaJSON, in.CustomMetadata); err != nil {
				return err
			}
			// A replace keeps the server's reserved markers (D-25).
			cur.CustomMetadata = withReservedFrom(in.CustomMetadata, cur.CustomMetadata)
			changed = append(changed, "custom_metadata")
			changedVals["custom_metadata"] = cur.CustomMetadata
		}
		if in.ClearTags || in.Tags != nil {
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, cur.ID, "update_tags"); assertErr != nil {
				return assertErr
			}
		}
		if in.ClearTags {
			cur.Tags = []string{}
			changed = append(changed, "tags")
			changedVals["tags"] = cur.Tags
		} else if in.Tags != nil {
			cur.Tags = in.Tags
			changed = append(changed, "tags")
			changedVals["tags"] = cur.Tags
		}

		if len(changed) == 0 {
			out = cur
			return nil
		}
		cur.UpdatedBy = in.UpdatedBy
		cur.UpdatedAt = time.Now().UTC()
		if err := s.repos.Documents.Update(ctx, tx, cur); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.updated.v1", "document", cur.ID,
			model.DocumentUpdatedPayload{
				DocumentID:    cur.ID.String(),
				ChangedFields: changed,
				Changed:       changedVals,
				UpdatedBy:     userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		out = cur
		return nil
	})
	return out, err
}

// DeleteDocument soft-deletes a document. Blocked by legal hold.
func (s *DocumentService) DeleteDocument(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock before the hold check: a hold binding commits either
		// before this check (and is seen) or after this write (DEC-7).
		if _, err := repository.LockDocument(ctx, tx, tenantID, id); err != nil {
			return err
		}
		cur, err := s.repos.Documents.GetByID(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		if cur.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		// Both representations of "held" — the legal_hold lifecycle state
		// and an active legal_hold_documents binding — block delete.
		if assertErr := s.assertNotHeld(ctx, tx, tenantID, id, "delete"); assertErr != nil {
			return assertErr
		}
		// Records immutability: a declared record is deletable only via
		// disposition (records.Dispose), never the document delete path.
		if err := s.blockedByRecord(ctx, tenantID, id); err != nil {
			return err
		}
		// WORM object-lock: cannot delete before the retention date.
		if err := s.blockedByWORM(ctx, tenantID, id); err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "delete", "document", cur.ID, map[string]any{
			"workspace_id":    cur.WorkspaceID.String(),
			"lifecycle_state": string(cur.LifecycleState),
		}); err != nil {
			return err
		}
		if err := s.repos.Documents.SoftDelete(ctx, tx, tenantID, id, userID); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.deleted.v1", "document", id,
			model.DocumentDeletedPayload{
				DocumentID: id.String(),
				DeletedBy:  userID.String(),
				SoftDelete: true,
			})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
}

// TrashDocument is a soft-deleted document plus the deletion metadata
// the Trash UI renders (who deleted it — stamped by both the single
// delete and the folder-cascade path).
type TrashDocument struct {
	model.Document
	DeletedBy     *uuid.UUID
	DeletedByName string
	// UserCleared is true once the deleter has cleared the item from
	// their own Trash. Only ever true in the admin listing — the
	// per-user listing filters these out — and it drives the "cleared
	// by user" badge so an admin can tell that the person who deleted
	// it believes it is already gone.
	UserCleared bool
}

// ListTrash returns the tenant's soft-deleted documents. Admin/owner
// only — gated at the handler layer because the trash spans every
// workspace and the row-level OPA checks (Rule 4/5) would short-circuit
// the cross-workspace view.
func (s *DocumentService) ListTrash(ctx context.Context, pageSize int, pageToken string) (*model.Page[TrashDocument], error) {
	return s.listTrash(ctx, pageSize, pageToken, false)
}

// ListMyTrash returns only what THIS caller deleted and hasn't yet cleared
// from their own Trash. Needs no role gate and no per-row permission check:
// deleted_by = caller is itself the authorization, and a member cannot see
// a colleague's deletion even in a folder they share.
func (s *DocumentService) ListMyTrash(ctx context.Context, pageSize int, pageToken string) (*model.Page[TrashDocument], error) {
	return s.listTrash(ctx, pageSize, pageToken, true)
}

func (s *DocumentService) listTrash(ctx context.Context, pageSize int, pageToken string, mineOnly bool) (*model.Page[TrashDocument], error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	f := model.DocumentFilter{
		DeletedOnly: true,
		PageSize:    pageSize,
		PageToken:   pageToken,
		SortBy:      "updated_at",
		SortOrder:   "desc",
	}
	if mineOnly {
		f.DeletedBy = &userID
		f.NotUserCleared = true
	}
	var out *model.Page[TrashDocument]
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		page, lErr := s.repos.Documents.List(ctx, tx, tenantID, f)
		if lErr != nil {
			return lErr
		}
		out = &model.Page[TrashDocument]{
			Items:         make([]TrashDocument, 0, len(page.Items)),
			NextPageToken: page.NextPageToken,
			TotalCount:    page.TotalCount,
		}
		for i := range page.Items {
			out.Items = append(out.Items, TrashDocument{Document: page.Items[i]})
		}
		if len(out.Items) == 0 {
			return nil
		}
		// deleted_by isn't part of the shared List projection (hot
		// path) — enrich the one page here instead.
		ids := make([]uuid.UUID, 0, len(out.Items))
		for i := range out.Items {
			ids = append(ids, out.Items[i].ID)
		}
		rows, qErr := tx.Query(ctx, `
			SELECT d.id, d.deleted_by, COALESCE(u.display_name, ''),
			       d.user_cleared_at IS NOT NULL
			  FROM documents d
			  LEFT JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.deleted_by
			 WHERE d.tenant_id = $1 AND d.id = ANY($2)
		`, tenantID, ids)
		if qErr != nil {
			return qErr
		}
		defer rows.Close()
		type delMeta struct {
			by      *uuid.UUID
			name    string
			cleared bool
		}
		meta := make(map[uuid.UUID]delMeta, len(ids))
		for rows.Next() {
			var (
				id uuid.UUID
				m  delMeta
			)
			if sErr := rows.Scan(&id, &m.by, &m.name, &m.cleared); sErr != nil {
				return sErr
			}
			meta[id] = m
		}
		if rErr := rows.Err(); rErr != nil {
			return rErr
		}
		for i := range out.Items {
			if m, ok := meta[out.Items[i].ID]; ok {
				out.Items[i].DeletedBy = m.by
				out.Items[i].DeletedByName = m.name
				out.Items[i].UserCleared = m.cleared
			}
		}
		return nil
	})
	return out, err
}

// RestoreDocument clears the soft-delete flag so the document
// reappears in its original workspace. Legal hold blocks restore the
// same way it blocks delete — a doc that was held when deleted needs
// the hold released before the row is "alive" again.
func (s *DocumentService) RestoreDocument(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Documents.GetByID(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		if cur.DeletedAt == nil {
			return vdmserr.ErrNotFound
		}
		if s.holds != nil {
			held, herr := s.holds.AnyActiveHoldFor(ctx, tenantID, id)
			if herr != nil {
				return fmt.Errorf("hold check: %w", herr)
			}
			if held {
				return vdmserr.ErrLegalHold
			}
		}
		// Retention guard (handoff Track 1): once the retention window has
		// elapsed the document is eligible for disposal — restoring it would
		// resurrect something the retention pipeline owns. 409.
		if until, exempt, rerr := s.retentionInfo(ctx, tx, tenantID, id); rerr != nil {
			return rerr
		} else if until != nil && !exempt && until.Before(time.Now().UTC()) {
			return vdmserr.Conflict("retention period has elapsed; document is past its restoration window")
		}
		if err := s.repos.Documents.Restore(ctx, tx, tenantID, id); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.restored.v1", "document", id,
			map[string]any{
				"document_id": id.String(),
				"restored_by": userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		// Restore symmetry for the search index (QA SD-02): delete removed
		// the doc from OpenSearch, and nothing consumed restored.v1 — a
		// restored document silently vanished from search forever. Re-emit
		// the full projection through the same repair path as the admin
		// reindex endpoint, inside this tx (the row is live again here).
		if _, _, err := s.reindexBatch(ctx, tx, tenantID, &id, uuid.UUID{}); err != nil {
			return fmt.Errorf("queue restore reindex: %w", err)
		}
		return nil
	})
}

// RestoreOwnDocument is the member-facing restore: it reuses RestoreDocument
// (and therefore every legal-hold and retention guard) but first proves the
// caller is the person who deleted the document and hasn't already cleared
// it. Without that ownership check this would be an unauthenticated
// tenant-wide restore, since RestoreDocument itself is role-gated at the
// handler and does no per-row authorization.
func (s *DocumentService) RestoreOwnDocument(ctx context.Context, id uuid.UUID) error {
	if err := s.assertOwnTrashItem(ctx, id); err != nil {
		return err
	}
	return s.RestoreDocument(ctx, id)
}

// ClearOwnDocument removes a document from the caller's own Trash. It is
// deliberately NOT a purge: the row and its bytes stay put, the admin Trash
// keeps listing it (flagged "cleared by user"), and an admin can still
// restore it. Members therefore have no route to destroy content.
func (s *DocumentService) ClearOwnDocument(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	if err := s.assertOwnTrashItem(ctx, id); err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		if err := s.repos.Documents.ClearFromUserTrash(ctx, tx, tenantID, id, userID); err != nil {
			return err
		}
		// Audited: from the member's point of view this is "delete
		// permanently", so the trail has to show who asked for it even
		// though nothing was destroyed.
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.trash_cleared.v1", "document", id,
			map[string]any{
				"document_id": id.String(),
				"cleared_by":  userID.String(),
			})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
}

// assertOwnTrashItem returns ErrNotFound unless the document is soft-deleted,
// was deleted by the caller, and is still in the caller's Trash. NotFound
// rather than Forbidden so the member surface can't be used to probe for
// documents in workspaces the caller can't see.
func (s *DocumentService) assertOwnTrashItem(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		var ok bool
		qErr := tx.QueryRow(ctx, `
			SELECT EXISTS (
			    SELECT 1 FROM documents
			     WHERE tenant_id = $1 AND id = $2
			       AND deleted_at IS NOT NULL
			       AND deleted_by = $3
			       AND user_cleared_at IS NULL
			)`, tenantID, id, userID).Scan(&ok)
		if qErr != nil {
			return qErr
		}
		if !ok {
			return vdmserr.ErrNotFound
		}
		return nil
	})
}

// retentionInfo reads the document's retention window (the retention pipeline's
// source-of-truth). Used by restore + purge so trash operations stay aligned
// with retention: under-retention docs can't be purged, retention-elapsed docs
// can't be restored. retention_exempt short-circuits both.
func (s *DocumentService) retentionInfo(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (until *time.Time, exempt bool, err error) {
	err = tx.QueryRow(ctx,
		`SELECT retention_until, retention_exempt FROM documents WHERE tenant_id = $1 AND id = $2`,
		tenantID, id).Scan(&until, &exempt)
	return until, exempt, err
}

// assertNotHeld is the single legal-hold gate for mutating paths (DEC-7).
// A document is held either by the in-band lifecycle state (legal_hold) or
// by an active legal_hold_documents binding — compliance-API holds never
// change lifecycle_state, so checking the state alone let a held document
// be re-versioned, moved or copied (H-8). op is judged by the same
// allow-list (model.IsLegalHoldBlocked) for both: view / download /
// comment / annotate / title + metadata edits pass, everything else is
// ErrLegalHold. Reads inside the caller's tx, independent of whether a
// HoldsChecker is wired.
func (s *DocumentService) assertNotHeld(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID, op string) error {
	state, bound, err := repository.DocumentHoldState(ctx, tx, tenantID, docID)
	if err != nil {
		return err
	}
	if model.IsLegalHoldBlocked(state, op) || (bound && model.IsLegalHoldBlocked(model.StateLegalHold, op)) {
		return vdmserr.ErrLegalHold
	}
	return nil
}

// purgeGuard enforces the invariants that block a hard delete: active
// legal hold, an unexpired WORM lock and an unelapsed retention window.
// Shared by the per-document purge, the folder-cohort purge, and Empty
// Trash so all destructive paths fail closed identically.
func (s *DocumentService) purgeGuard(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) error {
	if err := s.assertNotHeld(ctx, tx, tenantID, id, "hard_delete"); err != nil {
		return err
	}
	// The lock endpoint accepts a trashed document, so the trash can hold one.
	if err := blockedByWORMTx(ctx, tx, tenantID, id); err != nil {
		return err
	}
	// Retention guard (handoff Track 1): never hard-delete a document still
	// inside its retention window — the retention pipeline owns disposal,
	// and the trash UI must not expose a way to bypass it. 409.
	if until, exempt, rErr := s.retentionInfo(ctx, tx, tenantID, id); rErr != nil {
		return rErr
	} else if until != nil && !exempt && until.After(time.Now().UTC()) {
		return vdmserr.Conflict("document is under active retention; the retention pipeline owns disposal")
	}
	return nil
}

// PurgeDocument hard-deletes a soft-deleted document (DEC-8). Every
// decision about what may be destroyed happens in ONE tenant transaction
// with the document row locked: re-check that it is still soft-deleted,
// run the hold/retention guard, drop the version rows, release each blob
// reference (a blob is deleted only when nothing else references it) and
// delete the document. Blobs nothing references any more stay as
// reference_count-0 rows (the durable delete queue); after commit their
// bytes and rows are removed (deleteReleasedObjects, falling back to the
// storage blob reaper) — never the bytes of a blob another document still
// points at. Requires admin/owner — gated at the
// handler layer.
func (s *DocumentService) PurgeDocument(ctx context.Context, id uuid.UUID) error {
	if s.s3 == nil {
		return fmt.Errorf("purge unavailable: s3 client not configured")
	}
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	var (
		released []repository.BlobObject
		sealed   []uuid.UUID
	)
	if err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		deletedAt, lErr := repository.LockDocument(ctx, tx, tenantID, id)
		if lErr != nil {
			return lErr
		}
		if deletedAt == nil {
			return vdmserr.Validation("document", "must be soft-deleted before purge")
		}
		if gErr := s.purgeGuard(ctx, tx, tenantID, id); gErr != nil {
			return gErr
		}
		objs, containers, pErr := s.purgeDocumentRowsTx(ctx, tx, tenantID, id, userID)
		if pErr != nil {
			return pErr
		}
		released, sealed = objs, containers
		evt, evtErr := model.NewOutboxEvent(tenantID, "dms.document.purged.v1", "document", id,
			map[string]any{
				"document_id": id.String(),
				"purged_by":   userID.String(),
				// Blobs nothing references any more (queued for deletion);
				// how many were removed right away is not known in-tx.
				"blobs_released": len(objs),
			})
		if evtErr != nil {
			return evtErr
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	}); err != nil {
		return err
	}
	s.deleteReleasedObjects(ctx, tenantID, released)
	s.deleteSealedObjects(ctx, tenantID, sealed)
	return nil
}

// purgeDocumentRowsTx drops one locked, guard-checked document: version
// rows, its blob references (ReleaseDocumentBlobs) and the document row, and
// revokes its protected exports (purgeContainersTx). Returns the blobs that are
// now unreferenced (left at reference_count 0) and the containers whose sealed
// objects must go; the caller deletes both after commit.
func (s *DocumentService) purgeDocumentRowsTx(ctx context.Context, tx pgx.Tx, tenantID, id, userID uuid.UUID) ([]repository.BlobObject, []uuid.UUID, error) {
	sealed, err := s.purgeContainersTx(ctx, tx, tenantID, id, userID)
	if err != nil {
		return nil, nil, err
	}
	objs, err := repository.ReleaseDocumentBlobs(ctx, tx, tenantID, id)
	if err != nil {
		return nil, nil, err
	}
	if err := s.repos.Documents.HardDelete(ctx, tx, tenantID, id); err != nil {
		return nil, nil, err
	}
	return objs, sealed, nil
}

// purgeObjectDeleteBudget bounds how long the post-commit object cleanup
// of one purge call keeps STARTING blob deletes; purgeObjectDeleteOpTimeout
// bounds each blob's own transaction. A var so tests can shrink it.
var purgeObjectDeleteBudget = 2 * time.Minute

const purgeObjectDeleteOpTimeout = 20 * time.Second

// deleteReleasedObjects removes the blobs a committed purge released. The
// purge transaction left each released content_blobs row in place at
// reference_count 0 — the storage service's blob-reaper work queue — so this
// is only the fast path: whatever it does not finish keeps its row (and its
// bytes) for the reaper.
//
// Per blob, in its own tenant transaction: lock the row and re-check that
// nothing references it, delete the ROW, delete the object, commit. Bytes
// are only ever deleted once the row delete has succeeded, and an S3 error
// rolls the row delete back, so a failure leaves row and bytes together
// (a leak the reaper cleans up) — never a row whose bytes are gone, which a
// later identical upload could dedup onto. Only a commit failure after a
// successful S3 call remains, the same residual the reaper has.
//
// Each blob runs detached from the request (context.WithoutCancel) under a
// fixed per-operation timeout, so neither a client disconnect nor the
// overall budget can cancel a blob half-way; the budget is checked only
// before starting the next blob. Blobs in the region's WORM bucket are left
// alone, as the reaper does: an unversioned delete there only writes a
// delete marker, and dropping the row would destroy the retained bytes' DEK.
func (s *DocumentService) deleteReleasedObjects(ctx context.Context, tenantID uuid.UUID, objs []repository.BlobObject) {
	if len(objs) == 0 {
		return
	}
	start := time.Now()
	for i, o := range objs {
		if time.Since(start) >= purgeObjectDeleteBudget {
			s.log.Info().Int("remaining", len(objs)-i).
				Msg("purge: object cleanup budget spent; remaining released blobs left queued for the storage blob reaper")
			return
		}
		err := s.deleteReleasedObject(ctx, tenantID, o.BlobID)
		if err != nil {
			s.log.Warn().Err(err).
				Str("blob_id", o.BlobID.String()).
				Str("bucket", o.Bucket).
				Str("key", o.Key).
				Msg("purge: object delete deferred; blob row and bytes stay for the storage blob reaper")
		}
	}
}

// deleteReleasedObject is one blob of deleteReleasedObjects.
func (s *DocumentService) deleteReleasedObject(ctx context.Context, tenantID, blobID uuid.UUID) error {
	octx, cancel := context.WithTimeout(context.WithoutCancel(ctx), purgeObjectDeleteOpTimeout)
	defer cancel()
	return s.withTenantTx(octx, tenantID, func(tx pgx.Tx) error {
		obj, region, ok, err := repository.LockReleasedBlob(octx, tx, tenantID, blobID)
		if err != nil || !ok {
			return err
		}
		if obj.Bucket == "dms-"+region+"-worm" {
			return nil // object-locked: retained bytes, never deleted here
		}
		if err := repository.DeleteBlobRow(octx, tx, tenantID, blobID); err != nil {
			return err
		}
		return s.s3.DeleteObject(octx, obj.Bucket, obj.Key)
	})
}

// EmptyTrashSkipped records one trash item Empty Trash could not purge
// and why (legal hold, active retention, live references, …).
type EmptyTrashSkipped struct {
	ID     uuid.UUID `json:"id"`
	Type   string    `json:"type"` // "folder" | "document"
	Name   string    `json:"name,omitempty"`
	Reason string    `json:"reason"`
}

// EmptyTrashResult summarizes an Empty Trash run.
type EmptyTrashResult struct {
	PurgedFolders   int                 `json:"purged_folders"`
	PurgedDocuments int                 `json:"purged_documents"`
	Skipped         []EmptyTrashSkipped `json:"skipped"`
}

// emptyTrashMaxDocs bounds one Empty Trash call; a tenant with more
// trashed docs than this finishes on the next click.
const emptyTrashMaxDocs = 10000

// EmptyTrash permanently deletes everything in the tenant's trash:
// every folder cohort via PurgeFolder, then every remaining trashed
// document via PurgeDocument. Items blocked by legal hold / retention
// / live references are skipped and reported, never fatal — an admin
// emptying the trash should not be stopped by the one held document.
// Requires admin/owner — gated at the handler layer.
func (s *DocumentService) EmptyTrash(ctx context.Context) (*EmptyTrashResult, error) {
	if s.s3 == nil {
		return nil, fmt.Errorf("purge unavailable: s3 client not configured")
	}
	res := &EmptyTrashResult{Skipped: []EmptyTrashSkipped{}}
	// skippable: expected per-item refusals (hold, retention, conflict)
	// become skip entries; anything else (S3 down, DB error) aborts.
	skippable := func(err error) (string, bool) {
		var typed *vdmserr.Error
		if errors.As(err, &typed) {
			return typed.Message, true
		}
		return "", false
	}

	folders, err := s.ListTrashFolders(ctx)
	if err != nil {
		return nil, err
	}
	for i := range folders {
		f := &folders[i]
		fr, pErr := s.PurgeFolder(ctx, f.ID)
		if pErr != nil {
			if errors.Is(pErr, vdmserr.ErrNotFound) {
				continue // already gone (nested cohort purged via an earlier root)
			}
			if reason, ok := skippable(pErr); ok {
				res.Skipped = append(res.Skipped, EmptyTrashSkipped{
					ID: f.ID, Type: "folder", Name: f.Name, Reason: reason,
				})
				continue
			}
			return nil, pErr
		}
		res.PurgedFolders++
		res.PurgedDocuments += fr.DocumentsDeleted
	}

	// Remaining trashed documents: deleted individually, or members of a
	// skipped cohort. Purging a skipped cohort's unblocked docs here is
	// intentional — Empty Trash removes everything removable; only the
	// blocked docs (and their folder rows) stay behind.
	docIDs := make([]uuid.UUID, 0, 256)
	titles := make(map[uuid.UUID]string)
	pageToken := ""
	for len(docIDs) < emptyTrashMaxDocs {
		page, lErr := s.ListTrash(ctx, 200, pageToken)
		if lErr != nil {
			return nil, lErr
		}
		for i := range page.Items {
			docIDs = append(docIDs, page.Items[i].ID)
			titles[page.Items[i].ID] = page.Items[i].Title
		}
		if page.NextPageToken == "" {
			break
		}
		pageToken = page.NextPageToken
	}
	for _, docID := range docIDs {
		if pErr := s.PurgeDocument(ctx, docID); pErr != nil {
			if errors.Is(pErr, vdmserr.ErrNotFound) {
				continue // purged with its cohort above
			}
			if reason, ok := skippable(pErr); ok {
				res.Skipped = append(res.Skipped, EmptyTrashSkipped{
					ID: docID, Type: "document", Name: titles[docID], Reason: reason,
				})
				continue
			}
			return nil, pErr
		}
		res.PurgedDocuments++
	}
	return res, nil
}

// MoveDocument re-parents a document. Blocked by legal hold. Refuses a move
// that would change the document's region_pin — region is immutable after
// creation and is enforced via data-residency policy.
func (s *DocumentService) MoveDocument(ctx context.Context, in *MoveDocumentInput) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}

	var out *model.Document
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock first (M-4): see UpdateDocument.
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, in.DocumentID); lockErr != nil {
			return lockErr
		}
		cur, err := s.repos.Documents.GetByID(ctx, tx, tenantID, in.DocumentID)
		if err != nil {
			return err
		}
		if cur.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		if assertErr := s.assertNotHeld(ctx, tx, tenantID, cur.ID, "move"); assertErr != nil {
			return assertErr
		}
		if err := s.blockedByRecord(ctx, tenantID, cur.ID); err != nil {
			return err
		}

		targetFolder, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.TargetFolderID)
		if err != nil {
			return err
		}
		targetWS := cur.WorkspaceID
		if in.TargetWorkspaceID != nil {
			targetWS = *in.TargetWorkspaceID
		}
		if targetFolder.WorkspaceID != targetWS {
			return vdmserr.Validation("target_folder_id", "folder is not in the target workspace")
		}

		// Permission check on BOTH ends.
		if err := s.requirePermission(ctx, userID, "edit", "folder", cur.FolderID, map[string]any{
			"workspace_id": cur.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "folder", in.TargetFolderID, map[string]any{
			"workspace_id": targetWS.String(),
		}); err != nil {
			return err
		}
		// Phase 2 — visibility / grants gate. The OPA workspace +
		// folder grant rules above don't know about per-folder
		// privacy. If the target is a private folder the caller
		// can't access, refuse before touching the row.
		isAdmin := s.callerIsTenantAdmin(ctx)
		if okSrc, cerr := s.repos.Folders.CanAccessFolder(ctx, tx, tenantID, cur.FolderID, userID, nil, isAdmin); cerr != nil {
			return cerr
		} else if !okSrc {
			return vdmserr.ErrNotFound
		}
		if okDst, cerr := s.repos.Folders.CanAccessFolder(ctx, tx, tenantID, in.TargetFolderID, userID, nil, isAdmin); cerr != nil {
			return cerr
		} else if !okDst {
			return vdmserr.ErrNotFound
		}

		fromFolder := cur.FolderID
		fromWorkspace := cur.WorkspaceID
		cur.FolderID = in.TargetFolderID
		cur.WorkspaceID = targetWS
		cur.UpdatedBy = in.UpdatedBy
		cur.UpdatedAt = time.Now().UTC()
		if err := s.repos.Documents.Update(ctx, tx, cur); err != nil {
			return err
		}
		readableBy, readableUsers, readableGroups, err := s.computeFolderReaders(ctx, tx, tenantID, in.TargetFolderID, targetWS)
		if err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.moved.v1", "document", cur.ID,
			model.DocumentMovedPayload{
				DocumentID:       cur.ID.String(),
				FromFolderID:     fromFolder.String(),
				ToFolderID:       in.TargetFolderID.String(),
				FromWorkspace:    fromWorkspace.String(),
				ToWorkspace:      targetWS.String(),
				MovedBy:          userID.String(),
				ReadableBy:       readableBy,
				ReadableByUsers:  readableUsers,
				ReadableByGroups: readableGroups,
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		out = cur
		return nil
	})
	return out, err
}

// CopyDocument creates a NEW document row in the target folder whose
// version 1 is a new version row on the same content_blob as the source
// document's current version (with its own blob reference, so either
// document can be purged without taking the other's bytes). Shallow copy:
// only the current version is brought over, history / share-links /
// comments / annotations / OCR / chunks stay with the original.
//
// Region pin follows the target folder's workspace (DEC-11). The copy
// shares the source's bytes, so a target pinned to a different region
// than those bytes is refused (REGION_VIOLATION) — moving content across
// regions is the residency migration tool's job.
//
// Blocked by legal hold (same as Move). Requires edit permission on
// the target folder. The source is read-only here so we only need
// "view" on it; current_user is implicit (mustCaller).
func (s *DocumentService) CopyDocument(ctx context.Context, in *CopyDocumentInput) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if in == nil || in.DocumentID == uuid.Nil || in.TargetFolderID == uuid.Nil {
		return nil, errInvalidInput("document_id", "required")
	}

	var out *model.Document
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock before the hold check: a hold binding commits either
		// before this check (and is seen) or after this write (DEC-7).
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, in.DocumentID); lockErr != nil {
			return lockErr
		}
		src, err := s.repos.Documents.GetByID(ctx, tx, tenantID, in.DocumentID)
		if err != nil {
			return err
		}
		if src.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		if assertErr := s.assertNotHeld(ctx, tx, tenantID, src.ID, "copy"); assertErr != nil {
			return assertErr
		}
		targetFolder, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.TargetFolderID)
		if err != nil {
			return err
		}
		targetWS := src.WorkspaceID
		if in.TargetWorkspaceID != nil {
			targetWS = *in.TargetWorkspaceID
		}
		if targetFolder.WorkspaceID != targetWS {
			return vdmserr.Validation("target_folder_id", "folder is not in the target workspace")
		}
		// Caller must be able to read the source + edit the target.
		if err := s.requirePermission(ctx, userID, "view", "document", src.ID, map[string]any{
			"workspace_id": src.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "folder", in.TargetFolderID, map[string]any{
			"workspace_id": targetWS.String(),
		}); err != nil {
			return err
		}
		// Phase 2 — visibility gate on the target folder. The source
		// is already accessible (we ran requirePermission view above)
		// so we only need to check the destination here.
		isAdmin := s.callerIsTenantAdmin(ctx)
		if okDst, cerr := s.repos.Folders.CanAccessFolder(ctx, tx, tenantID, in.TargetFolderID, userID, nil, isAdmin); cerr != nil {
			return cerr
		} else if !okDst {
			return vdmserr.ErrNotFound
		}
		targetRegion, err := s.newDocumentRegionTx(ctx, tx, tenantID, targetWS)
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		newID, _ := newExternalID()
		dst := &model.Document{
			ID:             newID,
			TenantID:       tenantID,
			WorkspaceID:    targetWS,
			FolderID:       in.TargetFolderID,
			Title:          src.Title,
			Description:    src.Description,
			LifecycleState: model.StateDraft,
			// DEC-11: a new document is pinned by its workspace; the
			// shared bytes must already live there (checked below) —
			// a cross-region copy needs a residency migration.
			RegionPin: targetRegion,
			// D-25: reserved _sedoc.* markers record which server path
			// created a row; a copy is a user action and never inherits
			// them (else copying a version-less ingest mints a
			// GC-exempt document).
			CustomMetadata:           withoutReserved(src.CustomMetadata),
			Tags:                     append([]string(nil), src.Tags...),
			DocumentClass:            src.DocumentClass,
			ClassificationConfidence: src.ClassificationConfidence,
			CreatedBy:                in.CopiedBy,
			CreatedAt:                now,
			UpdatedBy:                in.CopiedBy,
			UpdatedAt:                now,
		}
		if err := s.repos.Documents.Create(ctx, tx, dst); err != nil {
			return err
		}
		// The copy's content is its OWN version row (M-6): pointing the
		// copy at the source's version left ListVersions empty, made
		// decrypt-stream (which binds version → document) 404, and took no
		// blob reference. The shared blob gets one more reference.
		if src.CurrentVersionID != nil {
			srcV, getByIDErr := s.repos.Versions.GetByID(ctx, tx, tenantID, *src.CurrentVersionID)
			if getByIDErr != nil {
				return getByIDErr
			}
			blob, getByIDErr := repository.GetContentBlob(ctx, tx, tenantID, srcV.ContentBlobID)
			if getByIDErr != nil {
				return getByIDErr
			}
			if checkErr := checkBlobRegion(dst.RegionPin, blob); checkErr != nil {
				return checkErr
			}
			if incrementErr := repository.IncrementBlobRef(ctx, tx, tenantID, srcV.ContentBlobID); incrementErr != nil {
				return incrementErr
			}
			v, getByIDErr := s.appendVersionLocked(ctx, tx, tenantID, userID, dst,
				srcV.ContentBlobID, srcV.SizeBytes, srcV.SHA256Hash, srcV.MimeType, "",
				fmt.Sprintf("copied from %q v%d", src.Title, srcV.VersionNumber), true)
			if getByIDErr != nil {
				return getByIDErr
			}
			dst.CurrentVersionID = &v.ID
			dst.VersionCount = 1
			dst.SHA256Hash = v.SHA256Hash
			dst.MimeType = v.MimeType
			dst.TotalSizeBytes = v.SizeBytes
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.copied.v1", "document", dst.ID,
			map[string]any{
				"document_id":         dst.ID.String(),
				"source_document_id":  src.ID.String(),
				"source_workspace_id": src.WorkspaceID.String(),
				"target_workspace_id": targetWS.String(),
				"target_folder_id":    in.TargetFolderID.String(),
				"copied_by":           in.CopiedBy.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		// copied.v1 names the copy by id, and search needs all of it: emit the
		// full projection for this new document, as RestoreDocument does, or it
		// is never indexed. Inside this tx, where the row already exists.
		if _, _, err := s.reindexBatch(ctx, tx, tenantID, &dst.ID, uuid.UUID{}); err != nil {
			return fmt.Errorf("queue copy reindex: %w", err)
		}
		out = dst
		return nil
	})
	return out, err
}

// ListDocuments returns a page of documents matching filter. Filter validation
// (region, lifecycle_state values) is deferred to the repository's SQL +
// sort_column allowlist.
func (s *DocumentService) ListDocuments(ctx context.Context, f model.DocumentFilter) (*model.Page[model.Document], error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if f.WorkspaceID == nil || *f.WorkspaceID == uuid.Nil {
		return nil, errInvalidInput("workspace_id", "required")
	}
	// Two authorization paths:
	//   A) Standard workspace permission via OPA (members + admins).
	//   B) Folder-grantee scoping — caller has no workspace permission
	//      but is querying a SPECIFIC folder they hold a grant on.
	//      Workspace-wide listing without folder_id stays gated; this
	//      keeps grantee-only callers from enumerating documents
	//      outside their granted folder.
	if err := s.requirePermission(ctx, userID, "view", "workspace", *f.WorkspaceID, nil); err != nil {
		if !errors.Is(err, vdmserr.ErrForbidden) {
			return nil, err
		}
		if f.FolderID == nil || *f.FolderID == uuid.Nil {
			return nil, err
		}
		hasGrant, gerr := s.callerHasDirectGrantOnFolder(ctx, tenantID, *f.FolderID, userID)
		if gerr != nil {
			return nil, gerr
		}
		if !hasGrant {
			return nil, err
		}
	}
	// Only admins may request soft-deleted rows.
	if f.IncludeDeleted {
		if err := s.requirePermission(ctx, userID, "admin", "workspace", *f.WorkspaceID, nil); err != nil {
			return nil, err
		}
	}
	var page *model.Page[model.Document]
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		page, err = s.repos.Documents.List(ctx, tx, tenantID, f)
		return err
	})
	if err != nil {
		return nil, err
	}
	// Per-row ACL (Workstream 7). The gate above authorizes the LISTING
	// (workspace view or a folder grant), but individual rows may sit in
	// private folders or carry document-level restrictions the caller can't
	// read. Batch-check "view" on every returned row in ONE round-trip and drop
	// the ones OPA denies, so a list never leaks a document the caller can't
	// open. Tenant admins/owners see everything, so skip the call for them.
	// NextPageToken is unaffected (it keys on the last raw row), so a filtered
	// page may be short — the client keeps paging until the token is empty.
	if page != nil && len(page.Items) > 0 && !s.callerIsTenantAdmin(ctx) {
		visible, ferr := s.filterViewableDocuments(ctx, userID, page.Items)
		if ferr != nil {
			return nil, ferr
		}
		page.Items = visible
	}
	return page, nil
}

// filterViewableDocuments returns the subset of docs the caller may "view",
// resolved with a single BatchCheckPermission (one check per document). Fails
// closed: a policy-transport error returns the error rather than risk leaking
// rows. Mirrors the OPA context built by requireDocPermission so workspace /
// lifecycle / region / hold rules evaluate correctly per row.
func (s *DocumentService) filterViewableDocuments(ctx context.Context, userID uuid.UUID, docs []model.Document) ([]model.Document, error) {
	// §8: load the classification gate once so per-row checks also drop
	// documents the caller lacks clearance for (no-op when gating is disabled).
	var gate *classGate
	if tid, terr := auth.GetTenantID(ctx); terr == nil && tid != uuid.Nil {
		g, gerr := s.loadClassGate(ctx, tid, userID)
		if gerr != nil {
			return nil, gerr
		}
		gate = g
	}
	checks := make([]*sedocv1.CheckPermissionRequest, 0, len(docs))
	for i := range docs {
		d := &docs[i]
		row := map[string]any{
			"workspace_id":     d.WorkspaceID.String(),
			"lifecycle_state":  string(d.LifecycleState),
			"region_pin":       d.RegionPin,
			"classification":   d.DocumentClass,
			"under_legal_hold": d.LifecycleState == model.StateLegalHold,
			"user_role":        auth.GetUserRole(ctx),
		}
		for k, v := range gate.contextFor(d, "view") {
			row[k] = v
		}
		ctxStruct, err := structpb.NewStruct(stringifyMap(row))
		if err != nil {
			return nil, fmt.Errorf("build context struct: %w", err)
		}
		checks = append(checks, &sedocv1.CheckPermissionRequest{
			SubjectType:  "user",
			SubjectId:    userID.String(),
			Action:       "view",
			ResourceType: "document",
			ResourceId:   d.ID.String(),
			Context:      ctxStruct,
		})
	}

	pairs := []string{"x-user-id", userID.String()}
	if tid, terr := auth.GetTenantID(ctx); terr == nil && tid != uuid.Nil {
		pairs = append(pairs, "x-tenant-id", tid.String())
	}
	if name := auth.GetUserName(ctx); name != "" {
		pairs = append(pairs, "x-user-name", name)
	}
	if role := auth.GetUserRole(ctx); role != "" {
		pairs = append(pairs, "x-user-role", role)
	}
	octx := metadata.AppendToOutgoingContext(ctx, pairs...)

	resp, err := s.policy.BatchCheckPermission(octx, &sedocv1.BatchCheckPermissionRequest{Checks: checks})
	if err != nil {
		// Fail closed: surface the error instead of returning unfiltered rows.
		return nil, fmt.Errorf("per-row permission check unavailable: %w", err)
	}
	results := resp.GetResults()
	out := docs[:0]
	for i := range docs {
		if i < len(results) && results[i].GetAllowed() {
			out = append(out, docs[i])
		}
	}
	return out, nil
}

// CreateVersion creates the next immutable version. Reserves the next
// version number with a MAX()+1 read under the same transaction; concurrent
// writers are serialized by the UNIQUE(document_id, version_number)
// constraint, and the loser surfaces as ErrAlreadyExists (caller may retry).
func (s *DocumentService) CreateVersion(ctx context.Context, in *CreateVersionInput) (*model.Version, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if in.DocumentID == uuid.Nil {
		return nil, errInvalidInput("document_id", "required")
	}
	if in.ContentBlobID == uuid.Nil {
		return nil, errInvalidInput("content_blob_id", "required")
	}

	var out *model.Version
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock before the hold check: a hold binding commits either
		// before this check (and is seen) or after this write (DEC-7).
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, in.DocumentID); lockErr != nil {
			return lockErr
		}
		doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, in.DocumentID)
		if err != nil {
			return err
		}
		if doc.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		// Optimistic concurrency (§sync): if the caller declared the version it
		// based this edit on and the head has since moved, reject so the sync
		// client can raise a conflict the user resolves. Re-read the head under a
		// row lock (FOR UPDATE) so two writers on the same base can't both pass
		// the check — the loser blocks, then sees the moved head and gets 409
		// (rather than an opaque UNIQUE violation from the version insert).
		if in.BaseVersionID != nil {
			var cur *uuid.UUID
			if err := tx.QueryRow(ctx,
				`SELECT current_version_id FROM documents WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
				tenantID, doc.ID).Scan(&cur); err != nil {
				return err
			}
			if StaleBaseVersion(in.BaseVersionID, cur) {
				return vdmserr.Conflict("document was modified concurrently; base version is stale")
			}
		}
		if assertErr := s.assertNotHeld(ctx, tx, tenantID, doc.ID, "create_version"); assertErr != nil {
			return assertErr
		}
		// Records immutability: no new versions on a declared record.
		if err := s.blockedByRecord(ctx, tenantID, doc.ID); err != nil {
			return err
		}
		// WORM object-lock: cannot overwrite (new version) before retention.
		if err := s.blockedByWORM(ctx, tenantID, doc.ID); err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, map[string]any{
			"workspace_id":    doc.WorkspaceID.String(),
			"lifecycle_state": string(doc.LifecycleState),
		}); err != nil {
			return err
		}

		// The content_blobs row is the canonical size / sha256 / mime
		// (set by storage CompleteUpload; the proto request carries only
		// the blob id). Read it inside this tenant tx: content_blobs is
		// FORCE-RLS, so a bare pool read finds nothing under the
		// production NOBYPASSRLS role (H-26). The caller must hold a
		// claim on it (DEC-12). Caller-supplied values still win when
		// set (editor save-back computes its own).
		blob, err := s.claimBlobTx(ctx, tx, tenantID, blobClaimant(ctx, in.ContentBlobID, userID), in.ContentBlobID)
		if err != nil {
			return err
		}
		if checkErr := checkBlobRegion(doc.RegionPin, blob); checkErr != nil {
			return checkErr
		}
		size, sha, mime := in.SizeBytes, in.SHA256Hash, in.MimeType
		if size <= 0 {
			size = blob.SizeBytes
		}
		if sha == "" {
			sha = blob.SHA256Hash
		}
		if mime == "" {
			mime = blob.MimeType
		}
		if size <= 0 {
			return errInvalidInput("size_bytes", "must be > 0")
		}

		v, err := s.appendVersionLocked(ctx, tx, tenantID, userID, doc,
			in.ContentBlobID, size, sha, mime,
			in.CreatedByName, in.ChangeSummary, !in.NoUploadNotice)
		if err != nil {
			return err
		}
		if in.SignedFromVersionID != nil {
			if err := repository.MarkSignedCopy(ctx, tx, tenantID, v.ID, *in.SignedFromVersionID); err != nil {
				return err
			}
		}
		// doc is still the row from before the append, so this is the head the
		// seal was made against. A seal of anything older takes the normal path.
		if in.SignedFromVersionID == nil || doc.CurrentVersionID == nil || *doc.CurrentVersionID != *in.SignedFromVersionID {
			if err := s.reopenApprovedTx(ctx, tx, tenantID, userID, doc, v); err != nil {
				return err
			}
		}
		out = v
		return nil
	})
	return out, err
}

// reopenApprovedTx handles new content arriving as the document's head: what
// was approved, or is being approved, must not appear to cover content nobody
// saw. It runs in the version's own transaction, after the hold, record and
// WORM gates have let the version through, so a refused upload changes
// nothing. The caller must not yet have replaced doc.SHA256Hash: bytes equal
// to the head are not new content (a re-upload of the same file).
//
//   - Active: back to draft (QA finding of 2026-11-07).
//   - In review or draft with an approval run open (hand-back decision 4): the
//     run is cancelled (cancelReviewTx) and a document In review goes back
//     to draft. In review with no run open is the Start-or-Withdraw state and
//     stays as it is: the next run reviews the newest content.
//
// Every way a version arrives comes through here: upload, office save-back,
// intake, restore, the ERP push and bulk import. The one exception is a
// signed copy of the head (CreateVersionInput.SignedFromVersionID): sealing an
// approved contract must not un-approve it. A seal of an older version is not
// that: it brings back content the approval never covered, so it comes here.
func (s *DocumentService) reopenApprovedTx(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, doc *model.Document, v *model.Version) error {
	if strings.EqualFold(doc.SHA256Hash, v.SHA256Hash) {
		return nil
	}
	switch doc.LifecycleState {
	case model.StateActive:
		return s.reviseTx(ctx, tx, tenantID, userID, doc,
			fmt.Sprintf("version %d has content the approval did not cover", v.VersionNumber))
	case model.StateInReview, model.StateDraft:
		return s.cancelReviewTx(ctx, tx, tenantID, userID, doc, v)
	}
	return nil
}

// reviseTx takes the document back to draft (ActionRevise) and says why with
// dms.document.state_changed.v1.
func (s *DocumentService) reviseTx(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, doc *model.Document, reason string) error {
	from := doc.LifecycleState
	target, err := model.ValidateTransition(from, model.ActionRevise)
	if err != nil {
		return err
	}
	if transErr := repository.TransitionLifecycleState(ctx, tx, tenantID, doc.ID, from, target); transErr != nil {
		return transErr
	}
	doc.LifecycleState = target
	evt, err := model.NewOutboxEvent(tenantID, "dms.document.state_changed.v1", "document", doc.ID,
		model.DocumentStateChangedPayload{
			DocumentID: doc.ID.String(),
			FromState:  string(from),
			ToState:    string(target),
			Action:     string(model.ActionRevise),
			Reason:     reason,
			ChangedBy:  userID.String(),
		})
	if err != nil {
		return err
	}
	return s.repos.Outbox.Insert(ctx, tx, evt)
}

// cancelReviewTx cancels the approval runs deciding the document because
// version v arrived during their review (hand-back decision 4). In the
// version's transaction: the runs' rows and open tasks close
// (repository.CancelOpenApprovalRunsTx), a document In review goes back to
// draft, dms.document.approval_cancelled.v1 asks the workflow service to end
// each Temporal run through its cancel path, and each run's initiator gets an
// in-app notification. Nothing happens when no run is open.
func (s *DocumentService) cancelReviewTx(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, doc *model.Document, v *model.Version) error {
	runs, err := repository.CancelOpenApprovalRunsTx(ctx, tx, tenantID, doc.ID, v.ID,
		fmt.Sprintf("Version %d was added during review, so this approval was cancelled.", v.VersionNumber))
	if err != nil || len(runs) == 0 {
		return err
	}
	if doc.LifecycleState == model.StateInReview {
		if err := s.reviseTx(ctx, tx, tenantID, userID, doc,
			fmt.Sprintf("v%d was added during review, so the approval was cancelled and the document is back in draft", v.VersionNumber)); err != nil {
			return err
		}
	}
	notified := map[uuid.UUID]bool{}
	for _, r := range runs {
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.approval_cancelled.v1", "document", doc.ID, map[string]any{
			"document_id":    doc.ID.String(),
			"instance_id":    r.ID.String(),
			"version_id":     v.ID.String(),
			"version_number": v.VersionNumber,
			"reason":         "new_version",
			"cancelled_by":   userID.String(),
		})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		if r.StartedBy == nil || notified[*r.StartedBy] {
			continue
		}
		notified[*r.StartedBy] = true
		// The notification consumer reads `data` as a DeliveryPayload; the web
		// re-renders this sentence from its catalogue (lib/notificationText).
		note, err := model.NewOutboxEvent(tenantID, "dms.notify.workflow_cancelled.v1", "document", doc.ID, map[string]any{
			"tenant_id":     tenantID.String(),
			"user_ids":      []string{r.StartedBy.String()},
			"type":          "workflow.cancelled",
			"title":         "Approval cancelled",
			"body":          fmt.Sprintf("%q v%d was added during review, so its approval was cancelled.", doc.Title, v.VersionNumber),
			"resource_type": "document",
			"resource_id":   doc.ID.String(),
		})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, note); err != nil {
			return err
		}
	}
	return nil
}

// blobClaimMaxDocs bounds how many referencing documents a blob claim check
// asks the policy service about.
const blobClaimMaxDocs = 25

// claimBlobTx enforces DEC-12 for a caller-supplied blob id (M-1): the
// blob may be linked only if the caller completed the upload session that
// produced it, or can view a live document that already has a version on
// it. Anything else — including a blob that does not exist — is
// ErrNotFound, so a blob id or sha256 learned elsewhere is neither
// linkable (and then downloadable) nor confirmable.
func (s *DocumentService) claimBlobTx(ctx context.Context, tx pgx.Tx, tenantID, userID, blobID uuid.UUID) (*repository.ContentBlob, error) {
	blob, err := repository.GetContentBlob(ctx, tx, tenantID, blobID)
	if err != nil {
		return nil, err
	}
	if userID == uuid.Nil {
		return nil, vdmserr.ErrNotFound
	}
	uploaded, err := repository.BlobUploadedBy(ctx, tx, tenantID, blobID, userID)
	if err != nil {
		return nil, err
	}
	if uploaded {
		return blob, nil
	}
	docs, err := repository.DocumentsReferencingBlob(ctx, tx, tenantID, blobID, blobClaimMaxDocs)
	if err != nil {
		return nil, err
	}
	for _, docID := range docs {
		verr := s.EnsureCanViewDocument(ctx, docID)
		if verr == nil {
			return blob, nil
		}
		// A typed refusal (not found / forbidden / clearance) means "not
		// this one"; anything else is a policy or DB failure — fail closed.
		var typed *vdmserr.Error
		if !errors.As(verr, &typed) {
			return nil, verr
		}
	}
	return nil, vdmserr.ErrNotFound
}

// deploymentRegion is the region this deployment stores bytes in
// (SEDOC_REGION, the same setting storage's default region comes from).
func deploymentRegion() string {
	if r := strings.TrimSpace(os.Getenv("SEDOC_REGION")); r != "" {
		return r
	}
	return "us-east-1"
}

// newDocumentRegionTx resolves a new document's region_pin (DEC-11): the
// workspace's pin, else the tenant's primary region, else the deployment
// region.
func (s *DocumentService) newDocumentRegionTx(ctx context.Context, tx pgx.Tx, tenantID, workspaceID uuid.UUID) (string, error) {
	region, err := repository.WorkspaceRegion(ctx, tx, tenantID, workspaceID)
	if err != nil {
		return "", err
	}
	if region == "" {
		region = deploymentRegion()
	}
	return region, nil
}

// checkBlobRegion enforces DEC-11 on a version link: the bytes must be
// stored in the region the document is pinned to, so region_pin cannot
// claim a residency the content does not have (M-7). Legacy rows with no
// pin are not checked.
func checkBlobRegion(docRegion string, blob *repository.ContentBlob) error {
	if docRegion == "" || blob.StorageRegion == docRegion {
		return nil
	}
	return vdmserr.Wrap(vdmserr.ErrRegionViolation,
		fmt.Errorf("content stored in %s cannot back a document pinned to %s", blob.StorageRegion, docRegion))
}

// UploadRegionFor resolves the region an upload aimed at the given target
// must be stored in (DEC-11), so the storage proxy never forwards a
// client-chosen region: an existing document → its region_pin; a folder →
// its workspace's region; a workspace → its region (tenant / deployment
// fallbacks). The most specific non-nil target wins; "" when none is given
// (storage then uses its default).
func (s *DocumentService) UploadRegionFor(ctx context.Context, documentID, folderID, workspaceID uuid.UUID) (string, error) {
	if documentID == uuid.Nil && folderID == uuid.Nil && workspaceID == uuid.Nil {
		return "", nil
	}
	tenantID, _, err := mustCaller(ctx)
	if err != nil {
		return "", err
	}
	var region string
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		ws := workspaceID
		switch {
		case documentID != uuid.Nil:
			doc, gerr := s.repos.Documents.GetByID(ctx, tx, tenantID, documentID)
			if gerr != nil {
				return gerr
			}
			if doc.RegionPin != "" {
				region = doc.RegionPin
				return nil
			}
			ws = doc.WorkspaceID
		case folderID != uuid.Nil:
			f, gerr := s.repos.Folders.GetByID(ctx, tx, tenantID, folderID)
			if gerr != nil {
				return gerr
			}
			ws = f.WorkspaceID
		}
		r, rerr := s.newDocumentRegionTx(ctx, tx, tenantID, ws)
		region = r
		return rerr
	})
	return region, err
}

// appendVersionLocked reserves the next version number for doc, inserts the
// immutable version row, repoints the document head to it, and emits the
// canonical dms.version.uploaded.v1 event (+ an uploader inbox notify) — all
// inside the caller's transaction. The caller owns the permission +
// legal-hold checks and must have resolved the blob's canonical size/sha/mime
// (the content_blobs row is the source of truth). Shared by CreateVersion and
// the upsert-by-external-key append path so both produce identical version
// rows + events. The UNIQUE(document_id, version_number) constraint serializes
// concurrent writers; the loser surfaces as ErrAlreadyExists.
//
// notifyUploader adds the uploader's "Document uploaded" inbox notice. Only
// an automatic note save (CreateVersionInput.NoUploadNotice) goes without it.
func (s *DocumentService) appendVersionLocked(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, doc *model.Document, blobID uuid.UUID, size int64, sha, mime, createdByName, changeSummary string, notifyUploader bool) (*model.Version, error) {
	n, err := s.repos.Versions.NextVersionNumber(ctx, tx, tenantID, doc.ID)
	if err != nil {
		return nil, err
	}
	vid, err := newExternalID()
	if err != nil {
		return nil, err
	}
	v := &model.Version{
		TenantID:      tenantID,
		ID:            vid,
		DocumentID:    doc.ID,
		VersionNumber: n,
		ContentBlobID: blobID,
		SizeBytes:     size,
		MimeType:      mime,
		SHA256Hash:    sha,
		CreatedBy:     userID,
		CreatedByName: createdByName,
		CreatedAt:     time.Now().UTC(),
		ChangeSummary: changeSummary,
	}
	if err := s.repos.Versions.Create(ctx, tx, v); err != nil {
		return nil, err
	}
	if err := s.repos.Documents.SetCurrentVersion(ctx, tx, tenantID, doc.ID, v.ID, v.SHA256Hash, v.MimeType, v.SizeBytes); err != nil {
		return nil, err
	}

	// ADR 0021: emit dms.version.uploaded.v1 (not the legacy
	// dms.version.created.v1) so the intelligence pipeline — OCR,
	// classify, embed, preview — has a single canonical trigger.
	// storage_uri is composed from the content_blobs row in the same tx.
	storageURI, err := s.lookupBlobURI(ctx, tx, tenantID, blobID)
	if err != nil {
		return nil, fmt.Errorf("lookup blob uri: %w", err)
	}
	evtID, _ := newExternalID()
	evt, err := model.NewOutboxEvent(tenantID, "dms.version.uploaded.v1", "version", v.ID,
		model.VersionUploadedPayload{
			EventID:          evtID.String(),
			TenantID:         tenantID.String(),
			DocumentID:       doc.ID.String(),
			VersionID:        v.ID.String(),
			VersionNumber:    v.VersionNumber,
			ContentBlobID:    v.ContentBlobID.String(),
			StorageURI:       storageURI,
			MimeType:         v.MimeType,
			SizeBytes:        v.SizeBytes,
			SHA256:           v.SHA256Hash,
			UploadedByUserID: userID.String(),
			UploadedAt:       v.CreatedAt.Format(time.RFC3339),
		})
	if err != nil {
		return nil, err
	}
	if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
		return nil, err
	}
	versionUploadedEmitted.WithLabelValues("dms.version.uploaded.v1").Inc()
	if !notifyUploader {
		return v, nil
	}

	// Dual-publish a notify event so the uploader gets an inbox row.
	// The notification consumer subscribes to dms.notify.> and reads
	// `data` as a DeliveryPayload (tenant_id + user_ids required).
	notifyEvt, err := model.NewOutboxEvent(tenantID, "dms.notify.document.uploaded.v1", "document", doc.ID,
		map[string]any{
			"tenant_id":     tenantID.String(),
			"user_ids":      []string{userID.String()},
			"type":          "document.uploaded",
			"title":         "Document uploaded",
			"body":          fmt.Sprintf("%q v%d is ready.", doc.Title, v.VersionNumber),
			"resource_type": "document",
			"resource_id":   doc.ID.String(),
		})
	if err != nil {
		return nil, err
	}
	if err := s.repos.Outbox.Insert(ctx, tx, notifyEvt); err != nil {
		return nil, err
	}
	return v, nil
}

// lookupBlobURI fetches storage_bucket + storage_key for a content blob
// from the same transaction as the version insert. Returns an
// s3-scheme URI. The content_blobs table is owned by the storage
// service's migrations but is readable from any service inside the
// tenant GUC.
func (s *DocumentService) lookupBlobURI(ctx context.Context, tx pgx.Tx, tenantID, blobID uuid.UUID) (string, error) {
	var bucket, key string
	err := tx.QueryRow(ctx, `
		SELECT storage_bucket, storage_key
		FROM content_blobs
		WHERE tenant_id = $1 AND id = $2
	`, tenantID, blobID).Scan(&bucket, &key)
	if err != nil {
		return "", err
	}
	return "s3://" + bucket + "/" + key, nil
}

// RestoreVersion copies the content of an older version forward as a new
// current version. Not destructive: the original version row is preserved
// and the new row carries its content_blob_id + hash, plus a note referencing
// the restored version number.
func (s *DocumentService) RestoreVersion(ctx context.Context, documentID, versionID uuid.UUID, note string) (*model.Version, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if documentID == uuid.Nil || versionID == uuid.Nil {
		return nil, errInvalidInput("document_id/version_id", "required")
	}

	var out *model.Version
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock before the hold check: a hold binding commits either
		// before this check (and is seen) or after this write (DEC-7).
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, documentID); lockErr != nil {
			return lockErr
		}
		doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, documentID)
		if err != nil {
			return err
		}
		if doc.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}
		if assertErr := s.assertNotHeld(ctx, tx, tenantID, doc.ID, "create_version"); assertErr != nil {
			return assertErr
		}
		// Records immutability: no version restore on a declared record.
		if err := s.blockedByRecord(ctx, tenantID, documentID); err != nil {
			return err
		}
		// WORM object-lock: cannot overwrite (restore) before retention.
		if err := s.blockedByWORM(ctx, tenantID, documentID); err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, map[string]any{
			"workspace_id":    doc.WorkspaceID.String(),
			"lifecycle_state": string(doc.LifecycleState),
		}); err != nil {
			return err
		}

		src, err := s.repos.Versions.GetByID(ctx, tx, tenantID, versionID)
		if err != nil {
			return err
		}
		if src.DocumentID != doc.ID {
			return vdmserr.ErrNotFound
		}

		n, err := s.repos.Versions.NextVersionNumber(ctx, tx, tenantID, doc.ID)
		if err != nil {
			return err
		}
		vid, err := newExternalID()
		if err != nil {
			return err
		}
		summary := note
		if summary == "" {
			summary = fmt.Sprintf("restored from v%d", src.VersionNumber)
		}
		v := &model.Version{
			TenantID:      tenantID,
			ID:            vid,
			DocumentID:    doc.ID,
			VersionNumber: n,
			ContentBlobID: src.ContentBlobID,
			SizeBytes:     src.SizeBytes,
			MimeType:      src.MimeType,
			SHA256Hash:    src.SHA256Hash,
			CreatedBy:     userID,
			CreatedAt:     time.Now().UTC(),
			ChangeSummary: summary,
		}
		if err := s.repos.Versions.Create(ctx, tx, v); err != nil {
			return err
		}
		if err := s.repos.Documents.SetCurrentVersion(ctx, tx, tenantID, doc.ID, v.ID, v.SHA256Hash, v.MimeType, v.SizeBytes); err != nil {
			return err
		}
		// The aggregate is the document, not the new version row: audit files
		// an event under its aggregate, and a document's own history (Activity,
		// the visualization, the Merkle proof) reads document/<id>.
		evt, err := model.NewOutboxEvent(tenantID, "dms.version.restored.v1", "document", doc.ID,
			model.VersionCreatedPayload{
				VersionID:     v.ID.String(),
				DocumentID:    doc.ID.String(),
				VersionNumber: v.VersionNumber,
				ContentBlobID: v.ContentBlobID.String(),
				SizeBytes:     v.SizeBytes,
				MimeType:      v.MimeType,
				CreatedBy:     userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		if err := s.reopenApprovedTx(ctx, tx, tenantID, userID, doc, v); err != nil {
			return err
		}
		out = v
		return nil
	})
	return out, err
}

func (s *DocumentService) ListVersions(ctx context.Context, documentID uuid.UUID, pageSize int, pageToken string) (*model.Page[model.Version], error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	var page *model.Page[model.Version]
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, documentID)
		if err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "view", "document", doc.ID, map[string]any{
			"workspace_id": doc.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		page, err = s.repos.Versions.ListByDocument(ctx, tx, tenantID, model.VersionFilter{
			DocumentID: documentID,
			PageSize:   pageSize,
			PageToken:  pageToken,
		})
		return err
	})
	return page, err
}

// SetVersionLabel updates the optional human-friendly label on a version.
// Pass an empty string to clear an existing label. Requires the same "edit"
// capability on the document as renaming the document title — both are
// metadata writes that don't touch the binary content.
//
// Legal hold permits update_metadata (see IsLegalHoldBlocked), so labels can
// be edited while the document is held. This matches the title-update rule.
func (s *DocumentService) SetVersionLabel(ctx context.Context, documentID, versionID uuid.UUID, label string) (*model.Version, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	// Clamp the label so we don't get blob-sized metadata sneaking in.
	// 200 chars is enough for a descriptive name.
	const maxLabelLen = 200
	label = strings.TrimSpace(label)
	if len(label) > maxLabelLen {
		return nil, vdmserr.Validation("label", "label must be 200 characters or fewer")
	}

	var out *model.Version
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Resolve document → permission check anchor + workspace.
		doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, documentID)
		if err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, map[string]any{
			"workspace_id": doc.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		// Confirm the version belongs to this document — guards against
		// a caller passing a stranger version-id under their document's
		// path.
		v, err := s.repos.Versions.GetByID(ctx, tx, tenantID, versionID)
		if err != nil {
			return err
		}
		if v.DocumentID != documentID {
			return vdmserr.ErrNotFound
		}
		if err := s.repos.Versions.UpdateLabel(ctx, tx, tenantID, versionID, label); err != nil {
			return err
		}
		// Audit emit — labels are metadata writes worth surfacing in the
		// activity log so compliance reviewers can see who anchored which
		// version. Subject mirrors the retention_exempt pattern.
		evt, err := model.NewOutboxEvent(tenantID, "dms.document.version_labeled.v1", "version", versionID, map[string]any{
			"document_id":    documentID.String(),
			"version_id":     versionID.String(),
			"version_number": v.VersionNumber,
			"label":          label,
			"actor_id":       userID.String(),
		})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		v.Label = label
		out = v
		return nil
	})
	return out, err
}

// UpdateLifecycle runs the state machine: validate transition, apply action
// side effects (legal hold placement/release, required fields), write state,
// emit event.
func (s *DocumentService) UpdateLifecycle(ctx context.Context, in *UpdateLifecycleInput) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}

	var out *model.Document
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Row lock before reading the state and the hold check (DEC-7): a
		// concurrent transition or hold binding (the compliance path
		// share-locks the row) either commits before this read and is
		// seen, or waits until this transition commits.
		if _, lockErr := repository.LockDocument(ctx, tx, tenantID, in.DocumentID); lockErr != nil {
			return lockErr
		}
		doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, in.DocumentID)
		if err != nil {
			return err
		}
		if doc.DeletedAt != nil {
			return vdmserr.ErrNotFound
		}

		target, err := model.ValidateTransition(doc.LifecycleState, in.Action)
		if err != nil {
			return vdmserr.Validation("action", err.Error())
		}

		// Hand-back decision 4: while an approval workflow run decides the
		// document, its approvers decide it, from their approval task. No
		// direct way out of review, so a run cannot be bypassed; the run's own
		// decision does not come through here (the workflow service's
		// SetDocumentLifecycleForRun writes it). A legal hold still goes on:
		// it decides nothing about the content, and the run's write then
		// refuses while it is held.
		if doc.LifecycleState == model.StateInReview && in.Action != model.ActionApplyHold {
			running, runErr := repository.HasOpenApprovalRun(ctx, tx, tenantID, doc.ID)
			if runErr != nil {
				return runErr
			}
			if running {
				return vdmserr.ErrWorkflowActive
			}
		}

		// Binding-table legal hold FREEZES every lifecycle transition (the
		// §lifecycle invariant), except hold management itself. ValidateTransition
		// only catches the in-band legal_hold STATE; a legal hold placed via the
		// compliance API (HoldsService) records into legal_hold_documents WITHOUT
		// changing lifecycle_state, so without this check a held document could be
		// archived / superseded / disposed — a spoliation event.
		if in.Action != model.ActionApplyHold && in.Action != model.ActionReleaseHold {
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, doc.ID, "lifecycle_transition"); assertErr != nil {
				return assertErr
			}
		}

		// DEC-13: the retention sweep's own context (an unexported marker
		// only SweepRetention sets) archives/disposes without a policy
		// check — it is not a user and fakes no role. Nothing else skips it.
		retentionDriven := isRetentionSweep(ctx, tenantID)

		// Action-specific preconditions + required fields.
		switch in.Action {
		case model.ActionSubmitForReview:
			n, err := s.repos.Versions.CountByDocument(ctx, tx, tenantID, doc.ID)
			if err != nil {
				return err
			}
			if n == 0 {
				return vdmserr.Conflict("cannot submit for review: document has no versions")
			}
			if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, nil); err != nil {
				return err
			}

		case model.ActionApprove, model.ActionReject:
			if in.Action == model.ActionReject && in.Reason == "" {
				return errInvalidInput("reason", "required for reject")
			}
			if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, nil); err != nil {
				return err
			}
			// Enforce required-fields when promoting to active (RFC: the
			// in_review → active boundary is the contract for "complete
			// metadata" — drafts may be incomplete).
			if in.Action == model.ActionApprove {
				schemaJSON, err := s.repos.MetadataSchema.Get(ctx, tx, tenantID)
				if err != nil {
					return err
				}
				if err := validateMetadataAgainstFullSchema(schemaJSON, doc.CustomMetadata, true); err != nil {
					return err
				}
			}

		case model.ActionArchive, model.ActionSupersede, model.ActionRestore:
			if in.Action != model.ActionArchive || !retentionDriven {
				if requireErr := s.requirePermission(ctx, userID, "edit", "document", doc.ID, nil); requireErr != nil {
					return requireErr
				}
			}

		case model.ActionDispose:
			if in.Reason == "" {
				return errInvalidInput("reason", "required for dispose")
			}
			if !retentionDriven {
				if requireErr := s.requirePermission(ctx, userID, "admin", "document", doc.ID, nil); requireErr != nil {
					return requireErr
				}
			}
			// A declared record must be disposed through the certified records
			// disposition ceremony (records.Service.Dispose), not this generic
			// path — otherwise disposition skips certification + cutoff. And a
			// WORM object-lock forbids destroy before its retention date.
			if err := s.blockedByRecord(ctx, tenantID, doc.ID); err != nil {
				return err
			}
			if err := s.blockedByWORM(ctx, tenantID, doc.ID); err != nil {
				return err
			}

		case model.ActionApplyHold:
			if in.HoldName == "" {
				return errInvalidInput("hold_name", "required for apply_hold")
			}
			if err := s.requirePermission(ctx, userID, "admin", "document", doc.ID, nil); err != nil {
				return err
			}
			holdID, err := newExternalID()
			if err != nil {
				return err
			}
			if err := s.repos.LegalHolds.Place(ctx, tx, &model.LegalHoldRecord{
				TenantID:               tenantID,
				ID:                     holdID,
				DocumentID:             doc.ID,
				HoldName:               in.HoldName,
				MatterReference:        in.HoldMatterReference,
				Reason:                 in.Reason,
				PreviousLifecycleState: doc.LifecycleState,
				PlacedBy:               userID,
				PlacedAt:               time.Now().UTC(),
			}); err != nil {
				return err
			}

		case model.ActionReleaseHold:
			if err := s.requirePermission(ctx, userID, "admin", "document", doc.ID, nil); err != nil {
				return err
			}
			rec, err := s.repos.LegalHolds.Release(ctx, tx, tenantID, doc.ID, userID)
			if err != nil {
				if errors.Is(err, vdmserr.ErrNotFound) {
					return vdmserr.Conflict("no active legal hold to release")
				}
				return err
			}
			// Override sentinel target with the real previous state.
			target = rec.PreviousLifecycleState
		}

		// Compare-and-set on the state this decision was made from (M-5);
		// with the row lock above it cannot miss, but a transition must
		// never be written over a state it did not see.
		from := doc.LifecycleState
		if transitionErr := repository.TransitionLifecycleState(ctx, tx, tenantID, doc.ID, from, target); transitionErr != nil {
			return transitionErr
		}
		// Defense in depth: re-check after the write that no hold binding
		// committed in between (the row lock already orders them).
		if in.Action != model.ActionApplyHold && in.Action != model.ActionReleaseHold {
			if assertErr := s.assertNotHeld(ctx, tx, tenantID, doc.ID, "lifecycle_transition"); assertErr != nil {
				return assertErr
			}
		}
		// A disposed document's Protect & share copies stop opening with it.
		if target == model.StateDisposed {
			if err := s.disposeContainersTx(ctx, tx, tenantID, doc.ID, userID); err != nil {
				return err
			}
		}
		doc.LifecycleState = target
		doc.UpdatedAt = time.Now().UTC()

		evt, err := model.NewOutboxEvent(tenantID, "dms.document.state_changed.v1", "document", doc.ID,
			model.DocumentStateChangedPayload{
				DocumentID: doc.ID.String(),
				FromState:  string(from),
				ToState:    string(target),
				Action:     string(in.Action),
				Reason:     in.Reason,
				ChangedBy:  userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		out = doc
		return nil
	})
	return out, err
}
