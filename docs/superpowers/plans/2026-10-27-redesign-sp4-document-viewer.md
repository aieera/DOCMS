# Redesign SP4: Document Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 1932-line document route (11 tabs + rail inside `AppLayout`) with the canvas viewer: bare shell, own header, thumbnails | pdf.js page canvas | 380px inspector with 8 tabs, Preview/Text/Redaction modes, zoom, pager, Original/Watermarked copies and find, with every kept feature in the home SP4 spec §9 gives it.

**Architecture:** Page-local components under `web/src/components/viewer/document/` share one `ViewerContext` (document, type capabilities, URL-backed view state, permissions, watermark status, measured widths). PDFs load once per version through `PdfSourceProvider` (pdf.js `getDocument`), and react-pdf `<Page pdf={…}>` renders one page at a time. Everything lands tested but unmounted; Task 14 switches the route to `staticData.shell: 'bare'` and re-points `DocumentViewerModal`, deleting the old preview components in the same commit.

**Tech Stack:** React 18, TanStack Router 1.170 (`validateSearch`, `useCanGoBack`) and Query 5, Zustand (`uiStore`), react-pdf 10.4.1 / pdfjs-dist 5.4.296, Radix via the SP1 components, Tailwind 3.4 logical utilities, i18next (`documents` and `common` namespaces), vitest 4 + Testing Library + user-event + axe, Playwright + @axe-core/playwright.

**Spec:** `docs/superpowers/specs/2026-10-27-redesign-sp4-document-viewer-design.md`. Interface contract: `docs/superpowers/specs/2026-10-27-redesign-sp1-foundation-shell-design.md` §6 and §15 (also §4 `--canvas`, §5 lifecycle map, §8.4 bare shell, §9 conventions). Consumed from SP3: `docs/superpowers/specs/2026-10-27-redesign-sp3-workspace-explorer-design.md` §4.2 and §4.4. Backlog: `docs/superpowers/specs/redesign-backend-backlog.md` (BB-401…407, DEF-02). Visual source: `/home/sedoc/.local/share/sedoc-design/canvas-1793083648-e6f9/project/DocumentViewer.dc.html`.

## Global Constraints

