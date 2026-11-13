package service

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel/attribute"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/tracing"
	"github.com/aieera/sedoc/services/search/internal/jsconsumer"
	"github.com/aieera/sedoc/services/search/internal/model"
)

// indexerHandlerTimeout bounds how long a single index mutation can hold a
// NATS consumer slot. Matches AckWait (60s) with headroom for commit.
const indexerHandlerTimeout = 30 * time.Second

// handlerCtx builds the per-message context: a CONSUMER span linked to the
// producing request + 30s timeout + correlation-id propagation from the NATS
// header, so downstream logs and traces stay threaded.
//
// The outbox publisher stamps the producing request's W3C trace context onto
// the NATS message headers (traceparent/tracestate). Extracting it here makes
// this handler's span a child of the upload that produced the event — the one
// async hop NATS can't instrument on its own. Messages with no trace header
// (background sweeps) simply start a fresh root span. The returned CancelFunc
// ends the span as well as cancelling the timeout, so callers keep their
// existing `defer cancel()` and get span lifecycle for free.
//
// Wave 6 Prompt 6.4: the parent context is the service lifecycle ctx —
// cancelling it on SIGTERM cascades into every in-flight handler so
// shutdown drains cleanly without leaked goroutines.
func handlerCtx(parent context.Context, msg *nats.Msg) (context.Context, context.CancelFunc) {
	return handlerCtxWithin(parent, msg, indexerHandlerTimeout)
}

// handlerCtxWithin is handlerCtx with a timeout of the caller's choosing, for
// the one handler whose work grows with the tenant (reconcile).
func handlerCtxWithin(parent context.Context, msg *nats.Msg, timeout time.Duration) (context.Context, context.CancelFunc) {
	carrier := make(map[string]string, len(msg.Header))
	for k := range msg.Header {
		carrier[k] = msg.Header.Get(k)
	}
	spanCtx, span := tracing.ConsumerContext(parent, carrier, "search.index "+msg.Subject,
		attribute.String("messaging.system", "nats"),
		attribute.String("messaging.destination", msg.Subject),
	)
	ctx, cancel := context.WithTimeout(spanCtx, timeout)
	if corrID := msg.Header.Get("correlation-id"); corrID != "" {
		ctx = auth.SetCorrelationID(ctx, corrID)
	}
	return ctx, func() {
		cancel()
		span.End()
	}
}

// Indexer subscribes to NATS subjects and drives index mutations through
// the Service layer. Each handler acks on success, naks (redelivery) on
// transient errors, and terms malformed messages.
type Indexer struct {
	svc       *Service
	debouncer *PermissionDebouncer // ADR 0083 — coalesces permission events
	ocrText   OCRTextSource        // claim check for dms.version.ocr_completed.v1
	docState  DocumentStateSource  // the document as Postgres has it now
	liveDocs  LiveDocumentSource   // which indexed ids Postgres still has, for reconcile
	js        nats.JetStreamContext
	log       zerolog.Logger
	subs      []*nats.Subscription
	parent    context.Context
}

// OCRTextSource reads a version's OCR text from its Postgres home
// (ocr_results) in a tenant-scoped transaction. The search repository
// implements it; tests substitute a fake.
type OCRTextSource interface {
	OCRText(ctx context.Context, tenantID, versionID string) (string, error)
}

// DocumentStateSource reads a document's current row in a tenant-scoped
// transaction, nil when it has no live row. The search repository implements
// it; tests substitute a fake.
type DocumentStateSource interface {
	DocumentState(ctx context.Context, tenantID, documentID string) (*model.DocumentState, error)
}

// LiveDocumentSource answers, for the reconcile pass, which of a tenant's
// indexed ids still have a live row, and whether the tenant's rows are visible
// at all. The search repository implements it; tests substitute a fake.
type LiveDocumentSource interface {
	LiveDocumentIDs(ctx context.Context, tenantID string, ids []string) (map[string]bool, error)
	HasDocumentRows(ctx context.Context, tenantID string) (bool, error)
}

// NewIndexer creates the consumer. Call Start to begin receiving.
// debouncer may be nil — when nil, permission events propagate
// synchronously (the legacy path), which is convenient for tests
// that want deterministic timing.
func NewIndexer(svc *Service, debouncer *PermissionDebouncer, js nats.JetStreamContext, log zerolog.Logger) *Indexer {
	ix := &Indexer{svc: svc, debouncer: debouncer, js: js, log: log, parent: context.Background()}
	if svc != nil && svc.repo != nil {
		ix.ocrText = svc.repo
		ix.docState = svc.repo
		ix.liveDocs = svc.repo
	}
	return ix
}

// subscription is one subject the indexer consumes and its handler.
type subscription struct {
	subject string
	handler nats.MsgHandler
}

