package service

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
)

// folderNameTaken keeps the ALREADY_EXISTS kind/code (errors.Is still
// matches) with copy in the user's vocabulary (QA SD-05/SD-08).
func folderNameTaken(name string) error {
	return &vdmserr.Error{
		Kind: vdmserr.KindAlreadyExists, Code: "ALREADY_EXISTS",
		Message: fmt.Sprintf("a folder named %q already exists here — pick a different name", name),
	}
}

// CreateFolder creates a workspace-scoped folder under an optional parent.
// Emits dms.folder.created.v1.
func (s *DocumentService) CreateFolder(ctx context.Context, in *CreateFolderInput) (*model.Folder, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if in.WorkspaceID == uuid.Nil {
		return nil, errInvalidInput("workspace_id", "required")
	}
	if err := validateFolderName(in.Name); err != nil {
		return nil, err
	}
	if err := s.requirePermission(ctx, userID, "edit", "workspace", in.WorkspaceID, map[string]any{
		"workspace_id": in.WorkspaceID.String(),
	}); err != nil {
		return nil, err
	}

	id, err := newExternalID()
	if err != nil {
		return nil, err
	}
	visibility := in.Visibility
	if visibility == "" {
		visibility = model.FolderShared
	}
	folder := &model.Folder{
		TenantID:       tenantID,
		ID:             id,
		WorkspaceID:    in.WorkspaceID,
		ParentFolderID: in.ParentFolderID,
		Name:           in.Name,
		Visibility:     visibility,
		CreatedBy:      userID,
		CreatedAt:      time.Now().UTC(),
		UpdatedAt:      time.Now().UTC(),
	}
	// Private folders are owned by the creator at creation; the owner
	// always retains access regardless of the grants table state.
	if visibility == model.FolderPrivate {
		u := userID
		folder.OwnerID = &u
	}

	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		// Compute ltree path + depth.
		if in.ParentFolderID == nil {
			folder.Path = ltreeLabel(in.Name, id)
			folder.Depth = 0
		} else {
			parent, err := s.repos.Folders.GetByID(ctx, tx, tenantID, *in.ParentFolderID)
			if err != nil {
				return err
			}
			if parent.WorkspaceID != in.WorkspaceID {
				return vdmserr.Validation("parent_folder_id", "parent is in a different workspace")
			}
			folder.Depth = parent.Depth + 1
			if folder.Depth >= maxFolderDepth {
				return vdmserr.Validation("parent_folder_id", "max folder nesting depth exceeded")
			}
			folder.Path = parent.Path + "." + ltreeLabel(in.Name, id)
		}

		if err := s.repos.Folders.Create(ctx, tx, folder); err != nil {
			// Unique index idx_folders_unique_name_per_parent (QA SD-05):
			// keep the ALREADY_EXISTS kind/code (so errors.Is still
			// matches) but say it in the user's vocabulary.
			if errors.Is(err, vdmserr.ErrAlreadyExists) {
				return folderNameTaken(in.Name)
			}
			return err
		}

		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.created.v1", "folder", folder.ID,
			model.FolderCreatedPayload{
				FolderID:    folder.ID.String(),
				WorkspaceID: folder.WorkspaceID.String(),
				Path:        folder.Path,
				Name:        folder.Name,
				CreatedBy:   userID.String(),
			})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
	if err != nil {
		return nil, err
	}
	return folder, nil
}

