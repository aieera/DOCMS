package model

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// OutboxEvent mirrors the `outbox` table. Services write these inside the
// same transaction as the business change; the outbox publisher ships them
// to NATS JetStream asynchronously.
type OutboxEvent struct {
	ID            uuid.UUID
	TenantID      uuid.UUID
	EventType     string // e.g. "dms.document.created.v1"
	AggregateType string // e.g. "document"
	AggregateID   uuid.UUID
	Subject       string // NATS subject, e.g. "dms.document.created"
	Payload       json.RawMessage
	CreatedAt     time.Time
}

// ---- Event payloads --------------------------------------------------------

type DocumentCreatedPayload struct {
	DocumentID  string   `json:"document_id"`
	WorkspaceID string   `json:"workspace_id"`
	FolderID    string   `json:"folder_id"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitempty"`
	Tags        []string `json:"tags,omitempty"`
	RegionPin   string   `json:"region_pin"`
	// LifecycleState — always "draft" at create time, but the search
	// index has no other source for it until the first state change, so
	// hits (and the lifecycle_state facet) came back blank.
	LifecycleState string `json:"lifecycle_state,omitempty"`
	CreatedBy      string `json:"created_by"`
	// CreatedByName is the uploader's display name, denormalised for the
	// search index (the search service has no users table). Without it
	// the `author` facet had nothing to bucket.
	CreatedByName string `json:"created_by_name,omitempty"`
	// CreatedAt / UpdatedAt — RFC3339. The search indexer had no source
	// for these, so every indexed document carried Go's zero time and
	// rendered as "0001-01-01T00:00:00Z"; sorting by date was inert
	// because the key was constant across the corpus.
	CreatedAt string `json:"created_at,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
	// FIX-4 (audit C3) — populated from publishFolderACLChange's
	// query so freshly-indexed documents land in OpenSearch with the
	// correct ACL from minute one. Without this, new docs match no
	// user's `readable_by` filter and are invisible to search until
	// the first folder-grant change retroactively rewrites them.
	ReadableBy       []string `json:"readable_by,omitempty"`
	ReadableByUsers  []string `json:"readable_by_users,omitempty"`
	ReadableByGroups []string `json:"readable_by_groups,omitempty"`
}

type DocumentUpdatedPayload struct {
	DocumentID    string   `json:"document_id"`
	ChangedFields []string `json:"changed_fields"`
	UpdatedBy     string   `json:"updated_by"`
	// Changed carries the NEW VALUES of the changed fields, keyed by
	// field name. The search indexer applies these as a PARTIAL
	// OpenSearch update. Before this field existed the event was
	// name-only, and the indexer's full-replace path rebuilt the index
	// doc from an empty projection — wiping readable_by + content on
	// every metadata edit. Additive/optional: consumers that ignore it
	// keep working, so the event stays at v1.
	Changed map[string]any `json:"changed,omitempty"`
	// FIX-4 — same projection on update. Folder moves (changed_fields
	// includes "folder_id") flip the doc into a new ACL scope; carry
	// readable_by so the indexer rewrites without a separate event.
	ReadableBy       []string `json:"readable_by,omitempty"`
	ReadableByUsers  []string `json:"readable_by_users,omitempty"`
	ReadableByGroups []string `json:"readable_by_groups,omitempty"`
}

type DocumentDeletedPayload struct {
	DocumentID string `json:"document_id"`
	DeletedBy  string `json:"deleted_by"`
	SoftDelete bool   `json:"soft_delete"`
}

// SearchReconcileRequestedPayload is dms.search.reconcile_requested.v1, the
// end of a whole-tenant search reindex; the tenant rides the envelope.
type SearchReconcileRequestedPayload struct {
	Reason string `json:"reason"`
}

type DocumentMovedPayload struct {
	DocumentID    string `json:"document_id"`
	FromFolderID  string `json:"from_folder_id"`
	ToFolderID    string `json:"to_folder_id"`
	FromWorkspace string `json:"from_workspace_id"`
	ToWorkspace   string `json:"to_workspace_id"`
	MovedBy       string `json:"moved_by"`
	// The target folder's readers: a move puts the document under its ACL, and
	// the search indexer has no other way to learn who that is now. Never
	// omitted: an empty list has to reach the index, or the document stays open
	// to the readers of the folder it left.
	ReadableBy       []string `json:"readable_by"`
	ReadableByUsers  []string `json:"readable_by_users"`
	ReadableByGroups []string `json:"readable_by_groups"`
}

type DocumentStateChangedPayload struct {
	DocumentID string `json:"document_id"`
	FromState  string `json:"from_state"`
	ToState    string `json:"to_state"`
	Action     string `json:"action"`
	Reason     string `json:"reason,omitempty"`
	ChangedBy  string `json:"changed_by"`
}

type VersionCreatedPayload struct {
	VersionID     string `json:"version_id"`
	DocumentID    string `json:"document_id"`
	VersionNumber int    `json:"version_number"`
	ContentBlobID string `json:"content_blob_id"`
	SizeBytes     int64  `json:"size_bytes"`
	MimeType      string `json:"mime_type"`
	CreatedBy     string `json:"created_by"`
}

// VersionUploadedPayload is the JSON projection of proto
// `vaultdms.v1.VersionUploadedV1`. See ADR 0021 for the rationale
// on emitting this from the document service's CreateVersion rather
// than from storage's CompleteUpload.
type VersionUploadedPayload struct {
	EventID          string `json:"event_id"`
	TenantID         string `json:"tenant_id"`
	DocumentID       string `json:"document_id"`
	VersionID        string `json:"version_id"`
	VersionNumber    int    `json:"version_number"`
	ContentBlobID    string `json:"content_blob_id"`
	StorageURI       string `json:"storage_uri"`
	MimeType         string `json:"mime_type"`
	SizeBytes        int64  `json:"size_bytes"`
	SHA256           string `json:"sha256"`
	UploadedByUserID string `json:"uploaded_by_user_id"`
	UploadedAt       string `json:"uploaded_at"` // RFC3339
}

type FolderCreatedPayload struct {
	FolderID    string `json:"folder_id"`
	WorkspaceID string `json:"workspace_id"`
	Path        string `json:"path"`
	Name        string `json:"name"`
	CreatedBy   string `json:"created_by"`
}

type FolderMovedPayload struct {
	FolderID string `json:"folder_id"`
	OldPath  string `json:"old_path"`
	NewPath  string `json:"new_path"`
	MovedBy  string `json:"moved_by"`
}

type ShareLinkCreatedPayload struct {
	LinkID     string `json:"link_id"`
	DocumentID string `json:"document_id"`
	CreatedBy  string `json:"created_by"`
	ExpiresAt  string `json:"expires_at,omitempty"`
}

type TagAppliedPayload struct {
	DocumentID string `json:"document_id"`
	Tag        string `json:"tag"`
	AppliedBy  string `json:"applied_by"`
}

// NewOutboxEvent marshals payload, attaches ids/timestamps, and returns a
// ready-to-insert OutboxEvent. Subject is derived from eventType by stripping
// the ".v1" suffix (e.g. "dms.document.created.v1" → "dms.document.created").
func NewOutboxEvent(
	tenantID uuid.UUID,
	eventType, aggregateType string,
	aggregateID uuid.UUID,
	payload any,
) (*OutboxEvent, error) {
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal outbox payload: %w", err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, fmt.Errorf("gen outbox id: %w", err)
	}
	return &OutboxEvent{
		ID:            id,
		TenantID:      tenantID,
		EventType:     eventType,
		AggregateType: aggregateType,
		AggregateID:   aggregateID,
		Subject:       subjectFromEventType(eventType),
		Payload:       data,
		CreatedAt:     time.Now().UTC(),
	}, nil
}

func subjectFromEventType(eventType string) string {
	// "dms.document.created.v1" → "dms.document.created"
	for i := len(eventType) - 1; i >= 0; i-- {
		if eventType[i] == '.' {
			if i+1 < len(eventType) && eventType[i+1] == 'v' {
				return eventType[:i]
			}
			break
		}
	}
	return eventType
}
