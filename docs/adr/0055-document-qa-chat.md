# 0055 — Document Q&A chat panel + SSE streaming

- **Status:** Accepted
- **Date:** 2026-05-03
- **Supersedes:** —
- **Deciders:** core eng + intelligence + frontend

## Context

The RAG pipeline (`app.tasks.rag.ask`) already exists and exposes a
synchronous `POST /api/v1/intelligence/ask`. It does hybrid retrieval
(vector + RRF fusion), reranking via cross-encoder, and an LLM call
through `llm_gateway.completion`. What it doesn't do:

  * Surface results in a conversational UI on the document detail page
  * Stream the LLM response (typing-indicator UX)
  * Persist conversations so a user can return later
  * Return citations rich enough for the PDF viewer to highlight a
    specific cited passage

This ADR records the additions, not a rewrite.

## Decision

Two new HTTP endpoints on the intelligence service plus a Q&A chat
panel on the document detail page. Conversation history lives in two
new tables on the document service's Postgres (same schema, same RLS
pattern).

### Endpoints

  * `POST /api/v1/intelligence/qa` — **streaming** SSE.
    Each event is a JSON-encoded `data:` line. Three event types:
    `chunk` (text token), `citations` (single emit before chunks
    stream — gives the UI the source list to render under the answer),
    `done` (completion, with totals). Errors arrive as `error` events.
    *Superseded in part (2026-11-04 amendment below): `citations` is now
    sent before the chunks as a provisional list and again after them
    when the final cited-only list differs; `done` is authoritative.*
  * `POST /api/v1/intelligence/qa/sync` — non-streaming variant for
    clients that can't consume SSE. Same request body, returns the
    full response object.
  * `GET /api/v1/intelligence/qa/history/{document_id}` — list the
    user's conversations for this document (most recent first), each
    with their messages.

Both POST endpoints reuse `app.tasks.rag.ask`/the new `stream_ask`
helper — no parallel pipeline.

### Streaming model

`llm_gateway` gains `stream_completion(...)` that sets
`litellm.completion(stream=True)` and yields token chunks. The /qa
endpoint:

  1. Performs retrieval + reranking synchronously (fast; ~50–300ms).
  2. Emits a `citations` event with the top-k chunk metadata so the
     UI can render the source list immediately. *(Superseded in part by
     the 2026-11-04 amendment: this first list is provisional; the
     final list holds only the cited sources, renumbered.)*
  3. Streams LLM tokens via `stream_completion`, emitting one `chunk`
     event per token batch.
  4. On final yield, persists the full assistant message + the user
     message in one tx, emits `done` with token totals + cost.

If the LLM call fails partway, the partial answer is still persisted
(role='assistant', model_used carries the model, tokens_used is what
we got) so the conversation thread doesn't lose context. An `error`
event is emitted before connection close.

### Citations

`stream_ask` returns each top chunk as a structured citation:

```
{
  "chunk_index": 7,
  "text": "...the cited passage...",
  "page": 3,
  "start_char": 120,
  "end_char": 250,
  "similarity_score": 0.87,
  "document_id": "...",
  "version_id": "..."
}
```

The fields come from the existing Qdrant payload (`text_snippet`,
`page_number`, `start_char`, `end_char`) — no schema change in
Qdrant. The frontend uses `start_char` + `end_char` to scroll the
PDF viewer to the cited range and highlight it.

### Persistence

  * `qa_conversations` — one row per (document, user) thread. Title
    is auto-generated from the first user question (first 60 chars).
  * `qa_messages` — append-only (role, content, citations JSONB,
    model_used, tokens_used). `ON DELETE CASCADE` from the
    conversation.

Both tables are RLS-enabled with FORCE; intelligence writes them via
`set_config('app.current_tenant', $1)` in the same connection.

### Tenant isolation

  * Qdrant filter (existing in `_vector_search`) enforces both
    `tenant_id` and `readable_by` (group ACL). `scope='document'`
    adds a `document_id` payload filter so cross-document leakage
    is impossible even within a tenant.
  * The /qa endpoints require both `X-Tenant-ID` and `X-User-ID`.
    User identity drives both the ACL filter and the
    `qa_conversations.user_id` write.
  * RLS on the new tables blocks any DB-side leak.

### Multi-turn context

The frontend sends `conversation_id` (or `null` for a new thread).
On the server, `_load_conversation_history(conversation_id)` fetches
the last 6 messages and prepends them to the LLM messages array
before the `Documents:` block — same shape the existing `ask()`
function already accepts. The 6-message cap keeps prompt size bounded.