func (s *DocumentService) GetFolder(ctx context.Context, id uuid.UUID) (*model.Folder, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	var f *model.Folder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		var err error
		f, err = s.repos.Folders.GetByID(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		// Breadcrumb: ancestors from root → parent (excluding self).
		if anc, err := s.repos.Folders.Ancestors(ctx, tx, tenantID, f.Path); err == nil {
			f.Ancestors = anc
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// Two authorization paths:
	//   A) Direct folder grant (admin, owner, or folder_grants row,
	//      including via a group). Skips workspace OPA.
	//   B) Standard workspace permission via OPA + visibility check
	//      — the path that worked before grants existed.
	// We try (A) first so grantee-only users (no workspace membership)
	// don't fail OPA's workspace gate. Falling back to (B) preserves
	// the existing shared-folder-as-member behavior.
	hasDirect, _ := s.callerHasDirectGrantOnFolder(ctx, tenantID, id, userID)
	if !hasDirect {
		if err := s.requirePermission(ctx, userID, "view", "folder", id, map[string]any{
			"workspace_id": f.WorkspaceID.String(),
		}); err != nil {
			return nil, err
		}
		// Visibility check — private folders still need an explicit
		// grant even for workspace members.
		if err := s.checkFolderAccess(ctx, tenantID, id, userID); err != nil {
			return nil, err
		}
	}
	return f, nil
}

// ListFolders returns one keyset page of a parent's direct children (Workstream
// 6). pageToken is the opaque cursor from a previous page's nextToken (empty =
// first page); limit is clamped to [1, 200] with a default of 50. The returned
// nextToken is empty when the underlying scan is exhausted. Private folders the
// caller can't see are filtered out of the page, but the cursor advances past
// every scanned row (filtered or not) so pagination never skips or loops.
func (s *DocumentService) ListFolders(ctx context.Context, workspaceID uuid.UUID, parentID *uuid.UUID, pageToken string, limit int) ([]model.Folder, string, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, "", err
	}
	cursorName, cursorID, err := decodeFolderToken(pageToken)
	if err != nil {
		return nil, "", vdmserr.Validation("page_token", "malformed cursor")
	}
	effLimit := limit
	if effLimit <= 0 {
		effLimit = repository.FolderPageDefaultLimit
	}
	if effLimit > repository.FolderPageMaxLimit {
		effLimit = repository.FolderPageMaxLimit
	}
	// Effective workspace access: full workspace permission (member /
	// admin) OR at least one folder grant in the workspace (direct
	// user grant or via a group). Grantee-only callers get a
	// read-only scoped view — the post-filter below drops shared
	// folders so the grantee sees ONLY their entitled folders, and their
	// top level is what they hold, at any depth (see below).
	isMember := true
	if err := s.requirePermission(ctx, userID, "view", "workspace", workspaceID, nil); err != nil {
		if !errors.Is(err, vdmserr.ErrForbidden) {
			return nil, "", err
		}
		ok, gerr := s.callerHasGrantInWorkspace(ctx, tenantID, workspaceID, userID)
		if gerr != nil {
			return nil, "", gerr
		}
		if !ok {
			return nil, "", err
		}
		isMember = false
	}
	var (
		out       []model.Folder
		nextToken string
	)
	isAdmin := s.callerIsTenantAdmin(ctx)
	// The folders that hold a granted one are not a grantee's to list, so walking
	// down from the parentless folders would never reach it.
	listGranted := !isMember && !isAdmin && parentID == nil
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		var (
			raw  []model.Folder
			lerr error
		)
		if listGranted {
			raw, lerr = s.repos.Folders.ListGranted(ctx, tx, tenantID, workspaceID, userID, auth.GetUserGroups(ctx), cursorName, cursorID, effLimit)
		} else {
			raw, lerr = s.repos.Folders.ListByParent(ctx, tx, tenantID, workspaceID, parentID, cursorName, cursorID, effLimit)
		}
		if lerr != nil {
			return lerr
		}
		// A full page implies there may be more. The cursor advances past the
		// last SCANNED row (before access-filtering) so paging never skips an
		// entitled folder that happened to sit behind filtered-out siblings.
		if len(raw) == effLimit {
			last := raw[len(raw)-1]
			nextToken = encodeFolderToken(last.Name, last.ID)
		}
		if listGranted {
			out = raw
			return nil
		}
		// Filter private folders the caller can't access. Shared
		// folders pass through for full members; grantee-only callers
		// see no shared folders at all (their entry was the grant,
		// not workspace membership).
		//
		// Private folders go through a single batch access check
		// instead of N round-trips. Group grants are honored (the
		// previous per-row loop passed nil for userGroups, which
		// silently hid group-only entitlements).
		var privateIDs []uuid.UUID
		for i := range raw {
			if raw[i].Visibility != model.FolderShared {
				privateIDs = append(privateIDs, raw[i].ID)
			}
		}
		var accessible map[uuid.UUID]bool
		if len(privateIDs) > 0 && !isAdmin {
			groups := auth.GetUserGroups(ctx)
			a, cerr := s.repos.Folders.FilterAccessibleFolderIDs(ctx, tx, tenantID, privateIDs, userID, groups)
			if cerr != nil {
				return cerr
			}
			accessible = a
		}
		filtered := raw[:0]
		for i := range raw {
			if raw[i].Visibility == model.FolderShared {
				if isAdmin || isMember {
					filtered = append(filtered, raw[i])
				}
				continue
			}
			if isAdmin || accessible[raw[i].ID] {
				filtered = append(filtered, raw[i])
			}
		}
		out = filtered
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	return out, nextToken, nil
}

// ListSharedWithMe returns folders the caller has been granted access
// to (directly or via a group), cross-workspace, scoped to the
// tenant. Owner exclusion is enforced at the repo layer so this is
// purely a discovery surface, never a re-list of "private folders I
// can see anyway".
func (s *DocumentService) ListSharedWithMe(ctx context.Context) ([]model.SharedFolder, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	groups := auth.GetUserGroups(ctx)
	groupIDs := make([]uuid.UUID, 0, len(groups))
	groupIDs = append(groupIDs, groups...)
	var out []model.SharedFolder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		var lerr error
		out, lerr = s.repos.Folders.ListSharedWithUser(ctx, tx, tenantID, userID, groupIDs)
		return lerr
	})
	return out, err
}

// callerHasDirectGrantOnFolder returns true ONLY when the caller is
// an admin, the folder's owner, or holds an explicit folder_grants
// row (direct user OR via a group). Crucially, it does NOT return
// true for shared folders by default — that's the workspace
// membership case, handled separately via requirePermission. Used by
// GetFolder + ListDocuments to give grantees a path through that
// bypasses the OPA workspace gate.
func (s *DocumentService) callerHasDirectGrantOnFolder(ctx context.Context, tenantID, folderID, userID uuid.UUID) (bool, error) {
	if s.callerIsTenantAdmin(ctx) {
		return true, nil
	}
	groups := auth.GetUserGroups(ctx)
	groupIDs := make([]uuid.UUID, 0, len(groups))
	groupIDs = append(groupIDs, groups...)
	if groupIDs == nil {
		groupIDs = []uuid.UUID{}
	}
	var found bool
	err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM folders
				 WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
				   AND owner_id = $3
			)
			OR EXISTS (
				SELECT 1 FROM folder_grants
				 WHERE tenant_id = $1 AND folder_id = $2
				   AND ((grantee_type = 'user'  AND grantee_id = $3)
				     OR (grantee_type = 'group' AND grantee_id = ANY($4::uuid[])))
			)`, tenantID, folderID, userID, groupIDs).Scan(&found)
	})
	return found, err
}

// callerHasGrantInWorkspace returns true when the caller holds at
// least one folder_grants row (direct or via group) for a folder in
// the given workspace. Used as the grantee-only entry path for the
// workspace shell + scoped folder listing.
func (s *DocumentService) callerHasGrantInWorkspace(ctx context.Context, tenantID, workspaceID, userID uuid.UUID) (bool, error) {
	groups := auth.GetUserGroups(ctx)
	groupIDs := make([]uuid.UUID, 0, len(groups))
	groupIDs = append(groupIDs, groups...)
	if groupIDs == nil {
		groupIDs = []uuid.UUID{}
	}
	var found bool
	err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM folder_grants fg
				  JOIN folders f
				    ON f.tenant_id = fg.tenant_id
				   AND f.id        = fg.folder_id
				 WHERE fg.tenant_id = $1
				   AND f.workspace_id = $2
				   AND f.deleted_at IS NULL
				   AND ((fg.grantee_type = 'user'  AND fg.grantee_id = $3)
				     OR (fg.grantee_type = 'group' AND fg.grantee_id = ANY($4::uuid[])))
			)`, tenantID, workspaceID, userID, groupIDs).Scan(&found)
	})
	return found, err
}