- Branch `feat/redesign-sp4-document-viewer`, cut from `new-ui` after SP3 is merged; worktree `.worktrees/redesign-sp4`. All paths below are under `web/` unless they start with `docs/`. Run commands from `web/`.
- Per task: `npx tsc --noEmit`, `npm run lint` (eslint + `lint:rtl` + `lint:utf8` + `lint:tenant`), `npx vitest run <the task's test paths>` green, then one commit (`feat(web): …`, `refactor(web): …` or `test(web): …`). Do not push.
- Strings: every user-visible string goes through `t()`. SP4 keys live in `public/locales/en/documents.json` and `public/locales/ar/documents.json` under the `viewer` object (`useTranslation('documents')`); shared words stay in `common` (`lifecycle.*`, `mime.*`, `actions.*`, `theme.*`, `errors.*`). en and ar land in the same commit. Counts use i18next plural keys with all six Arabic forms (`_zero _one _two _few _many _other`). Approval wording: «إرسال للموافقة» (Submit for approval), «أُرسل للموافقة» (Submitted), status from `common:lifecycle.*`; never «معتمد» or «اعتماد».
- Spec copy, verbatim where §16 gives it: `viewer.back` "Back to {{workspace}}" / «العودة إلى {{workspace}}»; `viewer.close` "Close document" / «إغلاق المستند»; `viewer.meta.uploaded` "Uploaded by {{name}} on {{date}}" / «رفعه {{name}} في {{date}}»; `viewer.presence.alone` "Only you are viewing" / «أنت المشاهد الوحيد»; `viewer.actions.submit` / `.submitted`; `viewer.toolbar.modes` "View mode"; `viewer.mode.preview|text|redact` "Preview / Text / Redaction" / «معاينة / النص / التنقيح»; `viewer.page.of` "Page {{page}} of {{count}}" / «الصفحة {{page}} من {{count}}»; `viewer.zoom.in|out|reset` "Zoom in / Zoom out / Reset zoom, {{percent}}"; `viewer.copy.original|watermarked` "Original / Watermarked" / «الأصلية / بعلامة مائية»; `viewer.find.label` "Find in document"; `viewer.panel.thumbs|info` "Page thumbnails / Document information panel"; `viewer.tab.*` (8 labels, §16); `viewer.redaction.title` "Redaction mode."; `viewer.text.title` "Extracted text"; `viewer.tags.empty`, `viewer.tasks.empty`, `viewer.comments.empty` (§16 table). Plural keys: `viewer.presence.others`, `viewer.redaction.apply`, `viewer.redaction.discard`, `viewer.find.count`, `viewer.versions.count` (Arabic forms in the owning task).
- Logical utilities only (`ms/me/ps/pe/start/end`, `border-s/e`). `dir="auto"` on title, names, tags, description, comments and extracted text; `dir="ltr"` on checksum, MIME chip, `Kbd`, the page wrapper and the thumbnail images; page indicator and zoom value are `<bdi>` with `formatNumber`. Names inside `aria-label`/`title`/toast strings go through `isolate()` (`lib/bidi.ts`). Mirrored icons: Back, Previous/Next page, both panel toggles (`rtl:-scale-x-100`); not mirrored: zoom, find up/down.
- SP1 §6 names are used exactly (`SegmentedControl`, `TabsList`, `InspectorPane`, `PropertyList`, `KebabMenu`/`KebabItem`, `CharCountTextarea`, `SearchInput`, `StatusBadge`, `LifecycleBadge`, `FileTypeTile`, `Avatar`, `AvatarStack`, `Switch`, `Select`, `EmptyState`, `ConfirmDialog`, `Dialog`, `Sheet`, `notify`, `can`/`Capable`). No new shared component: anything §6 lacks is page-local under `components/viewer/document/`, each file ≤300 lines.
- No backend change. Hidden-for-now controls are keys in `lib/capabilities.ts`: `viewer.officePreview` (BB-406), `viewer.redactRotatedPages` (BB-403), both `enabled: false`.
- Test ids that stay (journeys and unit tests use them): `action-download`, `open-version-history`, `no-content-banner`, `no-content-upload-cta`, `legal-hold-banner`, `ocr-failure-banner`, `ocr-failure-rerun`, `ocr-show-layout`, `ocr-panel-rerun`, `layout-skipped-notice`, `ocr-stuck`, `ocr-rerun-queued`, `ocr-layout-loading`, `preview-loading`, `pdf-preview-resolving`, `preview-unavailable`, `preview-fallback`, `preview-text`, `preview-text-loading`, `preview-audio`, `pdf-mode-original`, `pdf-mode-watermarked`, `wm-preview-processing`, `edit-in-browser`, `custom-fields-sidebar`, `edit-custom-fields`, `toggle-empty-custom-fields`, `save-custom-fields`, `activity-feed`, `activity-empty`, `activity-error`, `badge-link-workflow`, `badge-link-compliance`, `document-viewer-modal`, `document-viewer-modal-title`, `document-viewer-modal-expand`, `document-viewer-modal-close`, every `document-action-*` / `document-context-action-*` id, the records and integrity ids (`declare-record*`, `record-status`, `record-none`, `toggle-vital`, `toggle-freeze`, `verify-integrity`, `badge-verified`, `badge-tampered`, `worm-indicator`, `worm-lock-start`, `worm-until`, `worm-apply`).
- Query keys reused: `['document', id]`, `['workspace', ws]`, `['gql', 'document-detail', id]`, `['download-url', id, vid]`, `['wm-status', id, vid]`, `['ocr', id, vid]`, `['versions', id]`, `['record', id]`, `['worm', id]`, `['workflow-instance', id]`, `['workflow-definitions']`, `['redaction-candidates', id, …]`. New: `['pdf-text', vid]`, `['merkle', id]`. The GraphQL aggregate (`useDocumentDetailGQL`) still fires exactly once per open (journey 55).
- Untrusted content: pdf.js `isEvalSupported: false`, `renderAnnotationLayer={false}`, markdown with raw HTML off, every string returned from `customTextRenderer` HTML-escaped, the OnlyOffice iframe unchanged.
- Managers = role `owner | admin | compliance_officer` (today's gate). Read-only = `permissions.can_edit === false`; absent `permissions` means allowed (the server enforces).
- "axe ×3" in a step means `for (const mode of AXE_MODES) { const r = render(inMode(ui, mode)); await expectNoAxeViolations(r.container); r.unmount() }` with `AXE_MODES` and `inMode` from `src/test/axe.ts` (SP1: light, `.dark` wrapper, RTL with `DirectionProvider`); a component that reads `useViewer()` uses `renderInViewer(inMode(ui, mode), opts)` in place of `render`. Unmount between modes so three copies never share the document (duplicate ids). Accessible names that contain `isolate()`d values are built with `isolate()` in tests too.

## Spec deviations (code reality wins; spec intent kept)

1. **`documents` namespace in tests.** SP4 strings go in `public/locales/{en,ar}/documents.json` (namespace exists, empty). The test i18n instance (`src/test/setup.ts`) loads only `common`, and `catalogue-parity.test.ts` compares only `common`, so Task 1 adds `documents` to both.
2. **`ViewerContext`.** Components read the document, capabilities, view state, permissions, watermark status and measured widths from a page-local context, so their props are narrower than the §5 signatures (`ViewerHeader()` takes no `doc` prop).
3. **Extra page-local files** (each ≤300 lines): `ViewerContext.tsx`, `ViewerLayout.tsx`, `useWatermark.ts`, `TypeCanvas.tsx` (every non-PDF canvas; `PageCanvas` is PDF-only), `ViewerMoreMenu.tsx`, `ViewerStates.tsx`, `ViewerBody.tsx`, `useOcr.ts`, `StoredTextView.tsx`, `findText.ts`, `redactionGeometry.ts`, `redactionBurn.tsx`, `ApplyRedactionsDialog.tsx`, `PreviewPane.tsx`, `uploader.ts`, `tabs/KeptTabs.tsx`; `lib/wordBoxes.ts` (moved out of `PDFLayoutViewer`).
4. **TranslationViewer keeps its Dialog.** It imports `DocumentPreview`, which §5 deletes; its left pane moves to the page-local `PreviewPane`. It stays the 94vw × 92vh side-by-side Dialog because §5 restyles it visually only and gives no Sheet width for it.
5. **pdf.js wasm.** pdf.js 5 decodes JPEG 2000 scans with OpenJPEG wasm, so `PDF_OPTIONS` adds `wasmUrl: '/pdfjs/wasm/'` and the copy script copies `wasm/` with `cmaps/` and `standard_fonts/`. `web/public/pdfjs/` is gitignored.
6. **Apply redactions dialog.** SP1 `ConfirmDialog` has no way to disable Confirm, so the required-reason Apply uses the SP1 `Dialog` frame (width 440) in `ApplyRedactionsDialog.tsx`.
7. **Overlay a11y.** Focusable controls inside `aria-hidden` fail axe. `RedactionLayer` therefore draws the boxes in an `aria-hidden` layer, and the "Remove pending redaction {n}" buttons sit in a sibling layer at the same coordinates.
8. **`RedactionReviewPanel` gains two props**, `applyBlockedReason?: string` and `onApplied?: () => void`, for the BB-405 mutual exclusion. Everything else in it is a visual change.
9. **One no-content CTA.** `no-content-upload-cta` sits only in the canvas EmptyState; the `no-content-banner` keeps its message without a button, so the id is unique. The banner is not rendered for note/wiki documents, whose editor is the content.
10. **More menu labels** stay as today ("Rename", "Move to folder…"), so `DocumentActionsMenu.test.tsx` runs unchanged. Declare as record… is hidden once a record exists.
11. **Embedded header.** It keeps the modal's `document-viewer-modal-expand` ("Open as full page") and `document-viewer-modal-close` ids. Its title is an `h2` (inside a dialog) carrying `document-viewer-modal-title`.
12. **`useDocumentActions` item type** is `DocumentActionItem = KebabItem & { iconNode?: ReactNode }`, so `DocumentActionsMenu.extraActions` (ReactNode icons, used by SP3's Quick look extra) keeps its type.
13. **Panel toggles** mirror with `rtl:-scale-x-100` (SP3's pane-toggle pattern) instead of swapping PanelLeft/PanelRight; `DirectionalIcon` has no panel glyphs.
14. **Read-only tags.** With `can_edit === false` the Overview shows tag chips (`Badge`) instead of `TagEditor`, unless SP3's `TagEditor` already takes a read-only prop (Task 0 checks).
15. **72-rtl-geometry.** `measure()` requires a `header[role=banner]`, which the bare shell does not have, so the viewer gets a test pinned by name instead of joining `ROUTES`.
16. **`FindBar` keys and ref.** SP1 `SearchInput` takes no `onKeyDown` and no ref. `FindBar` handles Enter, Shift+Enter and Escape-on-empty in a wrapper `onKeyDown` around it (SP3's `DescriptionField` does the same around `CharCountTextarea`; SearchInput's own window-capture listener still eats the first Escape while text is present), and fills `inputRef` from the wrapper (`querySelector('input')`). SP1's component is not changed.

- Controller ruling (cross-plan check, 2026-10-27): `useViewerKeyboard` ignores a key only when its target is inside a dialog that does NOT contain `rootRef.current` — so the viewer keys work inside Quick look (the embedded viewer sits in a dialog) but not in other dialogs opened over the viewer. Task 5 adds a test: keys work with the viewer rendered inside a `role="dialog"`, and are ignored from an input in a second dialog.

## Review Focus

1. **PDF text that looks like HTML** (`<img src=x onerror=alert(1)>` in a text item) must render as text in the find highlights. `customTextRenderer` returns HTML, so the escape is the only guard (Task 9 test `escapes text-layer content`).
2. **Out-of-range `?page=`.** An Ask citation can point past the end of a shorter redacted version, or a link can carry `page=0`, `-3` or `abc`. The viewer must land on the last page or on page 1, never a blank canvas, and rewrite the URL with `replace` (Task 1 `clampPage` tests, Task 14 `clamps ?page= past the end`).
3. **Double submit.** A double-click on the Submit confirm button must send one POST: the button is disabled while the request is pending, and a second click must not produce the 409 error toast (Task 6 `sends one lifecycle POST on double click`).
4. **Redaction on rotated or cropped pages.** On a `/Rotate 90` page or a CropBox with an offset origin, Draw area and Find & redact are disabled with the reason. Find & redact matches on such pages are not marked, and the Mark count excludes them (Task 13 `skips matches on rotated pages`).
5. **Degenerate find queries.** A whitespace-only query finds nothing and shows no count. A one-letter query on a large document stops at 1000 matches and shows "1000+" (Task 9 `ignores whitespace-only queries`, `caps at 1000`).

## File Structure

`components/viewer/document/` (new, page-local; tests in `components/viewer/document/__tests__/`):

| File | Responsibility | Task |
|---|---|---|
| `viewerSearch.ts` | `ViewerMode`, `ViewerCopy`, `ViewerTab`, `VIEWER_TABS`, `ViewerSearch`, `parseViewerSearch`, `clampPage` | 1 |
| `typeCaps.ts` | `DocKind`, `TypeCaps`, `OFFICE_MIMES`, `typeCapsOf`, `resolveMode` (§7.2 matrix) | 1 |
| `PdfSource.tsx` | `PDF_OPTIONS`, `PdfSourceProvider`, `usePdf`, `usePageGeometry`, `useSignedUrl` | 3 |
| `useWatermark.ts` | `WatermarkInfo`, `useWatermark`, `resolveCopy` | 3 |
| `PageCanvas.tsx`, `WatermarkedPage.tsx` | PDF page frame (original or watermarked), resolving/processing/unavailable states | 3 |
| `ViewerContext.tsx` | `ViewerContextValue`, `ViewerProvider`, `useViewer`, `isManagerRole` | 4 |
| `ViewerLayout.tsx` | `useElementWidth`, `BP` breakpoints | 4 |
| `useViewerState.ts` | `ViewerState`, `useViewerState`, `ZOOM_STEPS`, `stepZoom` | 4 |
| `ViewerToolbar.tsx`, `ThumbnailRail.tsx`, `useViewerKeyboard.ts` | §7.1, §7.7, §12 | 5 |
| `ViewerHeader.tsx`, `ViewerPresence.tsx`, `SubmitForApprovalDialog.tsx`, `ViewerMoreMenu.tsx`, `ViewerBanners.tsx`, `uploader.ts` | §6, banners | 6 |
| `TypeCanvas.tsx` | image, video, audio, editor, Office, other, empty canvases | 7 |
| `TextModeView.tsx`, `StoredTextView.tsx`, `useOcr.ts` | §7.4 | 8 |
| `findText.ts`, `useDocumentFind.ts`, `FindBar.tsx` | §7.6 | 9 |
| `ViewerInspector.tsx`, `tabs/registry.tsx`, `tabs/OverviewTab.tsx`, `CustomFieldsSection.tsx` (+ `CustomFieldRenderer.tsx` if >300 lines) | §8 Overview | 10 |
| `tabs/AnalysisTab.tsx`, `tabs/ComplianceTab.tsx`, `PreviewPane.tsx` | §8 Analysis, Compliance | 11 |
| `tabs/ActivityTab.tsx`, `tabs/KeptTabs.tsx` | §8 Activity, tabs 5–8 | 12 |
| `redactionGeometry.ts`, `useRedactionDraft.ts`, `redactionBurn.tsx`, `RedactionBand.tsx`, `RedactionLayer.tsx`, `ApplyRedactionsDialog.tsx` | §7.5 | 13 |
| `DocumentViewer.tsx`, `ViewerBody.tsx`, `ViewerStates.tsx` | composition, §4 layout, §13 states | 14 |
| `__tests__/viewerTestUtils.tsx` | `renderInViewer`, `makeDoc`, `PDF_CAPS` fixtures | 4 |

Changed outside the folder:

| File | Change | Task |
|---|---|---|
| `types/api.ts` | `Document` gains `sha256_hash?`, `current_version_id?`, `permissions?: DocumentPermissions` | 1 |
| `api/documents.ts` | `LifecycleAction`, `transitionLifecycle` | 1 |
| `api/redaction.ts` | `RedactRegion`, `RedactRegionsBody`, `RedactRegionsResponse`, `redactRegions` | 1 |
| `store/uiStore.ts` | persisted `viewer: ViewerPrefs`, `setViewerPrefs` | 1 |
| `lib/capabilities.ts` | keys `viewer.officePreview`, `viewer.redactRotatedPages` | 1 |
| `test/setup.ts`, `i18n/__tests__/catalogue-parity.test.ts` | load / compare the `documents` namespace | 1 |
| `components/documents/useDocumentActions.tsx` (new), `DocumentActionsMenu.tsx` | hook extraction | 2 |
| `components/records/{DeclareRecordDialog,RecordStatus,IntegrityStatus,WormLockDialog}.tsx`, `useIntegrity.ts` (new); `DeclareRecordButton.tsx`, `DocumentIntegrity.tsx` (thin wrappers) | records split | 2 |
| `scripts/copy-pdfjs-assets.mjs` (new), `package.json` (`predev`, `prebuild`), `../.gitignore` (`web/public/pdfjs/`), `lib/__tests__/pdfWorker.test.ts` | pdf.js assets | 3 |
| `components/viewer/PDFLayoutViewer.tsx`, `lib/wordBoxes.ts` (new) | controlled `page`/`onPageChange`; shared word-box parser | 8 |
| `components/documents/DescriptionField.tsx` (new unless SP3 made it) | blur / Ctrl+Enter save with Undo | 10 |
| `components/intelligence/TranslationPanel.tsx`, `TranslationViewer.tsx`, `DocQAChat.tsx`, `RetentionExemptToggle.tsx`, `CompliancePanel.tsx`, `RedactionReviewPanel.tsx` | restyles; `PreviewPane`; two redaction props | 11, 13 |
| `components/documents/CommentsPanel.tsx`, `components/tasks/DocumentTasksPanel.tsx` | restyles, empty strings | 10, 12 |
| `routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx` | shrinks to `createFileRoute` + `DocumentViewer` | 14 |
| `components/documents/DocumentViewerModal.tsx` | renders `DocumentViewer embedded` | 14 |
| Deleted at the switch: `components/viewer/{DocumentPreview,WatermarkedPreview}.tsx`, `components/documents/RealtimePresence.tsx`, `components/records/DocumentIntegrity.tsx`, `components/viewer/__tests__/{DocumentPreview,PdfPreviewSwitcher.fallback}.test.tsx` (ported first) | | 14 |
| `e2e/08,36,47,48,49,54-pades,55` (retarget), `e2e/61-document-viewer.spec.ts` (new), `e2e/support/{viewerMocks,pdfFixture}.ts` (new), `e2e/70,71,72,i18n-rtl-shell` | journeys | 14, 15 |

---

### Task 0: Worktree, baseline and predecessor check

**Files:** none changed.

**Interfaces:**
- Consumes (must exist on `new-ui`; stop and report to the controller if any is missing). SP1: `lib/capabilities.ts` (`CAPABILITIES`, `can`, `Capable`, the backlog-id test); `lib/notify.ts`; `lib/bidi.ts` `isolate`; `lib/lifecycle.ts` `normalizeLifecycleState`; `lib/formatters.ts` `formatNumber`, `intlLocale`; `test/axe.ts` `expectNoAxeViolations`; `components/layout/route-shell.ts` (`shell: 'bare'`); `ui/SegmentedControl.tsx` (`collapseLabels`, `disabledReason`, `testId`); `ui/shadcn/tabs.tsx` `TabsList columns`; `ui/InspectorPane.tsx` (`columns`, `stacked`); `ui/PropertyList.tsx`; `ui/KebabMenu.tsx` (`KebabItem.description`); `ui/CharCountTextarea.tsx`; `ui/SearchInput.tsx`; `ui/StatusBadge.tsx`; `documents/LifecycleBadge.tsx`; `ui/FileIcon.tsx` `FileTypeTile`; `ui/AvatarStack.tsx`; `ui/shadcn/switch.tsx`; `ui/shadcn/sheet.tsx` (`side="end"`, `width`); `ui/shadcn/confirm-dialog.tsx` (`description: ReactNode`); `ui/shadcn/dialog.tsx` (`width`); token `--canvas` / `bg-canvas`; `@radix-ui/react-direction` provider. SP3: `DocumentActionsMenu` `variant: 'context'`; `TagEditor` `size="md"`; `TagSuggestionsPanel` `variant="callout"`; `VersionHistory({ documentId, legalHold? })` with Upload new version; `useUpload.uploadVersion`; the description field (`documents/DescriptionField.tsx`, SP3 deviation 6; or inline `file-desc` in `explorer/pane/FileDetailsTab.tsx`); explorer link to the viewer with `?tab=analysis`; `DocumentViewerModal` for `?doc=`. Defects: DEF-02 merged (BB-402).

- [ ] **Step 1: Create the worktree** — `git worktree add .worktrees/redesign-sp4 -b feat/redesign-sp4-document-viewer new-ui`; `cd .worktrees/redesign-sp4/web && npm ci` (a real install, not a symlinked `node_modules`).
- [ ] **Step 2: Baseline** — `npx tsc --noEmit && npm run lint && npx vitest run` → all green; record the file/test counts for the hand-back.
- [ ] **Step 3: Predecessor check** — each command prints at least one line:

```bash
grep -n "export function can\b" src/lib/capabilities.ts
grep -n "collapseLabels\|disabledReason" src/components/ui/SegmentedControl.tsx
grep -n "columns" src/components/ui/shadcn/tabs.tsx src/components/ui/InspectorPane.tsx
grep -n "stacked" src/components/ui/InspectorPane.tsx
grep -n "description" src/components/ui/KebabMenu.tsx
grep -n "\-\-canvas" src/styles/globals.css
grep -n "'bare'" src/components/layout/route-shell.ts
grep -n "export" src/test/axe.ts src/lib/notify.ts src/lib/bidi.ts
grep -n "'end'" src/components/ui/shadcn/sheet.tsx
grep -n "'context'" src/components/documents/DocumentActionsMenu.tsx
grep -n "size" src/components/documents/TagEditor.tsx
grep -n "callout" src/components/intelligence/TagSuggestionsPanel.tsx
grep -n "legalHold" src/components/documents/VersionHistory.tsx
ls src/components/documents/DescriptionField.tsx || grep -rn "file-desc" src/components/explorer
grep -rn "analysis" src/components/explorer/pane/FilePane.tsx
git log --oneline --grep 'DEF-02' new-ui | head -1
```

Record in the hand-back: whether `DescriptionField.tsx` exists (Task 10 branch) and whether `TagEditor` takes a read-only prop (deviation 14).

### Task 1: Types, clients, search parser, type matrix, prefs, capability keys, `documents` namespace

**Files:**
- Modify: `src/types/api.ts` (`Document`, lines 66–121), `src/api/documents.ts`, `src/api/redaction.ts`, `src/store/uiStore.ts`, `src/lib/capabilities.ts`, `src/test/setup.ts`, `src/i18n/__tests__/catalogue-parity.test.ts`, `public/locales/{en,ar}/documents.json`
- Create: `src/components/viewer/document/viewerSearch.ts`, `typeCaps.ts`
- Test: `src/components/viewer/document/__tests__/{viewerSearch,typeCaps}.test.ts`, `src/api/__tests__/{documents.lifecycle,redaction.regions}.test.ts`, `src/store/__tests__/uiStore.test.ts` (extend)

**Interfaces:**
- Produces: `interface DocumentPermissions { can_view?: boolean; can_edit?: boolean; can_delete?: boolean; can_share?: boolean; can_admin?: boolean }`; `Document` gains `sha256_hash?: string; current_version_id?: string; permissions?: DocumentPermissions`.
- Produces: `type LifecycleAction = 'submit_for_review' | 'approve' | 'reject' | 'supersede' | 'archive' | 'dispose' | 'apply_hold' | 'release_hold' | 'restore'`; `transitionLifecycle(id: string, action: LifecycleAction, reason?: string): Promise<Document>` → `POST /documents/{id}/lifecycle` with `{ action: 'LIFECYCLE_ACTION_' + action.toUpperCase(), reason? }` (`reason` omitted when undefined; enum per `proto/sedoc/v1/common.proto:58-67`).
- Produces: `interface RedactRegion { page: number; x: number; y: number; width: number; height: number; label?: string }` (page 0-based, PDF points from the top-left of the unrotated page); `interface RedactRegionsBody { reason: string; version_id: string; regions: RedactRegion[] }`; `interface RedactRegionsResponse { redaction_id: string; document_id: string; status: 'queued'; created_at: string }`; `redactRegions(id: string, body: RedactRegionsBody): Promise<RedactRegionsResponse>` → `POST /documents/{id}/redact` (202).
- Produces: `type ViewerMode = 'preview' | 'text' | 'redact'`; `type ViewerCopy = 'original' | 'watermarked'`; `type ViewerTab = 'overview' | 'analysis' | 'compliance' | 'activity' | 'entities' | 'relationships' | 'workflow' | 'signatures'`; `const VIEWER_TABS: readonly ViewerTab[]` (that order); `interface ViewerSearch { page?: number; mode?: ViewerMode; copy?: ViewerCopy; tab?: ViewerTab; doctype?: 'note' | 'wiki' }` (all optional, so existing `<Link to=…documents/$documentId>` calls without `search` still type-check); `parseViewerSearch(raw: Record<string, unknown>): ViewerSearch` (drops invalid and unknown keys; `page` = `Math.floor` of a finite number ≥ 1); `clampPage(page: number | undefined, count: number | null): number`.
- Produces: `type DocKind = 'pdf' | 'image' | 'video' | 'audio' | 'text' | 'office' | 'other'`; `interface TypeCaps { kind: DocKind; canvas: 'pdf' | 'image' | 'video' | 'audio' | 'editor' | 'office' | 'other' | 'empty'; pages: boolean; zoom: boolean; thumbs: boolean; copies: boolean; textMode: 'ocr' | 'stored' | false; redaction: 'full' | 'queue' | false; find: 'pdf' | 'text-mode' | false }`; `OFFICE_MIMES: ReadonlySet<string>` (the six types in `viewer/CoauthorEditor.tsx:23-30`); `typeCapsOf(mime: string | null | undefined, docType?: string | null, hasVersion?: boolean): TypeCaps` (`hasVersion` default true; `docType` note/wiki or `text/*` → kind `text`, canvas `editor` even without a version); `resolveMode(requested: ViewerMode | undefined, caps: TypeCaps): ViewerMode`.
- Produces: `uiStore` `viewer: ViewerPrefs` (`{ zoom: number; thumbs: boolean; inspector: boolean }`, default `{ zoom: 100, thumbs: true, inspector: true }`, persisted) and `setViewerPrefs(patch: Partial<ViewerPrefs>): void` (shallow merge).
- Produces: `CAPABILITIES['viewer.officePreview'] = { enabled: false, backlog: 'BB-406' }`, `CAPABILITIES['viewer.redactRotatedPages'] = { enabled: false, backlog: 'BB-403' }`.
- Produces: `documents.json` `viewer.tab.*` and `viewer.mode.*` (en/ar from §16), the first keys of the namespace; the test i18n instance loads `documents`.

- [ ] **Step 1: Write the failing tests**

```ts
// viewerSearch.test.ts
expect(parseViewerSearch({ page: '3', mode: 'text', copy: 'original', tab: 'analysis', doctype: 'note' }))
  .toEqual({ page: 3, mode: 'text', copy: 'original', tab: 'analysis', doctype: 'note' })
expect(parseViewerSearch({ page: '2.7' })).toEqual({ page: 2 })
expect(parseViewerSearch({ page: '0' })).toEqual({})
expect(parseViewerSearch({ page: '-3', mode: 'draw', copy: 'x', tab: 'qa', panel: 'info' })).toEqual({})
expect(parseViewerSearch({ page: 'abc' })).toEqual({})
expect(clampPage(9, 4)).toBe(4); expect(clampPage(undefined, 4)).toBe(1)
expect(clampPage(3, null)).toBe(3); expect(clampPage(-2, 4)).toBe(1)
// typeCaps.test.ts — it.each over the §7.2 rows
expect(typeCapsOf('application/pdf')).toMatchObject({ canvas: 'pdf', pages: true, zoom: true, thumbs: true, copies: true, textMode: 'ocr', redaction: 'full', find: 'pdf' })
expect(typeCapsOf('image/png')).toMatchObject({ canvas: 'image', pages: false, zoom: true, thumbs: false, copies: false, textMode: 'ocr', redaction: 'queue', find: 'text-mode' })
expect(typeCapsOf('video/mp4')).toMatchObject({ canvas: 'video', zoom: false, textMode: false, redaction: false, find: false })
expect(typeCapsOf('audio/mpeg')).toMatchObject({ canvas: 'audio', zoom: false, textMode: false, redaction: false, find: false })
expect(typeCapsOf('text/markdown')).toMatchObject({ canvas: 'editor', textMode: 'stored', redaction: 'queue', find: 'text-mode' })
expect(typeCapsOf('', 'wiki', false)).toMatchObject({ kind: 'text', canvas: 'editor' })
expect(typeCapsOf('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toMatchObject({ canvas: 'office', pages: false, zoom: false, textMode: 'ocr', redaction: 'queue' })
expect(typeCapsOf('application/zip')).toMatchObject({ canvas: 'other', textMode: 'ocr', find: 'text-mode' })
expect(typeCapsOf('application/pdf', null, false)).toMatchObject({ canvas: 'empty', pages: false, textMode: false, redaction: false, find: false })
expect(resolveMode('text', typeCapsOf('video/mp4'))).toBe('preview')
expect(resolveMode('redact', typeCapsOf('application/pdf'))).toBe('redact')
expect(resolveMode(undefined, typeCapsOf('application/pdf'))).toBe('preview')
// documents.lifecycle.test.ts (msw, pattern of documents.move.test.ts)
await transitionLifecycle('d1', 'submit_for_review')
expect(body).toEqual({ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' })
await transitionLifecycle('d1', 'apply_hold', 'Matter 12')
expect(body).toEqual({ action: 'LIFECYCLE_ACTION_APPLY_HOLD', reason: 'Matter 12' })
// redaction.regions.test.ts
const res = await redactRegions('d1', { reason: 'PII', version_id: 'v1', regions: [{ page: 0, x: 72, y: 100, width: 90, height: 12 }] })
expect(path).toBe('/api/v1/documents/d1/redact'); expect(res.status).toBe('queued')
// uiStore.test.ts
expect(useUIStore.getState().viewer).toEqual({ zoom: 100, thumbs: true, inspector: true })
useUIStore.getState().setViewerPrefs({ zoom: 150 })
expect(useUIStore.getState().viewer).toEqual({ zoom: 150, thumbs: true, inspector: true })
expect(persisted().viewer.zoom).toBe(150)
```

In `uiStore.test.ts` add `'viewer'` to the sorted key list of `still persists every other preference`. In `catalogue-parity.test.ts` add `describe('en/ar documents catalogue parity')` with the same two set-difference assertions and `expect(en.size).toBeGreaterThan(0)`.

- [ ] **Step 2: Run them to verify they fail** — `npx vitest run src/components/viewer/document/__tests__ src/api/__tests__/documents.lifecycle.test.ts src/api/__tests__/redaction.regions.test.ts src/store/__tests__/uiStore.test.ts src/i18n/__tests__/catalogue-parity.test.ts` → FAIL (modules and exports missing; documents parity is vacuous).
- [ ] **Step 3: Implement** the Interfaces block. `setup.ts`: `ns: ['common', 'documents']`, `resources.en.documents` imported from `../../public/locales/en/documents.json`. Add the two capability keys. Add `viewer.tab.*` and `viewer.mode.*` to both `documents.json` files.
- [ ] **Step 4: Run the tests** — same command → PASS; SP1's capabilities backlog test → PASS (BB-403 and BB-406 rows exist); `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer types, lifecycle and redact clients, search parser, type matrix"`.

### Task 2: `useDocumentActions` extraction; records and integrity split

**Files:**
- Create: `src/components/documents/useDocumentActions.tsx`, `src/components/records/{DeclareRecordDialog,RecordStatus,IntegrityStatus,WormLockDialog}.tsx`, `src/components/records/useIntegrity.ts`
- Modify: `src/components/documents/DocumentActionsMenu.tsx`, `src/components/records/DeclareRecordButton.tsx`, `src/components/records/DocumentIntegrity.tsx`
- Test: `src/components/documents/__tests__/useDocumentActions.test.tsx` (new), `DocumentActionsMenu.test.tsx` (unchanged, must pass), `src/components/records/__tests__/DeclareRecordButton.test.tsx` (retarget only if its flow changed), `src/components/records/__tests__/{IntegrityStatus,WormLockDialog}.test.tsx` (new)

**Interfaces:**
- Consumes: SP1 `KebabItem`; `normalizeLifecycleState`; SP3's `DocumentActionsMenu` with `variant: 'card' | 'inline' | 'context'`.
- Produces: `type DocumentActionItem = KebabItem & { iconNode?: ReactNode }`; `useDocumentActions(doc: Document, opts?: { onOpen?: () => void; extraActions?: DocumentActionItem[]; hideActions?: readonly string[] }): { items: DocumentActionItem[]; dialogs: ReactNode }`. Item ids = today's keys (`open`, `rename`, `move`, `copy`, `download`, `share`, `protect-share`, `add-to-task`, `manage-access`, `delete`), in today's order. Extras go before `delete`. `delete` has `destructive: true, separatorBefore: true`; `rename` has `separatorBefore` when `open` is present. Under legal hold (`normalizeLifecycleState(doc.lifecycle_state) === 'legal_hold'`), `move`, `copy` and `delete` carry `disabled: true` and `description` = today's hint ("Document is under legal hold — move is not permitted", …); `rename` stays enabled.
- Produces: `DocumentActionsMenu` keeps its props, variants, ids and its toast-on-disabled behaviour (`toast.message(description)` for a `disabled` item), and renders from the hook. `extraActions: ExtraAction[]` maps to `{ id: key, label, iconNode: icon, onSelect }`.
- Produces: `DeclareRecordDialog({ documentId, open, onOpenChange }: { documentId: string; open: boolean; onOpenChange(o: boolean): void })` (series picker; keeps `declare-record-loading`, `declare-record-empty`, `declare-record-picker`, `declare-confirm`); `RecordStatus({ documentId, canManage }: { documentId: string; canManage: boolean })` (`record-status` with vital/freeze for managers, `record-none` "Not declared as a record." otherwise); `DeclareRecordButton` = `declare-record` button opening the dialog, or `RecordStatus` once declared.
- Produces: `useIntegrity(documentId: string): { worm: WormStatus | undefined; proof: MerkleProof | undefined; verify(): void; verifying: boolean }` (proof stored with `setQueryData(['merkle', id], p)` and read with `useQuery({ queryKey: ['merkle', id], enabled: false })`); `IntegrityStatus({ documentId })` (badge-verified / badge-tampered / "Not verified", root + `{count}` events, `worm-indicator`); `WormLockDialog({ documentId, open, onOpenChange })` (`worm-until`, `worm-apply`; ISO from `YYYY-MM-DD + 'T00:00:00Z'`). `DocumentIntegrity` becomes a wrapper over these (kept until Task 14 deletes it).

- [ ] **Step 1: Write the failing tests**

```ts
// useDocumentActions.test.tsx (renderHook in QueryClientProvider)
const ids = (r: { current: { items: DocumentActionItem[] } }) => r.current.items.map((i) => i.id)
const { result } = renderHook(() => useDocumentActions(doc, { hideActions: ['download', 'share'] }), { wrapper })
expect(ids(result)).toEqual(['rename', 'move', 'copy', 'protect-share', 'add-to-task', 'manage-access', 'delete'])
expect(result.current.items.at(-1)).toMatchObject({ id: 'delete', destructive: true, separatorBefore: true })
const extra = renderHook(() => useDocumentActions(doc, { extraActions: [{ id: 'compare', label: 'Compare with…', onSelect: vi.fn() }] }), { wrapper })
expect(ids(extra.result).slice(-2)).toEqual(['compare', 'delete'])
const held = renderHook(() => useDocumentActions({ ...doc, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }), { wrapper })
const byId = (id: string) => held.result.current.items.find((i) => i.id === id)
expect(byId('move')).toMatchObject({ disabled: true, description: expect.stringMatching(/legal hold/i) })
expect(byId('delete')).toMatchObject({ disabled: true }); expect(byId('rename')?.disabled).toBeFalsy()
render(<>{result.current.dialogs}</>); act(() => result.current.items[0].onSelect?.())
expect(await screen.findByRole('dialog')).toBeInTheDocument()      // the rename dialog
// IntegrityStatus.test.tsx
client.setQueryData(['merkle', 'd1'], { valid: true, root_hash: 'abcdef0123456789abcdef', count: 3 })
renderWithClient(<IntegrityStatus documentId="d1" />)
expect(screen.getByTestId('badge-verified')).toHaveTextContent('Verified'); expect(screen.getByText(/3 events/)).toBeInTheDocument()
// useIntegrity: verify() stores the proof
vi.mocked(getDocumentMerkleProof).mockResolvedValue(proof); act(() => hook.result.current.verify())
await waitFor(() => expect(client.getQueryData(['merkle', 'd1'])).toEqual(proof))
// WormLockDialog.test.tsx
await user.type(screen.getByTestId('worm-until'), '2027-01-01'); await user.click(screen.getByTestId('worm-apply'))
expect(wormLock).toHaveBeenCalledWith('d1', '2027-01-01T00:00:00.000Z')
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/documents/__tests__/useDocumentActions.test.tsx src/components/records/__tests__` → FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces block. Strings that this task rewrites in the records files move to `documents:viewer.records.*` (en + ar). Integrity uses a `{{count}} events` plural key `viewer.records.events` with six Arabic forms (zero «لا أحداث», one «حدث واحد», two «حدثان», few «{{count}} أحداث», many «{{count}} حدثًا», other «{{count}} حدث»).
- [ ] **Step 4: Run** — `npx vitest run src/components/documents src/components/records` → PASS, including the unchanged `DocumentActionsMenu.test.tsx`; tsc and lint clean.
- [ ] **Step 5: Commit** — `git commit -m "refactor(web): useDocumentActions hook; records and integrity split into status and dialogs"`.

### Task 3: PDF source, page canvas, watermarked page, pdf.js assets

**Files:**
- Create: `scripts/copy-pdfjs-assets.mjs`; `src/components/viewer/document/{PdfSource,PageCanvas,WatermarkedPage}.tsx`, `useWatermark.ts`
- Modify: `package.json` (`"predev": "node scripts/copy-pdfjs-assets.mjs"`, `"prebuild"`: same), `../.gitignore` (`web/public/pdfjs/`), `src/lib/__tests__/pdfWorker.test.ts` (file list)
- Test: `src/components/viewer/document/__tests__/{PdfSource,PageCanvas,useWatermark}.test.tsx`

**Interfaces:**
- Produces: `PDF_OPTIONS = { isEvalSupported: false, disableAutoFetch: true, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' } as const` (module constant, so the options object is stable).
- Produces: `PdfSourceProvider({ url, versionId, children }: { url: string | null; versionId: string; children: ReactNode })` loads with `pdfjs.getDocument({ url, ...PDF_OPTIONS })` and destroys the loading task on unmount or URL/version change; `usePdf(): { pdf: PDFDocumentProxy | null; numPages: number; status: 'idle' | 'loading' | 'ready' | 'error' }`; `usePageGeometry(page: number): { width: number; height: number; rotate: number; view: number[] } | null` (from `getPage(n)`: `getViewport({ scale: 1 })` size, `rotate`, `view`); `useSignedUrl(documentId: string, versionId?: string)` = the `['download-url', id, vid]` query (`refetchOnWindowFocus: true`, `staleTime: 5 * 60_000`). `PdfSource.tsx` imports `@/lib/pdfWorker`.
- Produces: `type WatermarkInfo = { status: 'loading' | 'ready' | 'processing' | 'failed' | 'none'; pageCount: number }`; `useWatermark(documentId: string, versionId?: string): WatermarkInfo` (`['wm-status', id, vid]`, polls every 4000 ms while `processing`; `ready` requires `page_count > 0`); `resolveCopy(requested: ViewerCopy | undefined, wm: WatermarkInfo): ViewerCopy | null` (null while loading; the watermarked copy only when ready, else original: today's positive gate).
- Produces: `PageCanvas(p: { documentId: string; versionId: string; page: number; pageCount: number; zoom: number; copy: ViewerCopy | null; wm: WatermarkInfo; signedUrl: string | null; onCopyChange(c: ViewerCopy): void; overlay?: ReactNode; textRenderer?: CustomTextRenderer })`. Region `role="region"`, name `t('viewer.page.of')`, `tabIndex={0}`, `bg-canvas px-6 py-8`, scrolls both axes; page frame width `560 * zoom / 100` px, `max-w-full`, radius 4, the §7.3 shadow, wrapper `dir="ltr"`. Original: `<Page pdf pageNumber width devicePixelRatio={Math.min(window.devicePixelRatio, 2)} renderTextLayer renderAnnotationLayer={false} customTextRenderer={textRenderer}>`; warms `pdf.getPage(page + 1)`; re-renders at the new width 120 ms after a zoom change while a CSS `scale()` bridges the wait. Watermarked: `WatermarkedPage`. States: `copy === null` → `pdf-preview-resolving` + `preview-loading` "Preparing preview…"; wm `processing` while the watermarked copy is requested → `wm-preview-processing` "Applying watermark…" + "Show original" (`onCopyChange('original')`); pdf.js error or no `onRenderSuccess` within 12 000 ms → `preview-unavailable` "This PDF couldn't be displayed" + "Open in new tab" (`href={signedUrl}`, `target="_blank" rel="noreferrer"`) + Download.
- Produces: `WatermarkedPage(p: { documentId: string; versionId: string; page: number; pageCount: number; width: number })`: `<img src={wmPageUrl(id, vid, page)} alt={t('viewer.copy.page_alt', { page, count })}>` ("Page {{page}} of {{count}}, watermarked copy"); prefetches the next page image (`new Image().src`); on error "Page {{page}} couldn't be loaded" + Retry (remount via a key).

- [ ] **Step 1: Write the failing tests** (react-pdf mocked: `vi.mock('react-pdf', () => ({ pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() }, Page: (p) => <div data-testid="pdf-page" data-page={p.pageNumber} data-width={p.width} data-dpr={p.devicePixelRatio} /> }))`)

```ts
// PdfSource.test.tsx
vi.mocked(pdfjs.getDocument).mockReturnValue({ promise: Promise.resolve(fakePdf(4)), destroy } as never)
// a probe component renders usePdf().numPages and status
expect(await screen.findByText('4 ready')).toBeInTheDocument()
expect(pdfjs.getDocument).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://s/1', isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', wasmUrl: '/pdfjs/wasm/' }))
rerender(<PdfSourceProvider url="https://s/2" versionId="v2">…</PdfSourceProvider>); expect(destroy).toHaveBeenCalledTimes(1)
// useWatermark.test.ts — ports PdfPreviewSwitcher.fallback.test.tsx
expect(resolveCopy(undefined, { status: 'none', pageCount: 0 })).toBe('original')
expect(resolveCopy(undefined, { status: 'ready', pageCount: 3 })).toBe('watermarked')
expect(resolveCopy('watermarked', { status: 'failed', pageCount: 0 })).toBe('original')
expect(resolveCopy(undefined, { status: 'loading', pageCount: 0 })).toBeNull()
// PageCanvas.test.tsx (inside a PdfSourceProvider whose getDocument resolves a 5-page fake)
renderCanvas({ page: 2, pageCount: 5, zoom: 150, copy: 'original' })
expect(await screen.findByTestId('pdf-page')).toHaveAttribute('data-width', '840')
expect(screen.getByRole('region', { name: 'Page 2 of 5' })).toHaveAttribute('tabindex', '0')
window.devicePixelRatio = 3; /* rerender */ expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-dpr', '2')
renderCanvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 }, page: 2 })
expect(screen.getByRole('img', { name: 'Page 2 of 5, watermarked copy' })).toHaveAttribute('src', '/api/v1/documents/d1/versions/v1/wm/pages/2')
fireEvent.error(screen.getByRole('img')); expect(screen.getByText("Page 2 couldn't be loaded")).toBeInTheDocument()
await user.click(screen.getByRole('button', { name: 'Retry' })); expect(screen.getByRole('img')).toBeInTheDocument()
renderCanvas({ copy: null }); expect(screen.getByTestId('pdf-preview-resolving')).toHaveTextContent('Preparing preview…')
renderCanvas({ copy: 'watermarked', wm: { status: 'processing', pageCount: 0 } })
await user.click(within(screen.getByTestId('wm-preview-processing')).getByRole('button', { name: 'Show original' }))
expect(onCopyChange).toHaveBeenCalledWith('original')
vi.mocked(pdfjs.getDocument).mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
const un = await screen.findByTestId('preview-unavailable'); expect(un).toHaveTextContent("This PDF couldn't be displayed")
expect(within(un).getByRole('link', { name: 'Open in new tab' })).toHaveAttribute('href', 'https://s/1')
// 12 s watchdog: vi.useFakeTimers(); Page mock never calls onRenderSuccess; advance 12_000 → preview-unavailable
await expectNoAxeViolations(container) // axe ×3 on the original and the watermarked states
```

In `pdfWorker.test.ts` add `'src/components/viewer/document/PdfSource.tsx'` to the `files` list.

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__ src/lib/__tests__/pdfWorker.test.ts` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block and `scripts/copy-pdfjs-assets.mjs`, which copies `node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}` into `public/pdfjs/` with `fs.cpSync(…, { recursive: true })` and is idempotent. Add the `predev`/`prebuild` scripts and the `.gitignore` line. New strings: `viewer.preview.*` and `viewer.copy.page_alt` (en + ar).
- [ ] **Step 4: Run** — the tests → PASS; `node scripts/copy-pdfjs-assets.mjs && ls public/pdfjs` → `cmaps  standard_fonts  wasm`; `git status --short public/pdfjs` → empty (ignored).
- [ ] **Step 5: Commit** — `git commit -m "feat(web): pdf.js page source, page canvas and watermarked page for the viewer"`.

### Task 4: View state, viewer context and measured layout

**Files:**
- Create: `src/components/viewer/document/{useViewerState.ts,ViewerContext.tsx,ViewerLayout.tsx}`, `__tests__/viewerTestUtils.tsx`
- Test: `src/components/viewer/document/__tests__/{useViewerState,ViewerLayout}.test.tsx`

**Interfaces:**
- Consumes: Task 1 `ViewerSearch`, `parseViewerSearch`, `uiStore.viewer`; Task 3 `WatermarkInfo`.
- Produces: `ZOOM_STEPS = [50, 75, 100, 125, 150, 200] as const`; `stepZoom(zoom: number, dir: 1 | -1): number` (next step, clamped to the ends; an off-grid zoom moves to the nearest step in that direction).
- Produces: `interface ViewerState { page: number; mode: ViewerMode; copy: ViewerCopy | undefined; tab: ViewerTab; zoom: number; thumbs: boolean; inspector: boolean; set(patch: Partial<Omit<ViewerState, 'set'>>): void }`; `useViewerState(embedded: boolean): ViewerState`. Route mode: `page`, `mode`, `copy`, `tab` come from `useSearch({ strict: false })` and are written with `navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })`; `doctype` is preserved. Embedded mode keeps those four fields in `useState` and never touches the router. `zoom`, `thumbs` and `inspector` always come from `uiStore.viewer` (`setViewerPrefs`). Defaults: page 1, mode `preview`, tab `overview`.
- Produces: `useElementWidth(ref: RefObject<HTMLElement | null>, fallback = 1440): number` (ResizeObserver contentRect width; the fallback until the first measurement or when it is 0); `BP = { presence: 1180, thumbs: 1100, labels: 1000, stack: 900, compact: 640 } as const`.
- Produces: `interface ViewerContextValue { doc: Document; documentId: string; workspaceId: string; workspaceName?: string; versionId?: string; caps: TypeCaps; state: ViewerState; copy: ViewerCopy | null /* effective copy: resolveCopy(state.copy, wm) */; isManager: boolean; canEdit: boolean; canShare: boolean; canDelete: boolean; onHold: boolean; wm: WatermarkInfo; rootWidth: number; sectionWidth: number; embedded?: { onClose(): void } }`; `ViewerProvider({ value, children })`; `useViewer(): ViewerContextValue` (throws outside the provider); `isManagerRole(role?: string | null): boolean`.
- Produces (tests only): `renderInViewer(ui: ReactNode, opts?: { doc?: Partial<Document>; caps?: TypeCaps; state?: Partial<ViewerState>; role?: string; wm?: Partial<WatermarkInfo>; rootWidth?: number; sectionWidth?: number; embedded?: { onClose(): void }; dir?: 'ltr' | 'rtl' }): RenderResult & { set: Mock; client: QueryClient }`; `makeDoc(over?: Partial<Document>): Document` (a PDF draft `d1` in workspace `ws-1`, folder `f-1`, version `v1`, title "Master Services Agreement.pdf"); `PDF_CAPS = typeCapsOf('application/pdf')`. It wraps QueryClientProvider, a memory router, `DirectionProvider` and `ViewerProvider`, and derives `canEdit`, `canShare`, `canDelete` and `onHold` from the doc as Task 14 does.

- [ ] **Step 1: Write the failing tests**

```ts
// useViewerState.test.tsx — a memory router whose document route uses validateSearch: parseViewerSearch
const history = createMemoryHistory({ initialEntries: ['/workspaces/ws-1/documents/d1?doctype=note'] })
act(() => result.current.set({ tab: 'analysis', page: 3 }))
await waitFor(() => expect(router.state.location.search).toEqual({ doctype: 'note', tab: 'analysis', page: 3 }))
expect(history.length).toBe(1)                     // replace, not push: Back leaves the viewer
const emb = renderHook(() => useViewerState(true), { wrapper })
act(() => emb.result.current.set({ page: 2, mode: 'text' }))
expect(emb.result.current).toMatchObject({ page: 2, mode: 'text' }); expect(router.state.location.search).not.toHaveProperty('page')
act(() => result.current.set({ zoom: 150, thumbs: false })); expect(useUIStore.getState().viewer).toMatchObject({ zoom: 150, thumbs: false })
expect(stepZoom(100, 1)).toBe(125); expect(stepZoom(200, 1)).toBe(200); expect(stepZoom(50, -1)).toBe(50); expect(stepZoom(110, -1)).toBe(100)
// ViewerLayout.test.tsx — a ResizeObserver stub that lets the test fire entries
expect(probeWidth()).toBe(1440); fireResize(el, 800); expect(probeWidth()).toBe(800)
expect(() => renderHook(() => useViewer())).toThrow()
expect(isManagerRole('compliance_officer')).toBe(true); expect(isManagerRole('member')).toBe(false)
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/useViewerState.test.tsx src/components/viewer/document/__tests__/ViewerLayout.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block (including `viewerTestUtils.tsx`).
- [ ] **Step 4: Run** → PASS; tsc and lint clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer state in the URL, viewer context and measured layout"`.

### Task 5: Toolbar, thumbnail rail and viewer keys

**Files:**
- Create: `src/components/viewer/document/{ViewerToolbar,ThumbnailRail}.tsx`, `useViewerKeyboard.ts`
- Test: `src/components/viewer/document/__tests__/{ViewerToolbar,ThumbnailRail,useViewerKeyboard}.test.tsx`

**Interfaces:**
- Consumes: `useViewer()`, `ViewerState`, `stepZoom`, `TypeCaps`, `WatermarkInfo`, `usePdf`, `BP`; SP1 `SegmentedControl` (`collapseLabels`, option `disabledReason`, `testId`), `Tooltip`.
- Produces: `ViewerToolbar(p: { pageCount: number; findOpen: boolean; onToggleFind(): void; findButtonRef?: Ref<HTMLButtonElement>; thumbsToggleRef?: Ref<HTMLButtonElement>; inspectorToggleRef?: Ref<HTMLButtonElement> })`, reading caps, state, wm and widths from the context. 48px `flex items-center gap-1.5 px-2.5 border-b bg-background overflow-x-auto`; icon buttons 32×32 ghost radius 8; dividers 1×20 `mx-1`. Order: (1) thumbnails toggle (PanelLeft, `rtl:-scale-x-100`, `aria-pressed`, pressed `bg-accent`, name `viewer.panel.thumbs`), rendered only when `caps.thumbs && pageCount > 1 && rootWidth > BP.thumbs`; (2) modes `SegmentedControl aria-label={viewer.toolbar.modes}` with Preview (FileText), Text (AlignLeft) when `caps.textMode`, Redaction (Eraser) when `caps.redaction`, `collapseLabels={sectionWidth <= BP.labels}`; (3) `flex-1 min-w-2` spacer; (4) pager when `caps.pages` (Previous ChevronLeft and Next ChevronRight, mirrored; disabled at the ends; indicator `min-w-16` with "{page}" 500 + " / {count}" muted inside `<bdi>`, sr text `viewer.page.of`, `aria-live="polite"`); (5) zoom when `caps.zoom` (Minus, the reset button `min-w-[52px] h-8 px-1.5` "{zoom}%" named `viewer.zoom.reset` with title "Reset zoom", Plus; disabled at 50 / 200); (6) copies `SegmentedControl aria-label="Copy shown" value={copy}` when `caps.copies && wm.status !== 'none' && wm.status !== 'loading'`: Original (FileText, `testId: 'pdf-mode-original'`), Watermarked (Stamp, `testId: 'pdf-mode-watermarked'`, `disabled` + `disabledReason` "No watermarked copy for this version" when `failed`); (7) Find (Search, `aria-pressed={findOpen}`, rendered when `caps.find === 'pdf'`, or `caps.find === 'text-mode'` in Text mode) and the inspector toggle (PanelRight, `rtl:-scale-x-100`, `aria-pressed`, name `viewer.panel.info`). In Text mode the zoom and copy controls are `aria-disabled` with the tooltip "Applies to the page view".
- Produces: `type ThumbSource = { kind: 'original' } | { kind: 'watermarked'; documentId: string; versionId: string }`; `ThumbnailRail(p: { source: ThumbSource; pageCount: number; page: number; onPick(n: number): void })`. `<nav aria-label="Pages">`, 120px, `flex flex-col items-center gap-2.5 px-2 py-3.5 border-e bg-muted/45 overflow-y-auto`. Each button is named "Page {n}" (`aria-current="page"` on the current one), p 6, radius 8, gap 6, hover `bg-accent`. The image is 72px wide (height from the page aspect, 93 for Letter), radius 3, ring 2px `--foreground` on the current page and 1px `--border` otherwise, `dir="ltr"`; the number is 12/16 tabular. One tab stop (roving `tabIndex`; ↑/↓, Home/End move focus, Enter picks). A thumbnail renders only within ±4 of the IntersectionObserver-visible range, at most two loading at a time. Canvases more than 20 thumbnails away are released. Original: `<Page pdf pageNumber width={72} devicePixelRatio={1.5} renderTextLayer={false} renderAnnotationLayer={false}>`; watermarked: `<img src={wmPageUrl(…)} loading="lazy" decoding="async" alt="">`. The current thumbnail scrolls into view on page change.
- Produces: `useViewerKeyboard(o: { rootRef: RefObject<HTMLElement>; canvasRef: RefObject<HTMLElement>; thumbsRef: RefObject<HTMLElement>; pageCount: number; onEscape(): boolean }): void` (reads `state` from the context). Ignored when the event target is an input, textarea, contenteditable, inside `.cm-editor`, or inside an open Radix layer (`[role="dialog"]`, `[role="menu"]`, `[data-radix-popper-content-wrapper]`). PageDown/PageUp move pages only when the canvas is scrolled to its end/start (`scrollTop + clientHeight >= scrollHeight - 1` / `scrollTop <= 0`), otherwise native scroll. Home/End (focus in the canvas or the thumbnails) → first/last page. `+` or `=`, `-`, `0` → zoom in, out, 100 unless Ctrl/⌘ is held. Escape → `onEscape()`, with `preventDefault` when it returns true.

- [ ] **Step 1: Write the failing tests**

```ts
// ViewerToolbar.test.tsx (renderInViewer)
const { set } = renderInViewer(<ViewerToolbar pageCount={5} findOpen={false} onToggleFind={vi.fn()} />, { state: { page: 1 } })
expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
expect(screen.getByText('Page 1 of 5')).toBeInTheDocument()
await user.click(screen.getByRole('button', { name: 'Next page' })); expect(set).toHaveBeenCalledWith({ page: 2 })
expect(screen.getByRole('button', { name: 'Page thumbnails' })).toHaveAttribute('aria-pressed', 'true')
await user.click(screen.getByRole('button', { name: 'Zoom in' })); expect(set).toHaveBeenCalledWith({ zoom: 125 })
expect(screen.getByRole('button', { name: 'Reset zoom, 100%' })).toBeInTheDocument()
// state zoom 200 → 'Zoom in' disabled; zoom 50 → 'Zoom out' disabled; page 5 of 5 → 'Next page' disabled
await user.click(screen.getByRole('button', { name: 'Text' })); expect(set).toHaveBeenCalledWith({ mode: 'text' })
// image caps: no 'Previous page', no group 'Copy shown', has 'Zoom in'; video caps: no 'Zoom in', no 'Find in document'
// mode 'text': 'Zoom in' has aria-disabled="true" and accessible description 'Applies to the page view'
// wm failed: screen.getByTestId('pdf-mode-watermarked') has aria-disabled="true" and description 'No watermarked copy for this version'
// sectionWidth 940 (≤1000): the 'Preview' button keeps its name (label sr-only)
// pageCount 1 or rootWidth 1000: no 'Page thumbnails' button
await expectNoAxeViolations(container) // axe ×3
// ThumbnailRail.test.tsx (IntersectionObserver stub reporting pages 1–3 visible)
render(<ThumbnailRail source={{ kind: 'watermarked', documentId: 'd1', versionId: 'v1' }} pageCount={30} page={2} onPick={onPick} />)
expect(screen.getByRole('navigation', { name: 'Pages' })).toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')
expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1)
screen.getByRole('button', { name: 'Page 2' }).focus(); await user.keyboard('{ArrowDown}')
expect(screen.getByRole('button', { name: 'Page 3' })).toHaveFocus()
await user.keyboard('{End}{Enter}'); expect(onPick).toHaveBeenCalledWith(30)
expect(container.querySelectorAll('img').length).toBeLessThanOrEqual(7)   // pages 1–7 only (visible 1–3, +4)
// useViewerKeyboard.test.tsx (renderInViewer with a scrollable canvas div, page 2 of 4)
setScroll(canvas, { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 }); fireEvent.keyDown(canvas, { key: 'PageDown' })
expect(set).toHaveBeenCalledWith({ page: 3 })
set.mockClear(); setScroll(canvas, { scrollTop: 0 }); fireEvent.keyDown(canvas, { key: 'PageDown' }); expect(set).not.toHaveBeenCalled()
fireEvent.keyDown(canvas, { key: '+' }); expect(set).toHaveBeenCalledWith({ zoom: 125 })
fireEvent.keyDown(canvas, { key: '0' }); expect(set).toHaveBeenCalledWith({ zoom: 100 })
set.mockClear(); fireEvent.keyDown(canvas, { key: '+', ctrlKey: true }); expect(set).not.toHaveBeenCalled()
fireEvent.keyDown(input, { key: '-' }); fireEvent.keyDown(cmEditorChild, { key: '-' }); expect(set).not.toHaveBeenCalled()
fireEvent.keyDown(canvas, { key: 'End' }); expect(set).toHaveBeenCalledWith({ page: 4 })
fireEvent.keyDown(canvas, { key: 'Escape' }); expect(onEscape).toHaveBeenCalled()
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{ViewerToolbar,ThumbnailRail,useViewerKeyboard}.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. New strings (en + ar): `viewer.toolbar.modes`, `.copies` ("Copy shown"), `.page_only` ("Applies to the page view"), `viewer.copy.unavailable`, `viewer.page.previous|next|of|thumbnail` ("Page {{page}}"), `viewer.pages` ("Pages"), `viewer.zoom.*`, `viewer.panel.*`, `viewer.find.open` ("Find in document").
- [ ] **Step 4: Run** → PASS; lint (`lint:rtl`) clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer toolbar, page thumbnails and keyboard model"`.

### Task 6: Header, presence, Submit for approval, More menu, banners

**Files:**
- Create: `src/components/viewer/document/{ViewerHeader,ViewerPresence,SubmitForApprovalDialog,ViewerMoreMenu,ViewerBanners}.tsx`, `uploader.ts`
- Test: `src/components/viewer/document/__tests__/{ViewerHeader,ViewerPresence,SubmitForApprovalDialog,ViewerMoreMenu,ViewerBanners}.test.tsx`

**Interfaces:**
- Consumes: `useViewer()`; Task 1 `transitionLifecycle`; Task 2 `useDocumentActions`, `DeclareRecordDialog`, `WormLockDialog`, `useIntegrity`; Task 3 `useSignedUrl`; `attachWorkflowToDocument`, `getWorkflowDefinitions`; `useYDoc`; `ShareDialog`, `CompareDialog`, `WorkflowStatusBadge`, `ComplianceBadge`, `ProcessingFailureBanner`, `RouteSuggestionBanner`, `RerunOcrButton`, `ThemeToggle`, `useTheme`, `useCanGoBack`; SP1 `FileTypeTile`, `LifecycleBadge`, `Avatar`, `AvatarStack`, `KebabMenu`, `ConfirmDialog`, `Select`, `notify`, `isolate`.
- Produces: `uploaderLabel(doc)` and `uploaderTooltip(doc)`, moved verbatim from the route into `uploader.ts`, with their strings as keys (`viewer.uploader.deleted` "Deleted user", `.unknown` "Unknown user", and the two tooltips).
- Produces: `ViewerHeader()`. `header` = `flex flex-wrap items-center gap-3 px-4 py-2.5 border-b bg-background`. **Back** (not when embedded): 36×36 ghost `<a>` with `href` = `/workspaces/{ws}?folder={folder_id}` (no `folder` without a folder id), named `viewer.back` with `isolate(workspaceName)`, ArrowLeft mirrored; on click, when `useCanGoBack()` is true it calls `router.history.back()` and prevents default. **Tile**: `FileTypeTile size={40}` (hidden when `rootWidth <= 640`). **Title block** `flex-[1_1_320px] min-w-0`: `h1` (an `h2` with `data-testid="document-viewer-modal-title"` when embedded), 16/24 600 −0.01em, truncated, `title` = full name, `dir="auto"`; `LifecycleBadge`; `WorkflowStatusBadge` and `ComplianceBadge` wrapped in buttons (`badge-link-workflow` → `set({ tab: 'workflow' })`, `badge-link-compliance` → `set({ tab: 'compliance' })`), each rendered only when it has data. Meta line 12/16 muted: workspace link (underline, offset 3) · `getMimeTypeLabel(mime)` · `formatFileSize` · `viewer.meta.uploaded` with today's uploader fallbacks and tooltip. **Actions** `flex flex-wrap items-center gap-2`: `ViewerPresence variant="header"` + a 1×20 divider (both when `rootWidth > 1180`); Share (outline 36 px 14, Users icon; label `sr-only` at `rootWidth <= 900`; not rendered without `canShare`) → `ShareDialog`; Download (outline, `action-download`, anchor click on `/api/v1/documents/{id}/versions/{vid}/download` with `download={title}`; not rendered without a version; icon-only at ≤900); Submit (§6.1); More (`ViewerMoreMenu`); Theme (`ThemeToggle`, only when not embedded and `rootWidth > 640`); embedded only: "Open as full page" (`document-viewer-modal-expand`, a `Link` to the route that also calls `embedded.onClose`); Close (36 ghost X, `viewer.close`: the folder link, or `embedded.onClose` with `data-testid="document-viewer-modal-close"`).
- Produces: `usePresence(documentId: string): { status: YDocStatus | null; peers: { id: string; name: string }[] }` (awareness publish and subscribe from `RealtimePresence`, own entry filtered); `ViewerPresence({ variant }: { variant: 'header' | 'inline' })`: connecting or disconnected → nothing; `auth_failed | access_revoked | invalid_room` → WifiOff 14 + "Live presence unavailable"; connected with no peers → own `Avatar size={28}` with a 9px `bg-chart-2` dot (2px `--background` ring) + `viewer.presence.alone`; peers → `AvatarStack size={28} max={3}` + `viewer.presence.others` (plural).
- Produces: `submitButtonState(o: { lifecycle: string | null | undefined; hasVersion: boolean; canEdit: boolean; onHold: boolean }): 'submit' | 'submitted' | 'hidden'` (normalised `draft` + version + edit + not held → `submit`; `in_review` → `submitted`; everything else → `hidden`); `SubmitForApprovalDialog({ open, onOpenChange })`: a primary `ConfirmDialog` titled "Submit for approval?" whose description is "Reviewers will see it as In review." plus a `Select` "Approval workflow" (options: "None" + `['workflow-definitions']`, loaded when open). Confirm (disabled while pending) runs `transitionLifecycle(id, 'submit_for_review')`, then `attachWorkflowToDocument(id, defId)` when a workflow is picked, then invalidates `['document', id]`, `['gql', 'document-detail', id]` and `['workflow-instance', id]`. If the attach fails after the submit succeeded: `notify.error("Submitted, but the workflow didn't start", { action: { label: 'Open Workflow', onClick: () => set({ tab: 'workflow' }) } })`. 409 → `common:errors.no_version` ("Upload a file before submitting it for approval."); 423 → `common:errors.legal_hold` ("This document is under legal hold."). The header button: `submit` → primary 36 px 16 Send icon `viewer.actions.submit`; `submitted` → disabled, Check icon, `viewer.actions.submitted`.
- Produces: `ViewerMoreMenu()`: `KebabMenu label="More actions" size="md" triggerVariant="ghost" align="end"` with items from `useDocumentActions(doc, { hideActions, extraActions })` and the hook's `dialogs`. `hideActions` = `download`, `share`, plus `rename` and `move` without `canEdit`, plus `delete` without `canDelete`. Extras, in order: `compare` "Compare with…" (`CompareDialog`); `open-original` "Open original in new tab" (rendered when the version's signed URL is already loaded, so `window.open(url, '_blank', 'noopener,noreferrer')` runs synchronously inside the click); `print-watermarked` "Print watermarked copy" (`wm.status === 'ready'`; opens `wmDownloadUrl`); `declare-record` "Declare as record…" (managers, no record yet → `DeclareRecordDialog`); `verify-audit` "Verify audit trail" (`useIntegrity().verify`); `worm-lock` "WORM lock…" (managers, `!worm.locked` → `WormLockDialog`); `theme` (only when `rootWidth <= 640` and not embedded; label `common:theme.toggle_with_mode`, cycles the theme mode). The hook keeps `delete` last, after its separator. Legal-hold descriptions come from the hook.
- Produces: `ViewerBanners()`, full width under the header (SP1 §9.5 pattern 4), in this order: legal hold (`legal-hold-banner`, today's copy); `ProcessingFailureBanner canRetry={isManager}` (with a version); OCR failure (`ocr-failure-banner` + `RerunOcrButton testId="ocr-failure-rerun"`, `['ocr', id, vid]`, failed only); no content (`no-content-banner`, message only, no version and canvas ≠ `editor`); `RouteSuggestionBanner`. Today's copy moves to `viewer.banner.*` keys.

- [ ] **Step 1: Write the failing tests**

```ts
// ViewerHeader.test.tsx (renderInViewer; useCanGoBack mocked false; useYDoc mocked)
expect(screen.getByRole('link', { name: 'Back to ' + isolate('Contracts') })).toHaveAttribute('href', '/workspaces/ws-1?folder=f-1')
const h1 = screen.getByRole('heading', { level: 1 }); expect(h1).toHaveAttribute('title', 'Master Services Agreement.pdf'); expect(h1).toHaveAttribute('dir', 'auto')
expect(screen.getByText('Draft')).toBeInTheDocument()
await user.click(screen.getByTestId('badge-link-workflow')); expect(set).toHaveBeenCalledWith({ tab: 'workflow' })   // doc.workflow_instance set
// read-only: makeDoc({ permissions: { can_edit: false, can_share: false } }) → no 'Submit for approval', no 'Share'
// legal hold: no Submit; More → menuitem 'Delete' is disabled and its description matches /legal hold/i
// rootWidth 600: no 'Theme: …' button in the header; More has a menuitem named /^Theme/
// embedded { onClose }: no 'Back to …', no theme; click testid document-viewer-modal-close → onClose called;
//   screen.getByTestId('document-viewer-modal-title').tagName === 'H2'
await expectNoAxeViolations(container) // axe ×3
// ViewerPresence.test.tsx (useYDoc mocked with a fake awareness)
// connected + no peers → 'Only you are viewing'; 2 peers → '2 others viewing' and an img named /2 others/;
// status 'auth_failed' → 'Live presence unavailable'; status 'connecting' → container is empty
// SubmitForApprovalDialog.test.tsx
expect(submitButtonState({ lifecycle: 'LIFECYCLE_STATE_DRAFT', hasVersion: true, canEdit: true, onHold: false })).toBe('submit')
expect(submitButtonState({ lifecycle: 'in_review', hasVersion: true, canEdit: true, onHold: false })).toBe('submitted')
expect(submitButtonState({ lifecycle: 'active', hasVersion: true, canEdit: true, onHold: false })).toBe('hidden')
expect(submitButtonState({ lifecycle: 'draft', hasVersion: false, canEdit: true, onHold: false })).toBe('hidden')
expect(submitButtonState({ lifecycle: 'draft', hasVersion: true, canEdit: false, onHold: false })).toBe('hidden')
expect(submitButtonState({ lifecycle: 'draft', hasVersion: true, canEdit: true, onHold: true })).toBe('hidden')
// msw: POST */documents/d1/lifecycle records bodies; POST */workflows/instances records bodies
await user.click(screen.getByRole('button', { name: 'Submit for approval' }))     // confirm
expect(lifecycleBodies).toEqual([{ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' }]); expect(instanceBodies).toEqual([])
// pick 'Contract review' in 'Approval workflow' → instanceBodies [{ document_id: 'd1', definition_id: 'wf-1' }]
// sends one lifecycle POST on double click: await user.dblClick(confirm) → lifecycleBodies.length === 1
// attach 500 after submit 200 → notify.error called with "Submitted, but the workflow didn't start" and action.label 'Open Workflow';
//   action.onClick() → set({ tab: 'workflow' })
// lifecycle 409 → toast 'Upload a file before submitting it for approval.'; 423 → 'This document is under legal hold.'
// ViewerMoreMenu.test.tsx (manager; wm ready; signed URL primed in the cache)
await user.click(screen.getByRole('button', { name: 'More actions' }))
expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Rename', 'Move to folder…', 'Copy to folder…',
  'Protect & share…', 'Add to task…', 'Manage access…', 'Compare with…', 'Open original in new tab', 'Print watermarked copy',
  'Declare as record…', 'Verify audit trail', 'WORM lock…', 'Delete'])
// member: no 'Declare as record…', no 'WORM lock…'; can_delete false: no 'Delete'; worm locked: no 'WORM lock…'
// ViewerBanners.test.tsx: legal_hold → legal-hold-banner; no version (pdf) → no-content-banner without a button;
//   no version + doctype note → no no-content-banner; OCR failed → ocr-failure-banner with ocr-failure-rerun
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{ViewerHeader,ViewerPresence,SubmitForApprovalDialog,ViewerMoreMenu,ViewerBanners}.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. Strings (en + ar): `viewer.back`, `.close`, `.open_full`, `.meta.*`, `.presence.*` (`others` plural: en `_one` "{{count}} other viewing", `_other` "{{count}} others viewing"; ar `_zero` «لا أحد غيرك يشاهد», `_one` «شخص آخر يشاهد», `_two` «شخصان آخران يشاهدان», `_few` «{{count}} أشخاص آخرون يشاهدون», `_many` «{{count}} شخصًا آخر يشاهدون», `_other` «{{count}} شخص آخر يشاهدون»), `.actions.*`, `.submit.*` (ar dialog title «إرسال للموافقة؟»), `.more.*`, `.banner.*`, `.uploader.*`; `common:errors.no_version`, `common:errors.legal_hold`.
- [ ] **Step 4: Run** → PASS; tsc, lint clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer header, presence, submit for approval, More menu and banners"`.

### Task 7: Type canvases (image, video, audio, editor, Office, other, empty)

**Files:**
- Create: `src/components/viewer/document/TypeCanvas.tsx`
- Test: `src/components/viewer/document/__tests__/TypeCanvas.test.tsx`

**Interfaces:**
- Consumes: `useViewer()` (`caps.canvas`, `state.zoom`, `doc`, `versionId`, `canEdit`, `workspaceId`); `useSignedUrl`; `ImageAnnotationLayer`, `VideoAnnotationLayer`, `CollaborativeEditor`, `CoauthorEditor`; SP1 `FileTypeTile`, `EmptyState`, `can`.
- Produces: `TypeCanvas()` for every `caps.canvas` except `pdf`, inside the same `bg-canvas px-6 py-8` region as `PageCanvas`, named `viewer.canvas.region` ("Document content"). The download alias is `/api/v1/documents/{id}/versions/{vid}/download`.
  - `image`: `ImageAnnotationLayer` (its toolbar sits in a 44px band above the image) in a frame `560 * zoom / 100` px wide, `dir="ltr"`.
  - `video`: `VideoAnnotationLayer`, full width up to 960px.
  - `audio`: a card (`preview-audio`) with `FileTypeTile` 40, the title and `<audio controls src={signedUrl}>`.
  - `editor`: `CollaborativeEditor` in a 760px card (`bg-card` radius 14 p-6); it is read-only by itself without edit rights.
  - `office`: a card (`preview-fallback`) with `FileTypeTile` 52, the title, "Preview isn't available for this file type", `CoauthorEditor` (`edit-in-browser`, `canEdit`) and a Download link. With `can('viewer.officePreview')` on, this branch would render page images; today the key is off, so nothing else renders.
  - `other`: the same card without `CoauthorEditor`.
  - `empty`: `EmptyState size="lg"` "No file uploaded yet", text "Upload a file to enable preview, OCR and search.", and the action `Link` "Go to workspace to upload" (`data-testid="no-content-upload-cta"`) to `/workspaces/$workspaceId`.

- [ ] **Step 1: Write the failing tests** (the four editor and annotation components mocked to `data-testid` stubs)

```ts
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('image/png') }); expect(screen.getByTestId('stub-image-annotation')).toBeInTheDocument()
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('video/mp4') }); expect(screen.getByTestId('stub-video-annotation')).toBeInTheDocument()
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('audio/mpeg') }); expect(within(screen.getByTestId('preview-audio')).getByText('Master Services Agreement.pdf')).toBeInTheDocument()
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('', 'note', false) }); expect(screen.getByTestId('stub-collab-editor')).toBeInTheDocument()
renderInViewer(<TypeCanvas />, { caps: typeCapsOf(DOCX) })
expect(screen.getByTestId('preview-fallback')).toHaveTextContent("Preview isn't available for this file type")
expect(screen.getByTestId('stub-coauthor')).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/v1/documents/d1/versions/v1/download')
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('application/zip') }); expect(screen.queryByTestId('stub-coauthor')).toBeNull()
renderInViewer(<TypeCanvas />, { caps: typeCapsOf('application/pdf', null, false) })
expect(screen.getByText('No file uploaded yet')).toBeInTheDocument(); expect(screen.getByTestId('no-content-upload-cta')).toHaveAttribute('href', '/workspaces/ws-1')
await expectNoAxeViolations(container) // axe ×3 on the Office card and the empty state
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/TypeCanvas.test.tsx` → FAIL.
- [ ] **Step 3: Implement** `TypeCanvas`; strings `viewer.canvas.*` (en + ar).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer canvases for images, video, audio, notes, Office and other files"`.

### Task 8: Text mode and a controlled layout viewer

**Files:**
- Create: `src/components/viewer/document/{TextModeView,StoredTextView}.tsx`, `useOcr.ts`; `src/lib/wordBoxes.ts`
- Modify: `src/components/viewer/PDFLayoutViewer.tsx` (props; `parseWordBoxes` moves out)
- Test: `src/components/viewer/document/__tests__/{TextModeView,StoredTextView}.test.tsx`, `src/components/viewer/__tests__/PDFLayoutViewer.controlled.test.tsx`, `src/lib/__tests__/wordBoxes.test.ts`

**Interfaces:**
- Consumes: `useViewer()`; `getOCR`, `rerunOCR`, `listEntities`; `HighlightedText`, `OcrQualityBadge`, `OcrQualityPanel` (`onJumpToPage`), `OcrTextReview`, `RerunOcrButton`, `copyText`; SP1 `StatusBadge`, `Switch`, `notify`; `useSignedUrl`.
- Produces: `interface WordBox { start: number; end: number; x0: number; y0: number; x1: number; y1: number }`; `interface WordBoxPayload { page_width: number; page_height: number; words: WordBox[] }`; `parseWordBoxes(raw: unknown): WordBoxPayload | null` (moved verbatim from `PDFLayoutViewer.tsx:241`, which now imports it).
- Produces: `PDFLayoutViewer` gains `page?: number; onPageChange?: (n: number) => void`. With `page` defined it is controlled: it renders that page and hides its own pager. Without it, today's behaviour is unchanged.
- Produces: `useOcr(documentId: string, versionId?: string)` = the `['ocr', id, vid]` query, polling every 5000 ms while `pending | running`, with today's status-change toasts (`ocr-${vid}` ids), moved from the route's `OCRPanel`.
- Produces: `StoredTextView({ documentId, versionId, mime, title }: { documentId: string; versionId: string; mime: string; title: string })` = the route's `TextPreview` moved unchanged (alias then JSON-envelope follow, 2 MiB cap with the truncation note, markdown through `react-markdown` with raw HTML off; ids `preview-text`, `preview-text-loading`), plus an optional `query?: string` that marks matches in plain text (Task 9).
- Produces: `TextModeView({ pageCount }: { pageCount: number })`. With `caps.textMode === 'stored'` it renders `StoredTextView` in the article. Otherwise it renders the OCR article `w-full max-w-[680px] flex flex-col gap-4 rounded-[14px] border bg-card px-7 py-6 shadow-sm`. **Head:** h2 `viewer.text.title`; "Page {n} of {N}" 12/16 muted; Copy text (outline 32, Copy icon) copies the current page's `corrected_text ?? text_content` and calls `notify.success`. **Info band** (`bg-muted` radius 8 py 10 px 12, Info 14) with `viewer.text.info`. **Kept row** (wraps, 12px): an OCR `StatusBadge` (pending muted, running chart-5, completed chart-2, failed destructive), average char confidence, engine, `OcrQualityBadge`; `Switch` "Highlight entities" (default on); `Switch` "Layout boxes" (`data-testid="ocr-show-layout"`, PDFs with boxes only, disabled with today's tooltip otherwise) → `PDFLayoutViewer page={state.page} onPageChange={(n) => set({ page: n })}` (`ocr-layout-loading` while the signed URL loads); `RerunOcrButton testId="ocr-panel-rerun"` for managers. **Body:** the current page's text through `HighlightedText` (`dir="auto"`); `layout-skipped-notice` with "Run full layout analysis" for managers; `ocr-stuck` (>30 min running), `ocr-rerun-queued` (60 s grace), pending, running, failed and empty states with today's copy, now as `viewer.ocr.*` keys. **Under the article**, same width: `OcrQualityPanel onJumpToPage={(n) => set({ page: n })}` and, for managers with a version, "Recognition heat-map & correction" (`OcrTextReview canCorrect canRerun`).

