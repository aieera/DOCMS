# ADR 0124 — Events reference OCR text; they do not carry it

Date: 2026-11-04
Status: accepted

## Context

`dms.version.ocr_completed.v1` carried the whole OCR text three times
(`content`, `full_text`, `text`). A 276-page PDF (402,540 characters) made a
1,220,686-byte event. NATS refused it (`max_payload` 1,048,576), the OCR stage
was marked `failed / event_publish_failed`, and nothing triggered by the event
ran: language detection, classification, NER and redaction candidates,
embeddings and clause match, duplicates, OCR quality and the search index.
Any version over about 340k characters failed this way every time. Non-Latin
text failed sooner, because it JSON-escapes to 6 bytes per character.

`dms.document.reindexed.v1`, the search-reconcile event, had the same flaw
(DEF-18). It carried up to 1,000,000 characters of the same text through the
outbox. For large or non-Latin documents the publisher dead-lettered the row,
so the repair path silently skipped exactly the documents that needed repair.

Carrying document text in events is also a data-handling problem:

- Audit ingests every `dms.version.*` event verbatim into the hash-chained,
  append-only `audit_events.details`.
- Connector webhooks and the per-tenant event-stream mirror forward the event
  to tenant receivers (`dms.version.` is externally subscribable).
- JetStream retains the event.

Crypto-shredding (dropping a tenant KEK) is the deletion mechanism, and it
cannot reach any of those copies.

## Decision

**1. OCR text events are references.** The intelligence worker commits every
page to `ocr_results` *before* it publishes, so the store is the source of
truth.

- `dms.version.ocr_completed.v1` carries the tenant, document and version
  ids, `page_count`, `language`, `confidence_avg`, `engine`,
  `text_length`, and `text_in_store: true`.
- It does **not** carry `content`, `full_text` or `text`.
- `dms.document.reindexed.v1` carries `content_in_store: true` and the
  current `version_id` instead of `content` / `content_snippet`.
- Subjects and CloudEvent types are unchanged.

**2. Consumers read the store.** Every consumer that needs the text reads
`ocr_results` for (tenant, version) from the envelope, inside a tenant-scoped
transaction (`database.WithTenantTx`; in Python, `set_config` inside
`conn.transaction()`).

- **Intelligence:** classify, NER, embed and duplicates (`app/ocr_text.py`).
  Language detection, OCR quality and the compliance scan already did this.