// callerIsTenantAdmin returns true when the request's auth role is
// owner or admin. Used to fast-path the visibility check (admins
// see every folder regardless of visibility).
func (s *DocumentService) callerIsTenantAdmin(ctx context.Context) bool {
	role := auth.GetUserRole(ctx)
	return role == "owner" || role == "admin"
}

// checkFolderAccess wraps CanAccessFolder so the caller doesn't
// have to open a tx. Returns ErrNotFound (not ErrForbidden) on
// denial so a private folder's existence isn't leaked.
func (s *DocumentService) checkFolderAccess(ctx context.Context, tenantID, folderID, userID uuid.UUID) error {
	isAdmin := s.callerIsTenantAdmin(ctx)
	if isAdmin {
		return nil
	}
	var ok bool
	if err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		var cerr error
		ok, cerr = s.repos.Folders.CanAccessFolder(ctx, tx, tenantID, folderID, userID, nil, false)
		return cerr
	}); err != nil {
		return err
	}
	if !ok {
		return vdmserr.ErrNotFound
	}
	return nil
}

// UpdateFolder handles rename and/or re-parent. Rename keeps the same id
// label in the ltree path; re-parent rewrites path for the folder and every
// descendant.
func (s *DocumentService) UpdateFolder(ctx context.Context, in *UpdateFolderInput) (*model.Folder, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if in.Name != nil {
		if err := validateFolderName(*in.Name); err != nil {
			return nil, err
		}
	}

	var updated *model.Folder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.FolderID)
		if err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "edit", "folder", cur.ID, map[string]any{
			"workspace_id": cur.WorkspaceID.String(),
		}); err != nil {
			return err
		}

		if in.Name != nil && *in.Name != cur.Name {
			if err := s.repos.Folders.UpdateName(ctx, tx, tenantID, cur.ID, *in.Name); err != nil {
				if errors.Is(err, vdmserr.ErrAlreadyExists) {
					return folderNameTaken(*in.Name)
				}
				return err
			}
			cur.Name = *in.Name
		}

		if in.NewParentFolderID != nil && (cur.ParentFolderID == nil || *cur.ParentFolderID != *in.NewParentFolderID) {
			parent, err := s.repos.Folders.GetByID(ctx, tx, tenantID, *in.NewParentFolderID)
			if err != nil {
				return err
			}
			if parent.WorkspaceID != cur.WorkspaceID {
				return vdmserr.Validation("new_parent_folder_id", "target is in a different workspace")
			}
			if strings.HasPrefix(parent.Path, cur.Path+".") || parent.Path == cur.Path {
				return vdmserr.Conflict("cannot move a folder into itself or its own descendants")
			}
			if parent.Depth+1 >= maxFolderDepth {
				return vdmserr.Validation("new_parent_folder_id", "max folder nesting depth exceeded")
			}
			if err := s.repos.Folders.Move(ctx, tx, tenantID, cur.ID, cur.Path, parent.Path, parent.Depth+1); err != nil {
				if errors.Is(err, vdmserr.ErrAlreadyExists) {
					return folderNameTaken(cur.Name)
				}
				return err
			}
			evt, err := model.NewOutboxEvent(tenantID, "dms.folder.moved.v1", "folder", cur.ID,
				model.FolderMovedPayload{
					FolderID: cur.ID.String(),
					OldPath:  cur.Path,
					NewPath:  parent.Path + "." + lastLabel(cur.Path),
					MovedBy:  userID.String(),
				})
			if err != nil {
				return err
			}
			if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
				return err
			}
		}

		updated, err = s.repos.Folders.GetByID(ctx, tx, tenantID, cur.ID)
		return err
	})
	return updated, err
}

// DeleteFolder soft-deletes a folder AND every descendant folder +
// document under it, atomically, as a single restorable cohort.
// Requires "admin" on the folder.
//
// FIX-5 (audit Section 11). The previous implementation refused
// non-empty folders outright, which left users with no way to
// soft-delete a populated folder. SharePoint/Drive/Box/M-Files all
// cascade. RestoreFolder undoes this by cohort id.
func (s *DocumentService) DeleteFolder(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "admin", "folder", cur.ID, map[string]any{
			"workspace_id": cur.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		// M-3: the cascade must not sweep a held, record-declared or
		// WORM-locked document into the trash (where a member cannot
		// restore it and the purge paths take over). Refuse the whole
		// delete and say which documents are in the way.
		protected, total, err := repository.ProtectedDocumentsInSubtree(ctx, tx, tenantID, id, folderDeleteProtectedListed)
		if err != nil {
			return err
		}
		if total > 0 {
			return vdmserr.Conflict(protectedDocumentsMessage(protected, total))
		}
		result, err := s.repos.Folders.SoftDeleteSubtree(ctx, tx, tenantID, id, userID)
		if err != nil {
			return err
		}
		// FIX-5 follow-up: ship the full affected id lists in the
		// outbox payload so the search consumer can DeleteByQuery
		// the right documents without re-walking the tree.
		folderIDs := make([]string, 0, len(result.FolderIDs))
		for _, f := range result.FolderIDs {
			folderIDs = append(folderIDs, f.String())
		}
		documentIDs := make([]string, 0, len(result.DocumentIDs))
		for _, d := range result.DocumentIDs {
			documentIDs = append(documentIDs, d.String())
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.deleted.v1", "folder", id, map[string]any{
			"folder_id":    id.String(),
			"workspace_id": cur.WorkspaceID.String(),
			"cohort_id":    result.CohortID.String(),
			"deleted_by":   userID.String(),
			"folder_ids":   folderIDs,
			"document_ids": documentIDs,
		})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
}