- [ ] **Step 1: Write the failing tests**

```ts
// TextModeView.test.tsx (getOCR, listEntities mocked; PDFLayoutViewer mocked to <div data-testid="stub-layout" data-page={p.page} />)
ocr({ status: 'completed', pages: [page(1, 'Alpha text'), page(2, 'Bravo text', { word_boxes: wb, bounding_boxes: [box] })] })
renderInViewer(<TextModeView pageCount={2} />, { state: { mode: 'text', page: 2 } })
expect(await screen.findByText('Bravo text')).toHaveAttribute('dir', 'auto'); expect(screen.queryByText('Alpha text')).toBeNull()
expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
await user.click(screen.getByRole('button', { name: 'Copy text' })); expect(copyText).toHaveBeenCalledWith('Bravo text')
await user.click(screen.getByRole('switch', { name: 'Layout boxes' })); expect(await screen.findByTestId('stub-layout')).toHaveAttribute('data-page', '2')
ocr({ status: 'pending', pages: [] }); expect(await screen.findByText('OCR has not started yet.')).toBeInTheDocument()
ocr({ status: 'running', pages: [] }) with doc.created_at 45 min ago → await screen.findByTestId('ocr-stuck')
ocr({ status: 'completed', pages: [page(1, 'x', { bounding_boxes: [] })] }) → screen.getByRole('switch', { name: 'Layout boxes' }) is disabled; layout-skipped-notice shown
await expectNoAxeViolations(container) // axe ×3
// StoredTextView.test.tsx — ports DocumentPreview.test.tsx 'renders markdown inline' and 'SD-01 alias envelope' cases
fetch → '# Heading\n\nBody' with content-type text/markdown → screen.getByRole('heading', { name: 'Heading' })
fetch(alias) → JSON {url}, fetch(url) → 'plain body' → screen.getByText('plain body'); screen.queryByText(/"url"/) === null
markdown '<img src=x onerror=alert(1)>' renders no <img> (raw HTML off)
// PDFLayoutViewer.controlled.test.tsx (react-pdf mocked as in Task 3; the mock Document renders its children)
render(<PDFLayoutViewer url="u" pages={[]} page={3} onPageChange={fn} />)
expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '3'); expect(screen.queryByRole('button', { name: /next/i })).toBeNull()
// wordBoxes.test.ts
expect(parseWordBoxes({ page_width: 612, page_height: 792, words: [{ start: 0, end: 5, x0: 72, y0: 90, x1: 110, y1: 102 }] })?.words).toHaveLength(1)
expect(parseWordBoxes([])).toBeNull(); expect(parseWordBoxes({ page_width: 0, page_height: 792, words: [] })).toBeNull()
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{TextModeView,StoredTextView}.test.tsx src/components/viewer/__tests__/PDFLayoutViewer.controlled.test.tsx src/lib/__tests__/wordBoxes.test.ts` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. Strings: `viewer.text.*`, `viewer.ocr.*`, with plural `viewer.ocr.pages` (en `_one` "{{count}} page", `_other` "{{count}} pages"; ar «لا صفحات» / «صفحة واحدة» / «صفحتان» / «{{count}} صفحات» / «{{count}} صفحة» / «{{count}} صفحة») (en + ar).
- [ ] **Step 4: Run** → PASS; the existing `OcrQualityPanel` and `OcrTextReview` tests still pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer Text mode with OCR tools; controlled layout viewer"`.