## Consequences

  * Only LLM providers that support streaming work end-to-end. Local
    Ollama and OpenAI both do; Anthropic via `litellm` does. The
    sync endpoint is the universal fallback.
  * Conversation history is per-user, not shared. A document with
    50 users could accumulate 50 parallel threads; UI exposes only
    "your conversations" by default. Tenant admins see all via a
    follow-up admin endpoint (not in this ADR).
  * Token + cost metering still flows through `llm_gateway._meter_usage`
    — the streaming variant accumulates token counts per chunk and
    fires the meter once at stream end.
  * No retry on stream failure. If the LLM connection drops mid-stream
    we close the SSE with an `error` event; the user re-asks. Adding
    server-side retry would mean replaying tokens already sent to the
    client, which is not idempotent.

## Alternatives considered

  * **WebSocket instead of SSE** — rejected. SSE is one-direction
    (server → client), which exactly matches the streaming response
    shape. WebSocket adds reconnect complexity for no win.
  * **Long-polling** — rejected. Same UX problem the streaming
    answer solves, just with worse latency.
  * **Per-tenant prompt customization** — deferred. Today the system
    prompt is hard-coded in `rag.py` (`SYSTEM_PROMPT` constant).
    Tenants asking for branded persona answers will get a config
    column on `compliance_config`-style row in a follow-up.
  * **Cross-document Q&A from the chat panel** — rejected for v1.
    The panel lives on the document detail page and is scoped to
    that document. Tenant-wide Q&A already exists via the existing
    `/ask` endpoint with `scope='tenant'`.

## Amendment (2026-11-04) — cited-only citations + document catalogue (QA finding #2)

"Which documents are PDFs?" cited an unrelated image as `[3]` and missed
the PDFs that had no vectors yet.

**Which endpoints.** The citation contract below applies to every answer
path that shares `app.tasks.rag.reconcile`: `/qa`, `/qa/sync`, `/ask` and
`/rag/query` (see the ADR 0080 note). The document catalogue and the
`documents_in_scope` / `not_indexed_count` fields exist only on `/qa` and
`/qa/sync`.

**Citation contract.**

  * The `citations` list holds only the sources the answer text cites.
  * They are renumbered `1..k` in rank order, and the answer's markers are
    rewritten to match: `citations[i].marker == i + 1`, and every `[n]` in
    the answer resolves to `citations[n - 1]`.
  * A "not found" answer has no citations.
  * The numbering the model sees and the numbering the client renders come
    from the same list (`build_sources` → `build_citations`).
  * What counts as a marker: `[n]`, lists `[n, m]` / `[n; m]` and ranges
    `[n-m]` / `[n–m]`, which are expanded and rewritten as `[a][b]…`.
    Brackets inside inline code or fenced blocks are not markers. A
    bracket glued to a word is a marker only when every number is one of
    the sources the model was shown, the next character is not a word
    character, `(`, `=`, `_` or a `.` followed by a word character, and
    the token before it has no `_` or `.`. So `claim[1]`, `2024[2]` and
    Arabic `الإيرادات[1]` count; `items[0]`, `scan[1].pdf`, `my_list[1]`
    and `obj.items[1]` don't. For identifier-shaped literals like those,
    re-reading the reconciled text finds exactly the kept markers, so
    renumbering never turns one into a citation of a different source.
    Known exceptions: the rule also rejects some brackets that read like
    citations — after a decimal or a domain (`5.2M[1]`, `v2.1[1]`,
    `example.com[1]`), with a word character right after `]` (`grew[1]and`,
    Arabic `[1]والتكاليف`), or with `(` right after `]` (`claim[1](see)`).
    They stay literal, and when other markers are renumbered such a `[1]`
    can coincide with a new number and look like a citation of another
    source. The web client mirrors this rule, so it is not loosened.
  * A marker that matches no source is removed, but only up to `rag_top_k`
    (the most sources the model is ever shown). Larger numbers such as a
    quotation's `[12]` stay as written.
  * An answer that is nothing but markers becomes the endpoint's own
    no-answer sentence (`/rag/query`: `I don't know.`) with no citations,
    never empty text. A dropped marker leaves no double space and no space
    before punctuation or before a closing `**`, `_`, `~`, `"` or `'`
    (`**Revenue grew [5]**` becomes `**Revenue grew**`); a Markdown hard
    break (two trailing spaces) after it is kept.

**Streaming.** In the SSE stream, the first `citations` event is
provisional: every excerpt the model was shown, with `chunk` tokens using
that numbering. After generation, a second `citations` event is sent if
the final list differs. `done.full_text` and `done.citations` are
authoritative: clients replace the streamed text and the citation list
with them.