- **Search indexer:** `Repository.OCRText`, capped at 1,000,000 characters
  (OpenSearch's highlight limit).
- **Old events:** events that still carry the text are used as they are.

**3. One text shape.** The text is every page in page order, blank pages
included, joined with `\n\n`. Both the inline path and the store rebuild
produce exactly this. NER offsets, the embed chunker and the redaction page
index all assume it.

**4. Inline text is an explicit operator opt-in.**
- `SEDOC_OCR_EVENT_INLINE_TEXT_MAX_BYTES` (intelligence) defaults to `0`
  (never inline).
- A positive value puts the text back on the event once, as `content`, while
  its JSON-encoded size fits. That size includes escaping. The value is
  clamped to 512 KiB, so the event stays far below `max_payload`.
- Opting in sends document text back to the audit log, webhooks and
  JetStream. That is the operator's decision to make.

## Consequences

- No document size can stop the pipeline after OCR, or make a reindex skip a
  document. Neither event grows with the document's text: the 402,540-character
  document's `ocr_completed` is 660 bytes.
- **External event contract change.** Webhook and event-stream receivers of
  `dms.version.ocr_completed.v1` no longer get the text:
  - they should fetch it with `GET /api/v1/documents/{id}/versions/{vid}/ocr`
    (one entry per page in page order, with `text_content` and any reviewer
    `corrected_text`);
  - `text_in_store` tells them to do so, and `text_length` gives the size up
    front;
  - the route accepts a session or an API key with the `documents:read`
    scope, as `GET /api/v1/documents/{id}` does. An API key acts as its
    owning user;
  - it is authorised like a raw version download: view on the document,
    plus `view_unredacted` when the version is a redaction source. It fails
    closed (404) when policy is unavailable. `{vid}` must belong to `{id}`,
    or the answer is 404. Before DEF-15 was fixed (in the same change as this
    ADR), the route was session-only and tenant-scoped only: any
    authenticated tenant user who knew a version id could read its text;
  - the handler's two write routes were closed in the same change. Both
    now require edit on the document (the action
    `POST /documents/{id}/reprocess` checks) and a version that belongs to
    the document, on top of their reviewer-role gate.
    - `POST …/ocr/rerun` (re-OCR).
    - `PATCH …/ocr/{page}` (a reviewer's page correction, previously never
      mounted).
  - a legal hold freezes the document, including its reviewed OCR
    corrections. So `PATCH …/ocr/{page}`, `POST …/ocr/rerun` and
    `POST /documents/{id}/reprocess` (both of which replace the version's
    `ocr_results`, corrections included) are all refused under hold.
    - One rule for all three: `assertNotHeld`, meaning the in-band
      `legal_hold` state or an active `legal_hold_documents` binding.
    - The answer is the same 423 / `LEGAL_HOLD`, "document is under legal
      hold", and nothing is written or queued.
  - receivers of `dms.document.reindexed.v1` likewise get `content_in_store`
    + `version_id`.
- Each document costs a few small, indexed `ocr_results` reads (one per
  consumer) instead of four copies of the text on the Celery broker.
- **Deploy order matters.**
  - The search service must run the new indexer **before** any producer
    emits references. An old indexer would index empty content.
  - The task workers must be upgraded before, or together with, the OCR
    publisher.
- **Rollback is not just the deploy order reversed.** Events and Celery tasks
  already in flight carry references, and an old consumer, task or indexer
  mishandles them: an old task runs on `text=""` and marks its ledger
  completed, and an old indexer writes `content: ""`. Swapping the consumer
  back first does not help, because the new OCR publisher keeps emitting
  references until it is stopped. So:
  1. **Stop the producers of references.** Stop the OCR publisher
     (`intelligence-worker`, the container that runs the `intelligence-ocr`
     queue) and let its running OCR task finish (warm shutdown), so that its
     last event is published. Do not run `POST /internal/v1/search/reindex`.
  2. **Drain the intelligence side.** Wait until the `intel-ocr-done`
     durable (and `intel-lang-detect`, `intel-ocr-quality`) has no pending
     and no ack-pending messages, and the `intelligence` and
     `intelligence-embed` Celery queues are empty with nothing running on
     `intelligence-worker-misc`. Leave `intelligence-ocr` alone: it holds OCR
     jobs that an old worker can run.
  3. **Swap the intelligence images back:** consumer/API, then
     `intelligence-worker-misc`, then `intelligence-worker`.
  4. **Swap the document service back** if the search service is going
     back. The new document service's reindex and restore paths emit
     `dms.document.reindexed.v1` references, which an old indexer indexes as
     empty content. Keep in mind that the old document image also lacks the
     DEF-15 read check and the OCR write and hold checks. If only the
     intelligence side is being rolled back, skip steps 4-6. Check that no
     `dms.document.reindexed.v1` row is left unpublished in the outbox.
  5. **Drain the search durables** `search-dms_version_ocr_completed_v1` and
     `search-dms_document_reindexed_v1` (no pending, no ack-pending) while the
     new indexer is still running.
  6. **Swap the search service back last.**
- Audit rows written before this change still contain the text. This ADR does
  not rewrite the hash chain.

## Alternatives considered

- **Inline below a threshold, by default.** This fixes the size failure, but
  keeps text in the audit log, webhooks and JetStream for most documents. It
  was rejected on privacy grounds and kept only as the opt-in.
- **Strip `data.content` in the audit consumer.** This covers one of the three
  copies, and it couples audit to a payload shape.
- **Raise NATS `max_payload`.** This only moves the ceiling, and enlarges every
  copy.
- **Chunk the text across several events.** This adds reassembly and ordering
  to every consumer, for text that is already in the database.