### Task 9: Find in document

**Files:**
- Create: `src/components/viewer/document/{findText.ts,useDocumentFind.ts,FindBar.tsx}`
- Modify: `TextModeView.tsx` (prop `findMatches?: FindMatch[]`), `StoredTextView.tsx` (`query` marks)
- Test: `src/components/viewer/document/__tests__/{findText,useDocumentFind,FindBar}.test.tsx`, `TextModeView.test.tsx` (extend)

**Interfaces:**
- Consumes: `usePdf`, `useOcr`, `useViewer`; SP1 `SearchInput`, `formatNumber`.
- Produces (`findText.ts`, pure): `foldForSearch(s: string): { folded: string; map: number[] }`, which decomposes with NFD, drops `\p{M}` marks (Latin accents and Arabic harakat), lower-cases with `toLocaleLowerCase()`, and maps each folded index back to its original index; `findInPages(pages: readonly string[], query: string, cap = 1000): { matches: FindMatch[]; capped: boolean }`, where `type FindMatch = { page: number; start: number; end: number }` (1-based page, offsets into the original page text) and a query that is empty after `trim()` gives no matches; `pdfPageText(items: Array<{ str: string; hasEOL?: boolean }>): { text: string; itemStarts: number[] }` (joins `str`, with `\n` after `hasEOL` items); `markItemHtml(str: string, itemStart: number, ranges: ReadonlyArray<readonly [number, number]>): string`, which HTML-escapes `& < > " '` and wraps each overlapping part in `<mark class="bg-chart-5/35 text-inherit">`; `stepIndex(i: number, n: number, dir: 1 | -1): number` (wraps around).
- Produces: `type FindSource = { kind: 'pdf'; versionId: string } | { kind: 'ocr'; pages: readonly string[]; navOnly: boolean } | { kind: 'text'; pages: readonly string[] }`; `useDocumentFind(source: FindSource | null, query: string): { matches: FindMatch[]; capped: boolean; indexing: boolean; textRenderer?: CustomTextRenderer }`. The `pdf` kind extracts `getTextContent()` 10 pages per idle tick (`requestIdleCallback`, with a `setTimeout(…, 0)` fallback), caches the page texts with `setQueryData(['pdf-text', versionId], texts)`, stops when the version changes, and returns a `textRenderer` for `PageCanvas` built from `pdfPageText` and `markItemHtml`. `useFindSource(): FindSource | null` (reads the context): Preview with the original copy → `pdf`; Preview with the watermarked copy → `ocr` (`navOnly: true`); Text mode → `ocr` OCR pages, or `text` stored text.
- Produces: `FindBar(p: { source: FindSource | null; flavour: 'find' | 'redact'; onNavigate(m: FindMatch): void; onClose(): void; onMark?(matches: FindMatch[]): void; inputRef?: Ref<HTMLInputElement> })`. A 40px band under the toolbar (`flex items-center gap-2 px-3 border-b bg-background`). `SearchInput label="Find in document" debounceMs={200} autoFocus`. The position is "{i} of {n}" (`viewer.find.position`, or "1000+" via `viewer.find.capped`) in `aria-live="polite"`. Previous/Next match buttons use ChevronUp/ChevronDown, not mirrored. In the field, Enter goes to the next match and Shift+Enter to the previous. Close (X, "Close find") calls `onClose`. With `navOnly`, the note "Highlights show in the original copy and in Text mode" is shown. The redact flavour shows "Mark {count}" (`viewer.find.mark`), which calls `onMark(matches)`.
- Produces: `TextModeView({ pageCount, findMatches })`: with matches on the current page, the page text renders with `<mark class="bg-chart-5/35 text-inherit">` around each range (built as React nodes, not HTML), and entity highlighting pauses while matches exist; the current match scrolls into view.

