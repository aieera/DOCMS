# Redesign SP4: document viewer

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 4 of 7. Binding: the SP1 spec (components §6, bare shell §8.4, conventions §9, lifecycle map §5). Reuses SP3's restyled `TagEditor`, `TagSuggestionsPanel`, `VersionHistory` and description field. Visual source: `DocumentViewer.dc.html`; gaps: `redesign-inventory.md` §3. Paths are under `web/src/` unless they start with `docs/`, `e2e/` or `services/`.

## 1. Goal

Replace the 1932-line `routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx` (11 tabs in 5 groups plus a 320–360px rail inside `AppLayout`) with the canvas viewer: bare shell, own header, thumbnails | page canvas | 380px inspector, Preview/Text/Redaction modes, zoom, pager, Original/Watermarked copies, find, the four drawn inspector tabs, and every feature the page has today in a named home (§9).

Success: matches the artboard at 1440, 1180 and 390 px in light, dark and RTL; every row of §9 is reachable; `?page=` deep links land; journeys 08, 36, 47, 48, 49, 54-pades, 55, 70, 71, 72 and i18n-rtl-* pass retargeted, 61 is new; `tsc`, lint (`lint:rtl`), vitest, build and catalogue parity stay green.

## 2. Scope

**In:** the route on `staticData.shell: 'bare'`; page-local components in `components/viewer/document/`; a react-pdf page canvas replacing the `<iframe>` original preview; the three modes, find, thumbnails, inspector; extracting today's actions for the More menu; clients `transitionLifecycle` and `redactRegions`; `DocumentViewerModal` re-pointed; en + ar strings; tests.
**Out:** backend changes (§19); PDF markup tools (`viewer/PDFViewer.tsx` and `viewer/DocumentViewer.tsx` are mounted nowhere today, so they are not a working feature; untouched); panel restyles SP3 owns; Office page images (BB-406).

## 3. Rulings and verified facts

- User decisions: SP order; keep every working feature; today's backend only, controls without one are hidden (SP1 §9.4); gaps in §19; UI in English and Arabic only. Translation targets are document languages, not UI locales, and keep today's list.
- SP1 sizes win where the artboard differs by ≤2px (toolbar segments use SegmentedControl md: 36px track, drawn 34px). After submission the badge reads "In review" and the button "Submitted for approval" (SP1 §5).
- Verified in code: GET `/documents/{id}` already returns `sha256_hash`, `current_version_id` and `permissions` (absent from the TS `Document` type; added); `POST /documents/{id}/lifecycle` has no web client and `submit_for_review` needs a version and `edit`; the "Original" PDF is a browser `<iframe>`, so pager, zoom, thumbnails and find need pdf.js (react-pdf 10.4.1 / pdfjs-dist 5.4.296, already used by `PDFLayoutViewer`); drawn-area redaction is burned in (§19.1).

## 4. Layout

`DocumentViewer` root: `flex h-dvh min-h-[620px] flex-col overflow-hidden bg-background` in SP1's bare `<main>` (`h-full` when embedded). Body `flex min-h-0 flex-1`; regions in DOM order start→end: `ThumbnailRail` (`nav`), viewer `section` "Document viewer" (toolbar, bands, canvas), `InspectorPane` (`aside`).

| Region | 1440 | 1180 | 390 |
|---|---|---|---|
| Header | one row | presence hidden (≤1180) | ≤900 Share/Download 36×36 icon-only; ≤640 tile hidden, theme moves to More; rows: Back + title, then actions |
| Thumbnails | 120px | 120px | hidden with its toggle (≤1100) |
| Viewer section | 940px (both panels) | 680px | full width, canvas min-h 560 |
| Inspector | 380px | 380px | below the canvas, full width, `border-t` (SP1 ≤900) |
| Scrolling | canvas and inspector body scroll on their own | same | the page scrolls (`h-auto min-h-dvh overflow-visible`) |