// folderDeleteProtectedListed caps how many protected documents a refused
// folder delete names in its 409 message.
const folderDeleteProtectedListed = 10

// protectedDocumentsMessage renders a refused folder delete's 409 message:
// `folder contains 2 protected document(s): "Q3 contract" (legal hold),
// "Ledger" (WORM retention)`, with an "and N more" tail past the cap.
func protectedDocumentsMessage(listed []repository.ProtectedDocument, total int) string {
	parts := make([]string, 0, len(listed))
	for _, p := range listed {
		parts = append(parts, fmt.Sprintf("%q (%s)", p.Title, p.Reason))
	}
	msg := fmt.Sprintf("folder contains %d protected document(s) that cannot be deleted: %s",
		total, strings.Join(parts, ", "))
	if more := total - len(listed); more > 0 {
		msg += fmt.Sprintf(", and %d more", more)
	}
	return msg
}

// EmptyFolderCleanupResult summarizes a cleanup run / dry-run.
type EmptyFolderCleanupResult struct {
	// Folders is the set that was (or, for a dry-run, would be) deleted.
	Folders []model.Folder
	// Deleted is the count actually soft-deleted (0 for a dry-run).
	Deleted int
	// MoreRemaining is true when the run hit its max cap and another run
	// may find more (e.g. deeper nesting beyond the cap).
	MoreRemaining bool
}

// emptyFolderCleanupMaxBatch bounds a single repo scan; emptyFolderCleanupHardCap
// bounds a whole execute call so an admin can't accidentally soft-delete an
// unbounded number of folders in one request.
const (
	emptyFolderCleanupMaxBatch = 500
	emptyFolderCleanupHardCap  = 20000
)

// ListEmptyFolders returns live leaf folders with no documents and no
// child folders — a dry-run preview for the cleanup tool. A workspace's
// parentless Root (and any other top-level folder) is never listed, nor
// swept by CleanupEmptyFolders: it is the upload target. Owner/admin
// only (handler enforces role; this re-checks for defense in depth).
// workspaceID == uuid.Nil scans the whole tenant; olderThanDays <= 0
// disables the age filter.
func (s *DocumentService) ListEmptyFolders(ctx context.Context, workspaceID uuid.UUID, olderThanDays, limit int) ([]model.Folder, error) {
	tenantID, _, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !s.callerIsTenantAdmin(ctx) {
		return nil, vdmserr.Forbidden("empty-folder cleanup is owner/admin only")
	}
	if limit <= 0 || limit > emptyFolderCleanupMaxBatch {
		limit = emptyFolderCleanupMaxBatch
	}
	var olderThan time.Time
	if olderThanDays > 0 {
		olderThan = time.Now().UTC().AddDate(0, 0, -olderThanDays)
	}
	var out []model.Folder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		out, err = s.repos.Folders.ListEmptyFolders(ctx, tx, tenantID, workspaceID, olderThan, limit)
		return err
	})
	return out, err
}