- [ ] **Step 1: Write the failing tests**

```ts
// findText.test.ts
expect(findInPages(['Résumé and resume'], 'RESUME').matches).toEqual([{ page: 1, start: 0, end: 6 }, { page: 1, start: 11, end: 17 }])
expect(findInPages(['في المَدرسة'], 'المدرسة').matches).toEqual([{ page: 1, start: 3, end: 11 }])   // harakat ignored, offsets in the original
it('ignores whitespace-only queries', () => expect(findInPages(['a b'], '   ').matches).toEqual([]))
it('caps at 1000', () => expect(findInPages(['a'.repeat(1500)], 'a')).toMatchObject({ capped: true, matches: expect.any(Array) }))
expect(findInPages(['a'.repeat(1500)], 'a').matches).toHaveLength(1000)
expect(pdfPageText([{ str: 'Hello', hasEOL: true }, { str: 'World' }])).toEqual({ text: 'Hello\nWorld', itemStarts: [0, 6] })
it('escapes text-layer content', () => expect(markItemHtml('<img src=x onerror=alert(1)>', 0, [])).toBe('&lt;img src=x onerror=alert(1)&gt;'))
expect(markItemHtml('a<b>c', 10, [[11, 14]])).toBe('a<mark class="bg-chart-5/35 text-inherit">&lt;b&gt;</mark>c')
expect(stepIndex(2, 3, 1)).toBe(0); expect(stepIndex(0, 3, -1)).toBe(2)
// useDocumentFind.test.tsx: a fake pdf with 25 pages whose getTextContent resolves items
await waitFor(() => expect(result.current.indexing).toBe(false))
expect(getTextContent).toHaveBeenCalledTimes(25); expect(client.getQueryData(['pdf-text', 'v1'])).toHaveLength(25)
// the first idle tick handled at most 10 pages (count calls after one flushed tick)
// FindBar.test.tsx (source { kind: 'text', pages: ['one two one', 'two'] })
await user.type(screen.getByRole('searchbox', { name: 'Find in document' }), 'two')
expect(await screen.findByText('1 of 2')).toBeInTheDocument(); expect(onNavigate).toHaveBeenLastCalledWith({ page: 1, start: 4, end: 7 })
await user.keyboard('{Enter}'); expect(screen.getByText('2 of 2')).toBeInTheDocument()
await user.keyboard('{Shift>}{Enter}{/Shift}'); expect(screen.getByText('1 of 2')).toBeInTheDocument()
await user.click(screen.getByRole('button', { name: 'Close find' })); expect(onClose).toHaveBeenCalled()
// navOnly ocr source → 'Highlights show in the original copy and in Text mode'; flavour 'redact' → 'Mark 2' calls onMark with 2 matches
// TextModeView.test.tsx: findMatches [{ page: 2, start: 0, end: 5 }] → container.querySelector('mark')?.textContent === 'Bravo'
await expectNoAxeViolations(container) // axe ×3
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{findText,useDocumentFind,FindBar}.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. Strings: `viewer.find.*`, with plural `viewer.find.count` (en `_one` "{{count}} match", `_other` "{{count}} matches"; ar «لا نتائج» / «نتيجة واحدة» / «نتيجتان» / «{{count}} نتائج» / «{{count}} نتيجة» / «{{count}} نتيجة»), `viewer.find.position` "{{current}} of {{count}}" / «{{current}} من {{count}}», `viewer.find.capped` "1000+", `viewer.find.mark` "Mark {{count}}" / «تحديد {{count}}».
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): find in document across pdf.js text, OCR and stored text"`.