Toolbar toggles collapse either panel (state §10). Mode and copy labels go icon-only (`SegmentedControl collapseLabels`, SP1 6.3) while the viewer section is ≤1000px wide (ResizeObserver; the artboard's container query), so at 1440 with both panels open they are icons with tooltips. The 1180/1100/900/640 breakpoints are measured on the viewer root (ResizeObserver, exposed as `data-size` on the root), not the window, so the embedded Quick look modal (94vw × 92vh) follows the same rules.

## 5. Components

**SP1 components used:** `FileTypeTile` 40 (header), `LifecycleBadge` md, `StatusBadge` (translation, retention, record, WORM, OCR status), `Avatar` 22/28 and `AvatarStack` 28 (presence, uploader, comments), `KebabMenu` md ghost (More; items with `description`), `SegmentedControl` md (modes, copies; `collapseLabels`, `disabledReason`), `InspectorPane` 380 with Tabs (`columns={4}`, `stacked` in the modal), `PropertyList` labelWidth 104, `CharCountTextarea` max 500, `SearchInput` (find), `Select`, `Switch`, `EmptyState`, `ConfirmDialog`, `notify`, `Sheet` (`side="end"`: versions 440, insights 720, translation viewer), token `--canvas`. Existing, unchanged: `ErrorState`, `ThemeToggle` (layout), `DirectionalIcon`.

**Page-local** (`components/viewer/document/`, each file ≤300 lines):

| File | Export (props) | Responsibility |
|---|---|---|
| `DocumentViewer.tsx` | `({ documentId, workspaceId, embedded?: { onClose(): void } })` | loading, layout, providers; `embedded` = modal: no Back or theme, Close calls `onClose`, state in memory |
| `useViewerState.ts` | `(embedded?) → { page, mode, copy, tab, zoom, thumbs, inspector, set }` | URL search (replace) or memory; clamps page |
| `viewerSearch.ts`, `typeCaps.ts` | `parseViewerSearch(raw)`, `typeCapsOf(mime, docType)` | route `validateSearch`; §7.2 matrix |
| `ViewerHeader.tsx`, `ViewerPresence.tsx` | `({ doc, workspace, embedded })`, `({ documentId, variant: 'header' \| 'inline' })` | §6; Yjs awareness logic from `RealtimePresence` |
| `SubmitForApprovalDialog.tsx` | `({ doc, open, onOpenChange })` | §6.1 |
| `ViewerBanners.tsx` | `({ doc, versionId, isManager })` | legal hold, processing failure, OCR failure, no content, route suggestion (SP1 §9.5 pattern 4) |
| `ViewerToolbar.tsx`, `ThumbnailRail.tsx` | `({ caps, state, pageCount, wm })`, `({ source, pageCount, page, onPick })` | §7.1, §7.7 |
| `PdfSource.tsx` | `PdfSourceProvider({ url })`, `usePdf()` | one react-pdf `Document` per version (§14) |
| `PageCanvas.tsx`, `WatermarkedPage.tsx` | `({ caps, page, zoom, copy, overlays })`, `({ documentId, versionId, page, width })` | §7.3; states from `WatermarkedPreview` |
| `TextModeView.tsx` | `({ documentId, versionId, mime, page })` | §7.4 |
| `FindBar.tsx`, `useDocumentFind.ts` | `({ source, onNavigate, flavour: 'find' \| 'redact' })` | §7.6 |
| `RedactionBand.tsx`, `RedactionLayer.tsx`, `useRedactionDraft.ts` | | §7.5 |
| `ViewerInspector.tsx`, `tabs/*Tab.tsx` | `({ doc, versionId })` | §8 |
| `CustomFieldsSection.tsx` | moved from the route unchanged (`CustomFieldsSidebarSlot`, `EditCustomFieldsSheet`, `FieldRenderer`) | |

**Shared domain components touched:** `documents/DocumentActionsMenu` → logic extracted to `documents/useDocumentActions.tsx` returning `{ items: KebabItem[]; dialogs: ReactNode }` (menu API, ids and tests unchanged). Order: SP3 first adds its `context` and `inline` variants to the two existing menus (SP3 §4.2); SP4 then extracts the hook from `DocumentActionsMenu` with those variants in place, so the explorer, its context menu and the viewer's More menu share one item list; `records/DeclareRecordButton` → `DeclareRecordDialog` + `RecordStatus` (button kept as a wrapper); `records/DocumentIntegrity` → `useIntegrity(id)` (WORM query, verify result cached under `['merkle', id]`), `WormLockDialog`, `IntegrityStatus`; `viewer/PDFLayoutViewer` gains optional controlled `page`/`onPageChange` (own pager hidden when controlled); `documents/DocumentViewerModal` renders `DocumentViewer embedded` (ids kept); deleted at the switch: `viewer/DocumentPreview`, `viewer/WatermarkedPreview`, `documents/RealtimePresence`. Restyled in place, visual only: `CommentsPanel`, `DocQAChat`, `TranslationPanel`, `RetentionExemptToggle`, `DocumentTasksPanel`, `RedactionReviewPanel`, `CompliancePanel`, `EntitiesPanel`, `RelationshipsGraph`, `WorkflowTab`, `SignaturesPanel`, `OcrQualityPanel`, `OcrTextReview`.

## 6. Header (`ViewerHeader`)

`header`: `flex flex-wrap items-center gap-3 px-4 py-2.5 border-b bg-background`.
- **Back:** 36×36 ghost, radius 8, ArrowLeft (mirrored), name "Back to {workspace}". Router history back when the previous entry is in-app, else a link to `/workspaces/$workspaceId?folder={folder_id}`. Not rendered when embedded.
- **Tile:** `FileTypeTile` 40 from the MIME (`aria-hidden`).
- **Title block** `flex-[1_1_320px] min-w-0`. Row (gap 8): `h1` 16/24 600 −0.01em, truncated, `title` = full name, `dir="auto"`; `LifecycleBadge`; then, only when they have data, today's `WorkflowStatusBadge` and `ComplianceBadge` as buttons to `tab=workflow` / `tab=compliance`. Meta line 12/16 muted, 2px above, truncated: workspace link (underline, offset 3) · type (`common:mime.*`) · size · "Uploaded by {name} on {date}" (today's Deleted user / Unknown user fallbacks and tooltips).
- **Actions** `flex flex-wrap items-center gap-2`:
  - `ViewerPresence`, then a 1×20 divider (both hidden ≤1180). Alone and connected: 28px own avatar with a 9px `--chart-2` dot (2px background ring) + "Only you are viewing" 12/16 muted. Peers: `AvatarStack` 28, max 3, "{count} others viewing". Auth failure: WifiOff 14 + "Live presence unavailable". Connecting: nothing.
  - Share: outline 36, px 14, Users icon, label sr-only ≤900 → `ShareDialog`.
  - Download: outline, Download icon, `action-download` → `/api/v1/documents/{id}/versions/{vid}/download` (today's decrypt-stream alias); not rendered without a version.
  - Submit for approval: primary 36, px 16, Send icon (§6.1).
  - More: `KebabMenu` md ghost "More actions" (§6.2).
  - Theme: `ThemeToggle` (moves into More ≤640; not rendered when embedded).
  - Close: 36 ghost X, "Close document" → the folder link, or `embedded.onClose`.

### 6.1 Submit for approval
Rendered when `lifecycle_state = draft`, a version exists and `permissions.can_edit !== false`. In `in_review` it shows disabled as "Submitted for approval" with a Check icon; in every other state and under legal hold it is not rendered. Click opens `SubmitForApprovalDialog` (ConfirmDialog, primary): "Reviewers will see it as In review." plus an optional `Select` "Approval workflow" (default: the dialog keeps this pick, a kept feature, until BB-401 routes submissions; the user may override at review) (definitions from the same query as `WorkflowTab`; default "None"). Confirm runs `transitionLifecycle(id, 'submit_for_review')`, then `attachWorkflowToDocument(id, defId)` when one was picked; invalidates `['document', id]`, `['gql', 'document-detail', id]` and the workflow bundle. If the attach fails after the submit succeeded: `notify.error` "Submitted, but the workflow didn't start" with action "Open Workflow" (`tab=workflow`). 409 (no version) and 423 (hold) use `errors.*`.

### 6.2 More menu
Order (SP1 §6.20): Rename… · Move to folder… · Copy to folder… · Protect & share… · Add to task… · Manage access… (from `useDocumentActions`; its Download and Share are hidden, the header has them) · Compare with… (`CompareDialog`) · Open original in new tab (signed URL; today's iframe footer link) · Print watermarked copy (`wmDownloadUrl`, only when the copy is ready) · Declare as record… · Verify audit trail · WORM lock… · Theme (≤640 only) · separator · Delete (destructive). Declare and WORM lock: managers only (`owner | admin | compliance_officer`, today's gate); WORM lock hidden once locked. Under legal hold Move, Copy and Delete stay listed, disabled, with the reason as the item description (`KebabItem.description`, SP1 6.20). Without `can_delete` Delete is not rendered; without `can_edit`, Rename and Move are not rendered.

## 7. Toolbar, modes and canvas

### 7.1 Toolbar (`ViewerToolbar`)
48px, `flex items-center gap-1.5 px-2.5 border-b bg-background overflow-x-auto`. Icon buttons 32×32 ghost radius 8; dividers 1×20 `mx-1`. Start to end:
1. Thumbnails toggle (PanelLeft, `aria-pressed`, pressed `bg-accent`); hidden ≤1100 or when pageCount ≤ 1.
2. Modes `SegmentedControl` "View mode": Preview (FileText), Text (AlignLeft), Redaction (Eraser).
3. Spacer `flex-1 min-w-2`.
4. Pager: Previous (ChevronLeft, mirrored) · indicator `min-w-16` centred 14px tabular, "{page}" 500 + " / {count}" muted, sr text "Page {page} of {count}", `aria-live="polite"` · Next. Ends disabled.
5. Zoom: out (Minus) · reset (`min-w-[52px] h-8 px-1.5`, 14px 500 tabular "{zoom}%", name "Reset zoom, {zoom}%", title "Reset zoom") · in (Plus). Steps 50, 75, 100, 125, 150, 200.
6. Copies `SegmentedControl` "Copy shown": Original (FileText, `pdf-mode-original`), Watermarked (Stamp, `pdf-mode-watermarked`).
7. Find (Search) · inspector toggle (PanelRight, `aria-pressed`).

Controls a type cannot use are not rendered (§7.2). In Text mode zoom and copies are `aria-disabled` with the tooltip "Applies to the page view".

### 7.2 Type matrix (`typeCapsOf`)
| Type | Preview canvas | Pages, zoom, thumbs | Copies | Text mode | Redaction | Find |
|---|---|---|---|---|---|---|
| PDF | react-pdf page or watermarked image | yes | when wm status ≠ none | OCR pages | queue, draw, find & redact | yes |
| image/* | `ImageAnnotationLayer` (image, overlay, its toolbar in a 44px band) | zoom only | no | OCR if any | queue | Text mode |
| video/* | `VideoAnnotationLayer` | no | no | hidden | hidden | no |
| audio/* | `<audio controls>` card | no | no | hidden | hidden | no |
| text/*, note, wiki | `CollaborativeEditor` in a 760px card (read-only without edit) | no | no | stored file (markdown, raw HTML off, 2 MiB cap) | queue | Text mode |
| Office | card: tile, "Preview isn't available for this file type", `CoauthorEditor` (`edit-in-browser`), Download | no (BB-406) | no | OCR if any | queue | Text mode |
| other | same card without Edit | no | no | OCR if any | queue | Text mode |
| no version | `EmptyState` "No file uploaded yet" + `no-content-upload-cta` | no | no | no | no | no |

### 7.3 Preview mode (`PageCanvas`)
Canvas `bg-canvas` (SP1 §4 token), `px-6 py-8`, centred at the top, scrolls on both axes, `tabIndex=0`, `role="region"` named "Page {n} of {N}". Page width `560 × zoom / 100` px, `max-w-full`, aspect from the page viewport, radius 4, shadow `0 1px 3px rgb(0 0 0/.12), 0 12px 32px -12px rgb(0 0 0/.25)`, wrapper `dir="ltr"`.
- Original: `<Page pageNumber width devicePixelRatio={min(dpr, 2)} renderTextLayer renderAnnotationLayer={false}>`.
- Watermarked: `<img src={wmPageUrl(n)} alt="Page {n} of {N}, watermarked copy">`.
- Default copy: watermarked when its status is ready with pages, else original (today's positive gate). Status loading: "Preparing preview…" (`pdf-preview-resolving`). Processing: "Applying watermark…" (`wm-preview-processing`), polled every 4s, with "Show original". Failed or none: the Watermarked segment is disabled with its reason (`disabledReason`, SP1 6.3).
- The artboard's client-drawn "Artiflexit · Draft" stamp is not reproduced: the server burns the watermark into each page image.

### 7.4 Text mode (`TextModeView`)
Article `w-full max-w-[680px] flex flex-col gap-4 rounded-[14px] border bg-card px-7 py-6 shadow-sm`:
- Head: h2 "Extracted text" 16/22 600; "Page {n} of {N}" 12/16 muted; Copy text (outline 32, Copy icon) copies the page text.
- Info band (`bg-muted`, radius 8, py 10 px 12, 12/16 muted, Info 14): "The page's extracted text shows here, ready to search, copy or translate."
- Kept row (wraps, 12px): OCR `StatusBadge`, average char confidence, engine, `OcrQualityBadge`; Switch "Highlight entities" (default on); Switch "Layout boxes" (`ocr-show-layout`, PDFs with boxes) → `PDFLayoutViewer` controlled to `page`; Re-run OCR (`RerunOcrButton`, managers).
- Body: the page's text, `dir="auto"`, through `HighlightedText`; layout-skipped notice with "Run full layout analysis" (managers); stuck, re-queued, pending, running, failed and empty states keep today's copy and ids. Polls every 5s while pending or running.
- Under the article, same width: `OcrQualityPanel` (its jump sets `page`) and, for managers, "Recognition heat-map & correction" (`OcrTextReview`).

### 7.5 Redaction mode
- **Band** under the toolbar: `flex flex-wrap items-center gap-2.5 px-3 py-2 border-b bg-muted/60`; Eraser 16; "Redaction mode." 500 + "Draw a box over text or images to hide them, then review and apply." muted (`flex-[1_1_260px]`). Managers on PDFs also get Draw area (outline 32, SquareDashed), Find & redact (outline 32, Search) and Apply {n} redactions (primary 32, disabled at 0).
- **Queue:** entering the mode selects the Compliance tab, whose Redaction section becomes `RedactionReviewPanel` (filters, approve/reject, "Apply {n} approved": today's flow, journey 36).
- **Overlays** (`RedactionLayer`, page space, `aria-hidden`): pending regions and pending candidates 2px dashed `--destructive` on `bg-destructive/[.06]`, radius 4, with a "Pending" tag (20px, px 6, 11px 600, `bg-destructive text-background`) and a 20px remove button ("Remove pending redaction {n}"); approved candidates 2px solid `--destructive`.
- **Draw:** pointer drag on the page; boxes under 0.5% of the page are ignored. Only on pages whose pdf.js `rotate` is 0 and whose view origin is (0, 0); elsewhere Draw area is disabled with "Redaction isn't available on rotated or cropped pages" until BB-403 lands (`viewer.redactRotatedPages` then lifts the guard). Default: Draw area and Find & redact ship now behind this guard rather than waiting for BB-403; the user may override at review. Keyboard users use Find & redact or the queue.
- **Find & redact:** the find bar in its redact flavour; matches come from OCR `word_boxes` (PyMuPDF frame, same as the burn); "Mark {count}" adds them as pending regions. Hidden when the version has no word boxes; on a rotated or cropped page Find & redact is disabled with the same reason as Draw area, and matches on such pages are not marked, until BB-403.
- **Apply:** ConfirmDialog with a required reason → `redactRegions(id, { reason, version_id, regions })`, each region `{ page: n − 1, x, y, width, height }` in PDF points (normalised box × OCR `page_width`/`page_height`, else the pdf.js viewport at scale 1). On 202: "Redaction queued. The redacted copy becomes a new version."; the document is polled every 5s for up to 2 min until `current_version_id` changes, then "Redacted version ready". While either burn is queued the other Apply is disabled (BB-405).
- Leaving the mode with pending regions asks "Discard {count} pending redactions?".

### 7.6 Find (`FindBar`)
40px band under the toolbar: `SearchInput` "Find in document" (debounce 200) · "{i} of {n}" (`aria-live`) · previous/next match (ChevronUp/ChevronDown; Enter, Shift+Enter) · Close (X). Sources: original PDF → pdf.js `getTextContent`, 10 pages per idle tick, cached per version, matches marked through `customTextRenderer` as `<mark>` on `bg-chart-5/35`; watermarked copy → OCR page text, navigation only, with the note "Highlights show in the original copy and in Text mode"; Text mode → marks in the page text. Matching ignores case and diacritics (`Intl.Collator` base sensitivity); results cap at 1000 ("1000+").

### 7.7 Thumbnails (`ThumbnailRail`)
`nav` "Pages", 120px, `flex flex-col items-center gap-2.5 px-2 py-3.5 border-e bg-muted/45 overflow-y-auto`. Button: p 6, radius 8, gap 6, column, hover `bg-accent`; image 72px wide (93px tall for Letter; height from the page aspect), radius 3, ring 2px `--foreground` when current, else 1px `--border`; number 12/16 tabular, current 600 foreground, others muted 400; `aria-current="page"`; name "Page {n}". One tab stop (roving tabindex; ↑/↓, Home/End, Enter). A thumbnail renders only within the viewport ±4 (IntersectionObserver), two at a time: original → react-pdf `Page width={72}`, dpr 1.5, no text layer; watermarked → `<img src={wmPageUrl(n)} loading="lazy" decoding="async">`. The current thumbnail scrolls into view on page change.

## 8. Inspector (`ViewerInspector`)

`InspectorPane` "Document information", width 380, tabs band `px-4 py-3` with `TabsList fill dense columns={4}` (two rows of four, SP1 6.4); labels truncate with a `title`. Only the active panel mounts; each panel keeps its `ErrorBoundary`. Sections: padding 16, gap 8–12, `border-b` except the last, h2 14/20 600. Drawn sections first, kept ones after (SP1 §9.5).

| Tab | Sections |
|---|---|
| Overview | **Description**: `CharCountTextarea` rows 3, placeholder "Say what this document is and why it's here, so others can find it", saved like SP3's Details tab (blur or Ctrl/⌘+Enter, `notify.success` with Undo, refused over 500); task 9 extracts that behaviour to `documents/DescriptionField.tsx` if SP3 kept it inline; plain text when read-only. **Details** (`PropertyList` 104): Lifecycle, Type ("PDF document" + mono 11px `application/pdf` chip, `dir="ltr"`), Size, Workspace (link), Uploaded by (Avatar 22 + name), Uploaded; kept rows Class (`document_class` + `CorrectClassificationButton`), Versions ("{n} · History" → SP3's `VersionHistory`, with Restore and Upload new version, in a 440px Sheet, `open-version-history`). **Tags**: SP3 `TagEditor size="md"` (SP3 §4.4: chips 26px, 20px remove "Remove {tag}", input 32 "Add a tag" + Add, strings `common:tags.*`; empty "No tags yet. Tags make this document easier to find and filter."), then `TagSuggestionsPanel variant="callout"` (SP3). **Tasks**: `DocumentTasksPanel` ("Add task" ghost 28, 13px; dashed empty "No open tasks for this document."). Kept: **Custom fields** (`CustomFieldsSection`, self-hides without a schema) |
| Analysis | **Language & translation** (`PropertyList`): Language = detected name (`Intl.DisplayNames`) or a "Detection pending" chip; Translations = "{language} · {status}" rows, Open → `TranslationViewer` in a Sheet; "Translate to" `Select` + Translate (primary 36), disabled until a new language is picked. **Ask about this document** (Sparkles; SP3's "Ask about this file" lands here through `?tab=analysis`): `DocQAChat` (textarea rows 3 "e.g. Summarize the first chapter", Ask primary 32 with ArrowUp; answers above; a citation sets `page` and `mode=preview`). Kept: **Matched clauses** (self-hides) |
| Compliance | **Retention exemption** (`RetentionExemptToggle`: Not set/Exempt badge, sentence, "Set exemption…" for managers). **Records & integrity** (`PropertyList`): Version "v{n} · {label, change summary or 'original upload'}", Checksum (`sha256_hash`, mono 12, truncated, `dir="ltr"`, 24px Copy), Copies ("Original and watermarked" / "Original only" / "Watermarked copy rendering"); kept rows Record (`RecordStatus` with vital and freeze for managers), WORM, Audit trail (`IntegrityStatus`). **Redaction**: sentence + "Open redaction" (outline 32) → `mode=redact`; the queue in that mode. Kept: **Findings** (`CompliancePanel`) |
| Activity | **Comments** (`CommentsPanel`; header carries `ViewerPresence inline`; threads, replies, resolve, reactions and @mentions kept; composer rows 2 + Comment primary 32). **History**: timeline, 28px gutter, 8px dot (newest `--foreground`, others muted), actor 500 + `humanizeEventSummary`, time 12 muted; "Insights" ghost sm → 720px Sheet with `AuditVisualization`; `activity-feed`, `activity-empty`, `activity-error` kept |
| Entities (kept) | `EntitiesPanel` (grouped list, relabel, in-context view) |
| Relationships (kept) | `RelationshipsGraph`, 420px tall; a node opens that document |
| Workflow (kept) | `WorkflowTab` (start picker, timeline, step actions, cancel for managers) |
| Signatures (kept) | `SignaturesPanel` (validity badge, revalidate, requests) |

## 9. Kept features

| Today | Home | Pattern / why |
|---|---|---|
| Entities, Relationships, Workflow, Signatures tabs | inspector tabs 5–8 | extra tab (SP1 §9.5 names these four) |
| Compare with… | More | object action (SP1 §9.5) |
| Declare record; WORM lock; Merkle verify | More (actions) + Compliance › Records & integrity (status, vital, freeze) | SP1 §9.5 puts the actions in More; the artboard draws the section the status belongs in |
| Rename, Move, Copy, Protect & share, Add to task, Manage access, Delete | More | today's ⋮ menu, same dialogs |
| Open original in new tab; Print watermarked | More | were links inside the preview card |
| Watermarked/Original switch | toolbar copies | drawn |
| Version history (restore, labels) | Overview › Details › Versions → Sheet | today's home (the Versions row) |
| Classification correction | Details › Class | was the Type row |
| Custom fields view/edit | Overview section | extra section |
| Tag suggestions | Overview › Tags | inventory: suggestion callout lives with tags |
| Language badge; translations viewer | Analysis | drawn section |
| Q&A chat with citations | Analysis › Ask | drawn section; citations jump pages |
| Matched clauses; compliance findings | Analysis; Compliance | extra sections |
| Workflow status and compliance badges | title row | they deep-link, as today |
| OCR status, quality, re-run, layout boxes, entity highlight, heat-map correction | Text mode | they describe the extracted text |
| Redaction candidate review and apply | Redaction mode + Compliance › Redaction | drawn mode |
| Comments (threads, reactions, mentions, resolve) | Activity › Comments | drawn section |
| Activity insights (Sankey, heatmap) | Activity › History → Sheet | too wide for 380px |
| OnlyOffice "Edit in browser" | Office canvas card | where Office files have no preview |
| Live note/wiki editor | Preview canvas for text, note, wiki | it is the content (was a rail card) |
| Image and video annotation | Preview canvas | replaces the duplicate rail viewer |
| Presence | header + Activity › Comments | drawn twice |
| Banners: processing failure (+Retry), OCR failure (+Re-run), legal hold, no content, route suggestion | under the header, full width | SP1 §9.5 pattern 4 |
| `?page=` deep link; `?doctype=` (note, wiki) | `page` in Preview; kept | URL contract |
| Admin "Loading document details…" text | dropped | a diagnostic, not a feature; the single GraphQL call (journey 55) stays |

## 10. State model

URL search (`validateSearch: parseViewerSearch`; invalid values dropped; writes `navigate({ search, replace: true })` so Back leaves the viewer):

| Param | Values | Default |
|---|---|---|
| `page` | integer ≥ 1, clamped once the count is known | 1 |
| `mode` | `preview`, `text`, `redact` (falls back to `preview` when the type has none) | `preview` |
| `copy` | `original`, `watermarked` | derived (§7.3) |
| `tab` | `overview`, `analysis`, `compliance`, `activity`, `entities`, `relationships`, `workflow`, `signatures` | `overview` |
| `doctype` | `note`, `wiki` | absent |

Embedded (modal) keeps the same shape in `useState`. `uiStore` gains a persisted `viewer: { zoom: 100, thumbs: true, inspector: true }`. Local only: find query and matches, the redaction draft (per version), dialogs. Query keys reused: `['document', id]`, `['workspace', ws]`, `['gql', 'document-detail', id]`, `['download-url', id, vid]`, `['wm-status', id, vid]`, `['ocr', id, vid]`; new: `['pdf-text', vid]`, `['merkle', id]`.

## 11. Data mapping

| Field / action | Client | Status |
|---|---|---|
| title, MIME, size, uploader, dates, lifecycle, tags, description, custom fields, `sha256_hash`, `permissions`, `current_version_id` | `getDocument` (`useDocument`) | EXISTS (type fields added) |
| workspace name | `getWorkspace` | EXISTS |
| presence | `useYDoc` awareness | EXISTS |
| Share / Download | `ShareDialog`; decrypt-stream alias | EXISTS |
| Submit for approval | new `transitionLifecycle(id, action, reason?)` → `POST /documents/{id}/lifecycle` `{ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' }`; `attachWorkflowToDocument` | endpoint EXISTS, client new; routing BB-401 |
| original page, page count | `getDownloadURL` + pdf.js `numPages` | EXISTS |
| watermarked page, count, print | `getWatermarkStatus`, `wmPageUrl`, `wmDownloadUrl` | EXISTS |
| Office page images | none for browsers | HIDDEN `viewer.officePreview` (BB-406) |
| Text mode, OCR tools | `getOCR`, `rerunOCR`, `listEntities`, OCR quality/correction APIs | EXISTS |
| find | pdf.js text, OCR text | client only |
| redaction queue | `listRedactionCandidates`, `reviewRedactionCandidate`, `applyRedaction` | EXISTS |
| drawn / found regions | new `redactRegions(id, body)` → `POST /documents/{id}/redact` | endpoint EXISTS, client new |
| regions on rotated/cropped pages | — | Draw area and Find & redact DISABLED on those pages with a reason until `viewer.redactRotatedPages` (BB-403) |
| description, tags, custom fields | `updateDocument` (`useUpdateDocument`) | EXISTS |
| tag suggestions; tasks; class correction | `listTagSuggestions`/`reviewTagSuggestions`; tasks API; classify-corrections | EXISTS |
| versions | `getVersions`, `restoreVersion`, `setVersionLabel` | EXISTS |
| language, translations, ask | `getDocumentLanguage`, `listTranslations`, `requestTranslation`, `getTranslationText`, `streamQA` | EXISTS |
| retention exemption; records; WORM; audit trail | `setRetentionExempt`; records API; `getWormStatus`, `wormLock`, `getDocumentMerkleProof` | EXISTS |
| comments; history; insights | comments API + WS; GraphQL `ActivityForDocument`; `auditViz` | EXISTS |
| entities, relationships, workflow, signatures | `ner`, `contractGraph`, `workflows`, `signatures` APIs | EXISTS |

## 12. Keyboard and focus

Focus order = DOM: skip link → header (Back, workspace link, Share, Download, Submit, More, theme, Close) → banners → thumbnails (one stop) → toolbar → find or redaction band → canvas → inspector tabs → panel. Viewer keys are ignored while focus is in an input, textarea, contenteditable, `.cm-editor` or an open Radix layer:

| Key | Action |
|---|---|
| PageDown / PageUp | next / previous page once the canvas is scrolled to its end / start (native scroll before that) |
| Home / End (focus in canvas or thumbnails) | first / last page |
| `+` or `=`, `-`, `0` | zoom in, out, reset (Ctrl/⌘ ± stays browser zoom) |
| Enter / Shift+Enter (find field) | next / previous match |
| Escape | closes the innermost layer: Radix overlay → find bar (focus to Find) → active draw tool. It never closes the document or a panel; Close and the panel toggles are explicit |
| ↑/↓, Home/End, Enter (thumbnails) | move, select |
| arrows, Home/End (tabs) | Radix, direction-aware |

Page changes are announced by the indicator's live region. Hiding a panel that holds focus moves focus to its toggle.

## 13. States

| State | Rendering |
|---|---|
| Loading | header skeleton (36 Back, 40 tile, 240×16 title, 320×12 meta), six 72×93 thumbs, a 560px page at 8.5/11, tab skeleton; `aria-busy` on main |
| 404 / 403 | `EmptyState` lg: "Document not found" / "You don't have access to this document", both with "Back to workspace" (status from the axios error; today one message covered both) |
| Network / 5xx | `ErrorState` + Retry |
| No version | §7.2 row and the no-content banner; Download, Submit, pager, copies and find not rendered |
| Preview resolving | "Preparing preview…" (`preview-loading`, `pdf-preview-resolving`); signed URL refetched on focus, stale after 5 min |
| Watermark processing / failed / none | §7.3 |
| PDF fails (pdf.js error or no render in 12s) | `preview-unavailable`: "This PDF couldn't be displayed" + Open in new tab + Download |
| Watermarked page image fails | in-page "Page {n} couldn't be loaded" + Retry |
| Unsupported type | §7.2 card |
| OCR pending, running, stuck, failed, empty | Text mode, today's copy and ids |
| Read-only (`can_edit === false`) | description as text, no tag edits, no custom-field edit, no Submit, no Rename/Move; Share hidden without `can_share`; absent `permissions` = shown (the server enforces) |
| Legal hold | banner; Submit hidden; Move, Copy, Delete disabled with the reason; Apply in redaction disabled (server 423) |

## 14. Performance

- One page renders at a time. `PdfSourceProvider` mounts one react-pdf `Document` per version with memoised options `{ isEvalSupported: false, disableAutoFetch: true, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/' }`. `scripts/copy-pdfjs-assets.mjs` (run by `predev` and `prebuild`) copies those folders from `pdfjs-dist` into `public/pdfjs/`: same-origin (CSP), and needed for Arabic and CJK CID fonts. `PdfSource.tsx` imports `@/lib/pdfWorker` and joins the list in `pdfWorker.test.ts`.
- The next page is warmed with `pdf.getPage(page + 1)`; the next watermarked image is prefetched.
- Zoom re-renders at the new width after 120ms; a CSS scale bridges the wait. Device pixel ratio capped at 2 (page) and 1.5 (thumbnails).
- Thumbnails: lazy, two in flight, canvases released more than 20 thumbnails away (§7.7). 300-page scans stay within one page canvas plus ~15 thumbnails.
- Find extracts text in idle callbacks, cancels on version change, caps at 1000 matches.
- Inspector panels mount on first open; their queries fire then, as today. Text files cap at 2 MiB (kept). The GraphQL aggregate still fires once.

## 15. RTL

- DOM and visual order start→end: thumbnails at the inline start (`border-e`), inspector at the inline end (`border-s`); both mirror under `dir="rtl"`. Logical utilities only.
- Mirrored icons: Back, Previous/Next page, the panel toggles (PanelLeft and PanelRight swap). Not mirrored: zoom, find up/down.
- Document content never mirrors: the page wrapper and thumbnails are `dir="ltr"`; pdf.js text spans keep their own direction; redaction overlays use inline `left/top` in page space (commented exception for `lint:rtl`). Extracted text, comments, title, names, tags, description: `dir="auto"`.
- `dir="ltr"`: checksum, MIME chip, `Kbd`. The page indicator and zoom value are `<bdi>` with Latin digits (`formatNumber`).
- Toasts bottom-left in RTL (SP1). Arabic headings keep zero tracking (global rule).

## 16. Strings

Namespace `documents` (exists, empty, already loaded), prefix `viewer.`; shared words stay in `common` (`lifecycle.*`, `mime.*`, `actions.*`, `theme.*`). Plurals carry all six Arabic forms: `viewer.presence.others`, `viewer.redaction.apply`, `viewer.redaction.discard`, `viewer.find.count`, `viewer.versions.count`. The ~120 English literals of the route and of the moved panels move to keys in the commit that touches them.

| Key | en | ar |
|---|---|---|
| `viewer.back` | Back to {{workspace}} | العودة إلى {{workspace}} |
| `viewer.close` | Close document | إغلاق المستند |
| `viewer.meta.uploaded` | Uploaded by {{name}} on {{date}} | رفعه {{name}} في {{date}} |
| `viewer.presence.alone` | Only you are viewing | أنت المشاهد الوحيد |
| `viewer.actions.submit` / `.submitted` | Submit for approval / Submitted for approval | إرسال للموافقة / أُرسل للموافقة |
| `viewer.toolbar.modes` | View mode | وضع العرض |
| `viewer.mode.preview` / `.text` / `.redact` | Preview / Text / Redaction | معاينة / النص / التنقيح |
| `viewer.page.of` | Page {{page}} of {{count}} | الصفحة {{page}} من {{count}} |
| `viewer.zoom.in` / `.out` / `.reset` | Zoom in / Zoom out / Reset zoom, {{percent}} | تكبير / تصغير / إعادة ضبط التكبير، {{percent}} |
| `viewer.copy.original` / `.watermarked` | Original / Watermarked | الأصلية / بعلامة مائية |
| `viewer.find.label` | Find in document | البحث في المستند |
| `viewer.panel.thumbs` / `.info` | Page thumbnails / Document information panel | الصفحات المصغّرة / لوحة معلومات المستند |
| `viewer.tab.*` | Overview, Analysis, Compliance, Activity, Entities, Relationships, Workflow, Signatures | نظرة عامة، التحليل، الامتثال، النشاط، الكيانات، العلاقات، سير العمل، التوقيعات |
| `viewer.redaction.title` | Redaction mode. | وضع التنقيح. |
| `viewer.text.title` | Extracted text | النص المستخرج |
| `viewer.tags.empty` | No tags yet. Tags make this document easier to find and filter. | لا توجد وسوم بعد. تسهّل الوسوم العثور على هذا المستند وتصفيته. |
| `viewer.tasks.empty` | No open tasks for this document. | لا توجد مهام مفتوحة لهذا المستند. |
| `viewer.comments.empty` | No comments yet. Start the discussion about this document. | لا توجد تعليقات بعد. ابدأ النقاش حول هذا المستند. |

## 17. Tests

**Unit** (vitest, Testing Library, `expectNoAxeViolations` in light, dark, RTL): `viewerSearch` (parse, clamp, fallbacks, unknown params such as `panel` dropped); `typeCapsOf` (every §7.2 row); `useViewerState` (replace navigation, embedded memory); `ViewerToolbar` (pressed states, disabled ends, hidden controls per type, collapsed labels keep names); `ThumbnailRail` (roving focus, `aria-current`, lazy); `PageCanvas` with react-pdf mocked (width per zoom, watermark positive gate, error → unavailable; ports `DocumentPreview.test` and `PdfPreviewSwitcher.fallback.test` before they are deleted); `TextModeView` (OCR states, copy, layout toggle); `useDocumentFind` (counts, wrap, diacritics); redaction (region maths in points, rotation/crop guard on Draw area and Find & redact, Apply payload, mutual exclusion, discard); `SubmitForApprovalDialog` (visibility per state, submit + attach, partial failure); `ViewerHeader` (presence variants, read-only, legal hold, ≤640 theme in More); `useDocumentActions` (the `DocumentActionsMenu` suite unchanged); records split (`DeclareRecordButton.test` retargeted); keyboard hook.

**E2E** (retargeted, none deleted):

| Spec | Change |
|---|---|
| 08 ner-entities | tab "Entities" by role (was `tabgroup-analysis` + `tab-entities`) |
| 36 redaction-review | `?mode=redact`; queue in Compliance; button names kept |
| 47 coauthoring | `edit-in-browser` in the Office card |
| 48 comments | tab "Activity" |
| 49 annotation-layers | toolbar and overlay in the Preview canvas |
| 54 pades-validity-badge | tab "Signatures" |
| 55 graphql-doc-detail | h1 + one DocumentDetail call; tab "Activity" feed |
| 70 a11y | viewer scans in Preview, Text and Redaction, light and dark |
| 71 keyboard | PageDown, `+`/`-`, Escape closes find |
| 72 rtl-geometry, i18n-rtl-shell | thumbnails right and inspector left in RTL; page not mirrored |

New `e2e/61-document-viewer.spec.ts` on mocked APIs: header actions, page nav by thumbnails and keys, zoom bounds, copy switch, find, submit (asserts the lifecycle POST body), panel toggles; screenshots at 1440, 1180, 390 in light, dark, RTL for the hand-back.

## 18. Migration order (one commit each; en + ar inside; every commit green)

1. Types and clients: `Document` gains `sha256_hash`, `current_version_id`, `permissions`; `transitionLifecycle`, `redactRegions`; `viewerSearch.ts`, `typeCaps.ts`; `uiStore.viewer`; capability keys `viewer.officePreview` and `viewer.redactRotatedPages` (both `enabled: false`) with their backlog rows.
2. `useDocumentActions` extraction from SP3's menus (with their `context` and `inline` variants); records and integrity split into status + dialogs.
3. `PdfSourceProvider`, `PageCanvas`, `WatermarkedPage`; pdf.js assets script; `pdfWorker.test` list.
4. `ViewerToolbar`, `ThumbnailRail`, `useViewerKeyboard`.
5. `ViewerHeader`, `ViewerPresence`, `SubmitForApprovalDialog`, More menu, `ViewerBanners`.
6. Type canvases: image and video annotation, audio, text/note/wiki editor, Office and other cards.
7. `TextModeView`; controlled `PDFLayoutViewer`.
8. `FindBar`, `useDocumentFind`.
9. `ViewerInspector` and the Overview tab with `CustomFieldsSection`.
10. Analysis and Compliance tabs.
11. Activity tab and the Entities, Relationships, Workflow, Signatures tabs.
12. Redaction mode: band, draw, find & redact, overlays, apply, queue wiring.
13. Switch: the route renders `DocumentViewer` with `staticData: { shell: 'bare' }` and shrinks to its `createFileRoute`; `DocumentViewerModal` embeds it; `DocumentPreview`, `WatermarkedPreview`, `RealtimePresence` and the old body deleted; unit tests ported; journeys 08, 36, 47, 48, 49, 54, 55 retargeted in the same commit.
14. Journeys 61, 70, 71, 72, i18n-rtl-*; screenshots; hand-back.

## 19. Backend backlog

### 19.1 Finding: drawn-area redaction is burned in
`POST /api/v1/documents/{id}/redact` (`services/document/internal/handler/redaction_handler.go`) checks the role (owner, admin, compliance_officer) and holds (423), then writes a `document_redactions` row `queued` and the outbox event `dms.document.redacted.v1` in one transaction. `services/intelligence/app/nats_consumer.py` `_on_redaction_requested` (durable `intel-redaction`) dispatches `apply_document_redaction` (`app/tasks/redact.py`): PyMuPDF 1.24.10 `add_redact_annot` + `page.apply_redactions()` (content removal, not an overlay), re-extracts the output text and fails if any token from under a region survives, seals the file with a new DEK, writes a new document version and emits `dms.version.uploaded.v1` so OCR, NER and search re-run. Failure sets `failed` and notifies; `applied` is never set without a verified file. The handler's header comment ("lands in Wave 12") is stale. Limits: PDF sources only; regions are `{ page (0-based), x, y, width, height }` in PyMuPDF points from the top-left of the unrotated page with no written contract; verification checks text only, so regions over images are burned but not verified; nothing reports job status.

### 19.2 Rows (SP4's block `BB-401…`, SP1 9.4; they exist in `redesign-backend-backlog.md` and SP4's plan updates them)

| id | Feature | Backend needed | Capability |
|---|---|---|---|
| BB-401 | Submit for approval | the web client is built in SP4 on the existing endpoint; missing is routing: a lifecycle submit creates no task, so nobody is asked to approve. Start the tenant's default approval route on `submit_for_review`, or expose a queue of documents in review | none (the dialog's optional workflow pick covers it) |
| BB-402 | Lifecycle integrity | defect DEF-02 in the backlog file (fix independently of the redesign): `ApprovalWorkflow` sets `lifecycle_state` with raw SQL (`activities.SetDocumentLifecycle`), bypassing `ValidateTransition`, the legal-hold freeze and the outbox event | none |
| BB-403 | Regions on rotated or cropped pages | accept normalised coordinates or page rotation; a contract test with a `/Rotate 90` and a CropBox-offset fixture | `viewer.redactRotatedPages` |
| BB-404 | Redaction status, image verification | `GET /documents/{id}/redactions` (status, error, new version id); a pixel check for regions over images | none (the client polls the document) |
| BB-405 | Stale-version guard | both burn paths reject a `version_id` that is not current, so a second burn cannot fork from the unredacted version | none (the client serialises Apply) |
| BB-406 | Office page previews | a browser-reachable route for Office page images: the document service authorises the caller and proxies `services/preview` `/api/v1/previews/{id}/pages/{n}` (an internal API today) | `viewer.officePreview` |
| BB-407 | Watermarked thumbnails | small per-page rasters (`wm/thumbnail` covers page 1 only) | none (full pages, lazily) |

## 20. Risks

- **pdf.js replaces the browser's PDF viewer for originals:** forms, layers and rare fonts may differ, and huge scans cost memory. Mitigation: single-page render, DPR caps, cMaps and standard fonts, "Open original in new tab" in More.
- **A wrong coordinate frame would burn the wrong area while verification passes** (it checks the text under the region it was given). Mitigation: OCR `word_boxes` (the burn's own frame) for Find & redact; drawing only where pdf.js and PyMuPDF frames coincide (rotation 0, origin 0); BB-403.
- **Two burn paths fork versions** if both run on the same source (BB-405). Mitigation: the client allows one queued burn and always sends the current version.
- **Big switch at task 13:** components land tested but unmounted for twelve commits. Accepted: the old page keeps working until then and the switch commit carries the retargeted journeys.
- **Eight tabs in 380px:** two rows; English "Relationships" (≈76px at 13px 500) just fits its cell, longer labels truncate with a tooltip.
- **Submit without routing** (BB-401) can leave documents in review; the optional workflow pick and the Workflow tab cover it.
- **Untrusted content:** `isEvalSupported: false`, no PDF annotation layer, markdown with raw HTML off, the OnlyOffice iframe unchanged.
- **Modal:** SP3 keeps `DocumentViewerModal` as Quick look (its `?doc=`), so the embedded variant must stay usable at 94vw × 92vh: it follows the ≤1100 and ≤900 rules by the modal's own width.

## 21. Relies on SP1

- Token `--canvas` as `bg-canvas`, with its contrast pair (SP1 §4).
- `TabsList` / `InspectorPane` `columns` for the eight tabs; `InspectorPane` `stacked` inside the Quick look modal (SP1 6.4, 6.21).
- `SegmentedControl` `collapseLabels` and option `disabledReason` (SP1 6.3).
- `KebabItem.description` for legal-hold reasons (SP1 6.20).
- `Sheet side="end"` with `width` (SP1 6.26).
- Backlog id block `BB-401…` (SP1 9.4).

## 22. Open questions

None. Defaults decided at consolidation, each stated where it applies (the user may override at review): the Submit dialog keeps the optional workflow pick (§6.1); Draw area and Find & redact ship now, disabled with a reason on rotated or cropped pages until BB-403 (§7.5); the viewer carries one parameter, `tab`, and SP3 links `?tab=analysis` (no alias parameter, §10).