// CleanupEmptyFolders soft-deletes empty leaf folders, looping within a
// single transaction so that removing leaves collapses now-empty parents
// on the next pass (nested empties fully drain). Each deletion emits a
// dms.folder.deleted.v1 event so the action is audited and the folders
// land in Trash (recoverable). Owner/admin only.
//
// max bounds the total deleted in one call (defaulted + hard-capped).
func (s *DocumentService) CleanupEmptyFolders(ctx context.Context, workspaceID uuid.UUID, olderThanDays, max int) (*EmptyFolderCleanupResult, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if !s.callerIsTenantAdmin(ctx) {
		return nil, vdmserr.Forbidden("empty-folder cleanup is owner/admin only")
	}
	if max <= 0 {
		max = emptyFolderCleanupMaxBatch
	}
	if max > emptyFolderCleanupHardCap {
		max = emptyFolderCleanupHardCap
	}
	var olderThan time.Time
	if olderThanDays > 0 {
		olderThan = time.Now().UTC().AddDate(0, 0, -olderThanDays)
	}
	res := &EmptyFolderCleanupResult{}
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		for res.Deleted < max {
			batch := max - res.Deleted
			if batch > emptyFolderCleanupMaxBatch {
				batch = emptyFolderCleanupMaxBatch
			}
			// Re-query each pass: prior passes' soft-deletes are visible
			// inside this tx, so a parent whose children we just removed
			// now qualifies as an empty leaf.
			empties, lerr := s.repos.Folders.ListEmptyFolders(ctx, tx, tenantID, workspaceID, olderThan, batch)
			if lerr != nil {
				return lerr
			}
			if len(empties) == 0 {
				break
			}
			for i := range empties {
				f := &empties[i]
				del, derr := s.repos.Folders.SoftDeleteSubtree(ctx, tx, tenantID, f.ID, userID)
				if derr != nil {
					return derr
				}
				evt, eerr := model.NewOutboxEvent(tenantID, "dms.folder.deleted.v1", "folder", f.ID, map[string]any{
					"folder_id":    f.ID.String(),
					"workspace_id": f.WorkspaceID.String(),
					"cohort_id":    del.CohortID.String(),
					"deleted_by":   userID.String(),
					"reason":       "empty_folder_cleanup",
					"folder_ids":   []string{f.ID.String()},
					"document_ids": []string{},
				})
				if eerr != nil {
					return eerr
				}
				if ierr := s.repos.Outbox.Insert(ctx, tx, evt); ierr != nil {
					return ierr
				}
				res.Folders = append(res.Folders, *f)
				res.Deleted++
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	res.MoreRemaining = res.Deleted >= max
	return res, nil
}

// TrashedFolder is the per-row shape the Trash UI renders for
// soft-deleted folders. Carries the cohort id + per-cohort doc count
// so the admin can see "delete a folder, get N docs back with it"
// before clicking Restore.
//
// FIX-5 FE follow-up — the audit's FIX-5 added cascade-delete +
// POST /folders/{id}/restore but no listing endpoint. Without this
// the admin would need the folder id from log spelunking to call
// restore. This is the missing piece.
type TrashedFolder struct {
	model.Folder
	DeletedBy       *uuid.UUID
	DeletedCohortID *uuid.UUID
	CohortDocs      int64
	WorkspaceName   string
	// WorkspaceDeleted: the folder's workspace is deleted too.
	WorkspaceDeleted bool
}

// Restorable reports whether the folder can be brought back from Trash. Restore
// works by cohort, so a legacy soft-delete with none is display-only; and it
// puts the folder back in its workspace, which nobody can open once deleted.
func (f *TrashedFolder) Restorable() bool {
	return f.DeletedCohortID != nil && !f.WorkspaceDeleted
}

// ListTrashFolders returns soft-deleted folders for the tenant. Admin/
// owner only (handler layer enforces, same as ListTrash). Returns
// only cohort-root folders — descendants share the cohort id and
// come back automatically when the root is restored, so listing them
// individually is noise the UI doesn't want. "Root of the cohort" is
// determined by depth: the shallowest folder per cohort id.
//
// Folders soft-deleted before FIX-5 landed (no cohort id) are
// included with a NULL cohort_id so the admin can see them; they
// can't be restored via POST /restore (it requires a cohort), but
// can still be hard-purged via the existing delete-permanently
// flow on documents — folder rows linger until cascade-fk purges
// them with the parent workspace.
//
// A folder of a deleted workspace with no cohort is left out: it is not a
// folder anybody trashed but the workspace's own Root, which DeleteWorkspace
// soft-deletes in its transaction. Workspaces have no restore, so the row could
// only ever be a dead entry named "Root", and it holds nothing (DeleteWorkspace
// refuses a workspace with documents). It stays in the table like the workspace
// row it belongs to. A cohort in a deleted workspace is someone's trashed folder
// and stays listed: it can be purged, not restored (see Restorable).
func (s *DocumentService) ListTrashFolders(ctx context.Context) ([]TrashedFolder, error) {
	tenantID, _, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	var out []TrashedFolder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `
			WITH cohort_roots AS (
				SELECT DISTINCT ON (COALESCE(deleted_cohort_id::text, id::text))
				       id, tenant_id, workspace_id, parent_folder_id, path::text,
				       name, depth, created_by, created_at, updated_at, deleted_at,
				       visibility, owner_id, deleted_cohort_id, deleted_by
				  FROM folders
				 WHERE tenant_id = $1 AND deleted_at IS NOT NULL
				 ORDER BY COALESCE(deleted_cohort_id::text, id::text), depth ASC
			)
			SELECT cr.id, cr.tenant_id, cr.workspace_id, cr.parent_folder_id,
			       cr.path, cr.name, cr.depth, cr.created_by, cr.created_at,
			       cr.updated_at, cr.deleted_at, cr.visibility, cr.owner_id,
			       cr.deleted_by, cr.deleted_cohort_id,
			       COALESCE(w.name, '<deleted workspace>') AS workspace_name,
			       w.deleted_at IS NOT NULL AS workspace_deleted,
			       (SELECT count(*) FROM documents d
			          WHERE d.tenant_id = cr.tenant_id
			            AND d.deleted_cohort_id = cr.deleted_cohort_id) AS cohort_docs
			  FROM cohort_roots cr
			  LEFT JOIN workspaces w
			    ON w.tenant_id = cr.tenant_id AND w.id = cr.workspace_id
			 WHERE cr.deleted_cohort_id IS NOT NULL OR w.deleted_at IS NULL
			 ORDER BY cr.deleted_at DESC NULLS LAST
		`, tenantID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var f TrashedFolder
			var parent, owner *uuid.UUID
			var visibility string
			var deletedAt *time.Time
			if err := rows.Scan(
				&f.ID, &f.TenantID, &f.WorkspaceID, &parent, &f.Path,
				&f.Name, &f.Depth, &f.CreatedBy, &f.CreatedAt, &f.UpdatedAt,
				&deletedAt, &visibility, &owner, &f.DeletedBy,
				&f.DeletedCohortID,
				&f.WorkspaceName, &f.WorkspaceDeleted, &f.CohortDocs,
			); err != nil {
				return err
			}
			f.ParentFolderID = parent
			f.DeletedAt = deletedAt
			f.Visibility = model.FolderVisibility(visibility)
			f.OwnerID = owner
			out = append(out, f)
		}
		return rows.Err()
	})
	return out, err
}