### Task 10: Inspector and the Overview tab

**Files:**
- Create: `src/components/viewer/document/ViewerInspector.tsx`, `tabs/registry.tsx`, `tabs/OverviewTab.tsx`, `CustomFieldsSection.tsx` (and `CustomFieldRenderer.tsx` if the move exceeds 300 lines); `src/components/documents/DescriptionField.tsx` (only if Task 0 found none)
- Modify: `src/components/tasks/DocumentTasksPanel.tsx` (visual: "Add task" ghost 28 13px; dashed empty `viewer.tasks.empty`); SP3's `explorer/pane/FileDetailsTab.tsx` (uses `DescriptionField`, if this task creates it)
- Test: `src/components/viewer/document/__tests__/{ViewerInspector,OverviewTab,CustomFieldsSection}.test.tsx`, `src/components/documents/__tests__/DescriptionField.test.tsx` (new, or SP3's moved)

**Interfaces:**
- Consumes: `useViewer()`; SP1 `InspectorPane`, `PropertyList`, `CharCountTextarea`, `LifecycleBadge`, `Avatar`, `Sheet`, `Badge`, `notify`; SP3 `TagEditor size="md"`, `TagSuggestionsPanel variant="callout"`, `VersionHistory`; `useUpdateDocument`, `CorrectClassificationButton`, `DocumentTasksPanel`, `ErrorBoundary`, `uploaderLabel`.
- Consumes (SP3): `DescriptionField` from `components/documents/DescriptionField.tsx` with SP3 §4.4 behaviour (save on blur or Ctrl/⌘+Enter when changed and ≤500 code points via `updateDocument({ description })`, `notify.success` with Undo that writes the previous text back, over 500 nothing saved + `notify.error`). If its props lack them, this task adds the optional props `rows?: number`, `placeholder?: string` and `readOnly?: boolean` (read-only renders `<p dir="auto">` text), leaving SP3's call site unchanged. If Task 0 found no such file, this task extracts it from SP3's `FileDetailsTab` with the props `{ doc: Document; id: string; rows?: number; placeholder?: string; readOnly?: boolean }` and repoints `FileDetailsTab` to it.
- Produces: `INSPECTOR_TABS: ReadonlyArray<{ value: ViewerTab; Panel: ComponentType }>` in `VIEWER_TABS` order. In this task Overview maps to `OverviewTab` and the other seven map to an internal `PendingTab` (renders `null`; removed in Task 12). `ViewerInspector()` renders `InspectorPane aria-label={viewer.panel.info} width={380} columns={4} stacked={rootWidth <= BP.stack}` with tabs `{ value, label: t('viewer.tab.' + value), content: <ErrorBoundary variant="panel" label={label}><Panel /></ErrorBoundary> }`, `value={state.tab}`, `onValueChange={(v) => set({ tab: v as ViewerTab })}`.
- Produces: `OverviewTab()` sections (padding 16, gap 8–12, `border-b` except the last, h2 14/20 600):
  - **Description**: `DescriptionField id="viewer-desc" rows={3}` with the §8 placeholder, `readOnly={!canEdit}`.
  - **Details**: `PropertyList labelWidth={104}` with Lifecycle (`LifecycleBadge`), Type ("{{kind}} document" + a mono 11px `mime` chip with `dir="ltr"`), Size, Workspace (link), Uploaded by (`Avatar size={22}` + `uploaderLabel`), Uploaded (`formatDateTime`), Class (`document_class` or "Unclassified" + `CorrectClassificationButton`), and Versions (button `open-version-history`, "{n} versions · History" via plural `viewer.versions.count`, which opens a `SheetContent side="end" width={440}` titled "Version history" holding `VersionHistory documentId legalHold={onHold}`).
  - **Tags**: `TagEditor size="md"` when `canEdit`, else `Badge` chips (`dir="auto"`); with no tags it shows `viewer.tags.empty`; then `TagSuggestionsPanel variant="callout"`.
  - **Tasks**: `DocumentTasksPanel`.
  - **Custom fields**: `CustomFieldsSection`.
- Produces: `CustomFieldsSection({ doc, readOnly }: { doc: Document; readOnly?: boolean })` = the route's `CustomFieldsSidebarSlot`, `EditCustomFieldsSheet` and `FieldRenderer`, moved without behaviour changes (self-hides without a schema; ids kept), except that `readOnly` hides `edit-custom-fields` (§13 read-only); its literals become `viewer.custom.*` keys. `OverviewTab` passes `readOnly={!canEdit}`.

- [ ] **Step 1: Write the failing tests**

```ts
// ViewerInspector.test.tsx
renderInViewer(<ViewerInspector />)
expect(screen.getByRole('complementary', { name: 'Document information panel' })).toBeInTheDocument()
expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overview', 'Analysis', 'Compliance', 'Activity', 'Entities', 'Relationships', 'Workflow', 'Signatures'])
await user.click(screen.getByRole('tab', { name: 'Analysis' })); expect(set).toHaveBeenCalledWith({ tab: 'analysis' })
expect(screen.getAllByRole('tabpanel')).toHaveLength(1)                // only the active panel mounts
await expectNoAxeViolations(container) // axe ×3
// OverviewTab.test.tsx (updateDocument mocked; notify spied)
const desc = screen.getByRole('textbox', { name: 'Description' }); await user.type(desc, 'Signed copy'); await user.tab()
expect(updateDocument).toHaveBeenCalledWith('d1', { description: 'Signed copy' })
expect(notify.success).toHaveBeenCalledWith('Description saved', expect.objectContaining({ undo: expect.any(Object) }))
// 501 code points then blur → updateDocument not called; notify.error('Shorten the description to 500 characters to save it')
// makeDoc({ permissions: { can_edit: false }, description: 'Fixed' }) → no textbox; screen.getByText('Fixed') has dir="auto"; tags render as text without an input
expect(screen.getByText('application/pdf')).toHaveAttribute('dir', 'ltr')
await user.click(screen.getByTestId('open-version-history')); expect(await screen.findByRole('dialog', { name: 'Version history' })).toBeInTheDocument()
// tags [] → 'No tags yet. Tags make this document easier to find and filter.'
// CustomFieldsSection.test.tsx: schema with 0 properties → renders nothing; schema { amount: {} } + custom_metadata { amount: 5 } → custom-fields-sidebar shows 5; edit-custom-fields opens the sheet; readOnly → no edit-custom-fields
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{ViewerInspector,OverviewTab,CustomFieldsSection}.test.tsx src/components/documents/__tests__/DescriptionField.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. Strings: `viewer.tab.*` (exist), `viewer.overview.*`, `viewer.details.*`, `viewer.versions.count` (en `_one` "{{count}} version", `_other` "{{count}} versions"; ar «لا إصدارات» / «إصدار واحد» / «إصداران» / «{{count}} إصدارات» / «{{count}} إصدارًا» / «{{count}} إصدار»), `viewer.tags.empty`, `viewer.tasks.empty`, `viewer.custom.*` (en + ar). If SP3 kept the description field inline, its strings move to `common:description.*` so both callers share them.
- [ ] **Step 4: Run** → PASS; SP3's explorer tests and `DocumentTasksPanel` tests still pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer inspector with the Overview tab"`.

### Task 11: Analysis and Compliance tabs (and the translation viewer's original pane)

**Files:**
- Create: `src/components/viewer/document/tabs/{AnalysisTab,ComplianceTab}.tsx`, `PreviewPane.tsx`
- Modify: `tabs/registry.tsx` (analysis, compliance); `src/components/intelligence/TranslationPanel.tsx` (restyle into §8 rows); `TranslationViewer.tsx` (left pane → `PreviewPane`); `DocQAChat.tsx`, `RetentionExemptToggle.tsx`, `CompliancePanel.tsx` (visual only)
- Test: `src/components/viewer/document/__tests__/{AnalysisTab,ComplianceTab,PreviewPane}.test.tsx`; `src/components/intelligence/__tests__/TranslationViewer.test.tsx` (mock path `@/components/viewer/document/PreviewPane`)

**Interfaces:**
- Consumes: `useViewer()`, `useWatermark`, `useIntegrity`, `IntegrityStatus`, `RecordStatus`, `PdfSourceProvider`, `PageCanvas`, `useSignedUrl`, `StoredTextView`, `resolveCopy`; `getVersions` (`['versions', id]`), `getDocumentLanguage`, `copyText`, `intlLocale`; SP1 `PropertyList`, `Select`, `StatusBadge`.
- Produces: `AnalysisTab()`, with these sections:
  - **Language & translation**: the restyled `TranslationPanel`. Language is `new Intl.DisplayNames([intlLocale()], { type: 'language' }).of(code)`, or a muted "Detection pending" chip. Translations are rows "{language} · {status}" with Open → `TranslationViewer`. "Translate to" `Select` + Translate (primary 36), disabled until a new language is picked. Today's target list is kept.
  - **Ask about this document** (Sparkles): `DocQAChat onJumpToCitation={(c) => set({ page: c.page ?? 1, mode: 'preview' })}`, restyled to a textarea (rows 3, placeholder "e.g. Summarize the first chapter") and an Ask button (primary 32, ArrowUp), with answers above.
  - **Matched clauses**: `MatchedClausesPanel`.
- Produces: `ComplianceTab()`, with these sections:
  - **Retention exemption**: `RetentionExemptToggle canManage={isManager}`, restyled to a Not set/Exempt badge, a sentence and "Set exemption…".
  - **Records & integrity**: a `PropertyList` with Version ("v{n} · {label ‖ change_summary ‖ 'original upload'}" of the version whose id is `current_version_id`); Checksum (`sha256_hash`, mono 12, truncated, `dir="ltr"`, a 24px "Copy checksum" button calling `copyText`); Copies (`ready` → "Original and watermarked", `processing` → "Watermarked copy rendering", else "Original only"); Record (`RecordStatus canManage={isManager}`); WORM and Audit trail (`IntegrityStatus`).
  - **Redaction**: in Preview or Text mode, a sentence + "Open redaction" (outline 32) → `set({ mode: 'redact' })`; in Redaction mode, `RedactionReviewPanel documentId versionId isAdminCaller={isManager}` (Task 13 adds its two props).
  - **Findings**: `CompliancePanel`.
- Produces: `PreviewPane(p: { documentId: string; versionId: string; mimeType?: string; title?: string })`, the original preview outside the viewer. A PDF renders `PdfSourceProvider` + `PageCanvas` at zoom 100 with `resolveCopy(undefined, wm)` and its own Prev/Next pager. An image renders `<img src={signedUrl} alt={title}>`. `text/*` renders `StoredTextView`. Anything else renders the Office/other card copy without editing.

- [ ] **Step 1: Write the failing tests**

```ts
// AnalysisTab.test.tsx (DocQAChat mocked to expose onJumpToCitation through a button)
getDocumentLanguage → { detected_language: 'fr', confidence: 0.9 }: expect(await screen.findByText('French')).toBeInTheDocument()
getDocumentLanguage → {}: expect(await screen.findByText('Detection pending')).toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Translate' })).toBeDisabled()     // until a language is picked
await user.click(screen.getByRole('button', { name: 'stub-citation-p4' })); expect(set).toHaveBeenCalledWith({ page: 4, mode: 'preview' })
// ComplianceTab.test.tsx (getVersions → [v1 { version_number: 1, change_summary: '' }, v2 { id: 'v2', version_number: 2, label: 'Signed' }], doc current_version_id 'v2')
expect(screen.getByText('v2 · Signed')).toBeInTheDocument()
const sum = screen.getByText('a'.repeat(64)); expect(sum).toHaveAttribute('dir', 'ltr')
await user.click(screen.getByRole('button', { name: 'Copy checksum' })); expect(copyText).toHaveBeenCalledWith('a'.repeat(64))
// wm ready → 'Original and watermarked'; none → 'Original only'; processing → 'Watermarked copy rendering'
await user.click(screen.getByRole('button', { name: 'Open redaction' })); expect(set).toHaveBeenCalledWith({ mode: 'redact' })
// state.mode 'redact' → RedactionReviewPanel (mocked stub) rendered
await expectNoAxeViolations(container) // axe ×3 for both tabs
// PreviewPane.test.tsx: pdf + wm none → pdf-page (react-pdf mocked) and 'Next page' moves to page 2; image → img alt title
// TranslationViewer.test.tsx: unchanged assertions, stub moved to PreviewPane
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{AnalysisTab,ComplianceTab,PreviewPane}.test.tsx src/components/intelligence/__tests__` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block; register both tabs. Strings: `viewer.analysis.*`, `viewer.compliance.*`; the literals of the four restyled panels move to `documents:viewer.*` keys (en + ar) only where this commit edits them.
- [ ] **Step 4: Run** → PASS, including the existing `TranslationPanel`, `DocQAChat`, `RetentionExemptToggle` and `CompliancePanel` tests (update a test only for a changed class or a moved string, never for removed behaviour).
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer Analysis and Compliance tabs; translation viewer uses the new preview pane"`.

### Task 12: Activity tab and the four kept tabs

**Files:**
- Create: `src/components/viewer/document/tabs/{ActivityTab,KeptTabs}.tsx`
- Modify: `tabs/registry.tsx` (the last five; `PendingTab` deleted); `src/components/documents/CommentsPanel.tsx` (visual: composer rows 2 + Comment primary 32; empty `viewer.comments.empty`; a `headerAddon?: ReactNode` slot for presence)
- Test: `src/components/viewer/document/__tests__/{ActivityTab,KeptTabs}.test.tsx`

**Interfaces:**
- Consumes: `useViewer()`, `ViewerPresence`, `useActivityForDocument`, `humanizeEventSummary`, `AuditVisualization`, `EntitiesPanel`, `RelationshipsGraph`, `WorkflowTab`, `SignaturesPanel`; SP1 `Sheet`, `Button`.
- Produces: `ActivityTab()`, with these sections:
  - **Comments**: `CommentsPanel documentId headerAddon={<ViewerPresence variant="inline" />}`. Threads, replies, resolve, reactions, @mentions and the ids `new-comment-input`, `new-comment-submit`, `new-comment-mentions`, `resolve-*` are kept.
  - **History**: `<ol data-testid="activity-feed">` with one `li` per event: a 28px gutter, an 8px dot (`bg-foreground` on the newest, `bg-muted-foreground/50` on the others), the actor (500) + `humanizeEventSummary(summary)` (`title={kind}`), and the time (12px muted, `formatDateTime`). `activity-empty` reads "No activity yet."; `activity-error` keeps the message and Retry. An "Insights" ghost sm button opens a `SheetContent side="end" width={720}` titled "Activity insights" with `AuditVisualization`.
- Produces: `EntitiesTab()`, `RelationshipsTab()` (graph in a 420px-tall box; a node opens that document, as today), `WorkflowKeptTab()` (`WorkflowTab documentId canCancel={isManager}`), `SignaturesTab()` (`SignaturesPanel documentId`).

- [ ] **Step 1: Write the failing tests**

```ts
// ActivityTab.test.tsx (useActivityForDocument mocked)
nodes [{ id: 'e2', summary: 'dms.document.updated.v1', actorName: 'Alice', occurredAt: t2 }, { id: 'e1', … }]
expect(within(screen.getByTestId('activity-feed')).getAllByRole('listitem')).toHaveLength(2)
nodes [] → screen.getByTestId('activity-empty'); isError → screen.getByTestId('activity-error') + 'Retry'
await user.click(screen.getByRole('button', { name: 'Insights' })); expect(await screen.findByRole('dialog', { name: 'Activity insights' })).toBeInTheDocument()
// CommentsPanel mocked to render its headerAddon → screen.getByText('Only you are viewing') (presence mocked connected)
// KeptTabs.test.tsx: WorkflowKeptTab with role 'member' passes canCancel false; 'admin' → true (WorkflowTab mocked)
await expectNoAxeViolations(container) // axe ×3
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{ActivityTab,KeptTabs}.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `viewer.activity.*`, `viewer.comments.empty` (en + ar).
- [ ] **Step 4: Run** → PASS, plus the existing `CommentsPanel` tests.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer Activity tab and the Entities, Relationships, Workflow and Signatures tabs"`.

### Task 13: Redaction mode

**Files:**
- Create: `src/components/viewer/document/{redactionGeometry.ts,useRedactionDraft.ts,redactionBurn.tsx,RedactionBand.tsx,RedactionLayer.tsx,ApplyRedactionsDialog.tsx}`
- Modify: `src/components/intelligence/RedactionReviewPanel.tsx` (props `applyBlockedReason?: string`, `onApplied?: () => void`); `tabs/ComplianceTab.tsx` (passes them)
- Test: `src/components/viewer/document/__tests__/{redactionGeometry,RedactionBand,RedactionLayer,redactionApply}.test.tsx`

**Interfaces:**
- Consumes: `redactRegions`, `listRedactionCandidates` (`Rectangle`), `parseWordBoxes`, `usePageGeometry`, `useOcr`, `FindBar` (flavour `redact`), `findInPages`, `useViewer`, `can('viewer.redactRotatedPages')`; SP1 `Dialog`, `ConfirmDialog`, `notify`.
- Produces (`redactionGeometry.ts`, pure): `type NormBox = { x: number; y: number; w: number; h: number }` (fractions 0–1 of the unrotated page, from the top-left); `type PageSize = { width: number; height: number }` (PDF points: OCR `page_width`/`page_height`, else the pdf.js viewport at scale 1); `toPdfRegion(page: number, box: NormBox, size: PageSize): RedactRegion` → `{ page: page - 1, x: box.x * W, y: box.y * H, width: box.w * W, height: box.h * H }`; `isTinyBox(box: NormBox): boolean` (`box.w * box.h < 0.005`, under 0.5% of the page); `canRedactPage(g: { rotate: number; view: number[] } | null): boolean` (`rotate % 360 === 0 && view[0] === 0 && view[1] === 0`; `null` → false); `matchToNorm(wb: WordBoxPayload, start: number, end: number): NormBox | null` (the union of overlapping word boxes, normalised by `page_width`/`page_height`); `rectToNorm(r: Rectangle, size: PageSize): NormBox`.
- Produces: `type DraftRegion = { id: string; page: number; box: NormBox; source: 'draw' | 'find' }`; `useRedactionDraft(versionId?: string): { regions: DraftRegion[]; add(r: Omit<DraftRegion, 'id'>): void; addMany(rs: Omit<DraftRegion, 'id'>[]): void; remove(id: string): void; clear(): void }` (resets when the version changes).
- Produces: `RedactionBurnProvider({ documentId, currentVersionId, children })`; `useRedactionBurn(): { pending: { kind: 'regions' | 'candidates'; fromVersionId: string; startedAt: number } | null; start(kind: 'regions' | 'candidates'): void }`. While a burn is pending, the provider observes `['document', id]` with `refetchInterval: 5000`. When `current_version_id` changes it calls `notify.success("Redacted version ready")` and clears; after 120 000 ms it stops polling and clears silently.
- Produces: `RedactionBand(p: { drawing: boolean; onToggleDraw(): void; findOpen: boolean; onToggleFind(): void; draftCount: number; onApply(): void })`: `flex flex-wrap items-center gap-2.5 px-3 py-2 border-b bg-muted/60`, Eraser 16, "Redaction mode." (500) + "Draw a box over text or images to hide them, then review and apply." (`flex-[1_1_260px]`, muted). For managers on PDFs it adds three buttons:
  - Draw area (outline 32, SquareDashed, `aria-pressed`).
  - Find & redact (outline 32, Search), not rendered when no OCR page of the version has word boxes.
  - Apply {n} redactions (primary 32, plural `viewer.redaction.apply`), disabled at 0, while `useRedactionBurn().pending`, or under legal hold.
  - On a page where `canRedactPage` is false and the capability is off, Draw area and Find & redact are `aria-disabled` and their description is "Redaction isn't available on rotated or cropped pages".
- Produces: `RedactionLayer(p: { page: number; regions: DraftRegion[]; candidates: RedactionCandidate[]; size: PageSize; drawing: boolean; onDraw(box: NormBox): void; onRemove(id: string): void })`, the `overlay` of `PageCanvas`. One `aria-hidden` layer draws pending regions and pending candidates (2px dashed `--destructive` on `bg-destructive/[.06]`, radius 4, a "Pending" tag of 20px, px 6, 11px 600, `bg-destructive text-background`) and approved candidates (2px solid `--destructive`). A sibling layer holds the 20px "Remove pending redaction {n}" buttons. Boxes use inline `left/top/width/height` percentages (physical page space, which is why `dir="ltr"` sits on the wrapper). While `drawing`, a pointer drag (pointerdown/move/up with pointer capture) yields a `NormBox`, and tiny boxes are ignored.
- Produces: `ApplyRedactionsDialog(p: { open: boolean; onOpenChange(o: boolean): void; count: number; onConfirm(reason: string): Promise<void> })`: an SP1 `Dialog` with `DialogContent width={440}` with the title from `viewer.redaction.apply`, a required "Reason" textarea, and a primary Apply that stays disabled until the trimmed reason is non-empty or while the request is pending.
- Behaviour wired in this task (inside `RedactionBand`'s owner, `ViewerBody` in Task 14, through a `useRedactionMode()` hook exported from `RedactionBand.tsx`):
  - Entering the mode runs `set({ mode: 'redact', tab: 'compliance' })`.
  - Find & redact "Mark" turns OCR matches into `find` regions through `matchToNorm` and skips pages where `canRedactPage` is false.
  - Apply posts `redactRegions(id, { reason, version_id: currentVersionId, regions: regions.map(r => toPdfRegion(r.page, r.box, sizeOf(r.page))) })`. On 202 it shows `notify.success("Redaction queued. The redacted copy becomes a new version.")`, then `burn.start('regions')` and `draft.clear()`.
  - `RedactionReviewPanel` gets `applyBlockedReason` ("Another redaction is being applied") while `pending`, and calls `onApplied` → `burn.start('candidates')`.
  - Leaving the mode with regions asks `ConfirmDialog` `viewer.redaction.discard` (plural); confirm clears them and changes the mode.
  - Escape stops the draw tool.

- [ ] **Step 1: Write the failing tests**

```ts
// redactionGeometry.test.ts
expect(toPdfRegion(3, { x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, { width: 612, height: 792 }))
  .toEqual({ page: 2, x: 61.2, y: 158.4, width: 306, height: 79.2 })   // toBeCloseTo per field if float noise
expect(isTinyBox({ x: 0, y: 0, w: 0.05, h: 0.05 })).toBe(true); expect(isTinyBox({ x: 0, y: 0, w: 0.1, h: 0.1 })).toBe(false)
expect(canRedactPage({ rotate: 0, view: [0, 0, 612, 792] })).toBe(true)
expect(canRedactPage({ rotate: 90, view: [0, 0, 612, 792] })).toBe(false); expect(canRedactPage({ rotate: 360, view: [0, 0, 612, 792] })).toBe(true)
expect(canRedactPage({ rotate: 0, view: [18, 18, 594, 774] })).toBe(false); expect(canRedactPage(null)).toBe(false)
expect(matchToNorm(wb612x792, 0, 11)).toEqual({ x: 72 / 612, y: 90 / 792, w: (160 - 72) / 612, h: (102 - 90) / 792 })
// RedactionBand.test.tsx
// member → no 'Draw area', no 'Find & redact', no 'Apply 0 redactions'
// manager, page geometry rotate 90 → 'Draw area' aria-disabled + description "Redaction isn't available on rotated or cropped pages"
// same with CAPABILITIES['viewer.redactRotatedPages'].enabled mocked true → enabled
// no word boxes in OCR → no 'Find & redact'
// draftCount 0 → 'Apply 0 redactions' disabled; burn pending → disabled
it('skips matches on rotated pages', …) // OCR pages 1 (rotate 0) and 2 (rotate 90) both contain 'SSN'; Mark → draft has 1 region, on page 1
// RedactionLayer.test.tsx: one pending region → a button 'Remove pending redaction 1' outside any aria-hidden ancestor; click → onRemove(id)
// drawing: pointerDown at (10%,10%), pointerMove to (60%,30%), pointerUp → onDraw({ x: .1, y: .1, w: .5, h: .2 }); a 2%×2% drag → no call
await expectNoAxeViolations(container) // axe ×3 with a pending region
// redactionApply.test.tsx (msw: POST */documents/d1/redact returns 202 and records the body; GET */documents/d1 returns current_version_id 'v1' then 'v2')
// two drawn regions → click 'Apply 2 redactions' → dialog Apply disabled until reason typed → type 'PII' → Apply
expect(body).toEqual({ reason: 'PII', version_id: 'v1', regions: [expect.objectContaining({ page: 0 }), expect.objectContaining({ page: 1 })] })
expect(notify.success).toHaveBeenCalledWith('Redaction queued. The redacted copy becomes a new version.')
// vi.advanceTimersByTime(5000) → refetch returns 'v2' → notify.success('Redacted version ready')
// while pending: RedactionReviewPanel receives applyBlockedReason 'Another redaction is being applied'; candidate onApplied → band Apply disabled
// leaving with 2 regions: set mode preview → dialog 'Discard 2 pending redactions?'; Confirm → regions cleared, set({ mode: 'preview' })
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/{redactionGeometry,RedactionBand,RedactionLayer,redactionApply}.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the Interfaces block. Strings (en + ar): `viewer.redaction.title`, `.hint`, `.draw`, `.find`, `.rotated`, `.pending`, `.remove`, `.reason`, `.queued`, `.ready`, `.blocked`, plus plurals `viewer.redaction.apply` (en `_one` "Apply {{count}} redaction", `_other` "Apply {{count}} redactions"; ar «تطبيق التنقيحات» / «تطبيق تنقيح واحد» / «تطبيق تنقيحين» / «تطبيق {{count}} تنقيحات» / «تطبيق {{count}} تنقيحًا» / «تطبيق {{count}} تنقيح») and `viewer.redaction.discard` (en `_one` "Discard {{count}} pending redaction?", `_other` "Discard {{count}} pending redactions?"; ar «تجاهل التنقيحات المعلّقة؟» / «تجاهل تنقيح معلّق واحد؟» / «تجاهل تنقيحين معلّقين؟» / «تجاهل {{count}} تنقيحات معلّقة؟» / «تجاهل {{count}} تنقيحًا معلّقًا؟» / «تجاهل {{count}} تنقيح معلّق؟»).
- [ ] **Step 4: Run** → PASS, plus the existing `RedactionReviewPanel` tests (its Apply button keeps the name "Apply {n} approved").
- [ ] **Step 5: Commit** — `git commit -m "feat(web): viewer Redaction mode with draw, find and redact, apply and burn lock"`.

### Task 14: The switch — `DocumentViewer`, bare route, Quick look modal, deletions, retargeted journeys

**Files:**
- Create: `src/components/viewer/document/{DocumentViewer,ViewerBody,ViewerStates}.tsx`
- Modify: `src/routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx` (to ≤30 lines), `src/components/documents/DocumentViewerModal.tsx`
- Delete: `src/components/viewer/{DocumentPreview,WatermarkedPreview}.tsx`, `src/components/documents/RealtimePresence.tsx`, `src/components/records/DocumentIntegrity.tsx` (after `grep -rn` shows no importer), `src/components/viewer/__tests__/{DocumentPreview,PdfPreviewSwitcher.fallback}.test.tsx` (ported in Tasks 3 and 8)
- Modify (E2E retarget, none deleted): `e2e/08-ner-entities.spec.ts`, `36-redaction-review.spec.ts`, `47-coauthoring.spec.ts`, `48-comments.spec.ts`, `49-annotation-layers.spec.ts`, `54-pades-validity-badge.spec.ts`, `55-graphql-doc-detail.spec.ts`
- Test: `src/components/viewer/document/__tests__/DocumentViewer.test.tsx`, `src/components/documents/__tests__/DocumentViewerModal.test.tsx` (new)

**Interfaces:**
- Consumes: everything above; `useDocument`, `getWorkspace` (`['workspace', ws]`, 5 min stale), `useDocumentDetailGQL` (fire once; warn on error as today), `useAuthStore` role, `staticData.shell` (SP1 route-shell).
- Produces: `DocumentViewer(p: { documentId: string; workspaceId: string; embedded?: { onClose(): void } })`. Root (`data-testid="viewer-root"`) `flex h-dvh min-h-[620px] flex-col overflow-hidden bg-background` (`h-full` when embedded; `h-auto min-h-dvh overflow-visible` at `rootWidth <= 900`), `data-size` = `xl` (>1180) | `lg` (≤1180) | `md` (≤1100) | `sm` (≤900) | `xs` (≤640) from `useElementWidth(rootRef)`. It builds the `ViewerContextValue` (caps from `typeCapsOf(mime, doc.doc_type ?? search.doctype, !!versionId)`, `mode` through `resolveMode`, `copy` through `resolveCopy`, `canEdit = permissions?.can_edit !== false`, the same for share and delete, `onHold` from `normalizeLifecycleState`). It wraps the body in `PdfSourceProvider` (PDF kind with a version) and `RedactionBurnProvider`, then renders `ViewerHeader`, `ViewerBanners` and `ViewerBody`. Once the page count is known, a `page` outside `1…count` is replaced by `clampPage` (`set({ page })`, which writes with `replace`). The page count is pdf.js `numPages`, else `wm.pageCount`, else the OCR `total_pages`, else 1.
- Produces: `ViewerBody()`: `flex min-h-0 flex-1` (`flex-col` at ≤900), DOM order start → end:
  - `ThumbnailRail`, when `state.thumbs`, `caps.thumbs`, `pageCount > 1`, `rootWidth > 1100` and the mode is not text. The source is `watermarked` when the copy is watermarked, else `original`.
  - `<section aria-label="Document viewer">` (`flex min-w-0 flex-1 flex-col`, measured for `sectionWidth`). It holds `ViewerToolbar`; then `FindBar` (when find is open, flavour `find`) or `RedactionBand` (in Redaction mode, which can open `FindBar` flavour `redact`); then `PageCanvas` with `RedactionLayer` as overlay and the find `textRenderer`, or `TypeCanvas`, or `TextModeView findMatches={the current page's matches}`. At ≤900 the canvas has `min-h-[560px]`.
  - `ViewerInspector`, when `state.inspector`.
  - `useViewerKeyboard` with `onEscape`: closes the find bar and moves focus to the Find button, else stops the draw tool. When a panel hides while it holds focus, focus moves to its toggle.
- Produces: `ViewerStates.tsx`:
  - `ViewerSkeleton()` (`aria-busy` on the root): a header skeleton (36 Back, 40 tile, 240×16 title, 320×12 meta), six 72×93 thumbnails, a 560px page at 8.5/11, a tab skeleton.
  - `viewerErrorKind(e: unknown): 'not_found' | 'forbidden' | 'other'` (axios status 404 / 403).
  - `ViewerError({ kind, workspaceId, onRetry })`: `EmptyState size="lg"` "Document not found" or "You don't have access to this document", each with a "Back to workspace" link; `other` → `ErrorState` with Retry.
- Produces: the route = `createFileRoute('/_authenticated/workspaces/$workspaceId/documents/$documentId')({ validateSearch: parseViewerSearch, staticData: { shell: 'bare' }, component })`, whose component renders `<DocumentViewer documentId workspaceId />` from `Route.useParams()`. `parseViewerSearch` replaces SP3's `tab?: string` passthrough (SP3 deviation 2); SP3's explorer links keep type-checking (`search: { tab: 'analysis' }` from "Ask about this file", `search: { doctype: 'note' }` from New note).
- Produces: `DocumentViewerModal` keeps its props, `DialogContent data-testid="document-viewer-modal"` (94vw × 92vh, `p-0`) and the visually hidden `DialogTitle`/`DialogDescription`, and renders `<DocumentViewer embedded={{ onClose: () => onOpenChange(false) }} …/>` instead of its own header and `DocumentDetailBody`.

- [ ] **Step 1: Write the failing tests**

```ts
// DocumentViewer.test.tsx (memory router at /workspaces/ws-1/documents/d1, react-pdf mocked with a 4-page fake, APIs via msw)
expect(screen.getByTestId('viewer-root')).toHaveAttribute('aria-busy', 'true')       // while GET /documents/d1 is pending
expect(await screen.findByRole('heading', { level: 1, name: 'Master Services Agreement.pdf' })).toBeInTheDocument()
expect(gqlDetailCalls).toBe(1)
GET /documents/d1 → 404: expect(await screen.findByText('Document not found')).toBeInTheDocument()
GET /documents/d1 → 403: expect(await screen.findByText("You don't have access to this document")).toBeInTheDocument()
GET /documents/d1 → 503: await screen.findByRole('button', { name: 'Retry' })
it('clamps ?page= past the end', …) // start at ?page=9 → await waitFor(() => expect(router.state.location.search.page).toBe(4)); history.length === 1
// ?page=0 → page 1 shown ('Page 1 of 4')
// ?mode=redact on a video doc → no 'View mode' Redaction pressed; Preview pressed
// ?tab=analysis → tab 'Analysis' selected
expect(screen.getByRole('navigation', { name: 'Pages' }).compareDocumentPosition(screen.getByRole('complementary', { name: 'Document information panel' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
// find: click 'Find in document' → type → Escape on the empty field → find bar gone, the Find button has focus
// DocumentViewerModal.test.tsx
render(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
expect(await screen.findByTestId('document-viewer-modal-title')).toHaveTextContent('Master Services Agreement.pdf')
await user.click(screen.getByTestId('document-viewer-modal-close')); expect(onOpenChange).toHaveBeenCalledWith(false)
expect(screen.getByTestId('document-viewer-modal-expand')).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')
// modal width stub 800 → the inspector is stacked (InspectorPane receives stacked=true: its aside lacks `min-[901px]:border-s`)
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/viewer/document/__tests__/DocumentViewer.test.tsx src/components/documents/__tests__/DocumentViewerModal.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the three files; rewrite the route and the modal; delete the listed files (`grep -rn "DocumentPreview\|WatermarkedPreview\|RealtimePresence\|DocumentIntegrity\b\|DocumentDetailBody" src` → no hits). Strings: `viewer.section`, `viewer.state.*` (en + ar).
- [ ] **Step 4: Retarget the journeys** in the same commit:
  - 08: `getByRole('tab', { name: 'Entities' })` replaces `tabgroup-analysis` + `tab-entities`.
  - 36: `goto(…/documents/${DOCUMENT_ID}?mode=redact)` replaces `tab-redaction`; the queue sits in the Compliance tab; button names are unchanged.
  - 47: `edit-in-browser` inside `preview-fallback`.
  - 48: `getByRole('tab', { name: 'Activity' })`.
  - 49: the toolbar and overlay are inside `getByRole('region', { name: 'Document content' })`.
  - 54-pades: `getByRole('tab', { name: 'Signatures' })`.
  - 55: the h1 check and `detailCalls === 1` stay; `getByRole('tab', { name: 'Activity' })` replaces `tabgroup-history`; the `li` count stays 2.
  - Each spec also mocks `**/wm/status` (`{ status: 'none', page_count: 0 }`) and `**/storage/downloads/**`, so that nothing hits the dead gateway on the hot path.
- [ ] **Step 5: Run** — `npx tsc --noEmit && npm run lint && npx vitest run && npm run build` → green; Playwright (hand-back recipe): `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build && VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/08-ner-entities.spec.ts e2e/36-redaction-review.spec.ts e2e/47-coauthoring.spec.ts e2e/48-comments.spec.ts e2e/49-annotation-layers.spec.ts e2e/54-pades-validity-badge.spec.ts e2e/55-graphql-doc-detail.spec.ts e2e/37-rag-citation.spec.ts e2e/60-workspace-explorer.spec.ts` → all pass (60 is SP3's journey: its Quick look opens the rewritten `DocumentViewerModal`, and Space/Escape must still open and close it with focus back on the row).
- [ ] **Step 6: Commit** — `git commit -m "feat(web): document route renders the canvas viewer in the bare shell; Quick look embeds it"`.

### Task 15: Journeys 61, 70, 71, 72 and i18n-rtl-shell; screenshots; hand-back; backlog rows

**Files:**
- Create: `e2e/support/pdfFixture.ts`, `e2e/support/viewerMocks.ts`, `e2e/61-document-viewer.spec.ts`, `docs/superpowers/plans/2026-10-27-redesign-sp4-document-viewer-handback.md`, `docs/superpowers/plans/assets/2026-10-27-redesign-sp4/*.png`
- Modify: `e2e/70-a11y.spec.ts` (the `document detail` and `dark: document detail` cases, lines 374–381 and 494–501, plus Text and Redaction modes), `e2e/71-keyboard.spec.ts`, `e2e/72-rtl-geometry.spec.ts` ("RTL regressions pinned by name"), `e2e/i18n-rtl-shell.spec.ts`, `docs/superpowers/specs/redesign-backend-backlog.md` (rows BB-401…407 only)

**Interfaces:**
- Produces: `makePdf(pageTexts: string[], opts?: { rotate?: number }): Buffer`, a minimal PDF 1.4 (Helvetica Type1, 612×792 pages, one text line each, xref offsets computed) so pdf.js renders real pages and real text. `mockViewer(page: Page, opts?: { mime?: string; lifecycle?: string; wm?: 'ready' | 'none'; role?: string; pages?: string[] }): Promise<{ lifecycleBodies: unknown[] }>` mocks login/me as `70-a11y` `mockCore` does, plus the document, workspace, signed URL (pointing at a routed URL that serves `makePdf`), `wm/status`, `wm/pages/*` (a PNG), OCR, versions and the lifecycle POST (recording bodies).

- [ ] **Step 1: Write journey 61** (`test.describe('Journey 61 — document viewer')`, 1440×900) with these tests:
  - `header actions`: Share opens a dialog; the Download link sits on `action-download`; More lists "Compare with…".
  - `pages by thumbnails and keys`: click thumbnail "Page 3" → "Page 3 of 3"; focus the canvas, PageUp at the top scroll → page 2.
  - `deep link`: `?page=2` lands on page 2; `?page=9` lands on page 3 and the URL reads `page=3`; `?tab=analysis` shows the Analysis tab selected.
  - `zoom bounds`: four clicks on Zoom in → "Reset zoom, 200%" and Zoom in disabled.
  - `copies`: with `wm: 'ready'` the default is Watermarked (`pdf-mode-watermarked` `aria-pressed=true`); after clicking Original, `pdf-mode-original` is pressed.
  - `find`: typing "Bravo" shows "1 of 1" and "Page 2 of 3".
  - `submit`: a draft → Submit for approval → confirm. `lifecycleBodies` equals `[{ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' }]` and, after the refetch returns `in_review`, the button reads "Submitted for approval" (disabled) while the badge reads "In review".
  - `panel toggles`: Page thumbnails off → no `navigation` "Pages"; Document information panel off → no `complementary`.
  - `screenshots`, gated by `process.env.SP4_SCREENSHOTS`: 1440, 1180 and 390 × light, dark (`.dark`) and RTL (`dms_locale=ar` cookie) → `../docs/superpowers/plans/assets/2026-10-27-redesign-sp4/viewer-{1440,1180,390}-{light,dark,rtl}.png` (9 files).
- [ ] **Step 2: Extend 70, 71, 72 and i18n-rtl-shell**:
  - 70: scan the viewer in Preview, `?mode=text` and `?mode=redact` as a manager, in light and dark (six scans with `mockViewer`).
  - 71: `viewer keys` covers PageDown at the canvas end → next page; `+` then `-` → 125% then 100%; Ctrl+F is not intercepted; Find button → type → Escape (clears) → Escape (closes) → the Find button is focused.
  - 72: `document viewer mirrors its panes, not its page` (390 and 1440). Under `ar`, the `nav` "Pages" box sits right of the canvas region and the `complementary` "Document information panel" sits left of it; the page wrapper has `dir="ltr"`.
  - i18n-rtl-shell: on the viewer route with `ar`, `html[dir=rtl]` holds and there is no `app-sidebar` (bare shell).
- [ ] **Step 3: Run** — the recipe from the step-1 hand-back §2 (`LD_LIBRARY_PATH` set; `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`; `VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/61-document-viewer.spec.ts e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts e2e/i18n-rtl-shell.spec.ts e2e/i18n-rtl-interactions.spec.ts`) → all pass, axe 0 violations; then `SP4_SCREENSHOTS=1 … npx playwright test e2e/61-document-viewer.spec.ts -g screenshots` → 9 PNGs.
- [ ] **Step 4: Update the backlog rows** (SP4's rows only):
  - BB-401: "Web client shipped in SP4 (`transitionLifecycle`, Submit dialog with optional workflow); routing still open".
  - BB-403: "Client guard shipped behind `viewer.redactRotatedPages`".
  - BB-404 and BB-405: "Client polls `current_version_id` and serialises Apply".
  - BB-406: "`viewer.officePreview` key present, card shown meanwhile".
  - BB-407: "Full watermarked pages load lazily".
  - BB-402 keeps "see DEF-02".
- [ ] **Step 5: Write the hand-back** (format of `2026-10-26-design-system-shell-dashboard-handback.md`): what shipped and where; the verification table (counts, Playwright, axe); the 9 screenshots; rulings and the deviations above with any made during execution; leftovers (BB rows; pdf.js vs browser viewer differences seen; restyled panels whose remaining English literals were not touched); notes for SP5–SP7 (the `documents` namespace in test setup; `useDocumentActions`; `PreviewPane`).
- [ ] **Step 6: Full verification** — `npx tsc --noEmit && npm run lint && npx vitest run && npm run build` → green; Playwright: every journey Tasks 14–15 touched plus `70-a11y` and `72-rtl-geometry` → pass.
- [ ] **Step 7: Commit** — `git commit -m "test(web): journey 61, viewer a11y/keyboard/RTL checks, SP4 hand-back and backlog rows"`.

---

## Self-Review

**Spec coverage** (SP4 spec section → task):

| Section | Covered by |
|---|---|
| §4 layout | Task 14 (root, body, breakpoints, `data-size`); Task 6 (≤1180 presence, ≤900 icon-only, ≤640 tile and theme); Task 5 (≤1100 thumbnails, ≤1000 collapsed labels) |
| §5 components | Tasks 1–14 (page-local); records split (Task 2); `DocumentViewerModal` (Task 14); deletions (Task 14); restyles (Tasks 10–13) |
| §6 header | Task 6 (Back, tile, title row, meta, presence, Share, Download, Submit, More, theme, Close) |
| §6.1 Submit | Task 6 (`submitButtonState`, dialog, partial failure, 409/423) |
| §6.2 More | Tasks 2 and 6 (order, gates, legal-hold descriptions, Theme ≤640) |
| §7.1 toolbar | Task 5 |
| §7.2 type matrix | Task 1 (`typeCapsOf`), Task 7 (canvases) |
| §7.3 Preview | Task 3 |
| §7.4 Text | Task 8 |
| §7.5 Redaction | Task 13 (band, draw, Find & redact, overlays, Apply, polling, BB-405 lock, discard) |
| §7.6 find | Task 9 (+ Text mode marks) |
| §7.7 thumbnails | Task 5 |
| §8 inspector | Task 10 (Overview), Task 11 (Analysis, Compliance), Task 12 (Activity, tabs 5–8) |
| §9 kept features | each row has a home in Tasks 6–13 |
| §10 state | Task 1 (parser), Task 4 (URL replace, embedded memory, persisted prefs), Task 14 (clamp) |
| §11 data | Task 1 (new clients); the rest reuse existing clients |
| §12 keyboard | Task 5 (`useViewerKeyboard`), Task 9 (Enter/Shift+Enter), Task 14 (Escape chain, focus to toggles) |
| §13 states | Task 3 (resolving, unavailable, watermark), Task 8 (OCR), Task 14 (loading, 404/403, 5xx), Tasks 6/10/13 (read-only, legal hold) |
| §14 performance | Task 3 (single page, warm-up, 120 ms zoom, DPR, options), Task 5 (lazy thumbnails), Task 9 (idle extraction, cap) |
| §15 RTL | Global Constraints; Tasks 5, 6, 13; Task 15 (journey 72) |
| §16 strings | each task's Step 3; plural keys in Tasks 2, 6, 8, 9, 10, 13 |
| §17 tests | every listed unit suite; journeys in Tasks 14–15 |
| §18 order | Tasks 1–15 (spec step 4 split into Tasks 4 and 5) |
| §19 backlog | Task 1 (capability keys), Task 15 (rows) |

Gap found and closed during review: the Text mode find marks (Task 9 now extends `TextModeView`), read-only custom fields (Task 10 `readOnly`) and the effective copy in the context (Task 4 `copy`).

**Step scan:** every code step names its file, its exported signature and the spec values. Function bodies appear only for exact copy, the region maths and the escape. Each command step states its expected result.

**Type consistency:** these names stay the same across tasks: `ViewerState.set`, `ViewerContextValue` (including `copy`, `rootWidth`, `sectionWidth`), `WatermarkInfo`, `resolveCopy`, `TypeCaps`, `FindSource`/`FindMatch`, `NormBox`/`DraftRegion`/`PageSize`, `DocumentActionItem` and `RedactRegion`. `PageCanvas.textRenderer` is fed by `useDocumentFind().textRenderer`. `TextModeView` takes `{ pageCount, findMatches? }`. `ThumbnailRail` takes `ThumbSource`.

**Review Focus:** RF1 → Task 9 `escapes text-layer content`; RF2 → Task 1 `clampPage` cases and Task 14 `clamps ?page= past the end`; RF3 → Task 6 `sends one lifecycle POST on double click`; RF4 → Task 13 `skips matches on rotated pages` and the band's rotated-page case; RF5 → Task 9 `ignores whitespace-only queries` and `caps at 1000`.

**Proportion:** the plan is about 2.7 times the spec, the same ratio as the step-1 plan this team executed (37 KB for a 13 KB spec). The bulk is test assertions and interface signatures; no component bodies are transcribed.
