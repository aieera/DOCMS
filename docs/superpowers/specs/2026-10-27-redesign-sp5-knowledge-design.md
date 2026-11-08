# Redesign SP5: knowledge (Ask, Clauses, Reports)

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 5 of 7 (after SP1 foundation and shell, SP2 lists, SP3 files explorer, SP4 viewer; before SP6 sign-in + settings, SP7 admin + integrations)

Builds on `2026-10-27-redesign-sp1-foundation-shell-design.md` (SP1: component names, props and conventions are binding; "SP1 §n" points into it) and `2026-10-25-design-system-shell-dashboard-design.md` (step 1). Visual source: design canvas `canvas-1793083648-e6f9`, artboards `Ask.dc.html`, `Clauses.dc.html`, `Reports.dc.html`; gap analysis `redesign-inventory.md` §6–8. Paths are under `web/` unless they start with `docs/` or `services/`. Facts below were checked against the code at the base commit.

## 1. Goal

Rebuild the three knowledge screens on SP1's parts so they match the canvas, keep every feature that works today, and hide every design control that has no backend. Success: each screen matches its artboard at 1440, 1180 and 390 px in light, dark and RTL with no axe violations; every row of the three "Kept features" tables is reachable; no E2E journey is deleted; the step-1 security rulings still hold with their tests unchanged (`/ask?q=` only prefills; a question auto-submits only from router history state; `AnswerMarkdown` renders no images); `tsc`, lint (with `lint:rtl`), vitest, build, Playwright and catalogue parity stay green.

## 2. Scope