// RestoreFolder undoes a cascade soft-delete by cohort id: every
// folder + document deleted in the SAME DeleteFolder call comes back
// together. Folders soft-deleted before FIX-5 landed have no cohort
// and return ErrValidation — they're unrecoverable from the UI
// (matches today's reality where there was no restore at all).
//
// Auth: requires "admin" on the folder being restored, same as
// DeleteFolder.
func (s *DocumentService) RestoreFolder(ctx context.Context, id uuid.UUID) error {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		if err := s.requirePermission(ctx, userID, "admin", "folder", cur.ID, map[string]any{
			"workspace_id": cur.WorkspaceID.String(),
		}); err != nil {
			return err
		}
		// Restore puts the folder back in its workspace, which nobody can open
		// once deleted. Trash hides the action there (TrashedFolder.Restorable).
		if _, wsErr := s.repos.Workspaces.GetByID(ctx, tx, tenantID, cur.WorkspaceID); errors.Is(wsErr, vdmserr.ErrNotFound) {
			return vdmserr.Conflict("this folder's workspace has been deleted, so the folder cannot be restored")
		} else if wsErr != nil {
			return wsErr
		}
		docIDs, err := s.repos.Folders.RestoreSubtree(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		// Cascade delete removed every cohort document from the search
		// index; re-emit each one's full projection (QA SD-02).
		for i := range docIDs {
			if _, _, err := s.reindexBatch(ctx, tx, tenantID, &docIDs[i], uuid.UUID{}); err != nil {
				return fmt.Errorf("queue restore reindex: %w", err)
			}
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.restored.v1", "folder", id, map[string]any{
			"folder_id":    id.String(),
			"workspace_id": cur.WorkspaceID.String(),
			"restored_by":  userID.String(),
		})
		if err != nil {
			return err
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
}

// FolderPurgeResult summarizes what a permanent folder delete removed.
type FolderPurgeResult struct {
	FoldersDeleted   int
	DocumentsDeleted int
	// BlobsReleased counts blobs the purge left unreferenced and queued
	// for deletion (removed right after commit, or later by the storage
	// blob reaper) — not a count of objects already deleted.
	BlobsReleased int
}

// PurgeFolder permanently deletes a trashed folder: every folder +
// document soft-deleted in the same cascade (cohort), their version rows,
// their blob references, and — after commit, or later via the storage blob
// reaper — the bytes of blobs that nothing references any more (DEC-8; a
// blob shared with a document outside the cohort survives). Legacy pre-cascade soft-deletes (no cohort
// id) purge their soft-deleted subtree by path — the only way to remove
// those otherwise-immortal rows.
//
// Everything runs in one tenant transaction with the cohort's documents
// row-locked. Fail-closed: if ANY cohort document is under an active legal
// hold or an unelapsed retention window, nothing is deleted (409). Same
// guards as PurgeDocument, cohort-wide. Requires admin/owner — gated at
// the handler layer, same as the document purge.
func (s *DocumentService) PurgeFolder(ctx context.Context, id uuid.UUID) (*FolderPurgeResult, error) {
	if s.s3 == nil {
		return nil, fmt.Errorf("purge unavailable: s3 client not configured")
	}
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	res := &FolderPurgeResult{}
	var (
		released []repository.BlobObject
		sealed   []uuid.UUID
	)
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		targets, tErr := s.repos.Folders.PurgeTargets(ctx, tx, tenantID, id)
		if tErr != nil {
			return tErr
		}
		if targets.LiveDocRefs > 0 {
			return vdmserr.Conflict(fmt.Sprintf(
				"%d live document(s) still reference this folder tree (restored after the folder was deleted?); move or delete them first", targets.LiveDocRefs))
		}
		// Lock the cohort's documents; one restored concurrently drops
		// out here (and, if it still points into the tree, the folder
		// delete below refuses with a conflict).
		docIDs, lErr := repository.LockTrashedDocuments(ctx, tx, tenantID, targets.DocumentIDs)
		if lErr != nil {
			return lErr
		}
		blocked := 0
		for _, docID := range docIDs {
			if gErr := s.purgeGuard(ctx, tx, tenantID, docID); gErr != nil {
				var typed *vdmserr.Error
				if errors.As(gErr, &typed) {
					blocked++
					continue
				}
				return gErr
			}
		}
		if blocked > 0 {
			return vdmserr.Conflict(fmt.Sprintf(
				"%d document(s) in this folder are blocked from permanent deletion by legal hold or active retention", blocked))
		}
		for _, docID := range docIDs {
			objs, containers, pErr := s.purgeDocumentRowsTx(ctx, tx, tenantID, docID, userID)
			if pErr != nil {
				return pErr
			}
			released = append(released, objs...)
			sealed = append(sealed, containers...)
			res.DocumentsDeleted++
		}
		if dErr := s.repos.Folders.HardDeleteFolders(ctx, tx, tenantID, targets.FolderIDs); dErr != nil {
			var typed *vdmserr.Error
			if errors.As(dErr, &typed) && typed.Kind == vdmserr.KindConflict {
				return vdmserr.Conflict("folder is still referenced (live documents, routing rules, or retention scopes); remove those references first")
			}
			return dErr
		}
		res.FoldersDeleted = len(targets.FolderIDs)
		res.BlobsReleased = len(released)
		payload := map[string]any{
			"folder_id":      id.String(),
			"workspace_id":   targets.WorkspaceID.String(),
			"purged_by":      userID.String(),
			"folder_count":   res.FoldersDeleted,
			"document_count": res.DocumentsDeleted,
			"blobs_released": res.BlobsReleased,
		}
		if targets.CohortID != nil {
			payload["cohort_id"] = targets.CohortID.String()
		}
		evt, evtErr := model.NewOutboxEvent(tenantID, "dms.folder.purged.v1", "folder", id, payload)
		if evtErr != nil {
			return evtErr
		}
		return s.repos.Outbox.Insert(ctx, tx, evt)
	})
	if err != nil {
		return nil, err
	}
	s.deleteReleasedObjects(ctx, tenantID, released)
	s.deleteSealedObjects(ctx, tenantID, sealed)
	return res, nil
}