// subscriptions lists every subject the indexer consumes.
func (ix *Indexer) subscriptions() []subscription {
	return []subscription{
		{"dms.document.created.v1", ix.onDocCreated},
		// updated.v1 is a SPARSE diff ({changed_fields, changed values})
		// — routing it through the full-replace path wiped readable_by
		// + content on every metadata edit (the doc then matched no
		// user's ACL filter and vanished from search). Partial handler
		// only.
		{"dms.document.updated.v1", ix.onDocUpdated},
		// reindexed.v1 is the reconcile event: the document service
		// rebuilds the FULL payload from source of truth (Postgres:
		// documents + ocr_results + folder ACL) — full replace is the
		// point. Emitted by POST /internal/v1/search/reindex.
		{"dms.document.reindexed.v1", ix.onDocCreated},
		{"dms.document.deleted.v1", ix.onDocDeleted},
		// dms.document.copied.v1 has no entry: it names the copy by id, and
		// the document service follows it with reindexed.v1 for the new
		// document, in the same transaction.
		{"dms.document.moved.v1", ix.onDocMoved},
		// A document's lifecycle state changes on three paths and each
		// announces it on a subject of its own (see lifecycleChanged).
		{"dms.document.state_changed.v1", ix.onLifecycleChanged},
		{"dms.retention.archived.v1", ix.onLifecycleChanged},
		{"dms.record.disposed.v1", ix.onLifecycleChanged},
		{"dms.version.ocr_completed.v1", ix.onOCRCompleted},
		{"dms.permission.changed.v1", ix.onPermissionChanged},
		{"dms.version.classified.v1", ix.onClassified},
		{"dms.version.entities_detected.v1", ix.onEntitiesDetected},
		// FIX-5 follow-up: cascade folder deletes propagate to the
		// index via the document_ids list in the event payload so
		// the recipient doesn't need a tree-walk view.
		{"dms.folder.deleted.v1", ix.onFolderDeleted},
		// FIX-4 follow-up: new version → refresh mime_type / size /
		// version_count on the indexed doc. OCR content arrives
		// separately via dms.version.ocr_completed.v1.
		{"dms.version.uploaded.v1", ix.onVersionUploaded},
		// The end of a whole-tenant reindex pass: the pass rebuilt every live
		// document, and this removes what Postgres no longer has.
		{"dms.search.reconcile_requested.v1", ix.onReconcileRequested},
	}
}

// Start subscribes to all search-relevant subjects. Idempotent if called
// more than once. `parent` is the service lifecycle context — when it
// cancels, every in-flight handler's derived ctx cancels with it.
func (ix *Indexer) Start(parent context.Context) error {
	if parent != nil {
		ix.parent = parent
	}
	for _, s := range ix.subscriptions() {
		durable := "search-" + strings.ReplaceAll(s.subject, ".", "_")
		// M-10: deliver group = durable, so every replica binds and shares.
		sub, err := jsconsumer.QueueSubscribe(ix.js, s.subject, durable,
			jsconsumer.Options{MaxDeliver: 5, AckWait: 60 * time.Second}, s.handler)
		if err != nil {
			return err
		}
		ix.subs = append(ix.subs, sub)
		ix.log.Info().Str("subject", s.subject).Str("durable", durable).Msg("subscribed")
	}
	return nil
}

// Stop drains all subscriptions.
func (ix *Indexer) Stop() {
	for _, s := range ix.subs {
		_ = s.Drain()
	}
}

// ---- handlers -------------------------------------------------------------

// onDocCreated handles the two events whose payload is the FULL
// authoritative document projection: dms.document.created.v1 (built at
// create time, incl. the FIX-4 readable_by materialisation) and
// dms.document.reindexed.v1 (rebuilt from source of truth by the
// reconcile job). Both full-replace the index doc — which is only safe
// BECAUSE the payload is complete. Sparse updated.v1 events go through
// onDocUpdated instead.
//
// reindexed.v1 carries the OCR text as a reference (ADR 0124, DEF-18):
// `content_in_store: true` + the current `version_id`, and the text is read
// from ocr_results under the event's tenant. Shipping up to 1M characters in
// the event put large or non-Latin documents over the NATS max_payload, the
// outbox dead-lettered the row and the reindex silently skipped them.
// Events that still carry `content` are indexed as they are.
func (ix *Indexer) onDocCreated(msg *nats.Msg) {
	applyStoreReadOutcome(msg, ix.docCreated(msg))
}