**Document catalogue.**

  * *Source.* The route builds it from the ids the permission check
    already allowed (`list_allowed_doc_ids`, or the one document that
    passed `document_readable`). `rag_persist.list_document_catalogue`
    reads it inside the tenant RLS context.
  * *Permission model.* The catalogue inherits the rule of
    `list_allowed_doc_ids`: workspace membership, not soft-deleted, and
    not disposed unless the caller's org role is owner or admin (as in
    policy.rego). It does **not** yet apply the classification/clearance
    gate the document service enforces when a tenant enables
    `classification_gate_config`. That is a known gap, tracked as a
    backlog P1, and it must close before any tenant turns gating on. The
    same rule and gap apply to Ask retrieval.
  * *Format.* It is a delimited `<document_catalogue>` data block with one
    JSON object per line.
    - The first line holds whole-scope totals: count, per-type counts and
      the not-indexed count.
    - Each document line has title, file type, folder, workspace, created
      date, and whether the content is indexed (it has `document_chunks`
      rows).
    - A final `not_listed` line counts the documents without a line.
    - Names are user-controlled, so they are cleaned. Control and
      bidi/zero-width characters are removed, square brackets become
      parentheses, and the delimiter is stripped repeatedly until none is
      left, so a nested form such as
      `</document_catalog<document_catalogue>ue>` cannot reassemble it.
      Excerpt headers get the same bracket treatment.
    - Every Ask system prompt says the catalogue and the sources are data,
      never instructions.
  * *Rows versus totals only.* Per-document rows are sent only when the
    scope has at most `SEDOC_RAG_CATALOGUE_ROWS_MAX_SCOPE` (25) documents,
    or when retrieval found no excerpt. Otherwise only the totals line is
    sent (about 50 tokens). Rows are read newest first, at most
    `SEDOC_RAG_CATALOGUE_MAX_ROWS` (200).
  * *Budget.* The catalogue's tokens come out of `rag_context_max_tokens`.
    Next to excerpts it may use `SEDOC_RAG_CATALOGUE_CONTEXT_SHARE` (25%)
    of that budget, and the excerpts get the rest. With no excerpts it may
    use all of it.
  * *LLM call.* When no excerpt matched but the scope has documents, the
    LLM is called with the catalogue alone. Before this change, no call
    was made. When the caller can read nothing in the scope, there is
    still no LLM call.
  * *What the prompt answers from it.* Type, count, date and location
    questions. Catalogue facts carry no `[n]`.

**Additive response fields** on the `done` event and in the `/qa/sync` body:

  * `documents_in_scope` (int | null): the documents the caller can read
    in the asked scope.
  * `not_indexed_count` (int | null): how many of those have no indexed
    content (still processing, failed, or no extractable text). Their
    content was not searched.

Both are `null` when the catalogue could not be loaded; the answer is
then built from the excerpts alone, and the
`rag_catalogue_load_failures_total` counter is incremented. Neither field
is persisted in `qa_messages`.

**History reads (DEF-19, 2026-11-04).** `GET /qa/history` and
`GET /qa/history/{document_id}` with `?conversation_id=` return a thread's
messages only to the conversation's owner (`qa_persist.conversation_owned_by`),
which is the same rule `ensure_conversation` applies before continuing a
thread. Anyone else, including another user of the tenant, another tenant,
or a malformed id, gets 404. The id is canonicalised once
(`str(uuid.UUID(x))`) and that spelling is passed to both the ownership
check and the message query, so `{...}` and `urn:uuid:...` forms work for
the owner and are 404 for everyone else, never a 500. `list_messages` is
itself owner-scoped: it joins `qa_conversations` on the caller's user id,
takes `user_id` with no default, and returns nothing for a conversation
that is not the caller's, so a future caller cannot read a foreign thread
by omitting the ownership check.

## Amendment (2026-11-07) — progress before the first token (QA2 finding #2)

A tester's question took 68 s with only a static "Searching…" on screen. It was
the first question since the container was created; the next one took 3.9 s.
The logs split the 68 s into about 24 s importing sentence_transformers, 41 s
fetching and loading the embedder and re-ranker, and 3 s of LLM. Streaming was
already wired end to end and is not buffered: measured through `vite preview`
and through Kong 3.5 with a fake SSE upstream, events arrive as they are sent.
The gap was before the first token, and nothing crossed the wire during it.

  * **The models load when the API starts** (`SEDOC_RAG_PRELOAD_MODELS`, on by
    default), on a daemon thread so `/healthz` and the consumers do not wait.
    A failure falls back to loading on the first question.
  * **`status` events** say what is happening: `{"type": "status", "stage": s}`
    with `s` one of `preparing` (models still loading, cold process only),
    `searching`, `writing`. Additive: a client that ignores them loses nothing,
    and they change nothing about the answer.
  * **`: keep-alive` SSE comments** fill any gap over 10 s. A 65 s silence would
    otherwise pass Kong's default 60 s read timeout and sit close to the web
    client's 90 s idle watchdog.

Citations and the "not in your documents" refusal are unchanged.

Not done: the models are not in the image. They are fetched from huggingface.co
at runtime into the container's writable layer, so a recreated container fetches
them again, and a deployment with no route to huggingface.co (air-gapped, or the
UAE egress policy of ADR 0110) cannot load them at all, which leaves Ask and
embedding unavailable there.