// SetFolderVisibility flips a folder between shared and private.
// Promoting shared → private sets owner = caller (the caller becomes
// the access owner). Demoting private → shared clears owner_id so
// the column doesn't leak a stale value.
//
// Authorization:
//   - owner of the folder can flip it
//   - tenant admin/owner can flip any folder
//   - everyone else gets ErrForbidden (NOT ErrNotFound — the caller
//     reached this endpoint via the folder id, so existence is
//     already known; we just refuse the action).
func (s *DocumentService) SetFolderVisibility(ctx context.Context, in *SetFolderVisibilityInput) (*model.Folder, error) {
	if in == nil || in.FolderID == uuid.Nil {
		return nil, errInvalidInput("folder_id", "required")
	}
	if in.Visibility != model.FolderShared && in.Visibility != model.FolderPrivate {
		return nil, errInvalidInput("visibility", "must be 'shared' or 'private'")
	}
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	var out *model.Folder
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.FolderID)
		if err != nil {
			return err
		}
		if !s.canManageFolder(ctx, cur, userID) {
			return vdmserr.ErrForbidden
		}
		// No-op shortcut.
		if cur.Visibility == in.Visibility {
			out = cur
			return nil
		}
		var owner *uuid.UUID
		if in.Visibility == model.FolderPrivate {
			u := userID
			owner = &u
		}
		if err := s.repos.Folders.UpdateVisibility(ctx, tx, tenantID, in.FolderID, in.Visibility, owner); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.visibility_changed.v1", "folder", in.FolderID,
			map[string]any{
				"folder_id":      in.FolderID.String(),
				"old_visibility": string(cur.Visibility),
				"new_visibility": string(in.Visibility),
				"changed_by":     userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		// FIX-4: visibility flips (shared↔private) change who can see
		// the folder's documents — emit permission.changed so search
		// rewrites readable_by on every doc in the folder.
		if err := s.publishFolderACLChange(ctx, tx, tenantID, in.FolderID, cur.WorkspaceID); err != nil {
			return err
		}
		out, err = s.repos.Folders.GetByID(ctx, tx, tenantID, in.FolderID)
		return err
	})
	return out, err
}

// ListFolderGrants returns every grant on a folder. Visible to the
// owner + admins (anyone else gets ErrForbidden — the grant list is
// effectively access metadata).
func (s *DocumentService) ListFolderGrants(ctx context.Context, folderID uuid.UUID) ([]model.FolderGrant, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	var out []model.FolderGrant
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, folderID)
		if err != nil {
			return err
		}
		if !s.canManageFolder(ctx, cur, userID) {
			return vdmserr.ErrForbidden
		}
		out, err = s.repos.Folders.ListGrants(ctx, tx, tenantID, folderID)
		return err
	})
	return out, err
}

// AddFolderGrant grants a user or group access to a private folder.
// Granting to a shared folder is allowed but redundant — the grant
// is recorded and would only take effect if the folder is later
// flipped to private. Same auth as SetFolderVisibility.
func (s *DocumentService) AddFolderGrant(ctx context.Context, in *AddFolderGrantInput) (*model.FolderGrant, error) {
	if in == nil || in.FolderID == uuid.Nil {
		return nil, errInvalidInput("folder_id", "required")
	}
	if in.GranteeID == uuid.Nil {
		return nil, errInvalidInput("grantee_id", "required")
	}
	if in.GranteeType != "user" && in.GranteeType != "group" {
		return nil, errInvalidInput("grantee_type", "must be 'user' or 'group'")
	}
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	id, _ := newExternalID()
	now := time.Now().UTC()
	grant := &model.FolderGrant{
		TenantID:    tenantID,
		ID:          id,
		FolderID:    in.FolderID,
		GranteeType: in.GranteeType,
		GranteeID:   in.GranteeID,
		GrantedBy:   &userID,
		CreatedAt:   now,
	}
	err = s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, in.FolderID)
		if err != nil {
			return err
		}
		if !s.canManageFolder(ctx, cur, userID) {
			return vdmserr.ErrForbidden
		}
		if err := s.repos.Folders.AddGrant(ctx, tx, grant); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.grant_added.v1", "folder", in.FolderID,
			map[string]any{
				"folder_id":    in.FolderID.String(),
				"grantee_type": in.GranteeType,
				"grantee_id":   in.GranteeID.String(),
				"granted_by":   userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		// FIX-4: emit permission.changed so search reindexes readable_by.
		return s.publishFolderACLChange(ctx, tx, tenantID, in.FolderID, cur.WorkspaceID)
	})
	if err != nil {
		return nil, err
	}
	return grant, nil
}

// RemoveFolderGrant revokes access. Identifies the grant by
// (folder, grantee_type, grantee_id) so the caller doesn't need the
// row id. Same auth as SetFolderVisibility.
func (s *DocumentService) RemoveFolderGrant(ctx context.Context, folderID uuid.UUID, granteeType string, granteeID uuid.UUID) error {
	if folderID == uuid.Nil {
		return errInvalidInput("folder_id", "required")
	}
	if granteeID == uuid.Nil {
		return errInvalidInput("grantee_id", "required")
	}
	if granteeType != "user" && granteeType != "group" {
		return errInvalidInput("grantee_type", "must be 'user' or 'group'")
	}
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return err
	}
	return s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		cur, err := s.repos.Folders.GetByID(ctx, tx, tenantID, folderID)
		if err != nil {
			return err
		}
		if !s.canManageFolder(ctx, cur, userID) {
			return vdmserr.ErrForbidden
		}
		if err := s.repos.Folders.RemoveGrant(ctx, tx, tenantID, folderID, granteeType, granteeID); err != nil {
			return err
		}
		evt, err := model.NewOutboxEvent(tenantID, "dms.folder.grant_removed.v1", "folder", folderID,
			map[string]any{
				"folder_id":    folderID.String(),
				"grantee_type": granteeType,
				"grantee_id":   granteeID.String(),
				"removed_by":   userID.String(),
			})
		if err != nil {
			return err
		}
		if err := s.repos.Outbox.Insert(ctx, tx, evt); err != nil {
			return err
		}
		// FIX-4: emit permission.changed so search reindexes readable_by.
		return s.publishFolderACLChange(ctx, tx, tenantID, folderID, cur.WorkspaceID)
	})
}