func (ix *Indexer) docCreated(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	doc := &model.IndexDocument{
		TenantID:       strField(data, "tenant_id"),
		DocumentID:     strField(data, "document_id"),
		WorkspaceID:    strField(data, "workspace_id"),
		FolderID:       strField(data, "folder_id"),
		FolderPath:     strField(data, "folder_path"),
		Title:          strField(data, "title"),
		Description:    strField(data, "description"),
		Content:        strField(data, "content"),
		ContentSnippet: strField(data, "content_snippet"),
		DocumentClass:  strField(data, "document_class"),
		LifecycleState: strField(data, "lifecycle_state"),
		RegionPin:      strField(data, "region_pin"),
		MimeType:       strField(data, "mime_type"),
		CreatedBy:      strField(data, "created_by"),
		CreatedByName:  strField(data, "created_by_name"),
		HasThumbnail:   boolField(data, "has_thumbnail"),
		VersionCount:   intField(data, "version_count"),
	}
	if v, ok := data["size_bytes"].(float64); ok {
		doc.SizeBytes = int64(v)
	}
	// Temporal fields. Both events that land here (document.created.v1 and
	// document.reindexed.v1) now carry them; older in-flight events don't,
	// in which case the field stays nil and is omitted from the index doc
	// rather than written as the year-1 zero time (see model.IndexDocument).
	doc.CreatedAt = timeField(data, "created_at")
	doc.UpdatedAt = timeField(data, "updated_at")
	if tags, ok := data["tags"].([]any); ok {
		for _, t := range tags {
			if s, ok := t.(string); ok {
				doc.Tags = append(doc.Tags, s)
			}
		}
	}
	doc.ReadableBy = strSliceField(data, "readable_by")
	// ADR 0083 — when the publisher provides pre-split fields, take
	// them verbatim. When only the legacy mixed field is present
	// (older publishers, e.g. document service before its ADR 0083
	// follow-up), leave the new fields empty — the query bridge
	// clause still matches via `readable_by`.
	doc.ReadableByUsers = strSliceField(data, "readable_by_users")
	doc.ReadableByGroups = strSliceField(data, "readable_by_groups")
	doc.ShareTokens = strSliceField(data, "share_tokens")
	if doc.TenantID == "" || doc.DocumentID == "" {
		ix.log.Warn().Msg("doc event missing tenant_id or document_id")
		return ackTerm
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	// Only a document Postgres still has is written. created.v1 and
	// deleted.v1 have durables of their own, so the delete of a document
	// deleted straight after its creation can be handled first, find
	// nothing and be acked; indexing it afterwards would keep it for good.
	if live, outcome := ix.liveOrRemoved(ctx, doc.TenantID, doc.DocumentID); !live {
		return outcome
	}
	if _, inline := data["content"].(string); !inline && boolField(data, "content_in_store") {
		// A full replace from source of truth: an empty read means the
		// current version has no OCR text, so the content is empty.
		text, outcome, err := ix.ocrTextFromStore(ctx, "document projection", doc.TenantID, doc.DocumentID, strField(data, "version_id"))
		if err != nil {
			return outcome
		}
		doc.Content = text
		doc.ContentSnippet = contentSnippet(text)
	}
	if err := ix.svc.IndexDocument(ctx, doc); err != nil {
		ix.log.Error().Err(err).Str("document_id", doc.DocumentID).Msg("index failed")
		return ackNak
	}
	// A delete that committed after the read above may have had its event
	// handled before this write landed. Its commit is visible by now, so a
	// second read settles it; a delete committing later still has its event
	// to come, and that removes the document after this write.
	if _, outcome := ix.liveOrRemoved(ctx, doc.TenantID, doc.DocumentID); outcome != ackDone {
		return outcome
	}
	return ackDone
}

// liveOrRemoved reports whether the document has a live row in Postgres. When
// it has none (deleted, purged, or never this tenant's), its index doc is
// removed and the outcome is ackDone; a failed read or delete gives the
// outcome to finish the message with.
func (ix *Indexer) liveOrRemoved(ctx context.Context, tenantID, docID string) (bool, ackOutcome) {
	state, outcome, err := ix.documentState(ctx, tenantID, docID)
	if err != nil {
		return false, outcome
	}
	if state != nil {
		return true, ackDone
	}
	if err := ix.svc.DeleteDocument(ctx, tenantID, docID); err != nil {
		ix.log.Error().Err(err).Str("document_id", docID).Msg("removing a deleted document from the index failed")
		return false, ackNak
	}
	ix.log.Info().Str("document_id", docID).Msg("document has no live row; not indexed")
	return false, ackDone
}

// docUpdateWhitelist maps updated.v1 `changed` keys onto index fields
// the partial path is allowed to touch. Pipeline-owned fields — content
// / content_snippet (OCR), readable_by* (permission events), extracted_
// entities (NER) — are deliberately absent: an updated.v1 event can
// never drop them, whatever the payload claims.
var docUpdateWhitelist = map[string]struct{}{
	"title":           {},
	"description":     {},
	"tags":            {},
	"custom_metadata": {},
	"folder_id":       {},
	"folder_path":     {},
	"lifecycle_state": {},
	"document_class":  {},
}

// onDocUpdated applies a dms.document.updated.v1 diff as a PARTIAL
// OpenSearch update (_update doc-merge). Only whitelisted fields present
// in the payload's `changed` map are written; payload-level readable_by
// fields (the FIX-4 folder-move contract) propagate too. A legacy event
// that names changed_fields but ships no values updates nothing — the
// reconcile job (dms.document.reindexed.v1) repairs those, never a
// destructive guess here.
func (ix *Indexer) onDocUpdated(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		ix.log.Warn().Msg("doc.updated missing tenant_id or document_id")
		_ = msg.Term()
		return
	}

	fields := map[string]any{}
	if changed, ok := data["changed"].(map[string]any); ok {
		for k, v := range changed {
			if _, allowed := docUpdateWhitelist[k]; allowed {
				fields[k] = v
			}
		}
	}
	// Folder moves ride the ACL projection on the event itself
	// (DocumentUpdatedPayload.ReadableBy*, FIX-4).
	if rb := strSliceField(data, "readable_by"); rb != nil {
		fields["readable_by"] = rb
	}
	if rbu := strSliceField(data, "readable_by_users"); rbu != nil {
		fields["readable_by_users"] = rbu
	}
	if rbg := strSliceField(data, "readable_by_groups"); rbg != nil {
		fields["readable_by_groups"] = rbg
	}

	if len(fields) == 0 {
		// Legacy publisher (changed_fields without values) or a diff
		// touching only non-indexed fields. Nothing safe to write —
		// ack rather than guess. The doc keeps its current projection
		// until the next value-carrying event or a reconcile pass.
		ix.log.Debug().Str("document_id", docID).Msg("doc.updated carried no applicable values; skipping")
		_ = msg.Ack()
		return
	}

	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	if err := ix.svc.PartialUpdate(ctx, tenantID, docID, fields); err != nil {
		// Same backfill semantics as onVersionUploaded: the index doc
		// not existing yet is a skip, not a retry loop.
		if strings.Contains(err.Error(), "document_missing_exception") || strings.Contains(err.Error(), "404") {
			ix.log.Debug().Str("document_id", docID).Msg("doc.updated: index doc missing; skipping")
			_ = msg.Ack()
			return
		}
		ix.log.Error().Err(err).Str("document_id", docID).Msg("doc.updated partial update failed")
		_ = msg.Nak()
		return
	}
	_ = msg.Ack()
}