**In:** `routes/_authenticated/ask.tsx`, `clauses/index.tsx`, `reports.tsx` and new `components/{ask,clauses,reports}/`; `api/doc-qa.ts` (typed stream errors), `api/clauses.ts` (optional future fields, types only); small extractions from `components/dashboard/` (6.3, 7.2); `lib/{composerKeys,askWhen,groupConversations,askErrors}.ts` (it imports `isolate()` from SP1's `lib/bidi.ts` and does not create it); capability keys (their backlog rows already exist); en + ar strings; tests; E2E retargeting.

**Out:** backend changes (section 8 records them); the in-iframe OnlyOffice clause plugin (excluded by the 2026-07-14 clause spec); the dashboard's Ask card (step 1; it only adopts the shared key helper); other SPs' pages; the sidebar items (unchanged, Reports stays admin/owner).

## 3. Rulings applied

User decisions (binding): build order SP1 to SP7; keep every working feature; build on today's backend and hide controls without one (SP1 §9.4); English and Arabic only.

**Facts that shape the design**
- **F1 Ask.** `POST /intelligence/qa` streams `conversation`, `citations`, `chunk`, `done`, `error`; the persisted assistant message id is not in any event, and no feedback route exists for it (feedback exists only for `/rag/query/{id}/feedback`). History returns at most 30 conversations (`qa_persist.list_conversations`, `limit=30`), with no delete or rename. A conversation's scope is fixed at creation. `streamQA` uses `fetch`, so the axios 429 handling never runs: a 429 surfaces as a toast reading `qa stream failed: 429` plus a generic failure line in the thread. `/intelligence` has no route-specific limit; the gateway default (Kong `rate-limiting`, 1000 per minute, `hide_client_headers: false`) applies and sends `Retry-After`.
- **F2 Clauses.** Rows have `name`, `body_text`, `jurisdiction`, `tags`, `version`, `approved_by/at`, timestamps: no category, fallback, guidance, usage count or updated-by. Status is inferred from `approved_at` (approved or draft); there is no review state. The list accepts `limit` up to 200 and returns `total`. **`PATCH` does not clear approval** (`clauses_handler.go`), but the edit dialog tells the user "Approval resets"; and create, edit and delete need only an authenticated user (only approve and revoke need admin or owner). Both are defect DEF-04 in the backlog file (BB-508a). The user decided on 2026-10-27 that changing a clause's wording clears its approval; the defect-fix branch ships that before SP5. Create, edit and delete keep today's access rule.
- **F3 Reports.** The dashboard's facets (`POST /search`, permission-filtered) and `getWorkspaces` carry every figure the artboard draws; `/analytics/*` (the builder, saved reports) is admin/owner-gated server-side (ADR 0119). `document_count`, `member_count` and `shared_with_count` are proto int64 and arrive as JSON strings: always `Number()` them.

**Where the artboard is not followed, and why**

| # | Artboard | Built | Why |
|---|---|---|---|
| D1 | Ask history list is `display:none` at 1100px and below | Same list in a `Sheet` opened by a "Past questions" button | history is a kept feature; the canvas would strand tablet and phone users |
| D2 | Clauses category nav is hidden at 1240px and below | Jurisdiction and Tag `Select`s in the list header | the filters are kept features |
| D3 | Clauses segment "Needs review", status "In review" | Segments All / Approved / Draft; two statuses | no review state exists (BB-507); "Draft" is the one word the lifecycle map uses |
| D4 | Clause footer primary "Insert into a document" | Approve (admins) / Revoke, Edit, More | no insert backend (BB-506); Copy is the shipped substitute |
| D5 | Clauses lead mentions fallback positions and guidance | Lead omits them | SP1 §9.4: no copy for hidden features |
| D6 | Reports "Schedule" on the curated report | Hidden; scheduling stays in Custom report → Save | BB-509 |
| D7 | Reports has no tabs | `Tabs` Overview / Custom report | SP1 §9.5 pattern 2: the builder must be kept |
| D8 | Ask suggestion chips always two columns | One column below 520px | 170px-wide buttons wrap to four lines at 390px |
| D9 | Reports breakdown bar colour varies by group | One colour (`--primary`), as the dashboard bars | parity with `BreakdownBars`; colour carries nothing here |
| D10 | Ask has no page header | None either: the thread title is the `h1` | matches the canvas; the topbar breadcrumb names the page |

## 4. Shared parts used and page-local parts

SP1 parts: `PageLayout` (Clauses, Reports), `PageHeader`, `SegmentedControl` (Clauses status, Reports breakdown), `Tabs` (Reports), `SearchInput` (Ask list, Clauses), `ResultSummary` (Clauses), `DataTable` (Reports workspace table), `Select*` (Ask scope, Reports range, Clauses narrow filters), `EmptyState`, `Badge`/`StatusBadge`, `CountPill`, `SubNav` (Ask list, Clauses filters), `KebabMenu` (Clauses), `InspectorPane` (Clauses detail), `KpiCard` (Reports), `ConfirmDialog` (clause delete, report delete), `notify`, `Capable`/`can`, `FileTypeTile` colours (Ask source chips), `Kbd`. Each screen's component table (5.2, 6.2, 7.2) names the page-local parts with path and props. Cross-cutting rules from SP1 §9 apply without repetition: logical utilities only, `dir="auto"` on user text, `<bdi>` in mixed runs, numbers and dates only through `lib/formatters`, plural keys with six Arabic forms, kebab-case test ids, query by role first.

## 5. Ask (`routes/_authenticated/ask.tsx`)

### 5.1 Layout

The route opts into a flush frame with `staticData: { flush: true }` (SP1 §4): no content padding, no outer scroll from 801px, so the thread and the list scroll inside.

| Part | 1440 (chat 920) | 1180 (chat 660) | 390 |
|---|---|---|---|
| History | `SubNav` column 280, `border-e`, `bg-background`; top block `p-3 pt-4` gap 10: New question (outline, full width), `SearchInput` | same | not in the page; a `Sheet` from the inline start (width 320) holds the same list |
| Chat header | `min-h-14 px-6 py-2.5 border-b gap-3`, wraps: `h1` (16/20 600, −0.01em, `flex-[1_1_240px]`, truncate), label "Search in" (14 muted), scope `Select` 220 | same | `px-4`; `h1` takes the full row; the label becomes `sr-only`; second row: "Past questions" ghost button (History icon, shown below 1101px) + scope `Select` `flex-1` |
| Thread | scroll area `px-6 py-7`; column `max-w-[760px] mx-auto gap-7` | same, column 612 | `px-4`, column full width |
| Hero (new question) | `pt-14 pb-3 gap-5` centred: 48px tile (r12, `bg-muted`, Sparkles 24), h2 24/32 600 −0.025em, lead 14 muted (mt 6), four suggestion buttons in two columns, gap 8 | same | one column below 520px |
| Composer | `px-6 pb-5`; card `max-w-[760px] mx-auto` r14 `shadow-sm` `ps-3.5 pe-2.5 py-2.5` gap 1.5; textarea 14/22, 2 rows, grows to 8 (`field-sizing: content`, fixed 2 rows where unsupported), no own border; footer row gap 2: scope `Badge secondary` (max 220, truncate), hint (12 muted, `flex-1`), 32px primary icon button | same | `px-4 pb-4`, `sticky bottom-0 bg-background`; hint hidden |

The card shows the focus look (1px `ring` + halo) through `focus-within`, so the borderless textarea still has a visible indicator. Below 801px the chat fills `main`: the frame's `min-h-[calc(100dvh-3.5rem)]` equals `main`'s height, the thread is the scroll box and the composer sits under it. The thread keeps a floor of `max(40dvh, 11rem)` below that breakpoint, so at browser zoom or on a short window `main` scrolls and the header moves away, rather than the thread collapsing to a line. `sticky bottom-0` keeps the composer in view when `main` overflows, except on a viewport up to 480px tall, where it would cover the answer: there it scrolls with the page. The chat column is `relative`, so the `sr-only` status lines scroll with `main` and never make the document scroll.

### 5.2 Components

| Component | Path (`components/ask/`) | Props / contract |
|---|---|---|
| `ConversationList` | `ConversationList.tsx` | `{ conversations: QAConversation[]; isLoading; isError; onRetry; activeId: string \| null; workspaceName(id): string; onNew(); onOpen(c) }` (the page owns the busy guard, 5.4). Renders New question (`ask-new-chat`), `SearchInput` (label "Search past questions", filters titles, case-insensitive), then one `SubNav` (`mode="filter"`, item `description` = `{when}` plus ` · <bdi>{workspace}</bdi>` for workspace scope) per group from `groupConversations`. Scroll area keeps `data-testid="ask-history"`; items keep `ask-conv-<id>` (`SubNav` item `testId`, SP1 6.18). |
| `AskHistorySheet` | `AskHistorySheet.tsx` | `{ children }`; a `Sheet side="start"` width 320 (SP1 6.26); owns open state and the trigger button; closes on `onOpen`; focus returns to the trigger. |
| `AskHeader` | `AskHeader.tsx` | `{ title: string; scopeValue: string; onScopeChange(v); scopeLocked: boolean; workspaces: Workspace[]; historyTrigger: ReactNode }`. Locked select is `disabled` with `aria-describedby` to an `sr-only` line `ask.scope_fixed`. |
| `MessageThread` | `MessageThread.tsx` | `{ messages: UIMessage[]; loading; onPick(q); pickDisabled; threadRef }`; `role="log"`, `aria-label` "Conversation", `tabIndex={0}` (scrollable region). Contains `AskHero` when empty. |
| `UserMessage`, `AssistantMessage` | same names | user: right-aligned (inline end) bubble, `max-w-[80%] px-3.5 py-2.5 rounded-[14px] bg-muted`, `whitespace-pre-wrap [overflow-wrap:anywhere]`, `dir="auto"`; assistant: 28px round `bg-muted` tile with Sparkles 14, body `gap-3 pt-[3px]` 14/22 |
| `PendingAnswer` | `PendingAnswer.tsx` | `{ scopeLabel: string \| null }`: `role="status"`, label `ask.searching_all` / `ask.searching_ws`, three skeleton lines (92%, 84%, 56%, `animate-pulse`, none under reduced motion) |
| `CitationChips` | `CitationChips.tsx` | moved from the route with its grouping logic unchanged (one chip per document, server `marker`, link only when `workspace_id` is known). Chip: 28px, `px-2.5 gap-1.5`, r8, 1px border, `bg-outline-bg`, 12/16 500, 14px FileText glyph in `fileKindColor(kindFromTitle(title))` (SP1 6.15) (page-local, by extension), `[N]` marker (`<bdi dir="ltr">`), title (`<bdi>`, max 260, truncate), page ref muted 400 (`ask.citation_page` "p. {{pages}}" / `ask.citation_pages` "pp. {{pages}}"; runs collapse to ranges "2–4"; no page: last segment of `section_path`). Hover `bg-accent`; unlinked chips are `<span>` with no hover. |
| `AnswerActions` | `AnswerActions.tsx` | `{ text: string; citations?: Citation[]; scopeLabel: string }`: Copy (28px ghost icon, Copy 14px, `ask.copy_answer`, copies the Markdown source with `copyText`, then `notify.success`), `<Capable cap="ask.feedback">` thumbs (hidden), meta `ask.from_documents` ("From {{count}} documents in {{scope}}", count = distinct `document_id`; omitted without citations). |
| `AskErrorRow` | `AskErrorRow.tsx` | `{ kind: AskErrorKind; waitSeconds?: number; onRetry?: () => void }`; `role="alert"`, AlertCircle 16 `text-destructive`, message, "Try again" outline sm (not for `forbidden`, `license`; disabled until `waitSeconds` have passed; `onRetry` is passed for the newest settled turn only, if it failed). For `session` a "Sign in" link to `/login?redirect=/ask` takes its place: a Try again that cannot work is not an action. |
| `AskComposer` | `AskComposer.tsx` | `{ value; onChange; onSend; busy; scopeLabel; max: number; inputRef }`; test ids `ask-input`, `ask-send`; counter `{{count}} / {{max}}` appears from 3000 characters, turns `text-destructive` at the cap, `aria-live` off (an `sr-only` polite line speaks at 3800 and at the cap). |
| `lib/composerKeys.ts` | | `shouldSendOnKey(e: React.KeyboardEvent): boolean`: Enter without Shift, or Ctrl/Cmd+Enter, and not composing (`e.nativeEvent.isComposing \|\| e.keyCode === 229`, the guard `AskCard` already has, which now imports this). |
| `lib/askErrors.ts` | | `AskErrorKind = 'rate_limited' \| 'session' \| 'license' \| 'forbidden' \| 'server' \| 'network' \| 'stalled' \| 'generation' \| 'generic'`; `classifyAskError(e: unknown): { kind; waitSeconds? }`. |
| `api/doc-qa.ts` | | `class QAStreamError extends Error { status: number; retryAfterSeconds?: number; kind?: 'stalled' }`, thrown for a non-OK response (reads `Retry-After` seconds) and by the idle watchdog (`kind: 'stalled'`); the message text stays English. The Ask page never shows it (it shows the mapped row below), but the document chat (`DocQAChat`, `components/intelligence/DocQAChat.tsx:138`) prints `e.message`, so the watchdog sentence ("The answer stream went quiet for 90s and was closed. Try asking again.") does reach that surface and keeps its full text; moving `DocQAChat` to `classifyAskError` is a follow-up. |
| `lib/askWhen.ts`, `lib/groupConversations.ts` | | `askWhen(updatedAt: string \| '', now): string` (today: time `{hour:'numeric',minute:'2-digit'}`; yesterday: `RelativeTimeFormat` `numeric:'auto'`; same year: `{month:'short',day:'numeric'}`; else with year; empty: `ask.just_now`; all on `intlLocale()`); `groupConversations(list, now): { today; earlier }` by local calendar day. |

`UIMessage` gains `error?: AskErrorKind`, `waitSeconds?: number` and `question?: string` (the asked text, so Try again can re-send it). The orchestrator in the route keeps its state machine, the handoff effect and the prefill logic character for character; only markup and the error mapping change.

### 5.3 Data mapping

| Field or action | Source | Status |
|---|---|---|
| Conversations, Today / Earlier, filter by title | `getAskHistory()` (newest 30); grouping and filter client-side | EXISTS |
| Open a conversation | `getAskHistory({ conversationId })` → messages with `citations` | EXISTS |
| Scope select (All workspaces + each workspace) | `getWorkspaces()`; `scope: 'global' \| 'workspace'`, `workspace_id` | EXISTS |
| Ask, stream, citations, follow-ups | `streamQA({ question, scope, workspaceId, conversationId, onEvent })` | EXISTS |
| Source chips with page and link | `Citation.document_title`, `page`, `marker`, `workspace_id`, `section_path` | EXISTS (no sheet name: `section_path` is the fallback ref) |
| Copy answer | `copyText(m.content)` | EXISTS |
| "From N documents in X" | distinct citation documents + scope label | EXISTS (client) |
| Helpful / Not helpful | none for `/qa` messages | HIDDEN `ask.feedback`, BB-501 |
| Search of older than 30 questions | none | not drawn; BB-508 (non-blocking) |

### 5.4 Behaviour and keyboard

- **Composer.** Default (same as the dashboard Ask card; the user may override at review): Enter sends; Shift+Enter inserts a newline; Ctrl/Cmd+Enter also sends (the old gesture keeps working); Enter while an input method is composing never sends (`isComposing` in Chromium and Firefox, `keyCode` 229 in Safari). Empty or whitespace-only text sends nothing. While an answer streams the Send button is disabled and Enter does nothing (the text stays). The text is still cut at `MAX_QUESTION_LEN` (4000). After sending, the field is cleared and keeps focus.
- **New question** clears the thread and the composer, selects the scope again, and focuses the composer. **Opening a conversation** keeps focus on its list item, sets `aria-pressed`, scrolls the thread to the end and updates the `h1`; an `sr-only` polite status says `ask.opened`. While an answer streams, New question and opening another conversation show `notify.info(ask.busy)` instead of silently doing nothing (new-question during a stream used to let the old stream re-adopt its conversation afterwards).
- **List.** Tab walks New question, the search field, then each item; Enter and Space open; Esc in the search clears it (`SearchInput`). **Scope** is editable only before the first send, and stays locked once a question is on screen, even one refused before a conversation existed (the one exception is a stream that came back with nothing at all, which tied the question to no scope); an existing conversation shows its stored scope, disabled.
- **Thread.** Stays pinned to the newest turn only while the reader is within 64px of the end; scrolling up releases it. `streaming` sets `aria-busy` on the answer; chunks are not announced; the pending row is a `status`, and an `sr-only` status says `ask.answer_ready` when the answer completes. Opening a conversation that fails to load restores the previous thread and shows `notify.error(ask.load_failed)`.
- **Unchanged on purpose:** `/ask?q=` prefills the composer only and is removed from the URL; `/ask?workspace=<id>` (added by SP3 for "Ask this workspace") only preselects the scope of a new question, the same way; `history.state.askQuestion` (from the dashboard card) is asked once per history entry; both keep their tests.

### 5.5 States

| State | Rule |
|---|---|
| History loading / error / empty / no match | five skeleton items; `ErrorState size="sm"` "Couldn't load your past questions" with Retry (today an error reads as "No conversations yet"); "No past questions yet."; "No past questions match." |
| History at the server cap | footer note (12 muted) when 30 items return: "Showing your 30 most recent questions." |
| Conversation loading | three skeleton turns (user bubble 40% width, assistant three lines), `aria-busy="true"` |
| Empty thread | `AskHero`; the four suggestion buttons keep today's behaviour (send on click, disabled while streaming) and take the canvas wording through the existing `ask.examples.q1–q4` keys |
| Pending, streaming, done | `PendingAnswer` until the first chunk (citation chips already show when their event arrives first); then the Markdown grows in place; `done` swaps in `full_text` and `citations` and shows `AnswerActions` |
| Error | `AskErrorRow` under any partial text, in the assistant's place; Try again re-asks `question` as a new turn (the failed turn stays, on the page; a turn the server never saw is gone on reload); no toast on top of it. After `session` the page reads nothing, so the row and the question stay on screen: the client's 401 handling would otherwise leave for `/login` at once |

| Kind | Trigger | Message (en) |
|---|---|---|
| `rate_limited` | HTTP 429 | "You're asking faster than we can answer. Try again in {{count}} seconds." (`Retry-After` present) / "You're asking faster than we can answer. Wait a moment and try again." |
| `session` | 401 | "Your session has ended. Sign in again to keep asking." |
| `license` | 402 | "Ask isn't included in your license." |
| `forbidden` | 403 | "You don't have access to that workspace." |
| `server` | 5xx | "Ask is unavailable right now. Try again in a moment." |
| `network` | fetch `TypeError` | "Can't reach the server. Check your connection and try again." |
| `stalled` | 90s idle watchdog | "The answer stopped arriving and was closed. Try again." |
| `generation` | SSE `error` event (the server's English text is not shown) | "The answer couldn't be generated. Try again." |
| `generic` | anything else | "Something went wrong. Try again." |

### 5.6 RTL and bidi

The list sits at the inline start (`border-e`), the user bubble at the inline end (flex `justify-end` follows direction), the assistant tile before its text, Send at the inline end; the Send glyph is ArrowUp and is not mirrored. Markdown lists use `ps-5`, quotes `border-s`. `h1`, conversation titles, bubbles and the answer wrapper carry `dir="auto"`, so an Arabic question in the English UI (or the reverse) aligns by its own script. Workspace names, citation titles and page refs are `<bdi>`; `[N]` markers are `dir="ltr"`. The keyboard hint is a `<Trans>` with `Kbd dir="ltr"` for Enter and Shift. The history `Sheet` opens from the inline start. Dates and times come from `askWhen`, Latin digits.

### 5.7 Kept features

| Feature | Pattern (SP1 §9.5) | Place |
|---|---|---|
| History, new chat, per-conversation scope | restyled in place | `ConversationList`, scope select in `AskHeader` |
| Workspace scope for new chats | restyled in place | header `Select`; badge in the composer |
| Citations: marker, grouped by document, page, link by `workspace_id` | restyled in place | `CitationChips` |
| Streaming with idle watchdog | restyled in place | `PendingAnswer`, `AskErrorRow` |
| Example questions | restyled in place | `AskHero` |
| Character cap and counter | restyled in place | `AskComposer` (counter from 3000) |
| Ctrl/Cmd+Enter to send | kept alongside Enter | `shouldSendOnKey` |
| Dashboard handoff, `?q=` prefill | unchanged | route orchestrator |
| Page description line ("answers cite the source pages") | folded into the hero lead | `AskHero` |

### 5.8 Strings (`common`, en + ar in the same commit)

Existing keys keep their names: `ask.title`, `placeholder`, `new_chat` (value "New question"), `no_conversations` (value "No past questions yet."), `all_workspaces`, `hero_title` ("Ask about your documents"), `hero_desc` ("Answers come from the documents you can see, with links back to the source."), `examples.q1–q4` (the artboard's four questions), `send`, `failed`. `thinking` and `send_hint` are replaced by `searching_all`, `searching_ws` and `hint`. New: `new_title`, `search_history`, `history_label`, `group_today`, `group_earlier`, `no_match`, `history_error`, `history_limit`, `just_now`, `scope_label`, `scope_fixed`, `workspace_fallback`, `thread_label`, `opened`, `busy`, `load_failed`, `answer_ready`, `sources`, `copy_answer`, `copied`, `from_documents` (plural), `citation_page`, `citation_pages`, `open_document`, `untitled_document`, `send_aria`, `question_label`, `history_open`, `counter`, `try_again`, `error.{rate_limited, rate_limited_wait (plural), session, license, forbidden, server, network, stalled, generation, generic}`; reserved for BB-501: `helpful`, `not_helpful`.

### 5.9 Tests

- **Unit.** `-ask.query-param.test.tsx` unchanged and green. New `-ask.page.test.tsx`: grouping and filter, scope locked after the first turn, Enter / Shift+Enter / Ctrl+Enter / IME (`isComposing`, `keyCode` 229), 429 with and without `Retry-After`, SSE error, Try again, New question during a stream, history error with Retry. Table tests for `askWhen`, `groupConversations`, `classifyAskError`, `shouldSendOnKey`; `api/__tests__/doc-qa.stream.test.ts` for `QAStreamError`; component tests for `CitationChips` (grouping, range collapse, unlinked chip), `AnswerActions` (copy; no thumbs while `ask.feedback` is off), `AskComposer` (counter thresholds); `AskCard.test.tsx` stays green on the shared helper.
- **a11y.** `expectNoAxeViolations` on the page with a conversation, a pending answer and an error row, light, dark, RTL; the sheet open.
- **E2E.** `37-rag-citation` retargeted (page text `p.3` becomes `/p\. ?3/`; the fixme'd feedback tests stay fixme'd until BB-501); new `62-ask-chat.spec.ts` (history, Enter to send, 429 inline message, Arabic bubble side); `70-a11y` adds `/ask`; `72-rtl-geometry` adds `/ask` to `ROUTES`.

## 6. Clauses (`routes/_authenticated/clauses/index.tsx`)

### 6.1 Layout

`PageLayout fill`: `PageHeader` (title "Clauses", lead "Approved wording your team can reuse in contracts.", action New clause, primary) then one card (r14, border, `shadow-sm`, `flex min-h-0 flex-1 overflow-hidden`) with three panes separated by 1px dividers, each scrolling on its own.

| Pane | 1440 | 1180 | 390 |
|---|---|---|---|
| Filters (`ClauseFilterNav`) | 220, `p-2`, from 1241px | hidden; `ClauseFilterSelects` sit in the list header | hidden; same selects |
| List | flex (about 492) | flex (about 450) | full width, `max-h-[520px]`, own scroll |
| Detail (`InspectorPane` 440) | 440, `border-s` | 440 | stacked below the list (`border-t`), full width; page scrolls |

Below 901px `fill` is off and the card is a column. The list header (`px-4 py-3`, `border-b`, gap 10) holds the `SearchInput` (full width, label "Search clauses"), then a row with the status `SegmentedControl` (size `sm`) and the inline `ResultSummary`.

### 6.2 Components

Route search (`validateSearch`, changes use `replace: true`): `{ jurisdiction?: string; tag?: string; status?: 'approved' | 'draft'; clause?: string }` (strings cut to 100 characters; `clause` must look like a UUID or is dropped). The search text `q` and the dialogs stay in component state.

| Component | Path (`components/clauses/`) | Props / contract |
|---|---|---|
| `useClauseLibrary` | `useClauseLibrary.ts` | `listClauses({ limit: 200 })`, key `['clauses','library']`, `staleTime` 15s; returns `{ clauses, total, complete: clauses.length >= total, isLoading, isError, refetch }`. When not `complete`, the list shows `clauses.list_capped`, and a non-empty search, a `jurisdiction` and a `tag` also go to the server, joined with the loaded rows' matches (server rows first, no repeats). Status and "No jurisdiction" stay on the client: the latter has no server form. |
| `matchClauses` | `clauseFilters.ts` | `matchClauses(clauses, { q, jurisdiction, tag, status }): Clause[]`: case-insensitive substring of `q` over name, body, jurisdiction and tags; the other filters are exact; order kept (server order, newest update first). Counts for the nav ignore `q` (as the artboard); status counts honour jurisdiction and tag. |
| `clauseStatus` | `clauseStatus.ts` | `ClauseStatus = 'approved' \| 'draft'`; `clauseStatusOf(c)` = `approved_at ? 'approved' : 'draft'`; `CLAUSE_STATUS_TONE = { approved: 'chart-2', draft: 'muted' }`; `ClauseStatusBadge({ status, size })` = `StatusBadge` (`sm` 20px in the list, `md` in the detail). The map reuses the lifecycle words and tones on purpose (SP1 §5); `in_review` is reserved for BB-507. |
| `ClauseFilterNav` | `ClauseFilterNav.tsx` | `{ clauses; jurisdiction?; tag?; onChange({ jurisdiction?, tag? }) }`: `SubNav size="sm" mode="filter" idleTone="foreground"` (34px items, counts as `CountPill`). Items: "All clauses" (clears both), then group "Jurisdictions" (each value, plus "No jurisdiction" when any clause lacks one), then group "Tags" (by count, then alphabetical). Jurisdiction and tag combine with AND, as today's two selects do. A "Categories" group goes first when `can('clauses.category')`. |
| `ClauseFilterSelects` | `ClauseFilterSelects.tsx` | today's `FilterSelect` pair (sentinel `__all__`), `Select` 36px, shown below 1241px in the list header. |
| `ClauseList` | `ClauseList.tsx` | `{ items; selectedId?; onSelect(id); isLoading; isError; onRetry; emptyKind: 'library' \| 'filtered'; onClearFilters; onCreate }`; a `<ul aria-label="Clause list">` with a roving tabindex. Row `px-4 py-3.5 border-b gap-1.5`: title 14/20 600 (truncate, `dir="auto"`) + `ClauseStatusBadge sm`; excerpt 13/18 muted, two lines; meta 12/16 muted `{jurisdiction or "No jurisdiction"} · v{version}`. Hover `bg-muted/60`, selected `bg-selected` + `aria-current="true"`; the row button's `::after` covers the row; focus ring inset 2px. |
| `ClauseDetail` | `ClauseDetail.tsx` | `{ clause; canManage; onEdit(); onApprove(); onRevoke(); onDelete(); onClose() }` in `InspectorPane` (`width={440}`, `aria-label` "Clause details", `footer` and `padding={20}`, SP1 6.21). Header `px-5 pt-5 pb-4`: jurisdiction `Badge secondary` + `ClauseStatusBadge md`, tag chips (secondary 11px, Tag icon), h2 20/28 600 −0.02em, meta 12/16 muted "v{n} · Updated {date}" + " · Approved {date}" + " · Used in {n} documents" (the last once usage has loaded). Sections `px-5 py-4 gap-5`: Standard wording (h3 14/20 600; Copy ghost xs toggling to "Copied" for 2s inside an `aria-live` span; blockquote r10 `bg-muted px-4 py-3.5` 14/23 `whitespace-pre-wrap` `dir="auto"`; caption "{n} characters"), `<Capable cap="clauses.fallback">` Fallback position, `<Capable cap="clauses.guidance">` When to use it (bordered r10 box), `ClauseUsage`. Footer `px-5 py-4 border-t gap-2`: admins see Approve (primary, flex-1) on a draft or Revoke approval (outline, flex-1) on an approved clause; everyone sees Edit (outline); `KebabMenu` (outline, label "More actions for {name}"): Copy wording, Delete (destructive, separator before). `Close` (ghost icon) shows only below 901px. |
| `ClauseUsage` | `ClauseUsage.tsx` | `{ clauseId }`; `getClauseVariations`. "Used in": document links (`FileText` 16, ghost sm, truncate) to `/workspaces/$workspaceId/documents/$documentId`, first 5, then a "Show N more" button; "Variations in use": today's per-group row (`{n}×`, `{min}–{max}%`, two-line sample, document links), shown when the query returns groups. |
| `CreateClauseDialog`, `EditClauseDialog` | `ClauseDialogs.tsx` | moved as they are (fields, validation, mutations, version bump) onto the SP1-restyled `Dialog`; every literal moves to `t()`; `dir="auto"` on name, body and tags; the body field leaves `font-mono` (no Arabic glyphs) for the sans stack at 14/22. |

### 6.3 Data mapping

| Field or action | Source | Status |
|---|---|---|
| List, search, jurisdiction, tag, version, tags | `listClauses` (`limit: 200`; `q`, `jurisdiction` and `tag` only when capped; the two filters match exactly as stored) | EXISTS |
| Status Approved / Draft | `approved_at` | EXISTS |
| Approve / Revoke (admin, owner) | `approveClause`, `revokeClauseApproval`; role from `useAuthStore` | EXISTS |
| Create, edit (bumps version), delete | `createClause`, `patchClause`, `deleteClause` | EXISTS |
| Used in N, document links, variations | `getClauseVariations(id)` (`total_documents`, `documents`, `variations`) | EXISTS (detail only) |
| Copy wording | `copyText(body_text)` | EXISTS |
| Updated date, approved date | `updated_at`, `approved_at` | EXISTS |
| Category nav, badge, field | none | HIDDEN `clauses.category`, BB-502 |
| Fallback position, When to use it | none | HIDDEN `clauses.fallback`, `clauses.guidance`, BB-503 |
| "Used in N" on list rows, "Most used" sort | one variations call per clause today | HIDDEN `clauses.usageCount`, BB-504 |
| "by {name}" after Updated / Approved | only uuids (`created_by`, `approved_by`), no name lookup | HIDDEN `clauses.updatedBy`, BB-505 |
| Insert into a document | none | HIDDEN `clauses.insert`, BB-506 |
| In review status, "Needs review" segment | none | HIDDEN `clauses.inReview`, BB-507 |

`api/clauses.ts` gains the optional fields (`category?`, `fallback_position?`, `guidance?`, `used_in_count?`, `updated_by_name?`, `approved_by_name?`) as types only, so flipping a key later is a UI-only change.

### 6.4 Behaviour and keyboard

- **Panes.** Nav items, status segments and the Selects are ordinary Tab stops (`aria-pressed`). The list is one Tab stop (the selected row, else the first); Down/Up move focus, Home/End jump, Enter and Space select (selection writes `clause` to the URL, so a clause is linkable); selection does not follow focus, so arrowing does not fetch usage. Esc inside the detail returns focus to the selected row. Below 901px, selecting moves focus to the detail heading (`tabIndex={-1}`) and scrolls it into view.
- **Filters.** Search is local and instant (`SearchInput`, Esc clears). "Clear filters" (in `ResultSummary` and in the no-match state) resets text, jurisdiction, tag and status and returns focus to the search field. A selected clause that the filters hide stays shown in the detail.
- **Approve / Revoke** keep their mutations and toasts, and now patch the cached list so the badge and the button flip at once. **Edit** copy tells the truth about approval: a draft says "Saving bumps the clause to v{{version}}."; an approved clause adds "Changing the wording returns it to draft. An admin or owner must approve it again." (ar «تغيير النص يعيده إلى مسودة، ويجب أن يوافق عليه مسؤول أو مالك من جديد.», key `clauses.edit.approval_resets`; F2, DEF-04, already fixed by the defect branch). Saving invalidates the clause list so the badge shows Draft. **Delete** uses `ConfirmDialog` (destructive, focus on Cancel) instead of `window.confirm`: "Delete “{{name}}”?" / "It leaves the library and is no longer matched in new documents. Documents are not changed." On success the `clause` param is cleared and focus returns to the list.
- **Create** closes the dialog, selects the new clause in the URL, and focuses its row once the refetched list contains it (replaces the pending-select state).

### 6.5 States

| State | Rule |
|---|---|
| Loading | list: six skeleton rows (title 55%, two excerpt lines, meta 30%); nav: five skeleton items; detail: skeleton header and three blocks |
| Library empty | list pane: `EmptyState plain` "No clauses yet" / "Add the wording your team reuses." with New clause (primary) |
| No match | `EmptyState plain` "No clauses match" / "Try other words, or pick another filter." with Clear filters (outline). In a capped library, unless the service answered the whole filter: "No match in the clauses checked", saying an older clause may still match |
| List error | `ErrorState size="sm"` with Retry (today a failed list shows nothing) |
| Nothing selected | `EmptyState plain size="sm"` in the detail (hidden below 901px): existing `none_selected` keys |
| Selected clause gone | EmptyState "This clause is no longer available." and the `clause` param is dropped |
| Usage loading / error / none | skeleton lines; "Couldn't load usage." with Retry; "Not used in any document yet." (existing `no_uses`) |
| Mutations | buttons `aria-disabled` (they keep focus; a press is refused) and `aria-busy` while pending; failure toasts as today. A 404 reloads, and the "gone" state takes over |

### 6.6 RTL and bidi

Panes run nav, list, detail from the inline start (`border-e` / `border-s`). Clause names, excerpts, wording, tags and jurisdictions carry `dir="auto"` (contract text is often English inside an Arabic UI); `v3`, dates and counts are `<bdi>`; short jurisdiction codes (`US-CA`) are `dir="ltr"`. The Copy and Check glyphs do not mirror. The blockquote keeps `whitespace-pre-wrap` and aligns to its own script.

### 6.7 Kept features

| Feature | Pattern | Place |
|---|---|---|
| Search; jurisdiction and tag filters | restyled; nav on wide screens, Selects below 1241px | `ClauseFilterNav`, `ClauseFilterSelects` |
| Version chip, tags | restyled | list meta, detail header |
| Create, edit with version bump | restyled dialogs | header button, detail footer |
| Delete | More menu + `ConfirmDialog` | detail `KebabMenu` |
| Approve / Revoke, admin/owner only | pattern 4 of the footer | detail footer |
| Copy clause | restyled | Standard wording header, More menu |
| Usage and variations (phase 4) | extra section after "Used in" | `ClauseUsage` |
| Matched-clauses panel on documents | unchanged | `MatchedClausesPanel` (SP4) |
| Close button on the preview | kept below 901px only; the permanent pane replaces it above | `ClauseDetail` |

### 6.8 Strings and tests

`clauses.title` becomes "Clauses"; `description`, `search_placeholder` and `none_selected_desc` change value. New: `search_label`, `nav_label`, `nav_all`, `nav_jurisdictions`, `nav_tags`, `no_jurisdiction`, `status.{approved,draft}`, `segment_{all,approved,draft}`, `result_count` (plural), `list_label`, `list_capped`, `empty_title`, `no_match_title`, `no_match_desc`, `list_error`, `detail_label`, `meta`, `meta_approved`, `used_in_count` (plural), `standard_wording`, `characters` (plural), `copy_wording`, `copied_inline`, `used_in`, `used_in_more`, `used_in_error`, `variations`, `revoke_approval`, `more_actions`, `delete_title`, `delete_desc`, `delete_confirm`, `name_required`, `body_required`, `edit_desc`, `edit_desc_approved`, `saved_toast`, `not_found`; the hard-coded English in the page ("Enter a name.", "Used in N documents", "chars", "no jurisdiction") all move to keys.

Tests: new `-clauses.page.test.tsx` (URL state round trip, filters AND, status counts, roving keys, Esc to list, admin vs member footer, delete through the dialog, create selects the new row, capped list uses the server query), `clauseFilters`, `clauseStatus`, `ClauseList`, `ClauseDetail` (hidden sections absent while their keys are off; Copy/Copied), `ClauseUsage`; axe in light, dark, RTL at the three widths; E2E new `63-clauses-library.spec.ts`; `70-a11y` adds `/clauses`; `72-rtl-geometry` adds `/clauses`. `MatchedClausesPanel.test.tsx` untouched.

## 7. Reports (`routes/_authenticated/reports.tsx`)

### 7.1 Layout

`Tabs` (value from the URL: `?tab=overview|custom`, default `overview`; `?range=12m|6m|ytd`, default `12m`; both set with `replace: true`) wraps `PageLayout`. Header: title "Reports"; lead per tab ("How documents move through your workspaces, over the last 12 months." / "…over the last 6 months." / "…so far this year."; Custom keeps `reports.description`); actions per tab (7.4). Toolbar: `TabsList` "Overview" and "Custom report", shown to admin and owner only (everyone else sees the Overview alone, as the builder is admin-gated server-side).

| Overview block | 1440 | 1180 | 390 |
|---|---|---|---|
| Grid | `grid grid-cols-12 gap-4` | same | same |
| KPI cards (4) | `col-span-3` each | `col-span-6` (2 by 2, from 801px) | `col-span-12` |
| Documents added | `col-span-8` | full row | full row |
| Highlights | `col-span-4` | full row | full row |
| Breakdown | `col-span-5`, from 1401px | full row | full row |
| Workspace summary | `col-span-7`, from 1401px | full row | full row; table `min-w-[640px]` scrolls inside the card |

Documents added and Highlights share a row from the `wide` breakpoint (1181px). Breakdown and the Workspace summary share one only from 1401px (`min-[1401px]:col-span-5` and `-7`), because seven columns do not give the table its 640px until then: at 1280 it would have 570, with "Created" cut and no cue that it scrolls. From 1181 to 1400 each takes a full row, the layout drawn at 1180. From 1401 Breakdown keeps its own height (`min-[1401px]:self-start`), so a long table cannot stretch it into a tall blank card.

Cards use the `WidgetCard` frame (r14, border, `shadow-sm`, `px-6 py-5`, h2 16/20 600 −0.01em, subtitle 14 muted 4px below). KPI cards: `px-5 py-[18px]`, gap 10, label 14/500 muted, value 28/32 600 −0.025em tabular, note 14 muted. Range `Select` is 180 wide (label `sr-only` "Date range"); at 390 the actions wrap and the select takes the row.

### 7.2 Components

Extractions that keep the dashboard unchanged (their tests stay green): `dashboard/DocumentsAddedBars.tsx` (`{ points: Point[]; ariaLabel: string; height?: number /* 180 */; tableCaption: string; columnLabels: [string, string] }`: the Recharts bars with their RTL handling plus the hidden `ChartDataTable`, lifted out of `DocumentsAddedChart`); `BreakdownList` exported from `dashboard/BreakdownBars.tsx` (the `<ul>` of name, `CountShare` and 8px bar); `sumDocumentCounts(workspaces): number \| undefined` in `dashboard/metrics.ts` (the `Number()` coercion and the "any non-finite means unavailable" rule now inlined in `KpiStrip`).

| Component | Path (`components/reports/`) | Props / contract |
|---|---|---|
| `useReportsOverview` | `useReportsOverview.ts` | `(range: ReportRange): Overview`. Composes `useDashboardMetrics()` (same query key, so the dashboard's cache is reused) and `useQuery(['workspaces'], getWorkspaces, { staleTime: 60_000 })`. `activity = sliceRange(metrics.activity, range, now)` (`reportsRange.ts`: 12m all 12 points, 6m the last 6, ytd the last `UTC month index + 1`). Returns `kpis`, `activity`, `lifecycle`, `fileTypes`, `contributors`, `workspaceRows`, plus `loading`, `error`, `unavailable` per source (facets, workspaces) and `refetch`. |
| `OverviewKpis` | `OverviewKpis.tsx` | four static `KpiCard`s (no icon, no sparkline; SP1 6.23): **Documents** `sumDocumentCounts`, note "Across {{count}} workspaces"; **Workspaces** `workspaces.length`, note "{{shared}} shared · {{private}} private" (shared = `Number(shared_with_count) > 0`); **Drafts** the `draft` lifecycle bucket, note `formatPercent(draft / lifecycleTotal)` "of documents" or "No drafts"; **Awaiting approval** the `in_review` bucket (lifecycle keys go through `normalizeLifecycleState`, SP1 §5), note "Documents in review" or, at 0, "Nothing in review" (default: the figure is documents in review from the search index and the caption says so; a tenant-wide approval-task count needs BB-703; the user may override at review). A failed source puts only its own cards in the `kpi-failed` state. |
| `DocumentsAddedCard` | `DocumentsAddedCard.tsx` | `{ points; rangeLabel: string; state }`; `WidgetCard` titled "Documents added", subtitle "Indexed documents per month, {{rangeLabel}}", `action` = caption "In this period" (12/16 muted) over the total (20/28 600 tabular); body `DocumentsAddedBars height={220}`; `aria-label` from `reports.chart_aria` (count, total, range, busiest month). `rangeLabel`: first and last month as `{month:'short', year:'numeric', timeZone:'UTC'}`, the first without its year when both fall in one year ("May – Oct 2026"). |
| `HighlightsCard` | `HighlightsCard.tsx` + `highlights.ts` | `computeHighlights(input, now): Highlight[]` (pure; `Highlight = { id: 'timing' \| 'lifecycle' \| 'concentration'; icon: LucideIcon; titleKey; noteKey?; values }`); rows are a 32px `bg-muted` tile (CalendarDays, FilePen, PieChart) + title 14/500 + note 12/16 muted, gap 12, list gap 14. |
| `BreakdownCard` | `BreakdownCard.tsx` | `WidgetCard` "Breakdown", subtitle `reports.breakdown_sub` ("Share of the {{count}} documents"; count = that group's own total), `action` = `SegmentedControl size="sm"` named "Group by" (Workspace, File type, Contributor); body `BreakdownList` over: workspace slices from `Number(document_count)` (top 8 + "Other" via `withOther`); file type and contributor from the facet slices (top 5 + "Other" with the facet total). |
| `WorkspaceSummaryCard` | `WorkspaceSummaryCard.tsx` | `DataTable` `density="regular"` `minWidth={640}` in a card with header "Workspace summary" / "Documents, members and access per workspace" and a ghost sm link "Workspaces" (ArrowRight, mirrored) to `/workspaces`. Columns (`meta.width`): Workspace (2fr, min 180; link to `/workspaces/$workspaceId`, name 14/500 truncate `dir="auto"`, description 12/16 muted), Access (110; existing `WorkspaceAccessBadge`), Documents (120; tabular count + 72×6px bar, `--chart-1`, width = count ÷ largest), Members (80, end-aligned), Created (110, `formatDate`). Sortable on Workspace, Documents, Members, Created; default Documents descending. |
| `overviewCsv.ts` | | Default: one file (the user may override at review). `buildOverviewCsv(overview, range): QueryResult` in long form, columns `section,label,value`; sections `kpi`, `documents_added` (label `yyyy-mm`), `workspace`, `file_type`, `contributor`; serialised by the existing `toCSV` (formula-injection safe) and saved with a new `downloadCsv(filename, text)` in `lib/download.ts` (the Custom tab uses it too); file `sedoc-overview-{range}-{yyyy-mm-dd}.csv`. |
| `ReportBuilder` and parts | `ReportBuilder.tsx`, `BuilderChip.tsx`, `ResultChart.tsx`, `SummaryTiles.tsx`, `SaveReportDialog.tsx` | the page's current builder, split out of the 869-line route with state in `useReportBuilder()` (route level), so switching tabs never loses the query, result or loaded report; the Custom panel is `forceMount` and hidden when inactive. |

**Highlight rules** (first match per row; at most three rows, in this order; none matching shows `reports.highlights_none`). Month names are long month plus year when the range spans a year boundary; workspace names are isolated with `isolate()` (SP1 `lib/bidi.ts`, §9.6).

| Row | Condition on the selected range | Title / note |
|---|---|---|
| timing | period total 0 | "No documents were added in this period" / "Try a longer range." (omitted on 12m) |
| | exactly one month has documents and total ≥ 2 | "All {{count}} documents arrived in {{month}}" / "Nothing has been added since {{month}}." (omitted when that is the current month) |
| | busiest month holds ≥ 50% and total ≥ 4 | "Most documents arrived in {{month}}" / "{{count}} of {{total}} documents." |
| | otherwise | "{{month}} was the busiest month" / "{{count}} documents added." |
| lifecycle | every document is `draft` | "Every document is still a draft" / "None has been submitted for approval yet." |
| | draft share ≥ 50% | "{{percent}} of documents are drafts" / "{{count}} of {{total}} documents." |
| | `in_review` > 0 | "{{count}} documents are waiting for approval" / "Open Tasks to see who they are waiting on." |
| | `active` share ≥ 50% | "Most documents are approved" / "{{count}} of {{total}} documents." |
| concentration | at least 2 workspaces and the largest holds ≥ 50% | "{{percent}} of the library is in {{name}}" / "{{count}} of {{total}} documents." plus, when some workspaces are empty, "{{name}} has none yet." (one) or "{{count}} workspaces have none yet." |

### 7.3 Data mapping

| Field or action | Source | Status |
|---|---|---|
| Documents, Workspaces counts; Access, Members, Created, description | `getWorkspaces()` (`document_count`, `member_count`, `shared_with_count`, `created_at`, `description`) | EXISTS |
| Drafts, Awaiting approval (documents in review), lifecycle shares | `useDashboardMetrics().lifecycle` (facet `lifecycle_state`) | EXISTS |
| Documents added per month, period total, busiest month | facet `created_at` through `monthSeries` | EXISTS |
| File type and contributor breakdown | facets `doc_type`, `author` | EXISTS |
| Highlights | computed from the three sources above | EXISTS (client) |
| Export CSV (Overview) | `buildOverviewCsv` + `toCSV` | EXISTS (client) |
| Schedule (Overview) | saved reports schedule only a query | HIDDEN `reports.scheduleOverview`, BB-509 |
| Custom report: datasets, run, saved reports, schedule, CSV | `listDatasets`, `runQuery`, `listReports`, `createReport`, `updateReport`, `deleteReport`, `toCSV` | EXISTS |

### 7.4 Behaviour and keyboard

- **Header actions.** Overview: range `Select`, then Export CSV (primary; disabled until the data has loaded). Custom: CSV (`export-csv`), PDF (`window.print()`), Save or Save changes (`save-report`), each disabled exactly as today. The Schedule button of the artboard stays hidden (D6); scheduling remains in the Save dialog.
- **Range** applies to the chart, the period total, the timing highlight and the lead; the KPIs, breakdown and table describe the present and say so in their subtitles. Select: arrows, Home/End, type-ahead (Radix); the change is written to the URL.
- **Tabs.** Arrow keys follow the document direction (`DirectionProvider`), Home/End jump, activation on focus. Both panels stay mounted; the inactive one is `hidden`.
- **Breakdown group** is a `SegmentedControl` (Tab to the group, Space or Enter to press, `aria-pressed`); switching does not refetch. **Table** sort headers are buttons with `aria-sort`; the name cell is the row's link. The chart is not focusable; its `aria-label` and the hidden data table carry the figures.
- **Custom report** keeps every behaviour: dataset change resets the builder, at most three group-bys (now `notify.error(reports.at_most)`), presets, chart type group (`chart-table|bar|line|pie`), opening a saved report loads and runs it, a stale-result guard (`resultDimCount`). Deleting a saved report uses `ConfirmDialog` (destructive) instead of `window.confirm`. `ResultChart` drops its eight hex colours and the `#286c4c` series for `useChartTheme()`: bars and lines use `--chart-1`, categories use `--chart-1…5`, and the donut folds everything past five into a neutral "Other" (it folded past six before).

### 7.5 States

| Block | Loading | Empty | Error |
|---|---|---|---|
| KPI cards | skeleton numeral (`KpiCard` default) | n/a (0 is a value) | `kpi-failed` per card; if both sources fail the strip becomes one `ErrorState` with Retry (the `KpiStrip` rule) |
| Documents added | title and a 220px skeleton | no documents in the range: "No documents were added in this period." (`EmptyState plain sm`) | `ErrorState sm` + Retry; facets stripped above one million documents: `FACETS_UNAVAILABLE_KEY` text, not "empty" |
| Highlights | three skeleton rows | `reports.highlights_none` | muted "Highlights unavailable." + Retry |
| Breakdown | four skeleton bars | "No documents yet." | `ErrorState sm` + Retry; the Workspace group depends on workspaces, the others on facets |
| Workspace summary | `DataTable isLoading` (five rows) | `EmptyState plain sm` "No workspaces yet." with a link to Workspaces | `DataTable error` with Retry |
| Custom: results | run in flight: previous result at opacity .6 (as today) | "Build your first report" with presets; "No rows matched." | `ErrorState sm` with Retry (re-runs the last query) beside the existing toast; a 403 reads "Custom reports need an admin." |

### 7.6 RTL and bidi

`DocumentsAddedBars` already mirrors: the month axis is `reversed` and the value axis moves to the inline end under RTL; bar labels follow each bar's own box. Breakdown bars fill from the inline start (`.dash-grow` flips its origin). The table uses logical padding, starts scrolled at the inline start, and its sort arrows do not mirror. Workspace names and descriptions are `dir="auto"`; names inside highlight sentences are isolated; months, ranges and numbers come from `intlLocale()` (Latin digits). The Custom builder rail sits at the inline start; its date inputs are `dir="ltr"`.

### 7.7 Kept features

| Feature | Pattern | Place |
|---|---|---|
| Query builder: dataset, group-by (3), measure, filters, time range, Run | extra tab (pattern 2) | Custom report → `ReportBuilder` |
| Presets, chart types, summary tiles, result table | extra tab | Custom report |
| Saved reports: list, open and run, update, delete, schedule icon | extra tab | Custom report rail |
| Save with schedule (cron or interval, channels) | extra tab | `SaveReportDialog` |
| CSV (client, formula-safe), print to PDF | per tab | header actions |
| Fixed overview: KPIs, documents added, highlights, breakdown, workspace table | new, default tab | Overview |

### 7.8 Strings and tests

New under `reports`: `tab_overview`, `tab_custom`, `tabs_label`, `lead_12m|6m|ytd`, `range_label`, `range_12m|6m|ytd`, `export_csv`, `kpi_{documents,workspaces,drafts}` with plural notes, `kpi_in_review_note`, `kpi_nothing_in_review` (the "Awaiting approval" label reuses the dashboard's `dashboard.kpi.awaiting_approval`), `added_title`, `added_sub`, `in_period`, `chart_aria` (plural), `added_empty`, `highlights_{title,sub,none}`, `hl.*` (one key pair per rule row above, plural where a count appears), `breakdown_title`, `breakdown_sub` (plural), `group_label`, `group_{workspace,type,contributor}`, `ws_{title,sub,link}`, `col_{workspace,access,documents,members,created}`, `unavailable`, `load_error`, `admin_only`; builder literals that were English in code move to `at_most`, `to`, `distinct_values`, `chart_title`, `delete_report_title`, `delete_report_desc`; `v.toLocaleString('en-US')` and the `formatAxis` literals move to `formatNumber`.

Tests: new `-reports.page.test.tsx` (tab and range in the URL, a member sees no Custom tab, the builder keeps its result across tab switches), table-driven `highlights.test.ts` (every row and the 49.9/50% and 3/4-document boundaries), `reportsRange.test.ts`, `overviewCsv.test.ts` (leading `=` is prefixed), `OverviewKpis` (int64 strings, one failing source), `WorkspaceSummaryCard`, `BreakdownCard`, `ReportBuilder` (today's behaviours), axe in light, dark, RTL at the three widths. Existing `DocumentsAddedChart.test.tsx`, `widgets.test.tsx`, `KpiCard.test.tsx` and `analytics.csv.test.ts` stay green. E2E: `70-a11y` "reports builder with results" now opens `/reports?tab=custom` and a new "reports overview" scan mocks `/search` facets and `/workspaces`; `72-rtl-geometry` adds `/reports`; new `64-reports-overview.spec.ts` (range, tab switch keeps the result, CSV content).

## 8. Backend backlog

SP5's block is `BB-501…` (SP1 9.4); these rows exist in `docs/superpowers/specs/redesign-backend-backlog.md` and SP5's plan updates them. Every key below is `enabled: false` in `lib/capabilities.ts` with its id.

| Id | Feature | Backend needed | Key | Control that stays hidden |
|---|---|---|---|---|
| BB-501 | Ask answer feedback | `POST /api/v1/intelligence/qa/messages/{message_id}/feedback` `{ feedback: 'up' \| 'down', note?: string (≤1000) }` → `{ status: 'recorded' }` or 404; intelligence migration `qa_message_feedback(tenant_id, message_id, user_id, feedback, note, created_at, updated_at, PRIMARY KEY (tenant_id, message_id, user_id))` with RLS; the `done` SSE event gains `message_id` (the persisted assistant row), and history messages gain `my_feedback`. `/intelligence` is already routed in Kong and Vite. | `ask.feedback` | Helpful / Not helpful in `AnswerActions` |
| BB-502 | Clause category | document-service migration (next free number at implementation; 000115 at this base): `ALTER TABLE clauses ADD COLUMN category text NOT NULL DEFAULT ''` and `CREATE INDEX … ON clauses (tenant_id, category) WHERE deleted_at IS NULL`; `category` on list/get/create/patch (patch bumps the version like the other text columns); `GET /clauses?category=` | `clauses.category` | "Categories" nav group, category badge, dialog field |
| BB-503 | Fallback position, guidance | same migration: `fallback_position text NOT NULL DEFAULT ''`, `guidance text NOT NULL DEFAULT ''`; both on create/patch/get/list (optionally added to the `search_tsv` trigger) | `clauses.fallback`, `clauses.guidance` | the two detail sections, their dialog fields, and the lead sentence about them |
| BB-504 | Usage count in the list | `GET /clauses` returns `used_in_count`: distinct non-deleted documents in `clause_matches` per clause, one grouped query (no N+1); optional `sort=used` | `clauses.usageCount` | "Used in N documents" on rows, a "Most used" sort |
| BB-505 | Updated by | `clauses.updated_by uuid` written by the patch and approve handlers; responses add `updated_by_name` and `approved_by_name` (name lookup in the document service) | `clauses.updatedBy` | "by {name}" after Updated and Approved |
| BB-506 | Insert into a document | no endpoint exists; needs the OnlyOffice plugin API or a document-side insert API (excluded from ADR 0104 phases 2–4) | `clauses.insert` | primary "Insert into a document" (the footer keeps Approve and Edit; Copy stays) |
| BB-507 | Clause review state | `clauses.status text` (`draft`, `in_review`, `approved`) replacing the `approved_at` inference; `POST /clauses/{id}/submit` (any member) moves to `in_review` and creates an approver task; approve and revoke move between states | `clauses.inReview` | "In review" status and the "Needs review" segment |
| BB-508 | Ask history beyond 30 (no hidden control) | `GET /intelligence/qa/history` accepts `q`, `limit` (≤100) and a `before` cursor so Ask can search beyond 30 | none | lifts the "30 most recent" note |
| BB-508a | Clause approval integrity (no hidden control) | defect DEF-04 (fix independently of the redesign): `PATCH /clauses/{id}` clears `approved_by/at` when `body_text` changes (user decision 2026-10-27; shipped by the defect-fix branch before SP5); create, edit and delete keep today's access rule | none | the Edit copy says approval resets |
| BB-509 | Schedule the Overview | `saved_reports` gains `kind text NOT NULL DEFAULT 'query'` (`query` \| `overview`) and `params jsonb` (`{ "range": "12m" }`); the scheduler renders the Overview figures from the same reads, as the report's owner, and notifies with a link like query reports | `reports.scheduleOverview` | Schedule button on the Overview |

## 9. Relies on SP1

- Route `staticData.flush` for the Ask frame (SP1 §4).
- `SubNav` item `testId`, `heading`, label truncation, `value: null` (SP1 6.18).
- `InspectorPane` `footer` and `padding` (SP1 6.21).
- `KpiCard` without an icon (SP1 6.23).
- `ResultSummary size="sm"` (SP1 6.7).
- `fileKindColor` (SP1 6.15).
- `isolate()` from `lib/bidi.ts`, owned by SP1; SP5 does not create it (SP1 §9.6).
- `Sheet side="start"` for the Ask history (SP1 6.26).
- Backlog id block `BB-501…` (SP1 9.4).

## 10. Migration order (one commit each; en + ar strings and tests inside each)

1. Groundwork: check the SP1 amendments of section 9 landed; `lib/composerKeys.ts` (`AskCard` adopts it), `QAStreamError` and `classifyAskError`, the SP5 capability keys (rows BB-501…BB-509 already in the backlog file), optional fields in `api/clauses.ts`.
2. Ask list: `askWhen`, `groupConversations`, `ConversationList`, `AskHistorySheet`.
3. Ask thread: `UserMessage`, `AssistantMessage`, `PendingAnswer`, `CitationChips`, `AnswerActions`, `AskErrorRow`, `MessageThread`, `AskHero`.
4. Ask page: `AskHeader`, `AskComposer`, flush frame, error mapping in the orchestrator; E2E `37` retargeted, `62` added; `-ask.query-param.test.tsx` green untouched.
5. Clauses data: `useClauseLibrary`, `matchClauses`, `clauseStatus`, route search schema.
6. Clauses panes: `ClauseFilterNav`, `ClauseFilterSelects`, `ClauseList` with roving focus, the three-pane frame at 1440, 1180 and 390.
7. Clauses detail: `ClauseDetail`, `ClauseUsage`, approve, revoke, copy, delete through `ConfirmDialog`, hidden sections behind `Capable`.
8. Clauses dialogs and the remaining literals to keys; E2E `63`.
9. Dashboard extractions: `DocumentsAddedBars`, `BreakdownList`, `sumDocumentCounts`; their existing tests unchanged.
10. Reports Overview: `reportsRange`, `useReportsOverview`, `OverviewKpis`, `DocumentsAddedCard`, `highlights.ts` + `HighlightsCard`, `BreakdownCard`, `WorkspaceSummaryCard`, `overviewCsv`.
11. Reports shell: `Tabs`, URL state, per-tab header actions, `ReportBuilder` split out with `useReportBuilder`, theme palette, `ConfirmDialog`, literals to keys; E2E `64`, `70` retargeted.
12. Sweep: E2E `70`, `72`, `i18n-rtl-shell` extended to the three routes, screenshots (1440, 1180, 390; light, dark, RTL), hand-back with the backlog rows.

## 11. Risks

- **Enter now sends in Ask.** It inserted a newline and Ctrl/Cmd+Enter sent. Ctrl/Cmd+Enter keeps working, the hint says so, and the dashboard card already behaves this way.
- **Approval on edit (F2, DEF-04).** SP5 assumes the defect-fix branch is merged: a wording change clears approval. If SP5 were built first, the Edit copy would be untrue, so the SP5 plan checks for the fix before task 1.
- **Overview figures come from two sources.** Documents and the table use Postgres counts (`getWorkspaces`); Drafts, Awaiting approval, the chart and two breakdown groups use the search index, which can lag ingestion by seconds. Subtitles say which is which; above one million documents the facet cards say "unavailable", never zero.
- **Clauses filter on the client** over at most 200 rows; past that the nav counts describe the loaded rows and a note says so, and search, jurisdiction and tag go to the server (a value stored with stray spaces is then found among the loaded rows only: the service matches exactly). A read that holds more than it sends says so in the result line ("200 of 250 clauses"); with a status pressed the line counts within the rows listed, because the rest are unknown. History search covers the 30 conversations the API returns.
- **Donut and chart palette change.** Custom report donuts fold past five categories (was six) and use theme tokens, so saved pie reports look different (data unchanged).
- **Reports opens on Overview.** A bookmark to the builder needs `?tab=custom`; `70-a11y` is retargeted and nothing is deleted.
- **Flush Ask on phones.** A sticky composer inside a scrolling `main` is sensitive to on-screen keyboards; Playwright cannot show it, so the hand-back carries a manual check.
- **Highlights are heuristics.** Each sentence states only a count or share the data supports (no causes); every rule and boundary is table-tested.
- **Security rulings stay as they are.** The handoff effect, the `q` prefill, `MAX_QUESTION_LEN` and the no-image Markdown renderer are not refactored; their tests run unchanged in task 4.
- **Arabic stays behind `VITE_INCOMPLETE_LOCALES`** until SP6's last task lifts the gate (SP1 §8.1); SP5 ships its ar strings so no sweep is needed.

## 12. Open questions

None left for the user. Decided by the user on 2026-10-27: a change to a clause's wording clears its approval (DEF-04).

Decided at consolidation, each stated where it applies (the user may override at review): Enter sends as on the dashboard card (5.4); "Awaiting approval" on Reports counts documents in review from the index and is captioned so (7.2); the Overview CSV stays one file (7.2).