// computeFolderReaders returns the (combined readable_by, user IDs,
// group IDs) that can see the folder. Used by both
// publishFolderACLChange (folder ACL events) and CreateDocument /
// UpdateDocument payloads (so freshly-indexed docs land with the
// right ACL from the first event).
//
// readable_by is the union of:
//   - workspace_members on this folder's workspace (any role)
//   - direct user grants on the folder (folder_grants
//     grantee_type='user')
//
// Group grants are surfaced via the groups slice (the indexer
// supports both pre-split sets); user-level expansion of group
// membership stays at query time so adding a new member to a group
// doesn't require reindexing every doc the group can see.
//
// FIX-4 (2026-05-31). Audit C3.
func (s *DocumentService) computeFolderReaders(ctx context.Context, tx pgx.Tx, tenantID, folderID, workspaceID uuid.UUID) (readableBy, users, groups []string, err error) {
	userSet := map[string]struct{}{}
	groupSet := map[string]struct{}{}
	memberRows, err := tx.Query(ctx, `
		SELECT DISTINCT user_id::text FROM workspace_members
		 WHERE tenant_id = $1 AND workspace_id = $2
	`, tenantID, workspaceID)
	if err != nil {
		return nil, nil, nil, err
	}
	for memberRows.Next() {
		var u string
		if err := memberRows.Scan(&u); err == nil {
			userSet[u] = struct{}{}
		}
	}
	memberRows.Close()
	userGrantRows, err := tx.Query(ctx, `
		SELECT grantee_id::text FROM folder_grants
		 WHERE tenant_id = $1 AND folder_id = $2 AND grantee_type = 'user'
	`, tenantID, folderID)
	if err != nil {
		return nil, nil, nil, err
	}
	for userGrantRows.Next() {
		var u string
		if err := userGrantRows.Scan(&u); err == nil {
			userSet[u] = struct{}{}
		}
	}
	userGrantRows.Close()
	groupGrantRows, err := tx.Query(ctx, `
		SELECT grantee_id::text FROM folder_grants
		 WHERE tenant_id = $1 AND folder_id = $2 AND grantee_type = 'group'
	`, tenantID, folderID)
	if err != nil {
		return nil, nil, nil, err
	}
	for groupGrantRows.Next() {
		var g string
		if err := groupGrantRows.Scan(&g); err == nil {
			groupSet[g] = struct{}{}
		}
	}
	groupGrantRows.Close()

	users = make([]string, 0, len(userSet))
	for u := range userSet {
		users = append(users, u)
	}
	groups = make([]string, 0, len(groupSet))
	for g := range groupSet {
		groups = append(groups, g)
	}
	// Combined `readable_by` is the legacy mixed field still
	// consumed by the indexer's pre-split fallback path.
	readableBy = append(append([]string{}, users...), groups...)
	return readableBy, users, groups, nil
}

// publishFolderACLChange emits dms.permission.changed.v1 for the
// folder. Search subscribes to that subject and fans out via
// UpdateReadableByFolder so every doc in the folder gets readable_by
// rewritten — the doc service doesn't enumerate documents.
//
// FIX-4 (2026-05-31). The audit's C3 root cause was that no service
// published this subject. This is the publisher.
func (s *DocumentService) publishFolderACLChange(ctx context.Context, tx pgx.Tx, tenantID, folderID, workspaceID uuid.UUID) error {
	readableBy, users, groups, err := s.computeFolderReaders(ctx, tx, tenantID, folderID, workspaceID)
	if err != nil {
		return err
	}
	evt, err := model.NewOutboxEvent(tenantID, "dms.permission.changed.v1", "folder", folderID, map[string]any{
		"tenant_id":          tenantID.String(),
		"resource_type":      "folder",
		"resource_id":        folderID.String(),
		"workspace_id":       workspaceID.String(),
		"readable_by":        readableBy,
		"readable_by_users":  users,
		"readable_by_groups": groups,
	})
	if err != nil {
		return err
	}
	return s.repos.Outbox.Insert(ctx, tx, evt)
}

// canManageFolder returns true iff the caller may flip visibility,
// list grants, add a grant, or remove a grant on the named folder:
// owner of the folder OR tenant admin/owner.
func (s *DocumentService) canManageFolder(ctx context.Context, f *model.Folder, userID uuid.UUID) bool {
	if s.callerIsTenantAdmin(ctx) {
		return true
	}
	if f.OwnerID != nil && *f.OwnerID == userID {
		return true
	}
	// Shared folders without an owner: the creator is the de-facto
	// manager so they can flip to private + start granting.
	if f.OwnerID == nil && f.CreatedBy == userID {
		return true
	}
	return false
}

// ltreeLabel builds a valid ltree label from a human name + uuid. ltree
// allows only [A-Za-z0-9_]; we slug the name and append the first UUID
// segment to guarantee uniqueness even when names repeat.
func ltreeLabel(name string, id uuid.UUID) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == ' ' || r == '-' || r == '_':
			b.WriteRune('_')
		}
	}
	slug := b.String()
	if slug == "" {
		slug = "f"
	}
	if len(slug) > 40 {
		slug = slug[:40]
	}
	return slug + "_" + strings.ReplaceAll(id.String()[:8], "-", "")
}

func lastLabel(path string) string {
	i := strings.LastIndexByte(path, '.')
	if i < 0 {
		return path
	}
	return path[i+1:]
}

// encodeFolderToken packs a keyset position (name, id) into an opaque base64
// cursor for ListFolders. Folder names are validated to exclude control chars
// (folderNameRE), so a NUL byte is a safe field separator.
func encodeFolderToken(name string, id uuid.UUID) string {
	return base64.RawURLEncoding.EncodeToString([]byte(name + "\x00" + id.String()))
}

// decodeFolderToken reverses encodeFolderToken. Empty token → first page
// (zero cursor). A malformed token is an error so the caller can 400.
func decodeFolderToken(token string) (string, uuid.UUID, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return "", uuid.Nil, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return "", uuid.Nil, err
	}
	s := string(b)
	i := strings.IndexByte(s, 0)
	if i < 0 {
		return "", uuid.Nil, errors.New("malformed folder cursor")
	}
	id, err := uuid.Parse(s[i+1:])
	if err != nil {
		return "", uuid.Nil, err
	}
	return s[:i], id, nil
}