func (ix *Indexer) onDocMoved(msg *nats.Msg) {
	applyStoreReadOutcome(msg, ix.docMoved(msg))
}

// docMoved applies dms.document.moved.v1: the document's new folder, workspace
// and readers. The ACL has to move with it: search matches on readable_by*, and
// ACL events reach a document through the folder_id and workspace_id in the index.
//
// A partial update, not a full projection: that would drop what only the index
// holds, on every move. The readers are on the event, computed in the
// transaction of the move. An empty list is an answer and is written, or the
// document would stay open to the readers of the folder it left. An event with
// no such field predates them, and only the place can be repaired from it.
//
// Postgres says where the document is. If that is not this event's target the
// document has moved again, and a redelivered older event must not put back the
// older readers: the newer event carries the right ones.
func (ix *Indexer) docMoved(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	target := strField(data, "to_folder_id")
	if tenantID == "" || docID == "" || target == "" {
		ix.log.Warn().Msg("doc.moved missing tenant, document or target folder")
		return ackTerm
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	doc, outcome, err := ix.documentState(ctx, tenantID, docID)
	if err != nil {
		return outcome
	}
	if doc == nil || doc.FolderID != target {
		return ackDone
	}
	fields := map[string]any{"folder_id": doc.FolderID, "workspace_id": doc.WorkspaceID}
	for _, key := range []string{"readable_by", "readable_by_users", "readable_by_groups"} {
		if readers := strSliceField(data, key); readers != nil {
			fields[key] = readers
		}
	}
	return ix.updateIndexedDoc(ctx, tenantID, docID, fields)
}

func (ix *Indexer) onDocDeleted(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		_ = msg.Term()
		return
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	if err := ix.svc.DeleteDocument(ctx, tenantID, docID); err != nil {
		ix.log.Error().Err(err).Str("document_id", docID).Msg("delete from index failed")
		_ = msg.Nak()
		return
	}
	_ = msg.Ack()
}

// onVersionUploaded refreshes per-version fields on the indexed
// document when a new version lands. OCR-derived content arrives
// separately via dms.version.ocr_completed.v1; this handler covers
// the metadata that changes on every new version (mime_type,
// size_bytes, the latest version_id). It does NOT touch readable_by
// — that's owned by the permission/folder pipeline (FIX-4) and a
// new version doesn't change who can see the document.
//
// Idempotent: PartialUpdate with the same payload is a no-op.
// versionUploadedRetryDelay spaces the redeliveries of a
// dms.version.uploaded.v1 that arrives before its document's
// dms.document.created.v1 has been indexed. The two subjects have
// independent durable consumers, so the version event can win the race
// (the document service writes both outbox rows milliseconds apart on
// every upload). Acking the 404 used to leave the index doc without
// size_bytes — and the query's "content or size > 0" guard then hid the
// document from search until OCR content arrived, which never happens
// for files without a text layer.
const versionUploadedRetryDelay = 2 * time.Second

// ackOutcome is what a handler decided to do with its message; the
// nats.Msg ack calls are applied by the subscription callback so the
// decision stays unit-testable with an unbound *nats.Msg.
type ackOutcome int

const (
	ackHandled    ackOutcome = iota // parseData already acked/termed
	ackDone                         // processed → Ack
	ackTerm                         // malformed → Term
	ackNak                          // transient failure → Nak
	ackRetryLater                   // not applicable yet → NakWithDelay
)

func (ix *Indexer) onVersionUploaded(msg *nats.Msg) {
	switch ix.versionUploaded(msg) {
	case ackHandled:
		// parseData already acked or termed the message.
	case ackDone:
		_ = msg.Ack()
	case ackTerm:
		_ = msg.Term()
	case ackNak:
		_ = msg.Nak()
	case ackRetryLater:
		_ = msg.NakWithDelay(versionUploadedRetryDelay)
	}
}

func (ix *Indexer) versionUploaded(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		return ackTerm
	}
	fields := map[string]any{}
	if mime := strField(data, "mime_type"); mime != "" {
		fields["mime_type"] = mime
	}
	if v, ok := data["size_bytes"].(float64); ok {
		fields["size_bytes"] = int64(v)
	}
	if uploaded := strField(data, "uploaded_at"); uploaded != "" {
		fields["updated_at"] = uploaded
	}
	if len(fields) == 0 {
		// Nothing actionable on this event — payload was either
		// minimal or malformed. Ack so it doesn't loop.
		return ackDone
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	if err := ix.svc.PartialUpdate(ctx, tenantID, docID, fields); err != nil {
		// 404 (document_missing_exception): the index doc does not
		// exist yet. Almost always this is the ordering race described
		// on versionUploadedRetryDelay, so redeliver after a short
		// delay; MaxDeliver on the consumer bounds the retries, which
		// also covers the genuine backfill case (a doc that pre-dates
		// the search projection and never gets a created event).
		if strings.Contains(err.Error(), "document_missing_exception") || strings.Contains(err.Error(), "404") {
			ix.log.Debug().Str("document_id", docID).Msg("version.uploaded: index doc not created yet; retrying later")
			return ackRetryLater
		}
		ix.log.Warn().Err(err).Str("document_id", docID).Msg("version.uploaded partial update failed; nak for retry")
		return ackNak
	}
	return ackDone
}

func (ix *Indexer) onLifecycleChanged(msg *nats.Msg) {
	applyStoreReadOutcome(msg, ix.lifecycleChanged(msg))
}

// lifecycleChanged brings a document's lifecycle state in the index up to date.
// The index is read for the lifecycle facet (Reports, the dashboard) and for
// search results, and it holds the state the document was CREATED with until a
// transition reaches it here: the document's own transitions and the workflow's
// come as dms.document.state_changed.v1, the retention sweep's as
// dms.retention.archived.v1, and a records disposition's as
// dms.record.disposed.v1.
//
// The event is a signal; the state written is the one Postgres has now. Each of
// those paths commits documents.lifecycle_state in the transaction that writes
// its event, so by the time one arrives the row already says as much, or more.
// The event's own state cannot be trusted to be the last word: the subjects have
// durable consumers of their own, on two streams, which replay independently on
// a first start, and SetDocumentLifecycle emits one event per hop of a single
// write. Taken at face value the older transition could land last.
//
// A read and the write after it still race, between replicas: a handler can read,
// lose the processor while a newer transition commits and is written, and then
// write what it read. So it reads again after each write, and only stops once
// the row agrees with what it wrote. That can only go round again for a real
// transition, and the handler's context bounds it.
//
// A partial update, like every event that is not a full projection: the text and
// the ACL stay. A missing index doc is the ordering race versionUploaded
// describes, so it is redelivered later; a document with no live row needs no
// repair and is acked.
func (ix *Indexer) lifecycleChanged(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	tenantID := strField(data, "tenant_id")
	// RetentionTransition's payload is a CloudEvent of its own, which the outbox
	// wraps in a second one: the fields sit one level further down.
	if inner, ok := data["data"].(map[string]any); ok {
		data = inner
	}
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		ix.log.Warn().Str("subject", msg.Subject).Msg("lifecycle event missing tenant or document")
		return ackTerm
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	written := ""
	for {
		doc, outcome, err := ix.documentState(ctx, tenantID, docID)
		if err != nil {
			return outcome
		}
		if doc == nil || doc.LifecycleState == written {
			return ackDone
		}
		written = doc.LifecycleState
		if outcome := ix.updateIndexedDoc(ctx, tenantID, docID, map[string]any{"lifecycle_state": written}); outcome != ackDone {
			return outcome
		}
	}
}

// documentState reads the document's row under the event's tenant. On failure
// the returned outcome is final for the message, as in ocrTextFromStore: ackTerm
// for ids that are not UUIDs, ackNak when no reader is wired, and ackRetryLater
// for anything else (the database being briefly unavailable). The event's own
// value is never the fallback: it is what the row is read to replace.
func (ix *Indexer) documentState(ctx context.Context, tenantID, docID string) (*model.DocumentState, ackOutcome, error) {
	if ix.docState == nil {
		ix.log.Error().Str("document_id", docID).Msg("the indexer has no document state reader")
		return nil, ackNak, vdmserr.Internal("no document state reader")
	}
	doc, err := ix.docState.DocumentState(ctx, tenantID, docID)
	if err == nil {
		return doc, ackDone, nil
	}
	if vdmserr.KindOf(err) == vdmserr.KindValidation {
		ix.log.Error().Err(err).Str("document_id", docID).Msg("malformed document reference; terminated")
		return nil, ackTerm, err
	}
	ix.log.Error().Err(err).Str("document_id", docID).Dur("retry_in", ocrTextRetryDelay).
		Msg("reading the document from Postgres failed; redelivering later")
	return nil, ackRetryLater, err
}

// updateIndexedDoc applies a partial update for a handler whose message is
// applied by applyStoreReadOutcome. A missing index doc is redelivered later:
// MaxDeliver bounds that, which also covers a document deleted since.
func (ix *Indexer) updateIndexedDoc(ctx context.Context, tenantID, docID string, fields map[string]any) ackOutcome {
	err := ix.svc.PartialUpdate(ctx, tenantID, docID, fields)
	if err == nil {
		return ackDone
	}
	if strings.Contains(err.Error(), "document_missing_exception") || strings.Contains(err.Error(), "404") {
		ix.log.Debug().Str("document_id", docID).Msg("index doc not there yet; retrying later")
		return ackRetryLater
	}
	ix.log.Warn().Err(err).Str("document_id", docID).Msg("partial update failed; nak for retry")
	return ackNak
}

// reconcilePageSize is how many index ids the reconcile pass checks against
// Postgres in one read.
var reconcilePageSize = 500

// reconcileTimeout bounds one reconcile pass. Its work grows with the tenant,
// so it does not share the per-event timeout; each page also tells JetStream
// the message is in progress, so the ack wait does not redeliver it meanwhile.
const reconcileTimeout = 15 * time.Minute

func (ix *Indexer) onReconcileRequested(msg *nats.Msg) {
	applyStoreReadOutcome(msg, ix.reconcile(msg))
}

// reconcile removes from the tenant's index every document that has no live
// row in Postgres: deleted since (an event that never came, like the orphan
// sweep's before it wrote one, or one handled out of order) or purged. The
// document service's whole-tenant reindex asks for it after it has rebuilt
// every live document, so one pass repairs drift both ways.
//
// "No row" is read as "remove", so the pass first checks it can see the
// tenant's rows at all, and stops if it cannot. Pages are checked as the
// scroll returns them; a document created while the pass runs is live in
// Postgres before its created event is written, so it is never removed.
func (ix *Indexer) reconcile(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	tenantID := strField(data, "tenant_id")
	if tenantID == "" {
		ix.log.Warn().Msg("reconcile request without a tenant")
		return ackTerm
	}
	if ix.liveDocs == nil {
		ix.log.Error().Msg("the indexer has no live document reader; reconcile skipped")
		return ackNak
	}
	ctx, cancel := handlerCtxWithin(ix.parent, msg, reconcileTimeout)
	defer cancel()
	visible, err := ix.liveDocs.HasDocumentRows(ctx, tenantID)
	if err != nil {
		ix.log.Error().Err(err).Str("tenant_id", tenantID).Msg("reconcile: reading documents failed; retrying later")
		return ackRetryLater
	}
	if !visible {
		ix.log.Error().Str("tenant_id", tenantID).
			Msg("reconcile: the tenant shows no documents rows; nothing removed, as every index doc would look gone")
		return ackTerm
	}
	removed := 0
	err = ix.svc.IndexedDocumentIDs(ctx, tenantID, reconcilePageSize, func(ids []string) error {
		_ = msg.InProgress() // unbound in tests; nothing to extend there
		live, readErr := ix.liveDocs.LiveDocumentIDs(ctx, tenantID, ids)
		if readErr != nil {
			return readErr
		}
		for _, id := range ids {
			if live[id] {
				continue
			}
			if delErr := ix.svc.DeleteDocument(ctx, tenantID, id); delErr != nil {
				return delErr
			}
			removed++
		}
		return nil
	})
	if err != nil {
		ix.log.Error().Err(err).Str("tenant_id", tenantID).Int("removed", removed).
			Msg("reconcile failed part way; retrying later")
		return ackRetryLater
	}
	ix.log.Info().Str("tenant_id", tenantID).Int("removed", removed).Msg("reconcile: index docs with no live row removed")
	return ackDone
}

// onFolderDeleted fans the document-side cascade out to OpenSearch.
// The document service's SoftDeleteSubtree pre-computed the affected
// document_ids and shipped them on the event payload (FIX-5 follow-up)
// so this handler doesn't need a tree-walk view of folders. Each id
// goes through svc.DeleteDocument independently — same code path as
// onDocDeleted — and we ack only when every delete succeeds, so a
// transient OpenSearch hiccup gets redelivered.
//
// Restore symmetry is harder: re-indexing a restored doc needs the
// full source-of-truth payload (title, content, ACL) which lives in
// Postgres. That's left for a follow-up that adds either a per-doc
// document.restored.v1 event with full payload, or a search→document
// re-fetch path.
func (ix *Indexer) onFolderDeleted(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	if tenantID == "" {
		// Outbox publisher stamps tenant_id on every CloudEvents
		// envelope; missing it means a malformed message we'll
		// never recover.
		_ = msg.Term()
		return
	}
	docIDs := strSliceField(data, "document_ids")
	if len(docIDs) == 0 {
		// Empty subtrees are valid (folder with no docs cascaded)
		// — nothing to do in the index, ack and move on.
		_ = msg.Ack()
		return
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	for _, id := range docIDs {
		if id == "" {
			continue
		}
		if err := ix.svc.DeleteDocument(ctx, tenantID, id); err != nil {
			ix.log.Error().Err(err).Str("document_id", id).Msg("folder cascade: delete from index failed")
			_ = msg.Nak()
			return
		}
	}
	_ = msg.Ack()
}

func (ix *Indexer) onOCRCompleted(msg *nats.Msg) {
	applyStoreReadOutcome(msg, ix.ocrCompleted(msg))
}

// ocrTextRetryDelay spaces the redeliveries of an event whose OCR text could
// not be read from ocr_results. A bare Nak is redelivered at once, so a short
// Postgres blip burned all MaxDeliver (5) attempts in milliseconds and the
// document's content was never indexed; four 15 s delays ride out a minute.
const ocrTextRetryDelay = 15 * time.Second

// applyStoreReadOutcome acks a message whose handler may have read OCR text
// from the store (claim check): ackRetryLater is a delayed redelivery.
func applyStoreReadOutcome(msg *nats.Msg, outcome ackOutcome) {
	switch outcome {
	case ackHandled:
		// parseData already acked or termed the message.
	case ackDone:
		_ = msg.Ack()
	case ackTerm:
		_ = msg.Term()
	case ackNak:
		_ = msg.Nak()
	case ackRetryLater:
		_ = msg.NakWithDelay(ocrTextRetryDelay)
	}
}

// ocrTextFromStore resolves a claim-check reference: the version's OCR text
// read from ocr_results under the event's tenant (ADR 0124). On failure the
// returned outcome is final for the message: ackTerm for a malformed
// reference (no version id, or ids that are not UUIDs — redelivery cannot
// fix those), ackNak when no reader is wired, and ackRetryLater for anything
// else (the database being briefly unavailable).
func (ix *Indexer) ocrTextFromStore(ctx context.Context, event, tenantID, docID, versionID string) (string, ackOutcome, error) {
	if versionID == "" {
		ix.log.Error().Str("document_id", docID).Msg(event + ": text is in ocr_results but the event has no version_id")
		return "", ackTerm, vdmserr.Validation("version_id", "missing")
	}
	if ix.ocrText == nil {
		ix.log.Error().Str("document_id", docID).Msg(event + ": text is in ocr_results but the indexer has no store reader")
		return "", ackNak, vdmserr.Internal("no OCR text reader")
	}
	text, err := ix.ocrText.OCRText(ctx, tenantID, versionID)
	if err == nil {
		return text, ackDone, nil
	}
	if vdmserr.KindOf(err) == vdmserr.KindValidation {
		ix.log.Error().Err(err).Str("document_id", docID).Str("version_id", versionID).
			Msg(event + ": malformed OCR text reference; terminated")
		return "", ackTerm, err
	}
	ix.log.Error().Err(err).Str("document_id", docID).Str("version_id", versionID).
		Dur("retry_in", ocrTextRetryDelay).
		Msg(event + ": reading OCR text from ocr_results failed; redelivering later")
	return "", ackRetryLater, err
}

// contentSnippet is the index's `content_snippet`: the first 500 bytes.
func contentSnippet(content string) string {
	if len(content) > 500 {
		return content[:500]
	}
	return content
}

// ocrCompleted writes a version's OCR text into the index doc's `content`.
//
// The intelligence worker publishes a reference (ADR 0124) —
// `text_in_store: true` plus the tenant/document/version ids — and the text
// is read from ocr_results under the event's tenant (claim check). The text
// is on the event (`content`) only when an operator opted in to inline text
// for small documents; events published before the claim check always carry
// `content`.
func (ix *Indexer) ocrCompleted(msg *nats.Msg) ackOutcome {
	data, ok := ix.parseData(msg)
	if !ok {
		return ackHandled
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		return ackTerm
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()

	content, inline := data["content"].(string)
	if !inline && boolField(data, "text_in_store") {
		versionID := strField(data, "version_id")
		text, outcome, err := ix.ocrTextFromStore(ctx, "ocr_completed", tenantID, docID, versionID)
		if err != nil {
			return outcome
		}
		if text == "" {
			// The worker commits the pages before it publishes, so an
			// empty read means the version's rows are gone (purged) or
			// the tenant context is wrong. Leave the indexed content
			// alone rather than wiping it.
			ix.log.Warn().Str("document_id", docID).Str("version_id", versionID).
				Msg("ocr_completed: text_in_store but ocr_results has no text for the version; content left unchanged")
			return ackDone
		}
		content = text
	}

	fields := map[string]any{"content": content, "content_snippet": contentSnippet(content)}
	if err := ix.svc.PartialUpdate(ctx, tenantID, docID, fields); err != nil {
		ix.log.Error().Err(err).Str("document_id", docID).Msg("OCR content update failed")
		return ackNak
	}
	return ackDone
}

func (ix *Indexer) onPermissionChanged(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	resourceType := strField(data, "resource_type")
	resourceID := strField(data, "resource_id")
	readableBy := strSliceField(data, "readable_by")
	// ADR 0083 — when the publisher provides pre-split user/group
	// sets, propagate them too. Legacy publishers only send the
	// mixed `readable_by` array; in that case the new fields stay
	// untouched on the index doc.
	readableByUsers := strSliceField(data, "readable_by_users")
	readableByGroups := strSliceField(data, "readable_by_groups")
	if tenantID == "" || resourceID == "" {
		_ = msg.Term()
		return
	}

	fields := map[string]any{"readable_by": readableBy}
	if readableByUsers != nil {
		fields["readable_by_users"] = readableByUsers
	}
	if readableByGroups != nil {
		fields["readable_by_groups"] = readableByGroups
	}

	if resourceType != "document" && resourceType != "folder" && resourceType != "workspace" {
		ix.log.Warn().Str("type", resourceType).Msg("unknown resource type in permission.changed")
		_ = msg.Term()
		return
	}

	// ADR 0083 — debounced batch path. The flusher loop owns the
	// actual OpenSearch update; we ack the NATS message immediately
	// because at-least-once delivery on the same key would just be
	// coalesced anyway.
	//
	// Acking before the index write lands is safe here: the
	// debouncer's flushAll() drains on shutdown, so a SIGTERM mid-
	// flight doesn't lose work.
	if ix.debouncer != nil {
		// Parse the CloudEvents `time` field if present so propagation
		// lag is measured against when the publisher emitted the
		// change, not when the subscriber happened to poll.
		var emittedAt time.Time
		if t, _ := parseCloudEventTime(msg); !t.IsZero() {
			emittedAt = t
		}
		ix.debouncer.Submit(tenantID, resourceType, resourceID, fields, emittedAt)
		_ = msg.Ack()
		return
	}

	// Synchronous path — kept for tests + deploys that haven't wired
	// the debouncer yet.
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	var err error
	switch resourceType {
	case "document":
		err = ix.svc.PartialUpdate(ctx, tenantID, resourceID, fields)
	case "folder":
		// Pass the full fields map so the split readable_by_users/_groups are
		// updated alongside readable_by (Epic 9 #2).
		err = ix.svc.UpdateReadableByFolder(ctx, tenantID, resourceID, fields)
	case "workspace":
		err = ix.svc.UpdateReadableByWorkspace(ctx, tenantID, resourceID, fields)
	}
	if err != nil {
		ix.log.Error().Err(err).Str("resource", resourceType+"/"+resourceID).Msg("readable_by update failed")
		_ = msg.Nak()
		return
	}
	_ = msg.Ack()
}

// parseCloudEventTime pulls the `time` field out of the CloudEvents
// envelope. Returns zero time on missing/malformed — caller treats
// that as "use now()" rather than skipping the propagation.
func parseCloudEventTime(msg *nats.Msg) (time.Time, error) {
	var env map[string]any
	if err := json.Unmarshal(msg.Data, &env); err != nil {
		return time.Time{}, err
	}
	s, _ := env["time"].(string)
	if s == "" {
		return time.Time{}, nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, err
	}
	return t, nil
}

func (ix *Indexer) onClassified(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	class := strField(data, "document_class")
	if tenantID == "" || docID == "" {
		_ = msg.Term()
		return
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	if err := ix.svc.PartialUpdate(ctx, tenantID, docID, map[string]any{"document_class": class}); err != nil {
		_ = msg.Nak()
		return
	}
	_ = msg.Ack()
}

func (ix *Indexer) onEntitiesDetected(msg *nats.Msg) {
	data, ok := ix.parseData(msg)
	if !ok {
		return
	}
	tenantID := strField(data, "tenant_id")
	docID := strField(data, "document_id")
	if tenantID == "" || docID == "" {
		_ = msg.Term()
		return
	}
	entities := &model.ExtractedEntities{
		People:        strSliceField(data, "people"),
		Organizations: strSliceField(data, "organizations"),
		Locations:     strSliceField(data, "locations"),
		Dates:         strSliceField(data, "dates"),
		Amounts:       strSliceField(data, "amounts"),
	}
	ctx, cancel := handlerCtx(ix.parent, msg)
	defer cancel()
	if err := ix.svc.PartialUpdate(ctx, tenantID, docID, map[string]any{
		"extracted_entities": entities,
	}); err != nil {
		_ = msg.Nak()
		return
	}
	_ = msg.Ack()
}

// ---- parse helpers --------------------------------------------------------

func (ix *Indexer) parseData(msg *nats.Msg) (map[string]any, bool) {
	var envelope map[string]any
	if err := json.Unmarshal(msg.Data, &envelope); err != nil {
		ix.log.Error().Err(err).Msg("invalid event json")
		_ = msg.Term()
		return nil, false
	}
	data, ok := envelope["data"].(map[string]any)
	if !ok {
		data = envelope
	}
	// Outbox-published events carry tenant_id at the envelope root as
	// the CloudEvents `tenantid` extension, not inside data. Hoist it
	// so handlers can read it the same way regardless of publisher.
	if _, present := data["tenant_id"]; !present {
		if tid, ok := envelope["tenantid"].(string); ok && tid != "" {
			data["tenant_id"] = tid
		}
	}
	return data, true
}

func strField(m map[string]any, key string) string {
	if v, ok := m[key].(string); ok {
		return v
	}
	return ""
}

func boolField(m map[string]any, key string) bool {
	v, _ := m[key].(bool)
	return v
}

func intField(m map[string]any, key string) int {
	if v, ok := m[key].(float64); ok {
		return int(v)
	}
	return 0
}

// timeField parses an RFC3339 timestamp off an event payload. Returns nil
// for missing / non-string / unparseable / zero values so the caller omits
// the field entirely — an absent date is honest, a year-1 date is not.
func timeField(m map[string]any, key string) *time.Time {
	s, ok := m[key].(string)
	if !ok || s == "" {
		return nil
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			if t.IsZero() {
				return nil
			}
			t = t.UTC()
			return &t
		}
	}
	return nil
}

func strSliceField(m map[string]any, key string) []string {
	arr, ok := m[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, v := range arr {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}
