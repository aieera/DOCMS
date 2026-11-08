# Redesign SP3: Workspace Files Explorer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/workspaces/$workspaceId` as the canvas Explorer (rich workspace header, then one card with address bar, command bar, folder tree | Details or Tiles list | details pane, status bar) on today's backend, with every feature of today's page still reachable.

**Architecture:** `ExplorerProvider` composes five hooks (data, history, selection, actions, drag-and-drop) into one context; every band and pane is a small component that reads `useExplorer()`, and the keyboard hook runs on the card's list region. Rules live in pure functions with table tests (`explorerItem.ts`, `commandMatrix.ts`, `reconcile`, `resolveExplorerKey`, `isDropAllowed`, `foldPath`); components are tested through one harness with Testing Library and axe. The route shrinks to terminal states, provider, header, card and Quick look; the old `Browser*` components and `BulkActionBar` are deleted at the switch (Task 21).

**Tech Stack:** React 18, TanStack Router + Query, Zustand (persist), `@dnd-kit/core` 6, `@tanstack/react-virtual` 3 (added by SP1), Radix context-menu, tabs and dialog through SP1's wrappers, i18next `common`, vitest 4 + Testing Library + user-event + axe-core, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-10-27-redesign-sp3-workspace-explorer-design.md`. Contract: SP1 spec §6 and §15 (`2026-10-27-redesign-sp1-foundation-shell-design.md`); SP2 §5.3 (`focusSection`); SP4 §5, §8, §10 (what SP4 takes from here). Visual source: `/home/sedoc/.local/share/sedoc-design/canvas-1793083648-e6f9/project/WorkspaceFiles.dc.html`.

## Global Constraints

- Branch `feat/redesign-sp3-workspace-explorer` cut from `new-ui` after SP2 is merged; worktree `.worktrees/redesign-sp3`. Run every command from `web/`. Paths are under `web/src/` unless they start with `web/`, `e2e/` (= `web/e2e/`) or `docs/`.
- No backend change. No E2E journey deleted; the new journey is `e2e/60-workspace-explorer.spec.ts`.
- Strings: every visible string through `t()` in `common`; en and ar in the same commit, in `web/public/locales/en/common.json` and `web/public/locales/ar/common.json` (parity test `src/i18n/__tests__/catalogue-parity.test.ts`). Arabic uses all six plural forms (`_zero _one _two _few _many _other`) wherever `count` appears; "items" copies the forms of `browse.item_*` / SP1 `filters.n_items` («عنصر واحد», «عنصران», «{{count}} عناصر», «{{count}} عنصرًا», «{{count}} عنصر»). Approval words only from the وافق family. English values are the spec's §13 text unless a task gives them.
- Logical Tailwind only (`ms/me/ps/pe/start/end/border-s/border-e`); `npm run lint:rtl` passes. Back, Forward, chevrons and the pane toggle mirror (`DirectionalIcon` or `rtl:-scale-x-100`); Up and sort arrows never do.
- Bidi: names, descriptions, tags and queries `dir="auto"` (or `<bdi>`); extensions, the Type column and `Kbd` `dir="ltr"`; names inside toasts, `aria-label`, `title` or interpolated sentences go through `isolate()` (`lib/bidi.ts`, SP1). Numbers, sizes and dates only through `formatNumber`, `formatFileSize`, `formatDate`, `formatRelativeTime`.
- int64 wire fields arrive as strings (`total_size_bytes`, `document_count`, `child_folder_count`, `children_count`, `member_count`): convert with `num()` (Task 1) before any arithmetic; never `+` them.
- Legal hold = `normalizeLifecycleState(state) === 'legal_hold'` (SP1 `lib/lifecycle.ts`), never a raw string compare (the wire sends `LIFECYCLE_STATE_LEGAL_HOLD`).
- Controls without backend: `can('files.*')` / `<Capable>` (SP1 `lib/capabilities.ts`); hidden, never disabled.
- Manage role = `useAuthStore` `user.role` `owner` or `admin`.
- Kept ids: `open-upload`, `new-note`, `workspace-forbidden`, `workspace-not-found`, `open-ws-settings` (now the header `KebabMenu` item id, rendered by SP1 as `kebab-item-open-ws-settings`, deviation 15), `document-action-*`, `document-context-action-*`, `document-actions-trigger-<id>`, `document-actions-menu`, `document-context-menu`, `folder-action-*`, `folder-context-menu`, `move-picker-tree`, `move-picker-folder-<id>`, `move-document-submit`, `copy-document-submit`, `rename-document-submit`, `version-*`, `versions-retry`.
- Tests: components in `src/components/**/__tests__/<Name>.test.tsx`, hooks in `src/hooks/explorer/__tests__/<name>.test.tsx`; query by role and name first, test ids only for structure; every component test runs axe in SP1's `AXE_MODES` (`light`, `dark`, `rtl`) with `inMode` + `expectNoAxeViolations` from `src/test/axe.ts`, through the harness's `axeInModes` from Task 9 on. Mock API modules with `vi.mock('@/api/…')` and `@/lib/notify`.
- Each task ends with `npx tsc --noEmit && npm run lint && npx vitest run <the task's test files>` green and one commit (`feat(web): …`, `refactor(web): …`, `test(web): …`). Tasks 21–23 run the full `npx vitest run`.

## Spec deviations

1. **Locale paths** (a note, not a spec change): catalogues are `web/public/locales/{en,ar}/<namespace>.json`, loaded by `src/i18n/index.ts`; every string of this plan goes to the `common` namespace (`common.json`), which the parity test `src/i18n/__tests__/catalogue-parity.test.ts` checks. `web/src/locales/*.json` is legacy and unused; never edit it.
2. **`tab` on the document route.** Today's `validateSearch` (`routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx:1920`) has only `page` and `doctype`, so a typed `search: { tab: 'analysis' }` does not compile and the param would be dropped. Task 16 adds a `tab?: string` passthrough (no behaviour); SP4 replaces it with `parseViewerSearch`.
3. **Hook signatures** take what their job needs: `useExplorerHistory(workspaceId, folderId, parentId)` (Up needs the parent); `useExplorerSelection(items, cwdKey)` (clear on folder change); `useExplorerActions(deps)` and `useExplorerDnd(deps)` take the other hooks' results because the provider composes them; `useExplorerActions` exposes `run(cmd, items?)` plus `download`, `move`, `remove`, `exportMetadata`, `newNote` (rename, share, tag and new folder are `run` targets that open dialogs; `downloadMany` is `download(items)`).
4. **Folders cannot become parentless.** `UpdateFolder` ignores an empty `new_parent_folder_id` (`services/document/internal/handler/handler.go:102`), and the root view lists parentless folders while the designated root folder holds root files. So: workspace-root drop targets (root crumb, tree root) take documents only (into the root folder); `MoveDocumentDialog` disables the root folder as a target while folders are moving; Undo is offered only when every moved item can go back (folders moved out of the root view cannot). Candidate backlog row for the user: hand-back, not a new id.
5. **`MoveDocumentDialog`** also gains `rootFolderId` and `onMove(targetFolderId)`: with `onMove` it only picks and the explorer runs the move (optimistic hide, batched, Undo); without it, it moves documents and folders itself as the spec says.
6. **`documents/DescriptionField.tsx`** is extracted now (SP4 §8 planned to extract it "if SP3 kept it inline"); SP4 imports it.
7. **`DocumentActionsMenu` legal hold** switches to `normalizeLifecycleState` (today's `=== 'legal_hold'` misses the wire enum).
8. **Load-more in Details**: a sentinel in DataTable's `footer`, observed against the list's scroll container with an 840px bottom margin (20 rows × 42px), because DataTable `virtualize` does not report its rendered range. Tiles use their own virtualizer's range.
9. **Extra files**: `explorer/commandMatrix.ts` (§4.3 as one pure function for command bar, keys and menus), `explorer/ListStates.tsx` (§5 list states), `hooks/explorer/useDesktopDrop.ts`, `hooks/explorer/useLoadMoreSentinel.ts`, `lib/workspaceFailure.ts` (`workspaceFailureKind`, `isMissingWorkspace`; the route re-exports them so `workspaceNotFound.test.tsx` stays unchanged), `explorer/__tests__/harness.tsx`. `explorer/dnd.tsx` exports hooks `useDragSource` / `useDropTarget` instead of a `DraggableItem` wrapper (a `<tr>` or `role="option"` element must carry the ref itself), plus `isDropAllowed`.
10. **Extra keys** the spec's §13 omits: `explorer.kind.*` (pane meta "PDF document"), `explorer.load_more`, `explorer.loading_more`, `explorer.toast.undo_done`, `explorer.toast.undo_partial_*`, `explorer.delete.title_*`, `explorer.delete.folders_note`, `explorer.move.title_*`, `explorer.move.root_disabled`, `explorer.pane.unknown_actor`, `explorer.drag.count_*`.
11. **Tile checkbox** is a visual `span` (SP1 Checkbox look, `aria-hidden`, pointer-only) rather than a Radix `Checkbox` button: a focusable control inside `role="option"` trips axe `nested-interactive`; Ctrl/⌘+Space is the keyboard path, as the spec says.
12. **VersionHistory**: today's per-version Download and Revert buttons have no handlers; Revert becomes the wired Restore and per-version Download is dropped.
13. **Size column** stays 80px under 680px container width (`ColumnMeta.width` is fixed; the 72px variant is 8px).
14. **Hidden-field types**: Task 1 adds the optional fields BB-302/303/305/306 will send (`Workspace.total_size_bytes`, `Folder.total_size_bytes`, `descendant_document_count`, `descendant_folder_count`, `Document.pending_tag_suggestion_count`, `page_count`, `image_width_px`, `image_height_px`) so their `Capable` branches compile and are tested with the capability mocked on. BB-301 (zip) ships no client code here: it needs an API client and polling, which its own PR adds.
15. **`open-ws-settings`**: SP1's `KebabMenu` renders item test ids as `kebab-item-<id>`, so the header's Settings item (id `open-ws-settings`) is `kebab-item-open-ws-settings`; tests and journeys query it by role and name ("Workspace settings") first.

## Review Focus

1. **int64 strings**: a folder with `document_count: "12"`, `child_folder_count: "3"` reads "15 items"; files sized `"1024"` and `"2048"` sum to 3 KB, never "123" or "10242048" (Task 1 helpers; Task 10 StatusBar and Task 17 MultiPane tests with string inputs).
2. **Keys from portals**: a rename dialog or context menu opened from a row renders in a portal, and its key events bubble through React into the list's `onKeyDown`; Space, Delete, Backspace, Ctrl/⌘+A and F2 typed there must not open Quick look, delete, go up or select (Task 18 guard test; the QA SD-03 bug class).
3. **Description edit, then a click on another file**: the blur save goes to the document that was edited, and an unchanged value saves nothing (Task 15).
4. **Moves and Undo**: a folder dropped on the root crumb is refused (destructive ring, no request); Undo after a partial failure moves back only what moved, to where it came from, even after the user opened another folder (Tasks 7, 8).
5. **Deep links**: `?folder=` of a deleted (404), forbidden (403) or other-workspace folder shows the folder state with "Go to workspace root", Up enabled and Back disabled; `?sort=bogus&dir=sideways` falls back to the remembered sort (Tasks 1, 2, 3, 19).

## File Structure

Create (`components/explorer/` unless a path says otherwise):

| File | Responsibility |
|---|---|
| `explorerItem.ts` | `ExplorerItem` model, search parsing, sort/size/extension helpers (pure) |
| `commandMatrix.ts` | `commandState()`: the §4.3 matrix (pure) |
| `ExplorerProvider.tsx` | context: composes the hooks, view state, Quick look, focus, hidden file input, dialogs |
| `Explorer.tsx`, `ListStates.tsx` | the card (bands, body, DndContext, desktop drop, key wiring); §5 list states |
| `WorkspaceHeader.tsx` | §3.1 header |
| `AddressBar.tsx`, `StatusBar.tsx`, `CommandBar.tsx` | the three bars |
| `FileDetailsList.tsx`, `explorerColumns.tsx`, `ExplorerRow.tsx`, `ItemContextMenu.tsx` | Details view |
| `FileTiles.tsx`, `FileTile.tsx` | Tiles view |
| `FolderTree.tsx`, `FolderTreeItem.tsx` | tree (inline ≥1281px, Sheet below) |
| `dnd.tsx` (moved from `folders/dnd.tsx`), `DropOverlay.tsx` | dnd-kit sources/targets, drop rule, overlay |
| `pane/ExplorerPane.tsx`, `pane/FilePane.tsx`, `pane/FilePreview.tsx`, `pane/FileDetailsTab.tsx`, `pane/FileActivityTab.tsx`, `pane/FolderPane.tsx`, `pane/MultiPane.tsx` | details pane |
| `hooks/explorer/useExplorerData.ts`, `useExplorerHistory.ts`, `useExplorerSelection.ts`, `useExplorerActions.tsx`, `useExplorerDnd.ts`, `useExplorerKeyboard.ts`, `useDesktopDrop.ts`, `useLoadMoreSentinel.ts` | the hooks |
| `components/folders/RenameFolderDialog.tsx`, `components/documents/DescriptionField.tsx`, `lib/workspaceFailure.ts` | extracted shared pieces |
| `__tests__/harness.tsx` | test harness |
| `e2e/60-workspace-explorer.spec.ts` | journey 60 |

Modify: `lib/capabilities.ts`, `store/uiStore.ts`, `types/api.ts`, `documents/{MoveDocumentDialog,DocumentActionsMenu,TagEditor,VersionHistory}.tsx`, `folders/FolderActionsMenu.tsx`, `intelligence/TagSuggestionsPanel.tsx`, `hooks/useUpload.ts`, `routes/_authenticated/workspaces/$workspaceId/index.tsx`, `routes/_authenticated/ask.tsx`, `routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx` (passthrough only), both `common.json`, `e2e/{70-a11y,71-keyboard,72-rtl-geometry}.spec.ts`, `docs/superpowers/specs/redesign-backend-backlog.md` (rows BB-301…306).

Delete (Task 21): `folders/{BrowserTreeSidebar,BrowserTiles,BrowserDetailsPanel,FolderBreadcrumbs,FolderGrid}.tsx`, `folders/__tests__/BrowserDetailsPanel.test.tsx` (cases retargeted in Tasks 16–17), `documents/BulkActionBar.tsx`, dead `browse.*` keys.

**Consumes (SP1 §6/§15, SP2):** `PageLayout` `fill`; `PageHeader` `leading`/`titleAddon`/`aside`; `AvatarStack`; `Avatar` sizes 22/28 + `initialsOf`; `KebabMenu`/`KebabItem`; `SearchInput` (`label`, `debounceMs`, `id`); `ViewModeToggle` `labels`/`size`/`order`; `Sheet` `side="start"`/`width`; `DataTable` `frame`, `RowComponent`/`DataTableRowProps`, `rowFocus`, `virtualize`, `footer`, `getRowTestId`, `ColumnMeta.hideBelowContainer`, `selection.onChange(next, { id, shiftKey })`, `manualSorting`; `Checkbox`; `Switch`; `LifecycleBadge`; `Badge size="sm"`; `FileTypeTile` (28, 52), `fileKindOf`, `fileKindIcon`, `fileKindColor`, `FileKind`; `InspectorPane`, `PropertyList`; `CharCountTextarea`; `EmptyState` `size`/`variant`; `ConfirmDialog` (`cancelLabel`, ReactNode `description`); `TabsList fill`; context-menu restyle; `notify` (`undo`); `CAPABILITIES`/`can`/`Capable` + backlog test; `isolate`; `formatNumber`, `intlLocale`; `normalizeLifecycleState`; `expectNoAxeViolations` (`src/test/axe.ts`); `DirectionProvider`; tokens `bg-selected`, `bg-table-head`; route `staticData: { rail: 'collapsed', homeCrumb: 'icon' }`. SP2: `WorkspaceSettingsDialog` `focusSection?: 'members'`.

**Produces (for SP4, SP5):** `DocumentActionsMenu` `variant: 'card' | 'inline' | 'context'` with `hideActions`, `extraActions` and every id kept (SP4 extracts `useDocumentActions` from it); `FolderActionsMenu` `variant: 'card' | 'inline' | 'context'`, `hideActions?: string[]`; `TagEditor({ documentId, tags, size?: 'sm' | 'md' })` + `common:tags.title|add|add_placeholder|remove`; `TagSuggestionsPanel` `variant?: 'panel' | 'callout'`; `VersionHistory({ documentId, legalHold? })` with Restore and Upload new version; `useUpload().uploadVersion(file, documentId): Promise<void>`; `DescriptionField({ doc, id, rows?, placeholder?, readOnly? })` (the SP4 plan's signature); `RenameFolderDialog`; `MoveDocumentDialog` `folderIds`/`rootFolderId`/`onMove`; "Ask about this file" → `/workspaces/$ws/documents/$doc?tab=analysis`; `/ask?workspace=<id>` (SP5 keeps it); `explorer.pane.*` callout strings; `BulkActionBar` and `folders/dnd.tsx` gone.

---

### Task 0: Worktree, install, baseline, predecessor check

**Files:** none.

- [ ] **Step 1: Create the worktree** — from the repo root: `git fetch && git worktree add .worktrees/redesign-sp3 -b feat/redesign-sp3-workspace-explorer new-ui` (SP2 must already be merged into `new-ui`).
- [ ] **Step 2: Real install** — `cd .worktrees/redesign-sp3/web && npm ci` (a real `node_modules`, not a symlink).
- [ ] **Step 3: Baseline** — `npx tsc --noEmit`, `npm run lint`, `npx vitest run` → all green; record the file and test counts for the hand-back.
- [ ] **Step 4: Check the Consumes list exists** — for each item run `grep -n` against its file (e.g. `grep -n "RowComponent\|rowFocus\|virtualize\|hideBelowContainer\|frame" src/components/ui/DataTable.tsx`, `grep -n "size.*52\|fileKindIcon\|fileKindColor" src/components/ui/FileIcon.tsx`, `grep -n "focusSection" src/components/workspaces/WorkspaceSettingsDialog.tsx`, `grep -n "react-virtual" package.json`, `grep -n "staticData" "src/routes/_authenticated/workspaces/\$workspaceId/index.tsx"`). Also confirm the SP1 plan's shapes this plan relies on: `expectNoAxeViolations(el)`, `AXE_MODES`, `inMode(ui, mode)`; `KebabMenu` item test id `kebab-item-<id>`; DataTable `rowFocus` calls `onActiveChange` on row focus and passes `onFocus`/`onClick`/`tabIndex` to `RowComponent`; `SearchInput` shows a changed `value` prop. Record results in `.superpowers/sdd/redesign-sp3/predecessors.md`. A missing DataTable extension is added by Task 12, a missing `FileTypeTile` size 52 by Task 13, each in its own commit to SP1's API (spec §16); anything else missing stops the run and is reported.

### Task 1: Item model, capability keys, uiStore

**Files:**
- Create: `src/components/explorer/explorerItem.ts`
- Modify: `src/lib/capabilities.ts`, `src/store/uiStore.ts`, `src/types/api.ts` (optional fields, deviation 14)
- Test: `src/components/explorer/__tests__/explorerItem.test.ts`, `src/components/explorer/__tests__/capabilities.files.test.ts`, `src/store/__tests__/uiStore.test.ts` (extend)

**Interfaces:**
- Consumes: `normalizeLifecycleState` (`lib/lifecycle.ts`), `intlLocale` (`lib/formatters.ts`), `CAPABILITIES` (SP1).
- Produces:

```ts
export type ExplorerKey = `folder:${string}` | `doc:${string}`
export type ExplorerItem =
  | { kind: 'folder'; key: `folder:${string}`; id: string; name: string; folder: Folder; itemCount: number; modified?: string }
  | { kind: 'file'; key: `doc:${string}`; id: string; name: string; doc: Document; size: number; modified?: string }
export type ExplorerSort = 'name' | 'modified' | 'size' | 'type'
export type SortDir = 'asc' | 'desc'
export type ExplorerSearch = { folder?: string; doc?: string; q?: string; sort?: ExplorerSort; dir?: SortDir }
export function num(v: unknown): number                 // finite Number(v), else 0
export function toFolderItem(f: Folder): ExplorerItem   // itemCount = num(document_count) + num(child_folder_count ?? children_count); modified = updated_at ?? created_at
export function toFileItem(d: Document): ExplorerItem   // size = num(total_size_bytes); modified = updated_at ?? created_at
export function extOf(item: ExplorerItem): string       // files: title extension matching /\.([A-Za-z0-9]{1,5})$/ upper-cased, else ''; folders ''
export function filesSize(items: Iterable<ExplorerItem>): number  // sum of file sizes; folders ignored
export function isOnHold(item: ExplorerItem): boolean   // file and normalizeLifecycleState(doc.lifecycle_state) === 'legal_hold'
export function sortFolders(f: Folder[], sort: ExplorerSort, dir: SortDir): Folder[] // name/type: localeCompare(intlLocale(), { numeric: true, sensitivity: 'base' }); modified: updated_at ?? created_at; size: itemCount; ties by name asc
export function defaultDir(sort: ExplorerSort): SortDir // name, type → 'asc'; modified, size → 'desc'
export function parseExplorerSearch(raw: Record<string, unknown>): ExplorerSearch // non-empty strings only; q sliced to 200; sort/dir only from their sets
export const SORT_API: Record<ExplorerSort, string> = { name: 'title', modified: 'updated_at', size: 'size_bytes', type: 'mime_type' }
```

- Produces (`lib/capabilities.ts`): `'files.zipDownload'` BB-301, `'files.workspaceSize'` BB-302, `'files.folderSize'` BB-303, `'files.sortByType'` BB-304, `'files.rowSuggestionFlag'` BB-305, `'files.pageInfo'` BB-306, each `{ enabled: false, backlog: '<id>' }`.
- Produces (`uiStore`, persisted): `explorerPaneOpen: boolean` (default `true`) + `setExplorerPaneOpen(open: boolean)`; `explorerSort: { sort: ExplorerSort; dir: SortDir }` (default `{ sort: 'name', dir: 'asc' }`) + `setExplorerSort(v)`; `browserViewMode` default becomes `'list'` (stored values win). The store imports the two types with `import type` from `explorerItem.ts`.

- [ ] **Step 1: Write the failing tests** — `explorerItem.test.ts` (with `folder()`/`file()` factories local to the file):

```ts
expect(toFolderItem(folder({ document_count: '12' as never, child_folder_count: '3' as never })).itemCount).toBe(15) // Review Focus 1
expect(toFolderItem(folder({ document_count: 2, children_count: 1 })).itemCount).toBe(3)
expect(filesSize([toFileItem(file({ total_size_bytes: '1024' as never })), toFileItem(file({ total_size_bytes: '2048' as never })), toFolderItem(folder())])).toBe(3072)
expect(num('abc')).toBe(0); expect(num(undefined)).toBe(0); expect(num('7')).toBe(7)
expect(extOf(toFileItem(file({ title: 'Q3 report.pdf' })))).toBe('PDF')
expect(extOf(toFileItem(file({ title: 'archive.tar.gz' })))).toBe('GZ')
expect(extOf(toFileItem(file({ title: 'README' })))).toBe('')
expect(extOf(toFileItem(file({ title: 'x.verylongext' })))).toBe('')
expect(sortFolders([folder({ name: 'b10' }), folder({ name: 'B2' }), folder({ name: 'a' })], 'name', 'asc').map((f) => f.name)).toEqual(['a', 'B2', 'b10'])
expect(sortFolders([folder({ name: 'a' }), folder({ name: 'b' })], 'name', 'desc').map((f) => f.name)).toEqual(['b', 'a'])
expect(isOnHold(toFileItem(file({ lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })))).toBe(true)
expect(isOnHold(toFolderItem(folder()))).toBe(false)
expect(parseExplorerSearch({ sort: 'bogus', dir: 'sideways', folder: '', q: 42 })).toEqual({})   // Review Focus 5
expect(parseExplorerSearch({ sort: 'size', dir: 'desc', folder: 'f-1', doc: 'd-1', q: 'nda' })).toEqual({ sort: 'size', dir: 'desc', folder: 'f-1', doc: 'd-1', q: 'nda' })
expect(parseExplorerSearch({ q: 'x'.repeat(300) }).q).toHaveLength(200)
expect(defaultDir('modified')).toBe('desc'); expect(defaultDir('type')).toBe('asc')
```

`capabilities.files.test.ts`: `expect(CAPABILITIES['files.zipDownload']).toEqual({ enabled: false, backlog: 'BB-301' })` and the five others with their ids. `uiStore.test.ts`: a fresh store has `explorerPaneOpen === true`, `explorerSort` `{ sort: 'name', dir: 'asc' }`, `browserViewMode === 'list'`; `useUIStore.persist.getOptions().partialize!(useUIStore.getState())` contains the three keys; `explorerPaneOpen` and `explorerSort` join the sorted key list of `still persists every other preference`.

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/explorerItem.test.ts src/components/explorer/__tests__/capabilities.files.test.ts src/store/__tests__/uiStore.test.ts` → FAIL (module missing, keys absent).
- [ ] **Step 3: Implement** `explorerItem.ts` per the Interfaces block, the six capability keys, the uiStore fields, and the optional `types/api.ts` fields of deviation 14 (each with a `// BB-30x` comment).
- [ ] **Step 4: Run to verify they pass** — same command → PASS; SP1's capability-backlog test still passes.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer item model, files.* capability keys, explorer view prefs"`.

### Task 2: useExplorerData

**Files:**
- Create: `src/hooks/explorer/useExplorerData.ts`, `src/lib/workspaceFailure.ts` (moved verbatim from the route: `WorkspaceFailureKind`, `isMissingWorkspace`, `workspaceFailureKind`)
- Modify: `src/routes/_authenticated/workspaces/$workspaceId/index.tsx` (import and re-export the moved helpers; nothing else)
- Test: `src/hooks/explorer/__tests__/useExplorerData.test.tsx`

**Interfaces:**
- Consumes: Task 1 helpers; `useFolders`, `useDocumentsInfinite`, `documentsFromPages`, `getWorkspace`, `getFolder`, `findRootFolder`, `can`, `useUIStore.explorerSort`.
- Produces:

```ts
export type FolderFailure = 'forbidden' | 'not-found' | null
export type ExplorerData = {
  workspace?: Workspace; workspaceFailure: WorkspaceFailureKind | null
  folder?: FolderDetail; folderFailure: FolderFailure  // the open folder; undefined at the root
  ancestors: Folder[]          // root folder dropped
  parentId: string | null      // Up target, null = workspace root
  rootFolder?: Folder
  cwdId: string | null         // search.folder ?? rootFolder?.id ?? null: listing, uploads, notes
  cwdName: string              // folder name, or the workspace name at the root
  folders: Folder[]            // child folders shown (root folder hidden at the root), unfiltered
  items: ExplorerItem[]        // folders (q-filtered, sortFolders) first, then files in server order
  totalCount: number           // num(document_count of folder ?? rootFolder) + folders.length
  sort: ExplorerSort; dir: SortDir                    // effective; 'type' → 'name' while !can('files.sortByType')
  isLoading: boolean; isFoldersLoading: boolean; error: unknown
  hasNextPage: boolean; fetchNextPage(): void; isFetchingNextPage: boolean; refetch(): void
}
export function documentListParams(cwdId: string, sort: ExplorerSort, dir: SortDir, q?: string): Record<string, string>
export function useExplorerData(workspaceId: string, search: ExplorerSearch): ExplorerData
```

`documentListParams` = `{ folder_id, sort_by: SORT_API[sort], sort_order: 'SORT_ORDER_ASC' | 'SORT_ORDER_DESC', 'pagination.page_size': '100' }` plus `query: q.trim()` when non-empty. Effective sort = `search.sort ?? explorerSort.sort`, dir = `search.dir ?? (search.sort ? defaultDir(search.sort) : explorerSort.dir)`. Queries: workspace `['workspace', ws]` (staleTime 60s, retry unless `isMissingWorkspace`); folder `['folder', search.folder]` with the same retry rule; documents enabled only when there is no workspace or folder failure, `cwdId` is set and (at the root) folders have loaded. No `placeholderData`: a folder change shows skeletons, never stale rows. `folderFailure` = 403 → `'forbidden'`; 400/404, or `folder.workspace_id !== workspaceId` → `'not-found'`. Today's auto-paginate-while-filtering loop is not carried over.

- [ ] **Step 1: Write the failing tests** (mock `@/api/documents` `getDocuments` and `@/api/workspaces` `getWorkspace`, `getFolders`, `getFolder`; render the hook in a `QueryClientProvider`):

```ts
// root: getFolders → [Root (parentless, name 'Root'), NDAs (parentless)]
expect(getDocuments).toHaveBeenCalledWith('ws-1', { folder_id: 'root', sort_by: 'title', sort_order: 'SORT_ORDER_ASC', 'pagination.page_size': '100' })
expect(result.current.items.map((i) => i.key)).toEqual(['folder:nda', 'doc:d1', 'doc:d2'])
// no folders at all → getDocuments not called, cwdId null
// { sort: 'size', dir: 'desc', q: ' nda ' } → params include sort_by 'size_bytes', sort_order 'SORT_ORDER_DESC', query 'nda'; only folders whose name contains 'nda' (case-insensitive) stay
// { sort: 'type' } → sort_by 'title' and result.current.sort === 'name'
// no sort in the URL, explorerSort { sort: 'modified', dir: 'desc' } → sort_by 'updated_at', SORT_ORDER_DESC   (Review Focus 5)
// getFolder rejects { response: { status: 404 } } → folderFailure 'not-found', getDocuments not called; 403 → 'forbidden'
// getFolder resolves { workspace_id: 'other' } → 'not-found'                                                  (Review Focus 5)
// getFolder ancestors [Root, A] → ancestors [A], parentId 'A'; ancestors [] → parentId null
// folder document_count '7' with 2 child folders → totalCount 9
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/hooks/explorer/__tests__/useExplorerData.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the hook and `lib/workspaceFailure.ts` per the Interfaces block; the route imports `workspaceFailureKind` from there and re-exports it.
- [ ] **Step 4: Run** — the new test and `src/routes/_authenticated/workspaces/__tests__/workspaceNotFound.test.tsx` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): useExplorerData with server sort, query and page size 100"`.

### Task 3: useExplorerHistory

**Files:**
- Create: `src/hooks/explorer/useExplorerHistory.ts`
- Test: `src/hooks/explorer/__tests__/useExplorerHistory.test.tsx`

**Interfaces:**
- Produces:

```ts
export type Stacks = { back: (string | null)[]; forward: (string | null)[] }   // null = workspace root
export type ExplorerHistory = { canBack: boolean; canForward: boolean; canUp: boolean; back(): void; forward(): void; up(): void; go(folderId: string | null): void }
export function reconcile(s: Stacks, from: string | null, to: string | null, intent: 'go' | 'back' | 'forward' | null): Stacks
export function useExplorerHistory(workspaceId: string, folderId: string | null, parentId: string | null): ExplorerHistory
```

State: a non-persisted zustand store `{ byWorkspace: Record<string, Stacks>; intent: 'go' | 'back' | 'forward' | null }`; the workspace's stacks reset on mount and when `workspaceId` changes. `go(id)`: no-op when `id === folderId`; else intent `'go'` and `navigate({ to: '.', search: (s) => ({ ...s, folder: id ?? undefined, q: undefined, doc: undefined }) })` (push). `back()`/`forward()`: no-op when the stack is empty; else set the intent and call `router.history.back()` / `forward()`. `up()` = `go(parentId)` when `folderId !== null`. An effect on `folderId` applies `reconcile(stacks, previous, folderId, intent)` and clears the intent:

```ts
const kind = intent ?? (to === s.back.at(-1) ? 'back' : to === s.forward[0] ? 'forward' : 'go')
if (kind === 'back') return { back: s.back.slice(0, -1), forward: [from, ...s.forward] }
if (kind === 'forward') return { back: [...s.back, from], forward: s.forward.slice(1) }
return { back: [...s.back, from], forward: [] }
```

- [ ] **Step 1: Write the failing tests** — `reconcile` table (each `kind` with and without intent, including a jump to a third folder clearing `forward`); hook under a memory router (harness router helper inlined until Task 9): `go('a')` then folder `a` → `canBack` true; `back()` calls `router.history.back` (spy) and, after the folder returns to `null`, `canBack` false and `canForward` true; browser back without intent (folder changes `a → null`) is inferred; `up()` with `parentId 'p'` navigates to `?folder=p`; at the root `canUp` false; a deep link (first render at `?folder=x`) has `canBack` false, `canUp` true (Review Focus 5); `back()` on an empty stack does not call `router.history.back`; rerender with `workspaceId 'ws-2'` → both stacks empty.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/hooks/explorer/__tests__/useExplorerHistory.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer back/forward/up history in step with the browser"`.

### Task 4: useExplorerSelection

**Files:**
- Create: `src/hooks/explorer/useExplorerSelection.ts`
- Test: `src/hooks/explorer/__tests__/useExplorerSelection.test.tsx`

**Interfaces:**
- Produces:

```ts
export type ExplorerSelection = {
  selected: ReadonlySet<string>; anchor: string | null; activeKey: string | null
  selectedItems: ExplorerItem[]                                                  // in list order
  click(key: string, e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): void
  toggle(key: string, shift?: boolean): void   // checkbox / Ctrl+Space: flips key, active = key, anchor = key; shift = union-add range(anchor, key) instead, anchor kept (today's checkbox shift-click)
  selectOnly(key: string): void                // selection {key}; anchor = active = key
  extendTo(key: string): void                  // selection = range(anchor ?? key, key); active = key; anchor kept
  setActive(key: string): void                 // focus move only
  selectAll(): void; clear(): void             // clear keeps activeKey
}
export function useExplorerSelection(items: ExplorerItem[], cwdKey: string | null): ExplorerSelection
```

`click`: plain → `selectOnly`; Ctrl/⌘ → `toggle` and anchor = active = key; Shift → `extendTo`. Ranges use a memoised key → index map. When `items` changes, keys no longer present are dropped (the same `Set` instance is kept when nothing was dropped; anchor and active become `null` if gone). A change of `cwdKey` empties the selection and clears anchor and active.

- [ ] **Step 1: Write the failing tests** over items `a b c d e`:

```ts
click('a', {}); click('c', { shiftKey: true });  expect([...selected]).toEqual(['a', 'b', 'c'])
click('b', { ctrlKey: true });                   expect([...selected]).toEqual(['a', 'c'])
click('d', { shiftKey: true });                  expect([...selected]).toEqual(['b', 'c', 'd'])   // anchor b, range replaces
toggle('e', true)                                // union-add b..e
selectAll(); expect(selected.size).toBe(5); clear(); expect(selected.size).toBe(0); expect(activeKey).toBe('e')
rerender(items without 'b') → selected lacks 'b'; rerender with identical items → expect(result.current.selected).toBe(previousSet)
rerender(items + page 2) → selection kept
rerender(cwdKey 'other') → selected empty, anchor null
extendTo('c') with no anchor → selects only 'c'
click('c'); click('a', { metaKey: true }) → selectedItems keys ['a', 'c'] (list order)
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/hooks/explorer/__tests__/useExplorerSelection.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer selection with anchor ranges, pruning and folder reset"`.

### Task 5: Folder moves in MoveDocumentDialog, RenameFolderDialog, uploadVersion

**Files:**
- Modify: `src/components/documents/MoveDocumentDialog.tsx`, `src/components/folders/FolderActionsMenu.tsx` (use the extracted dialog), `src/hooks/useUpload.ts`
- Create: `src/components/folders/RenameFolderDialog.tsx`
- Test: `src/components/documents/__tests__/MoveDocumentDialog.test.tsx` (create), `src/components/folders/__tests__/RenameFolderDialog.test.tsx` (create), `src/hooks/__tests__/useUpload.test.tsx` (extend)

**Interfaces:**
- Produces: `MoveDocumentDialog` props add `folderIds?: string[]`, `rootFolderId?: string`, `onMove?: (targetFolderId: string) => void | Promise<void>`. Disabled targets: the current folder (move mode), every id in `folderIds`, and `rootFolderId` while `folderIds` is non-empty (row hint `explorer.move.root_disabled` "Folders can't be moved to the workspace root"); a disabled row cannot expand, so a moving folder's subtree cannot be picked. Bulk = `documentIds` or `folderIds` non-empty; title `explorer.move.title_*` "Move {{count}} items". With `onMove`, Submit calls `onMove(selected)` and closes; without it, documents go through `moveDocument` and folders through `updateFolder(id, { new_parent_folder_id })` via `runBatched` (concurrency 5), then `notify.success(t('explorer.toast.moved', { count }))` or `notify.error(t('explorer.toast.move_partial', { ok, total, failed }))`, and invalidates `['documents']`, `['folders', ws]`, `['folder']`.
- Produces: `RenameFolderDialog(p: { folder: Folder; open: boolean; onOpenChange: (o: boolean) => void })` — today's `RenameFolder` body (trim, required, `useRenameFolder`, same copy), mounted only while open.
- Produces: `useUpload(...).uploadVersion(file: File, documentId: string): Promise<void>` — `preflightFile` refusal → `toast.error` and return; resolve the document with `qc.fetchQuery({ queryKey: ['document', documentId], queryFn: () => getDocument(documentId), staleTime: 60_000 })`; add an upload row to `useUploadStore`; `initiateUpload({ filename, mime_type, size_bytes, sha256_hash?, workspace_id: doc.workspace_id, folder_id: doc.folder_id })` → `uploadToPresigned` (progress) → `completeUpload(upload_id, sha256)` → `createVersion({ document_id, content_blob_id, change_summary: file.name })`; status `completed`; invalidate `['versions', documentId]`, `['document', documentId]`, `['documents']`. Errors: status `error` + `toast.error(readErrorMessage(e))`; no document is ever created or deleted.

- [ ] **Step 1: Write the failing tests** —
  - `MoveDocumentDialog.test.tsx` (mock `getFolders` → `[root, f-2, f-3]`): with `folderIds={['f-2']}` and `rootFolderId="root"`, picking `move-picker-folder-f-2` or `move-picker-folder-root` leaves `move-document-submit` disabled; with `onMove` → pick `f-3`, submit → `onMove` called with `'f-3'`, `moveDocument` and `updateFolder` not called; without `onMove`, `documentIds={['d1']}` + `folderIds={['f-2']}` → `moveDocument('d1', 'f-3')` and `updateFolder('f-2', { new_parent_folder_id: 'f-3' })`; one rejection → `notify.error` with `{ ok: 1, total: 2, failed: 1 }`.
  - `RenameFolderDialog.test.tsx`: typing "  New  " + Rename → `updateFolder('f-1', { name: 'New' })`; empty → no call, toast error; the existing `folder-action-rename` item in `FolderActionsMenu` still opens it.
  - `useUpload.test.tsx`: `uploadVersion(file, 'd-1')` → `createVersion` called with `{ document_id: 'd-1', content_blob_id: 'blob-1', change_summary: 'v2.pdf' }`, `initiateUpload` with `workspace_id`/`folder_id` of the fetched document, `createDocument` never called; a zero-byte file → `initiateUpload` not called.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/documents/__tests__/MoveDocumentDialog.test.tsx src/components/folders/__tests__/RenameFolderDialog.test.tsx src/hooks/__tests__/useUpload.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; add `explorer.move.title_*`, `explorer.move.root_disabled`, `explorer.toast.moved_*`, `explorer.toast.move_partial` (en "Moved {{count}} items" / one "Moved 1 item"; ar six forms).
- [ ] **Step 4: Run** the three files plus `src/components/documents/__tests__/DocumentActionsMenu.test.tsx` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): move folders in the move dialog, RenameFolderDialog, upload a new version"`.

### Task 6: Context and inline variants of the two action menus

**Files:**
- Modify: `src/components/documents/DocumentActionsMenu.tsx`, `src/components/folders/FolderActionsMenu.tsx`
- Test: `src/components/documents/__tests__/DocumentActionsMenu.test.tsx` (extend; every existing case unchanged), `src/components/folders/__tests__/FolderActionsMenu.test.tsx` (create)

**Interfaces:**
- Produces: `DocumentActionsMenu` `variant?: 'card' | 'inline' | 'context'`. `'context'` renders only `ContextMenu` → `ContextMenuTrigger asChild` around `children` (a single element, e.g. a `<tr>`), the `document-context-menu` content and the dialogs; no ⋯ trigger, no wrapper element. The inline trigger takes the `KebabMenu` look: `MoreHorizontal` 16, ghost, 32×32 (`size="icon-sm"`), name "Document actions", id `document-actions-trigger-<id>` kept. `isOnHold` = `normalizeLifecycleState(doc.lifecycle_state) === 'legal_hold'` (deviation 7). `card` behaves as today.
- Produces: `FolderActionsMenu` `variant?: 'card' | 'inline' | 'context'` (default `'card'`), `hideActions?: string[]` over item keys `open | rename | access | visibility | delete`. `'inline'`: the trigger (same look, name "Folder actions") + dialogs, and `null` when no item is left; `'context'`: context menu only (`folder-context-menu`) + dialogs. Rename uses `RenameFolderDialog` (Task 5).

- [ ] **Step 1: Write the failing tests** —
  - `DocumentActionsMenu`: `variant="context"` around `<div data-testid="row">` → no "Document actions" button; `fireEvent.contextMenu(screen.getByTestId('row'))` → `document-context-menu` visible with `document-context-action-rename`; `hideActions={['rename']}` with context → no `document-context-action-rename`; a doc with `lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD'` → the Move item toasts the hint and opens no dialog; inline trigger has classes `h-8 w-8`.
  - `FolderActionsMenu`: `variant="inline" hideActions={['open','rename','delete']} canManage` → menu items "Manage access…" and "Make private" only; `variant="inline" canManage={false} hideActions={['open']}` → `queryByRole('button', { name: 'Folder actions' })` is null; `variant="context"` → right-click shows `folder-context-menu` with `folder-action-open`; card variant unchanged (trigger + context menu). Axe in three themes for each variant's open menu.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/documents/__tests__/DocumentActionsMenu.test.tsx src/components/folders/__tests__/FolderActionsMenu.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block (item labels and ids unchanged).
- [ ] **Step 4: Run** → PASS (all old `DocumentActionsMenu` cases included).
- [ ] **Step 5: Commit** — `git commit -m "feat(web): context and inline variants of the document and folder menus"`.

### Task 7: Command matrix and useExplorerActions

**Files:**
- Create: `src/components/explorer/commandMatrix.ts`, `src/hooks/explorer/useExplorerActions.tsx`
- Test: `src/components/explorer/__tests__/commandMatrix.test.ts`, `src/hooks/explorer/__tests__/useExplorerActions.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5; `runBatched`; `notify`; `toast` (sonner, progress only); `NewFolderDialog`, `RenameDocumentDialog`, `RenameFolderDialog`, `ShareDialog`, `ManageFolderAccessDialog`, `MoveDocumentDialog`, `BulkTagDialog`, `ConfirmDialog`; `createNote`, `moveDocument`, `updateFolder`, `deleteDocument`, `deleteFolder`, `getVersions`, `getDownloadURL`.
- Produces:

```ts
export type ExplorerCommand = 'newFolder' | 'upload' | 'newNote' | 'download' | 'share' | 'rename' | 'move' | 'delete' | 'tag' | 'export' | 'quickLook'
export type CommandState = { enabled: boolean; block?: { key: string; count?: number } }
export function commandState(cmd: ExplorerCommand, items: ExplorerItem[], ctx: { manage: boolean; hasRoot: boolean }): CommandState
export type ExplorerActions = {
  run(cmd: ExplorerCommand, items?: ExplorerItem[]): void      // items default: selection.selectedItems
  download(items: ExplorerItem[]): Promise<void>
  move(items: ExplorerItem[], targetFolderId: string): Promise<void>
  remove(items: ExplorerItem[]): Promise<void>
  exportMetadata(items: ExplorerItem[]): void
  newNote(): Promise<void>
  movingKeys: ReadonlySet<string>
  dialogs: ReactNode
}
export function useExplorerActions(deps: { workspaceId: string; search: ExplorerSearch; data: ExplorerData; selection: ExplorerSelection; manage: boolean; openPicker(): void; quickLook(docId: string): void }): ExplorerActions
```

Matrix (§4.3; "–" = `{ enabled: false }`, a rule block = `{ enabled: true, block }`): `newFolder` always; `upload`, `newNote` need `hasRoot`; `download` – on none, block `explorer.block.folder_download` when any folder; `share` and `rename`: one file ✓, one folder ✓ with manage else block `explorer.block.manage_role`, none or several –; `move`: none –, block `explorer.block.legal_hold` (`count` = held items) when any is held; `delete`: none –, legal hold block first, then `manage_role` when a folder is included without manage; `tag`, `export`: ≥1 file; `quickLook`: exactly one file.

`run`: a disabled command does nothing; a block calls `notify.info(t(block.key, { count }))`; otherwise `upload` → `openPicker()`, `newNote` → `newNote()`, `download` → `download`, `quickLook` → `quickLook(id)`, `export` → `exportMetadata(files)`, and the rest open their dialog (`share`: `ShareDialog` / `ManageFolderAccessDialog`; `rename`: `RenameDocumentDialog` / `RenameFolderDialog`; `move`: `MoveDocumentDialog` with `documentIds`, `folderIds`, `rootFolderId`, `currentFolderId = cwdId`, `onMove = (t) => move(items, t)`; `tag`: `BulkTagDialog` with the files; `delete`: `ConfirmDialog` titled `explorer.delete.title_*` "Delete {{count}} items?", description `browse.delete_desc` plus `explorer.delete.folders_note` "Folders must be empty to be deleted." when folders are included, confirm `browse.delete_confirm`, destructive, then `remove(items)`; `newFolder`: `NewFolderDialog` with `parentName = data.folder?.name ?? null`, `canPickVisibility`, creating under `search.folder`, success `notify.success(t('browse.folder_created'))`).

`move(items, target)`: capture sources first (files → `data.cwdId`; folders → `search.folder ?? null`); add the keys to `movingKeys` (optimistic hide); progress `toast.loading(t('explorer.toast.moving', { count }))`; `runBatched` (concurrency 5) `moveDocument` / `updateFolder(id, { new_parent_folder_id: target })`; dismiss; all ok → `notify.success(moved)`, partial → `notify.error(move_partial)`; `undo` is attached only when at least one item moved and every moved item has a non-null source (deviation 4) and moves exactly the succeeded items back, reporting `explorer.toast.undo_done` "Moved back" or `explorer.toast.undo_partial_*` "{{count}} items couldn't be moved back"; a failed item's toast `description` is `readErrorMessage` of the first error; finally remove the keys from `movingKeys`, call `selection.clear()` only when every item succeeded (on failure the selection is kept, §5), and invalidate `['documents']`, `['folders', ws]`, `['workspace', ws]`, `['folder', cwd]`. `remove`: `deleteDocument` / `deleteFolder` batched with a `explorer.toast.deleting` "Deleting {{done}} of {{total}}…" progress toast, then `deleted_*` "Moved {{count}} items to Trash" or `delete_partial` "{{ok}} of {{total}} deleted, {{failed}} failed" (with the first `readErrorMessage` as description), same invalidation, clear only on full success. `download`: one file → latest version's signed URL by anchor click; several → today's sequential loop (400ms gap, progress `downloading` "Preparing download {{done}} of {{total}}…", then `downloads_started_*` "Started {{count}} downloads" or `download_partial` "{{ok}} of {{total}} downloads started, {{failed}} failed"). `exportMetadata`: today's NDJSON of the files, `exported_*` "Exported metadata for {{count}} files". `newNote`: `createNote({ workspace_id, folder_id: data.cwdId, doc_type: 'note' })` then navigate to the document route with `search: { doctype: 'note' }`. Names in toasts go through `isolate()`.

- [ ] **Step 1: Write the failing tests** — `commandMatrix.test.ts`, a table over `{ none, oneFile, oneFolder, two files, file + folder, held file }` × every command × `manage` true/false, e.g.:

```ts
expect(commandState('download', [folderA, fileB], ctx)).toEqual({ enabled: true, block: { key: 'explorer.block.folder_download' } })
expect(commandState('rename', [folderA], { manage: false, hasRoot: true })).toEqual({ enabled: true, block: { key: 'explorer.block.manage_role' } })
expect(commandState('delete', [held, fileB], ctx)).toEqual({ enabled: true, block: { key: 'explorer.block.legal_hold', count: 1 } })
expect(commandState('share', [fileA, fileB], ctx)).toEqual({ enabled: false })
expect(commandState('upload', [], { manage: true, hasRoot: false })).toEqual({ enabled: false })
```

`useExplorerActions.test.tsx` (mock the API modules and `@/lib/notify`):
  - `move([d1, d2], 'f-9')` with `moveDocument` rejecting for `d2` → during the await `movingKeys` has both keys; then `notify.error` with `explorer.toast.move_partial` and `{ ok: 1, total: 2, failed: 1 }`; invoking the passed `undo.onUndo` after rerendering with a different `cwdId` calls `moveDocument('d1', <original cwdId>)` only (Review Focus 4). A move where every item fails keeps the selection; a full success clears it.
  - from the root view (`search.folder` undefined) `move([folderItem], 'f-9')` → `notify.success` called without `undo`.
  - `run('download', [folderA])` → `notify.info` with the folder block, no `getVersions` call; `run('delete', [held])` → legal-hold block; `run('rename', [folderA])` with `manage: false` → manage block.
  - `run('delete', [d1, f1])` → confirm dialog "Delete 2 items?"; confirming calls `deleteDocument('d1')` and `deleteFolder('f1')`.
  - `newNote()` → `createNote({ workspace_id: 'ws-1', folder_id: 'root', doc_type: 'note' })`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/commandMatrix.test.ts src/hooks/explorer/__tests__/useExplorerActions.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; add the `explorer.block.*`, `explorer.delete.*`, `explorer.toast.*` keys (en above and spec §13, ar six forms for every `count` key).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer command matrix and actions with batched moves and Undo"`.

### Task 8: Drag and drop: primitives, useExplorerDnd, desktop drop, DropOverlay

**Files:**
- Move: `src/components/folders/dnd.tsx` → `src/components/explorer/dnd.tsx` and `src/components/folders/__tests__/dnd.test.tsx` → `src/components/explorer/__tests__/dnd.test.tsx` (`git mv`); the old route keeps working until Task 21: today's `DraggableTile` stays exported and today's `DroppableFolder` is renamed `LegacyDroppableFolder` (the route imports `{ LegacyDroppableFolder as DroppableFolder }` from the new path); Task 21 deletes both legacy exports
- Create: `src/hooks/explorer/useExplorerDnd.ts`, `src/hooks/explorer/useDesktopDrop.ts`, `src/components/explorer/DropOverlay.tsx`
- Test: `src/components/explorer/__tests__/dnd.test.tsx` (extend), `src/hooks/explorer/__tests__/useExplorerDnd.test.tsx`, `src/hooks/explorer/__tests__/useDesktopDrop.test.tsx`, `src/components/explorer/__tests__/DropOverlay.test.tsx`

**Interfaces:**
- Consumes: `ExplorerItem`, `ExplorerSelection`, `ExplorerActions['move']`.
- Produces (`explorer/dnd.tsx`):

```ts
export type DragData = { key: string; kind: 'doc' | 'folder'; id: string; label: string }
export type DropData = { folderId: string | null; root?: boolean }     // root: workspace-root target (root crumb, tree root)
export type ActiveDrag = { items: ExplorerItem[]; label: string; count: number }
export function isDropAllowed(drag: ActiveDrag | null, target: DropData, cwdId: string | null): boolean
export function useDragSource(item: ExplorerItem): { setNodeRef(el: HTMLElement | null): void; listeners: Record<string, (e: unknown) => void>; isDragging: boolean }
export function useDropTarget(target: DropData | null): { setNodeRef(el: HTMLElement | null): void; state: 'valid' | 'invalid' | null }
export function DroppableFolder(p: { target: DropData; children: ReactNode; className?: string }): JSX.Element   // span wrapper with the ring, for crumbs
export function DragOverlayContent(p: { label: string; count: number }): JSX.Element
```

`isDropAllowed` is false when there is no drag, when the target resolves to no folder, when a dragged folder is the target, when the target is the folder the items sit in (`cwdId`), and when a root target meets any dragged folder (deviation 4). `useDragSource` keeps today's portal-event guard (only events whose target is a DOM descendant activate). `useDropTarget` returns `'valid'`/`'invalid'` only while hovered, using `isDropAllowed` against `activeDrag` and `cwdId` read from `export const DndRulesContext = createContext<{ activeDrag: ActiveDrag | null; cwdId: string | null }>({ activeDrag: null, cwdId: null })` (exported here, filled by the provider in Task 9, so `dnd.tsx` never imports the provider). Ring classes: valid `ring-2 ring-primary ring-offset-2 ring-offset-background`, invalid `ring-2 ring-destructive cursor-not-allowed` (rows use the outline equivalent, Task 12). `DragOverlayContent`: `rounded-lg bg-card px-3 py-2 text-sm font-medium shadow-md`, the label or `t('explorer.drag.count', { count })` "{{count}} items".
- Produces (`useExplorerDnd.ts`): `export type ExplorerDnd = { sensors: SensorDescriptor<SensorOptions>[]; activeDrag: ActiveDrag | null; onDragStart(e: DragStartEvent): void; onDragEnd(e: DragEndEvent): void; onDragCancel(): void }`; `export function useExplorerDnd(deps: { items: ExplorerItem[]; selection: ExplorerSelection; move: ExplorerActions['move']; rootFolderId: string | null; cwdId: string | null }): ExplorerDnd`. Sensors: `PointerSensor` with `activationConstraint: { distance: 6 }` only (no `KeyboardSensor`). Drag start: a selected item drags `selection.selectedItems`, an unselected one drags itself. Drag end: when allowed, `move(activeDrag.items, target.root ? rootFolderId : target.folderId)`; always clears `activeDrag`.
- Produces (`useDesktopDrop.ts`): `export function useDesktopDrop(onFiles: (files: File[]) => void, enabled: boolean): { dragOver: boolean; handlers: { onDragEnter; onDragOver; onDragLeave; onDrop } }` — today's enter/leave counter; reacts only when `dataTransfer.types` includes `'Files'` and `enabled`.
- Produces: `DropOverlay(p: { folderName: string })` — `aria-hidden`, `pointer-events-none absolute inset-0 z-40 grid place-items-center bg-background/80 backdrop-blur-sm`; box `rounded-[14px] border-2 border-dashed border-primary bg-card px-10 py-8`, 48px round `bg-primary text-primary-foreground` Upload tile, `explorer.drop.title` (16px 600), `explorer.drop.text` with `folder: isolate(folderName)` (14px muted).

- [ ] **Step 1: Write the failing tests** —
  - `dnd.test.tsx`: the portal-keystroke case kept; `isDropAllowed` table: folder `f1` over itself → false; any items over `cwdId` → false; docs over the root target → true; a folder over the root target → false (Review Focus 4); docs over `f2` → true; `null` drag → false. With `useDroppable` mocked to `isOver: true` and `DndRulesContext` holding a folder drag, `<DroppableFolder target={{ root: true, folderId: 'root' }}>` has `ring-destructive`; holding a document drag it has `ring-primary`. `DroppableFolder` carries `data-drop-target` for structural queries.
  - `useExplorerDnd.test.tsx`: selection `{d1, d2, f3}`, drag `d1` onto `{ folderId: 'f9' }` → `move` called with the three items and `'f9'`; unselected `d4` → `move([d4], 'f9')`; dragging `f3` onto `{ folderId: 'f3' }` → `move` not called; a selection with a folder onto `{ root: true, folderId: null }` → not called; docs onto the root → `move(items, 'root')`; `onDragCancel` → `activeDrag` null; `sensors` has length 1.
  - `useDesktopDrop.test.tsx`: dragenter with `types: ['Files']` → `dragOver` true; enter, enter, leave → still true, second leave → false; `types: ['text/plain']` → stays false; drop with one file → `onFiles([file])`, `dragOver` false; `enabled: false` → no state change, `onFiles` not called.
  - `DropOverlay.test.tsx`: "Drop to upload" and "Files will be added to NDAs." render inside an `aria-hidden` root; axe in `AXE_MODES`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/dnd.test.tsx src/hooks/explorer/__tests__/useExplorerDnd.test.tsx src/hooks/explorer/__tests__/useDesktopDrop.test.tsx src/components/explorer/__tests__/DropOverlay.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; strings `explorer.drop.*`, `explorer.drag.count_*` (en + ar).
- [ ] **Step 4: Run** → PASS; `npx tsc --noEmit` passes with the old route on the moved module.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer drag-and-drop rules, multi-item drags and desktop drop"`.

### Task 9: ExplorerProvider and the test harness

**Files:**
- Create: `src/components/explorer/ExplorerProvider.tsx`, `src/components/explorer/__tests__/harness.tsx`
- Test: `src/components/explorer/__tests__/ExplorerProvider.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–8, `useUpload`, `useAuthStore`, `useUIStore`, `DndRulesContext`.
- Produces:

```ts
export type ExplorerView = { mode: ViewMode; setMode(m: ViewMode): void; paneOpen: boolean; setPaneOpen(open: boolean): void
  sort: ExplorerSort; dir: SortDir; setSort(key: ExplorerSort): void; setQuery(q: string): void; columns: number; setColumns(n: number): void }
export type ExplorerContextValue = {
  workspaceId: string; search: ExplorerSearch; manage: boolean
  data: ExplorerData; history: ExplorerHistory; selection: ExplorerSelection; actions: ExplorerActions; dnd: ExplorerDnd; view: ExplorerView
  openPicker(): void
  openItem(item: ExplorerItem, opts?: { focusFirst?: boolean }): void   // folder → history.go(id); file → full viewer route
  quickLook(docId: string): void; closeQuickLook(): void
  focusItem(key: string): void
  registerScroller(fn: ((index: number) => void) | null): void          // the active view scrolls an unmounted index into view
  listRef: RefObject<HTMLDivElement>; paneRef: RefObject<HTMLDivElement>
}
export const ExplorerContext: React.Context<ExplorerContextValue | null>
export function ExplorerProvider(p: { workspaceId: string; search: ExplorerSearch; children: ReactNode }): JSX.Element
export function useExplorer(): ExplorerContextValue        // throws outside the provider
```

Composition: `data = useExplorerData(ws, search)`; `history = useExplorerHistory(ws, search.folder ?? null, data.parentId)`; `selection = useExplorerSelection(data.items, data.cwdId)`; `actions = useExplorerActions({ … })`; `dnd = useExplorerDnd({ items: data.items, selection, move: actions.move, rootFolderId: data.rootFolder?.id ?? null, cwdId: data.cwdId })`; `manage` = role owner or admin. `view.mode`/`setMode` = `uiStore.browserViewMode`/`setBrowserViewMode`; `paneOpen`/`setPaneOpen` = `explorerPaneOpen`/`setExplorerPaneOpen`; `columns` is local state (1 until Tiles reports). `setSort(key)`: same key flips `dir`, a new key takes `defaultDir(key)`; `'type'` is ignored while `!can('files.sortByType')`; writes `sort`/`dir` with `navigate({ to: '.', search, replace: true })` and `setExplorerSort`. `setQuery(q)`: `replace` navigation of `q` (`undefined` when empty). `quickLook(id)`: push `doc` and remember it was pushed; `closeQuickLook()`: `router.history.back()` when this session pushed it, else `replace` with `doc: undefined` (so Back never reopens it). `openItem(file)`: `navigate({ to: '/workspaces/$workspaceId/documents/$documentId', params })`; `openItem(folder, { focusFirst: true })` also focuses the first item once the new folder's items load. `focusItem(key)`: focus `listRef` descendant `[data-explorer-key="<key>"]`; when missing, call the registered scroller with the item's index, then focus on the next animation frame. Hidden `<input type="file" multiple>` → `useUpload(ws, data.cwdId ?? undefined).uploadFiles`. Renders `<DndRulesContext.Provider value={{ activeDrag: dnd.activeDrag, cwdId: data.cwdId }}>`, `children`, the input and `actions.dialogs`.

- Produces (harness, test-only):

```ts
export function makeDoc(over?: Partial<Document>): Document
export function makeFolder(over?: Partial<Folder>): Folder
export function fakeExplorer(over?: DeepPartial<ExplorerContextValue>): ExplorerContextValue   // every function a vi.fn(); sensible empty data
export async function renderWithExplorer(ui: ReactElement, opts?: { value?: DeepPartial<ExplorerContextValue>; mode?: AxeMode; url?: string }): Promise<RenderResult & { value: ExplorerContextValue; user: UserEvent; router: AnyRouter }>
export async function renderExplorerPage(ui: ReactElement, opts?: { url?: string; mode?: AxeMode }): Promise<RenderResult & { user: UserEvent; router: AnyRouter }>
export async function axeInModes(renderOnce: (mode: AxeMode) => Promise<{ container: HTMLElement; unmount(): void }>): Promise<void>
```

Both renderers mount a memory router (route `/workspaces/$workspaceId` with `validateSearch: parseExplorerSearch`, plus a `$` catch-all), a fresh `QueryClient` (`retry: false`, `gcTime: 0`) and SP1's `inMode(ui, mode)`; `renderWithExplorer` puts `fakeExplorer(value)` in `ExplorerContext`; `renderExplorerPage` mounts the real `ExplorerProvider` with the route's params and search (API modules are mocked by the calling test). `axeInModes` runs `expectNoAxeViolations` once per `AXE_MODES` entry.

- [ ] **Step 1: Write the failing tests** — `ExplorerProvider.test.tsx` with `renderExplorerPage` and mocked APIs: `useExplorer()` outside the provider throws; `view.setSort('size')` → URL `sort=size&dir=desc` and `useUIStore.getState().explorerSort` `{ sort: 'size', dir: 'desc' }`; again → `dir=asc`; `setSort('type')` changes nothing; `quickLook('d1')` → `?doc=d1`, then `closeQuickLook()` → `router.history.back` spy called; at `?doc=d1` on first render `closeQuickLook()` replaces (spy not called, `doc` gone); `openItem(fileItem)` → location `/workspaces/ws-1/documents/d1`; `openPicker()` clicks the hidden input (spy on `HTMLInputElement.prototype.click`) and a `change` with two files calls `uploadFiles` with them; `view.setPaneOpen(false)` → `useUIStore.getState().explorerPaneOpen === false`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/ExplorerProvider.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the provider and the harness per the Interfaces block.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): ExplorerProvider composing the explorer hooks; test harness"`.

### Task 10: AddressBar and StatusBar

**Files:**
- Create: `src/components/explorer/AddressBar.tsx`, `src/components/explorer/StatusBar.tsx`
- Test: `src/components/explorer/__tests__/AddressBar.test.tsx`, `src/components/explorer/__tests__/StatusBar.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `SearchInput`, `KebabMenu`, `DirectionalIcon`, `Tooltip`, `DroppableFolder`, `isolate`, `formatFileSize`, `filesSize`.
- Produces: `AddressBar()`, `export const EXPLORER_SEARCH_ID = 'explorer-search'`, `export function foldPath<T>(segments: T[]): { head: T; hidden: T[]; tail: T[] }` (≤4 segments: `hidden` empty and `tail` the rest; more: head = first, tail = last two, hidden = the middle); `StatusBar()`.

AddressBar (§3.2 row 1): `flex min-h-[52px] flex-wrap items-center gap-2 border-b px-3`. Nav group (gap 2): Back (`DirectionalIcon name="ArrowLeft"`), Forward (`ArrowRight`), Up (lucide `ArrowUp`, never mirrored), ghost 32×32 `rounded-lg`, named `explorer.nav.back|forward|up` with Tooltips, `disabled` from `history.canBack|canForward|canUp`. Path field `<nav aria-label={t('explorer.nav.path')}>` `h-9 flex-1 min-w-0 rounded-lg border border-input bg-outline-bg ps-2.5 pe-1 shadow-xs gap-0.5`, Folder 16 muted `me-1`; segments = workspace root, then `data.ancestors`, then `data.folder`; every segment but the last is a ghost crumb button (`h-[26px] px-1.5 rounded-md text-sm text-muted-foreground`, `dir="auto"`) calling `history.go(id | null)` and wrapped in `DroppableFolder` (root: `{ root: true, folderId: rootFolder?.id ?? null }`); the last is a `<span aria-current="location">` 14px 500 truncated; separators ChevronRight 14 muted `rtl:-scale-x-100` `aria-hidden`; folded middle segments go into `KebabMenu size="sm" label={t('explorer.nav.path_more')}` with one item per hidden folder. Search: `SearchInput id={EXPLORER_SEARCH_ID} label={t('explorer.nav.search', { folder: isolate(cwdName) })} placeholder` the same text, `value={search.q ?? ''}`, `onChange={view.setQuery}`, `debounceMs={300}`, wrapper `w-[260px] flex-none max-[800px]:order-last max-[800px]:w-full max-[800px]:pb-2` (its own row at ≤800px; one element, no duplicate id). The "Show folders" button is added by Task 14.

StatusBar (§3.2 row 4): `flex h-8 items-center gap-2 overflow-hidden whitespace-nowrap border-t bg-table-head px-3 text-xs text-muted-foreground`. Live region `<div aria-live="polite" aria-atomic="true">` holding: an `sr-only` `t('explorer.status.opened', { folder: cwdName, items: <items text> })` and the visible `aria-hidden` items text `t('explorer.status.items', { count: data.totalCount })` + (nothing selected and `!hasNextPage`) ` · ${formatFileSize(filesSize(items))}`; with a selection, ` · ` + (`hasNextPage` ? `selected_of` `{ count: k, total: totalCount }` : `selected` `{ count: k }`) + ` · ${formatFileSize(filesSize(selectedItems))}` in `text-foreground`. Then `flex-1`, `t('explorer.status.sorted_<sort>')` (`max-[800px]:hidden`), and `t('explorer.status.workspace_files', { count: num(workspace.document_count) })` plus `, <size>` inside `<Capable cap="files.workspaceSize">` from `workspace.total_size_bytes`.

- [ ] **Step 1: Write the failing tests** (`renderWithExplorer` with fake data) —
  - `AddressBar`: `foldPath(['r','a','b','c','d'])` → `{ head: 'r', hidden: ['a','b'], tail: ['c','d'] }` and `foldPath(['r','a','b','c'])` has empty `hidden`; Back disabled with `canBack: false`; clicking Up calls `history.up`; the root crumb "Contracts" calls `history.go(null)`; the last crumb has `aria-current="location"`; every crumb but the last sits inside a `[data-drop-target]` wrapper; 5 segments → button "Show hidden folders in the path" lists the two hidden folders and picking one calls `go(<id>)`; searchbox named "Search NDAs" (with isolate marks) typing "q" calls `view.setQuery('q')` after 300 ms (fake timers); RTL mode: the Back icon has `-scale-x-100`, Up's does not; axe via `axeInModes`.
  - `StatusBar`: `totalCount 15`, nothing selected, all loaded, files `"1024"` + `"2048"` → text "15 items · 3 KB" (Review Focus 1); two selected while `hasNextPage` → "2 of 15 selected"; sort `modified` → "Sorted by date modified"; workspace `document_count: "42"` → "Workspace: 42 files" with no size (BB-302 off); with `vi.mock('@/lib/capabilities')` turning `files.workspaceSize` on and `total_size_bytes: '1048576'` → ", 1 MB"; the live region contains "NDAs, 15 items"; under `ar` with `count: 2` the text uses the `_two` form; axe via `axeInModes`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/AddressBar.test.tsx src/components/explorer/__tests__/StatusBar.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; strings `explorer.region`, `explorer.files`, `explorer.nav.*`, `explorer.status.*` (en from spec §13; ar six forms for `items`, `selected`, `selected_of`, `workspace_files`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer address bar and status bar"`.

### Task 11: CommandBar

**Files:**
- Create: `src/components/explorer/CommandBar.tsx`
- Test: `src/components/explorer/__tests__/CommandBar.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `commandState`, `ViewModeToggle`, `KebabMenu`, `DocumentActionsMenu` / `FolderActionsMenu` `variant="inline"`, `Tooltip`.
- Produces: `CommandBar()` — `flex h-11 items-center gap-0.5 overflow-x-auto border-b px-2`. Buttons: ghost `h-8 px-2.5 gap-1.5 rounded-lg text-sm font-medium`, 16px icons, label `max-[800px]:sr-only` with a Tooltip carrying the label: New folder (FolderPlus), Upload (Upload), New note (StickyNote, `data-testid="new-note"`, `browse.new_note`) · separator `mx-1.5 h-5 w-px bg-border` · Download, Share (Share2), Rename (TextCursorInput), Move (FolderInput), Delete (Trash2, `text-destructive hover:bg-destructive/10`), More · `flex-1` · `ViewModeToggle size="sm" order="list-first" labels={{ grid: t('explorer.view.tiles'), list: t('explorer.view.details') }}` bound to `view.mode` · pane toggle ghost 32×32 `ms-1` (PanelRight `rtl:-scale-x-100`), `aria-pressed={view.paneOpen}`, pressed `bg-accent`, named `explorer.cmd.pane`. Each button: `disabled={!state.enabled || !data.workspace}` (all commands disabled while the workspace loads, §5), `onClick={() => actions.run(cmd)}`; Upload and New note without a root folder get `aria-describedby="new-note-hint"` → today's `sr-only` `<p id="new-note-hint">` with `browse.loading_folders` (kept) More: none selected → not rendered; one file → `DocumentActionsMenu variant="inline" hideActions={['rename','move','download','share','delete']} extraActions={[{ key: 'quick-look', label: t('explorer.cmd.quick_look'), icon: <ScanEye/>, onSelect: () => quickLook(id) }]}`; one folder → `FolderActionsMenu variant="inline" hideActions={['open','rename','delete']} canManage={manage}`; several → `KebabMenu size="sm" label={t('explorer.cmd.more_selection')}` items `tag` "Add tags…" (Tag) and `export` "Export metadata" (FileDown), both `disabled` without a file.

- [ ] **Step 1: Write the failing tests** — none selected: Download, Share, Rename, Move, Delete disabled and no More; one file: Share, Rename enabled; clicking Download calls `actions.run('download')`; one folder + Download → `actions.run('download')` (the hook answers the block; here the button is enabled); several: Share and Rename disabled, More named "More actions for the selection" lists "Add tags…" and "Export metadata"; one file More ("Document actions") lists "Quick look" and "Copy to folder…" but not "Rename"; no root folder → Upload and New note disabled with `aria-describedby` resolving to the hint; pane toggle `aria-pressed="true"`, click → `view.setPaneOpen(false)`; clicking "Tiles" → `view.setMode('grid')`; at 390 (`matchMedia` irrelevant: assert the `max-[800px]:sr-only` class on labels); axe via `axeInModes`.
- [ ] **Step 2: Run to verify it fails** — `npx vitest run src/components/explorer/__tests__/CommandBar.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.cmd.*`, `explorer.view.*` (en + ar).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer command bar with the selection matrix and More menus"`.

### Task 12: Details view: FileDetailsList, columns, ExplorerRow, ItemContextMenu, load-more

**Files:**
- Create: `src/components/explorer/FileDetailsList.tsx`, `explorerColumns.tsx`, `ExplorerRow.tsx`, `ItemContextMenu.tsx`, `src/hooks/explorer/useLoadMoreSentinel.ts`
- Test: `src/components/explorer/__tests__/FileDetailsList.test.tsx`, `src/components/explorer/__tests__/ItemContextMenu.test.tsx`, `src/hooks/explorer/__tests__/useLoadMoreSentinel.test.tsx`
- If Task 0 found SP1's DataTable extensions missing: first add them to `src/components/ui/DataTable.tsx` to SP1's §6.8 API with their own tests, as a separate commit (spec §16).

**Interfaces:**
- Consumes: `useExplorer()`, `DataTable` (`frame`, `RowComponent`, `rowFocus`, `virtualize`, `footer`, `getRowTestId`, `hideBelowContainer`, `manualSorting`), `FileTypeTile`, `LifecycleBadge`, `useDragSource`, `useDropTarget`, `DocumentActionsMenu`/`FolderActionsMenu` `variant="context"`, `extOf`, `Spinner`.
- Produces:

```ts
export function explorerColumns(p: { t: TFunction; sortable: (id: ExplorerSort) => boolean }): ColumnDef<ExplorerItem, unknown>[]
export function FileDetailsList(p: { items: ExplorerItem[] }): JSX.Element
export function ExplorerRow(p: DataTableRowProps<ExplorerItem>): JSX.Element
export function ItemContextMenu(p: { item: ExplorerItem; children: ReactElement }): JSX.Element
export function useLoadMoreSentinel(opts: { enabled: boolean; onLoad: () => void; marginPx: number }): (el: Element | null) => void
```

Columns (§3.2 table; ids `name status modified type size`): `name` (`minmax(160px,1fr)`): `FileTypeTile size={28}` (`kind="folder"` for folders, else `mime` + `docType`) + name 14/20 (`font-medium` when selected), truncate, `title`, `dir="auto"`, gap 10, and inside `<Capable cap="files.rowSuggestionFlag">` a Sparkles 14 marker with `sr-only` `explorer.ai_pending` when `num(doc.pending_tag_suggestion_count) > 0`; `status` 108, `hideBelowContainer: 680`: `LifecycleBadge`, folders "—" muted; `modified` 112, `hideBelowContainer: 440`: `formatDate(modified)`; `type` 64, `hideBelowContainer: 680`: `extOf` (or "—"), 12px muted `dir="ltr"`, folders `explorer.type_folder`; `size` 80, `align: 'end'`: `formatFileSize(size)` tabular muted, folders `explorer.status.items` with `itemCount`. Sortable: name, modified, size; type only when `can('files.sortByType')`; status never.

`FileDetailsList`: `<DataTable aria-label={t('explorer.files')} density="compact" frame="none" maxHeight="100%" data={items minus actions.movingKeys} getRowId={(i) => i.key} getRowTestId={(i) => 'explorer-row-' + i.id} RowComponent={ExplorerRow} manualSorting sorting={[{ id: view.sort, desc: view.dir === 'desc' }]} onSortingChange={(u) => view.setSort(<first id of the updated state, or the current sort>)} isLoading={data.isLoading} rowFocus={{ activeId: selection.activeKey ?? first key ?? null, onActiveChange: selection.setActive }} virtualize={{ threshold: 200, rowHeight: 42, overscan: 10 }} selection={{ selected, rowLabel: (i) => i.name, onChange: (next, { id, shiftKey }) => id ? selection.toggle(id, shiftKey) : next.size ? selection.selectAll() : selection.clear() }} footer={hasNextPage ? <load-more footer/> : undefined}/>`. Footer: a sentinel `div` (`useLoadMoreSentinel({ enabled: hasNextPage && !isFetchingNextPage, onLoad: fetchNextPage, marginPx: 840 })`), then Spinner 16 + `explorer.loading_more` "Loading more…" (12px muted) while fetching, else outline sm `explorer.load_more` "Load more files". Registers a scroller (`registerScroller`) that sets the DataTable scroll container's `scrollTop = 36 + index * 42 - clientHeight / 2`.

`ExplorerRow`: spreads DataTable's row props on a `<tr>` wrapped in `ItemContextMenu`, merges refs from `useDragSource(item)` and `useDropTarget(folder ? { folderId: item.id } : null)`, spreads the drag listeners, sets `data-explorer-key={item.key}`; `onClick` calls the passed handler, ignores clicks from the checkbox cell, then `selection.click(key, e)`; `onDoubleClick` → `openItem(item)`; `onContextMenu` → `selection.selectOnly(key)` unless already selected; drop state draws `outline outline-2 -outline-offset-2 outline-primary` (valid) or `outline-destructive cursor-not-allowed` (invalid); dragging → `opacity-40`.

`ItemContextMenu`: file → `DocumentActionsMenu doc variant="context" onOpen={() => openItem(item)} extraActions={[quick look item]}`; folder → `FolderActionsMenu folder variant="context" canManage={manage} onOpen={() => openItem(item)}`.

`useLoadMoreSentinel`: `IntersectionObserver` with `root` = nearest ancestor whose computed `overflow-y` is `auto` or `scroll` (else `null`) and `rootMargin` `'0px 0px <marginPx>px 0px'`; calls `onLoad` when intersecting; no observer while `!enabled`.

- [ ] **Step 1: Write the failing tests** —
  - `FileDetailsList`: `explorerColumns(...)` metas: `status` and `type` `hideBelowContainer: 680`, `modified` `440`, `size` `align: 'end'`; folders render before files; header buttons for Name, Modified, Size; "Type" is a plain header (no button) and "Status" too; clicking "Size" calls `view.setSort('size')`; no "AI tag suggestion waiting" text for a doc with `pending_tag_suggestion_count: 2` (BB-305 off), and present when `files.rowSuggestionFlag` is mocked on; double-click a folder row → `openItem` with that folder; plain click → `selection.click('doc:d1', …)`; the select-all checkbox → `selection.selectAll`; a row checkbox with Shift → `selection.toggle('doc:d2', true)`; the folder row's size cell reads "3 items" from `document_count: '2'`, `child_folder_count: '1'`; `getByRole('grid', { name: 'Files' })`; a moving key's row is absent; `hasNextPage` shows "Load more files", clicking calls `fetchNextPage`; axe via `axeInModes`.
  - `ItemContextMenu`: right-click on a file row → `document-context-menu` with "Quick look" calling `quickLook('d1')`; on a folder row as non-manager → `folder-context-menu` with Open only; right-click on an unselected row → `selection.selectOnly`.
  - `useLoadMoreSentinel`: mock `IntersectionObserver`; inside a `div` with `style="overflow-y:auto"` the observer gets that `root` and `rootMargin '0px 0px 840px 0px'`; an intersecting entry calls `onLoad` once; `enabled: false` constructs nothing.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/FileDetailsList.test.tsx src/components/explorer/__tests__/ItemContextMenu.test.tsx src/hooks/explorer/__tests__/useLoadMoreSentinel.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block; strings `explorer.col.*`, `explorer.type_folder`, `explorer.ai_pending`, `explorer.load_more`, `explorer.loading_more`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer Details view on DataTable with rows as drag sources and targets"`.

### Task 13: Tiles view: FileTiles and FileTile

**Files:**
- Create: `src/components/explorer/FileTiles.tsx`, `src/components/explorer/FileTile.tsx`
- Test: `src/components/explorer/__tests__/FileTiles.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `FileTypeTile size={52}`, `useDragSource`, `useDropTarget`, `ItemContextMenu`, `useLoadMoreSentinel`, `useVirtualizer`.
- Produces: `FileTiles(p: { items: ExplorerItem[] })`, `FileTile(p: { item: ExplorerItem; active: boolean; selected: boolean })`.

`FileTiles`: scroll container `min-h-0 flex-1 overflow-y-auto`; `role="listbox" aria-label={t('explorer.files')} aria-multiselectable="true"` grid `grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-3 p-4`. Columns from a `ResizeObserver` on the container: `Math.max(1, Math.floor((width - 32 + 12) / (148 + 12)))`, reported through `view.setColumns`. Over 200 items: `useVirtualizer` over rows (`count = ceil(n / columns)`, `estimateSize: () => 148`, `overscan: 3`), each virtual row a `grid` of `columns` tiles, options carry `aria-setsize`/`aria-posinset`; when the last rendered row's last index ≥ `items.length - 20` and `hasNextPage` → `fetchNextPage()`; registers a scroller calling `virtualizer.scrollToIndex(Math.floor(index / columns))`. Up to 200: plain grid with the sentinel at the end. Loading: 8 skeleton tiles (`h-[136px] rounded-[10px]`). Same load-more footer as Details.

`FileTile`: `role="option" aria-selected={selected} tabIndex={active ? 0 : -1} data-explorer-key`; `relative flex flex-col items-center gap-2 rounded-[10px] border border-transparent px-2.5 pt-[18px] pb-3`, hover `bg-muted/60`, selected `bg-selected border-foreground/[0.22]`; `FileTypeTile size={52}`; name 14/20 truncate `dir="auto"` `title`; meta 12/16 muted: folders `explorer.status.items` (`itemCount`), files `${extOf} · ${formatFileSize(size)}` (`dir="auto"`, extension in a `dir="ltr"` span); visual checkbox (deviation 11) `absolute top-2 start-2`, `aria-hidden`, `opacity-0` unless hover, selected or any selection, pointer click → `selection.toggle(key, e.shiftKey)` with `stopPropagation`; the same click, double-click, context-menu, drag and drop behaviour as `ExplorerRow`; `onFocus` → `selection.setActive(key)`; BB-305 marker as in Details.

- [ ] **Step 1: Write the failing tests** — `getByRole('listbox', { name: 'Files' })` with `aria-multiselectable="true"`; options in order folders first, the selected one `aria-selected="true"`; only the active option has `tabIndex 0`; the visual checkbox has `aria-hidden="true"` and no focusable element exists inside any option (`option.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')` empty); clicking the checkbox with Shift calls `selection.toggle('doc:d2', true)` and not `click`; a file tile's meta reads "PDF · 1 KB"; with `ResizeObserver` mocked to width 700 → `view.setColumns(4)`; with 250 items and the virtualizer mocked to rows 0–3 → fewer than 30 options render; focusing a tile calls `setActive`; axe via `axeInModes`.
- [ ] **Step 2: Run to verify it fails** — `npx vitest run src/components/explorer/__tests__/FileTiles.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer Tiles view, virtualised by rows"`.

### Task 14: FolderTree, FolderTreeItem and the "Show folders" Sheet

**Files:**
- Create: `src/components/explorer/FolderTree.tsx`, `src/components/explorer/FolderTreeItem.tsx`
- Modify: `src/components/explorer/AddressBar.tsx` ("Show folders" button and Sheet)
- Test: `src/components/explorer/__tests__/FolderTree.test.tsx`, `src/components/explorer/__tests__/AddressBar.test.tsx` (extend)

**Interfaces:**
- Consumes: `useExplorer()`, `useFolders`, `getWorkspaces`, `findRootFolder`, `toFolderItem`, `useDropTarget`, `SheetContent side="start" width={300}`, `fileKindIcon('workspace')`.
- Produces: `FolderTree(p: { className?: string; onPicked?: () => void })`, `FolderTreeItem(p: { folder: Folder; depth: number })`.

`FolderTree`: `<nav aria-label={t('explorer.tree.folders')}>` "Folders", `w-[232px] flex-none flex-col gap-4 overflow-y-auto border-e px-2 py-2.5`. Section "This workspace" (label 28px, `px-2`, 12px 500 muted, `id`) then `<ul role="tree" aria-labelledby>`: root item (level 1, 32px, `rounded-lg ps-1 pe-2 gap-1.5`: chevron 16 + Folder 16 + workspace name), its `role="group"` holding top-level folders minus the root folder; `FolderTreeItem` (`<li role="treeitem" aria-level={depth + 2} aria-expanded={hasChildren ? open : undefined} aria-current={current ? 'location' : undefined}>` row 32px, `ps-7` + 16px per depth via `style.paddingInlineStart`, `pe-2 gap-2`: Folder 16, name truncate `dir="auto"`, count = `itemCount` 12px tabular muted at the end; children lazily through `useFolders(ws, folder.id)` only when open). Current item `bg-accent font-medium`. Expanded at start: the root and every ancestor of the open folder. Roving focus inside the tree (one tab stop): visible order = `tree.querySelectorAll('[role="treeitem"]')` in DOM order; ↑/↓ previous/next, Home/End first/last, → expands a closed item or moves to its first child, ← collapses an open item or moves to its parent (both mirrored under `dir="rtl"`), Enter/Space open the folder (`history.go`) and call `onPicked`, Backspace or Alt+↑ → `history.up()`; keys from portals or other elements are ignored (`e.target` must be a treeitem of this tree). Each item is a drop target (`useDropTarget({ folderId })`; the root item `{ root: true, folderId: rootFolder?.id ?? null }`), with today's 700ms auto-expand while a drag hovers a closed item. Section "Other workspaces": `<ul aria-labelledby>` of up to 8 links (`getWorkspaces` minus the current, 32px, px 8, gap 8, 14px muted, workspace glyph 16) to `/workspaces/$workspaceId`, then "All workspaces" → `/workspaces`. Loading: four 32px skeleton rows. Tree load error → `ErrorState size="sm"` with Retry.

AddressBar addition: `min-[1281px]:hidden` ghost 32×32 "Show folders" (`explorer.nav.folders`, FolderTree 16, Tooltip) first in the bar; opens a `Sheet` with `SheetContent side="start" width={300}` holding `<FolderTree onPicked={close} />` (title `sr-only` "Folders"); focus returns to the button on close (Radix).

- [ ] **Step 1: Write the failing tests** —
  - `FolderTree`: `getByRole('tree')`; the root item `aria-level="1"` named after the workspace; a folder with children has `aria-expanded="false"`, → sets it `"true"` and fetches `getFolders('ws-1', 'f1')`; ↓ moves focus to the next treeitem, Home/End to first/last; ← on a child moves focus to its parent; under RTL → collapses instead of expanding; Enter on "NDAs" calls `history.go('f1')`; Backspace calls `history.up`; the open folder's item has `aria-current="location"` and its ancestors start expanded; counts read "3" from string counts; the root folder is not listed; "Other workspaces" lists two links and "All workspaces"; a `keydown` dispatched from a portal input inside an item does nothing; axe via `axeInModes`.
  - `AddressBar`: the "Show folders" button has class `min-[1281px]:hidden`; clicking it opens a dialog containing the tree; Enter on a folder calls `history.go` and closes the Sheet; focus is back on "Show folders".
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/FolderTree.test.tsx src/components/explorer/__tests__/AddressBar.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.tree.*` (`folders` "Folders", `this_workspace`, `other`, `all`), `explorer.nav.folders`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer folder tree with keyboard, drop targets and the Show folders sheet"`.

### Task 15: Shared pane pieces: TagEditor sizes, suggestion callout, VersionHistory, DescriptionField

**Files:**
- Modify: `src/components/documents/TagEditor.tsx`, `src/components/intelligence/TagSuggestionsPanel.tsx`, `src/components/documents/VersionHistory.tsx`
- Create: `src/components/documents/DescriptionField.tsx`
- Test: `src/components/documents/__tests__/TagEditor.test.tsx` (create), `src/components/intelligence/__tests__/TagSuggestionsPanel.test.tsx` (extend), `src/components/documents/__tests__/VersionHistory.test.tsx` (extend; the six label cases kept), `src/components/documents/__tests__/DescriptionField.test.tsx` (create)

**Interfaces:**
- Consumes: `CharCountTextarea`, `Badge size="sm"`, `useUpdateDocument`, `useUpload().uploadVersion`, `restoreVersion`, `reviewTagSuggestions`, `notify`, `isolate`.
- Produces (SP4 consumes all four):
  - `TagEditor(p: { documentId: string; tags: string[]; size?: 'sm' | 'md' })` (default `sm`). Label `tags.title` "Tags" (14/14 500); chips: sm 24px `px-2 rounded-md bg-secondary text-xs font-medium` with Tag 12 and a 12px X button named `tags.remove` "Remove {{tag}}" (`tag` through `isolate`); md 26px with a 20px remove button. sm: dashed ghost 24px chip `tags.add` "Add tag" opens a 24px inline input (`aria-label` `tags.add_placeholder` "Add a tag"); md: an always-visible 32px input "Add a tag" plus an "Add" button (`tags.add`). Shared behaviour: trim, lower-case, skip duplicates, Enter adds, Esc cancels, blur adds (today); `updateDocument({ tags })`.
  - `TagSuggestionsPanel` `variant?: 'panel' | 'callout'` (default `panel`, unchanged). `callout` renders only with ≥1 pending suggestion: `rounded-[10px] border bg-muted/55 p-3 gap-2.5`, Sparkles 16; `explorer.pane.suggested` "Suggested tag: {{tag}}" for the highest-confidence pending row; `explorer.pane.suggested_basis` (12/16 muted, `mt-0.5 mb-2.5`); Accept (primary `h-7 px-2.5 rounded-md text-xs`, Check 14) → `reviewTagSuggestions(id, [{ suggestion_id, action: 'accept' }])`; Dismiss (ghost 28) → `'reject'`; with more pending a link button `explorer.pane.more_suggestions` "{{count}} more suggestions" toggles the full grouped panel below. The callout query does not poll (`refetchInterval: false`), `staleTime` 60s.
  - `VersionHistory(p: { documentId: string; legalHold?: boolean })`: rows `flex gap-2.5 border-b py-2.5`: 28px `rounded-lg bg-muted` tile with History 14; `explorer.versions.version` "Version {{n}}" 14/20 500 + `Badge size="sm"` `explorer.versions.current` on the highest `version_number` + the kept label badge, rename pencil and "Name this version" CTA; meta `formatDate(created_at) · formatFileSize(size_bytes) · created_by_name` 12/16 muted; older rows: ghost 28 `explorer.versions.restore` → `restoreVersion(documentId, v.id)` → `notify.success(t('explorer.versions.restored', { n }))` and invalidate `['versions', id]`, `['document', id]`, `['documents']`; full-width outline 32 `explorer.versions.upload` (Upload 16) → hidden file input → `uploadVersion(file, documentId)`; with `legalHold` the button answers `notify.info(t('explorer.block.legal_hold', { count: 1 }))` and opens no picker. Loading, error and `versions-retry` kept; the dead per-version Download/Revert buttons go (deviation 12).
  - `DescriptionField(p: { doc: Document; id: string; rows?: number; placeholder?: string; readOnly?: boolean })` (the signature the SP4 plan expects): `CharCountTextarea max={500}` labelled `explorer.pane.description`; local draft keyed on `doc.id`; saves on blur, or on Ctrl/⌘+Enter (a wrapper `onKeyDownCapture`, since `CharCountTextarea` has no key prop), only when the draft differs from the saved text and has ≤500 code points: `updateDocument({ id: doc.id, body: { description } })` then `notify.success(t('explorer.pane.description_saved'), { undo: { onUndo: () => <write the previous text back> } })`; over 500 → `notify.error(t('explorer.pane.description_too_long'))`, nothing saved; `readOnly` → a `dir="auto"` paragraph.

- [ ] **Step 1: Write the failing tests** —
  - `TagEditor`: sm adds "Contract " as `contract` via Enter (API `updateDocument('d1', { tags: ['a', 'contract'] })`), skips a duplicate, Esc cancels, "Remove a" removes; md shows the 32px input and an "Add" button; axe via `axeInModes` for both sizes.
  - `TagSuggestionsPanel`: callout with pending `[{ tag_name: 'party:acme', confidence: 0.95 }, { 0.8 }, { 0.7 }]` shows "Suggested tag: party:acme"; Accept posts `[{ suggestion_id: 's1', action: 'accept' }]`; Dismiss posts `'reject'`; "2 more suggestions" expands the grouped rows; no pending → renders nothing; the four panel cases unchanged.
  - `VersionHistory`: three versions → "Current" only on version 3; Restore on version 1 calls `restoreVersion('d1', 'v1')` and `notify.success` "Version 1 restored"; "Upload new version" + a file → `uploadVersion(file, 'd1')`; `legalHold` → `notify.info`, no file chooser; the six named-version cases pass.
  - `DescriptionField`: type "New", blur → the mocked API `updateDocument` called once with `('d1', { description: 'New' })`; blur without a change → none; 501 characters → `notify.error`, no call; Ctrl+Enter saves; the Undo callback writes the previous text; type, blur, then rerender with `doc` d2 → the only call targeted d1 and the field shows d2's text (Review Focus 3); `readOnly` renders text, no textbox.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/documents/__tests__/TagEditor.test.tsx src/components/intelligence/__tests__/TagSuggestionsPanel.test.tsx src/components/documents/__tests__/VersionHistory.test.tsx src/components/documents/__tests__/DescriptionField.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `tags.*` (top-level `common:tags`), `explorer.pane.suggested|suggested_basis|accept|dismiss|more_suggestions_*|description|description_placeholder|description_saved|description_too_long`, `explorer.versions.*` (en + ar).
- [ ] **Step 4: Run** the four files plus `src/components/documents/__tests__/DocumentActionsMenu.test.tsx` → PASS; the document route still compiles (its `VersionHistory`, `TagSuggestionsPanel` and `MetadataPanel` `TagEditor` calls are unchanged).
- [ ] **Step 5: Commit** — `git commit -m "feat(web): tag editor sizes, suggestion callout, version restore and upload, description field"`.

### Task 16: File pane: FilePane, FilePreview, FileDetailsTab, FileActivityTab

**Files:**
- Create: `src/components/explorer/pane/FilePane.tsx`, `FilePreview.tsx`, `FileDetailsTab.tsx`, `FileActivityTab.tsx`
- Modify: `src/routes/_authenticated/workspaces/$workspaceId/documents/$documentId.tsx` (`validateSearch` keeps `tab` when it is a non-empty string; nothing reads it until SP4)
- Test: `src/components/explorer/pane/__tests__/FilePane.test.tsx`, `src/components/explorer/pane/__tests__/FileActivityTab.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `InspectorPane`, `PropertyList`, `LifecycleBadge`, `Avatar` + `initialsOf`, `DescriptionField`, `TagEditor`, `TagSuggestionsPanel variant="callout"`, `VersionHistory`, `useActivityForDocument`, `humanizeEventSummary`, `fileKindOf`, `fileKindColor`, `extOf`, `isOnHold`, `Capable`.
- Produces: `FilePane(p: { doc: Document; tab: FileTab; onTabChange: (t: FileTab) => void })` with `export type FileTab = 'details' | 'activity' | 'versions'` (the tab lives in `ExplorerPane`, Task 17, so it survives selection changes); `FilePreview(p: { doc: Document })`; `FileDetailsTab(p: { doc: Document })`; `FileActivityTab(p: { documentId: string })`.

`FilePane`: `InspectorPane aria-label={t('explorer.details')} width={340}` with `header` = (padding 16, gap 16) `FilePreview`, name `h2` 16/22 600 `tracking-[-0.01em] [overflow-wrap:anywhere]` `dir="auto"`, meta 12/16 muted `${t('explorer.kind.<kind>')} · ${formatFileSize(size)}` (+ inside `Capable cap="files.pageInfo"` ` · {n} pages` / ` · {w} × {h}`), buttons row gap 8 h-8: Open (primary `flex-1`, Eye 16, router `Link` to `/workspaces/$workspaceId/documents/$documentId`), Download (outline icon → `actions.download([toFileItem(doc)])`), Share (outline icon → `actions.run('share', [toFileItem(doc)])`), Ask about this file (outline icon Sparkles, `Link` to the same route with `search={{ tab: 'analysis' }}`, named `explorer.pane.ask`), each icon button with a Tooltip; `tabs` = Details (`FileDetailsTab`), Activity (`FileActivityTab`), Versions (`VersionHistory documentId legalHold={isOnHold(toFileItem(doc))}`), `value={tab}`, `onValueChange`. This task also adds the `tab` passthrough to the document route (deviation 2) so the Link type-checks.

`FilePreview`: 176px `rounded-[10px] bg-muted grid place-items-center relative`, `aria-hidden`; `has_thumbnail && thumbnail_url` → `<img alt="" class="max-h-[150px] max-w-[168px] rounded-md shadow-sm object-contain">`; else image kind → a 168×124 frame tinted with `fileKindColor` holding Image 32; other kinds → a 116×150 page with grey lines; extension chip `absolute bottom-2.5 start-2.5 h-5 px-1.5 rounded bg-background border text-[11px] leading-[14px] font-semibold tracking-[.02em]` coloured by kind, `dir="ltr"`.

`FileDetailsTab` sections: `DescriptionField doc id="file-desc" rows={4} placeholder={t('explorer.pane.description_placeholder')}`; `TagSuggestionsPanel documentId variant="callout"`; `TagEditor size="sm"`; `PropertyList heading={t('explorer.pane.properties')}` rows `lifecycle` (`LifecycleBadge`), `uploaded_by` (`Avatar` 22 + `created_by_name`), `type` (kind label), `size`, `pages`/`dimensions` (inside `Capable cap="files.pageInfo"`), `location` (segments workspace › ancestors › open folder, each in `<bdi>`, joined by " › "), `version` (`v{version_count}`), `uploaded` (`formatDate(created_at)`), `modified`. Labels `explorer.prop.*`.

`FileActivityTab`: pages of `useActivityForDocument(documentId, cursor)`: state `cursors: string[]`; render one page component per `[undefined, ...cursors]`; rows `flex gap-2.5 border-b py-2.5`: `Avatar` 28 with `initialsOf(actorName)`, or "AI" when `/^(intelligence|ai)[._]/i.test(kind)` or `/intelligence/i.test(actorName)`; `<b>{actorName ?? t('explorer.pane.unknown_actor')}</b> {humanizeEventSummary(summary)}` 14/20; `formatRelativeTime(occurredAt)` 12/16 muted; the last page's `nextCursor` shows ghost "Show more" (`explorer.pane.show_more`) appending it; empty → `explorer.pane.no_activity`; error → nothing (today's behaviour).

- [ ] **Step 1: Write the failing tests** (`renderWithExplorer`; mock `useActivityForDocument`, `listTagSuggestions`, `getVersions`) —
  - `FilePane`: heading "contract.pdf"; meta "PDF document · 1 KB" from `total_size_bytes: '1024'`; "Open" is a link to `/workspaces/ws-1/documents/d1`; "Ask about this file" links to `…/documents/d1?tab=analysis`; Download calls `actions.download` with the file item; tabs Details/Activity/Versions, `onTabChange('versions')` on click; the preview's `img` has `alt=""` when `has_thumbnail`, and the chip reads "PDF"; no "Pages" row while BB-306 is off, present with `files.pageInfo` mocked on and `page_count: 12`; Location shows "Contracts › NDAs"; a held document passes `legalHold` (Upload new version answers with the block); retargets `BrowserDetailsPanel` "shows file details when a file is selected"; axe via `axeInModes`.
  - `FileActivityTab`: nodes `[{ actorName: 'Ada', summary: 'document.updated' }]` → "Ada" + the humanized summary; `kind: 'intelligence.tagged'` → avatar "AI"; `nextCursor: 'c2'` → "Show more" requests cursor `c2` and appends; empty → "No activity yet"; retargets "shows recent activity for a file from the document feed".
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/pane/__tests__/FilePane.test.tsx src/components/explorer/pane/__tests__/FileActivityTab.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.details`, `explorer.pane.open|download|share|ask|tab_*|properties|no_activity|show_more|unknown_actor`, `explorer.prop.*`, `explorer.kind.*` (en: pdf "PDF document", image "Image", text "Text document", word "Word document", sheet "Spreadsheet", slides "Presentation", video "Video", note "Note", wiki "Wiki page", other "File"; ar for each).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer file pane with preview, details, activity and versions"`.

### Task 17: ExplorerPane, FolderPane, MultiPane

**Files:**
- Create: `src/components/explorer/pane/ExplorerPane.tsx`, `FolderPane.tsx`, `MultiPane.tsx`
- Test: `src/components/explorer/pane/__tests__/FolderPane.test.tsx`, `src/components/explorer/pane/__tests__/MultiPane.test.tsx`, `src/components/explorer/pane/__tests__/ExplorerPane.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `InspectorPane`, `PropertyList`, `Switch`, `useSetFolderVisibility`, `getAuditLog`, `FilePane`, `fileKindColor`, `filesSize`, `Capable`.
- Produces: `ExplorerPane()` (wrapped in `<div ref={paneRef} className="contents">` so Alt+Enter can find the pane's first focusable element); `FolderPane(p: { folder: Folder | null; isCwd: boolean })` (`null` = workspace root); `MultiPane(p: { items: ExplorerItem[] })`.

`ExplorerPane`: holds `tab: FileTab` (reset to `'details'` when `data.cwdId` changes); while `data.isLoading` it shows a 176px skeleton block and three text lines (§5, no stale contents); none selected → `FolderPane folder={data.folder ?? null} isCwd`; one folder → `FolderPane folder isCwd={false}`; one file → `FilePane`; several → `MultiPane`.

`FolderPane` (padding 16, gap 16): 140px `bg-muted` preview with Folder 48 (`fill: color-mix(in oklab, currentColor 10%, transparent)`), `aria-hidden`; name h2 (workspace name for `null`); meta `explorer.status.items` (`itemCount`; for the root `data.totalCount`) + (inside `Capable cap="files.folderSize"`) ` · <size>`; "Open folder" primary h-8 (`browse.open_folder`) unless `isCwd` → `openItem`; `PropertyList` rows `location` (parent path in `<bdi>`s, or `explorer.prop.location_root` "Workspaces" for the root), `contains` `explorer.pane.contains` "{{files}} files, {{folders}} folders" from `num(document_count)` and `num(child_folder_count ?? children_count)` (descendant counts with BB-303), `size` (BB-303), `modified`; then for managers and a real folder the "Shared with workspace" `Switch` (`browse.shared_with_workspace`, `checked = visibility !== 'private'`, `setFolderVisibility`), then for owners/admins Recent activity (`browse.recent_activity`, today's `getAuditLog({ resource_type: 'folder', resource_id, page_size: '5' })`, `browse.no_recent_activity`); `isCwd` adds the dashed hint box (`explorer.pane.hint`, `rounded-[10px] border border-dashed p-3 text-xs text-muted-foreground`).

`MultiPane`: 140px `bg-muted` with two tilted 64×82 sheets and the count (20px 600), `aria-hidden`; h2 `explorer.multi.title` "{{count}} items selected"; meta files-only `explorer.multi.size_total` "{{size}} in total", with folders `explorer.multi.size_files` "{{size}} in {{count}} files"; the first 5 names (8px square in `fileKindColor`, name `dir="auto"` truncate), then `explorer.multi.more` "+{{count}} more"; column of h-8 buttons: primary `explorer.multi.download` "Download {{count}} files" → `actions.run('download', items)` (while BB-301 is off; the zip label is not rendered), outline `explorer.multi.move` → `run('move')`, outline `explorer.cmd.tag` → `run('tag')`, outline `explorer.cmd.export` → `run('export')`, ghost muted `explorer.multi.clear` → `selection.clear()`.

- [ ] **Step 1: Write the failing tests** —
  - `FolderPane`: folder with `document_count: '4'`, `child_folder_count: '2'` → "6 items" and Contains "4 files, 2 folders"; "Open folder" calls `openItem`, absent when `isCwd` (which shows the hint); root (`null`) → Location "Workspaces"; switch `role="switch"` named "Shared with workspace" only for managers, toggling calls `setFolderVisibility('f1', 'private')`; audit activity for an owner via `getAuditLog`, nothing (and no request) for a member; no size while BB-303 is off; retargets the `BrowserDetailsPanel` cases "renders nothing when there is no selection" (now: the open folder), "shows folder activity from the audit log for an owner", "hides folder activity entirely for a non-admin member"; axe via `axeInModes`.
  - `MultiPane`: two files `"1024"` + `"2048"` → "2 items selected" and "3 KB in total" (Review Focus 1); a 1 KB file and a folder → "1 KB in 1 file" (`size_files_one`); 7 items → five names and "+2 more"; "Download 2 files" calls `actions.run('download', items)`; no "Download as .zip"; "Clear selection" → `selection.clear`.
  - `ExplorerPane`: mode switching for none / one folder / one file / several; the Activity tab stays selected when another file is selected and returns to Details when `cwdId` changes.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/pane/__tests__/` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.multi.*`, `explorer.pane.hint|contains`, `explorer.prop.location_root|contains` (en + ar).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer pane modes for folders and multi-selection"`.

### Task 18: Keyboard model: useExplorerKeyboard

**Files:**
- Create: `src/hooks/explorer/useExplorerKeyboard.ts`
- Test: `src/hooks/explorer/__tests__/resolveExplorerKey.test.ts`, `src/hooks/explorer/__tests__/useExplorerKeyboard.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `useDirection()`.
- Produces:

```ts
export type KeyInput = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }
export type KeyContext = { view: 'list' | 'grid'; columns: number; dir: 'ltr' | 'rtl'; count: number; activeIndex: number; activeKind: 'file' | 'folder' | null }
export type KeyCommand =
  | { type: 'move'; to: number; mode: 'select' | 'extend' | 'focus' }
  | { type: 'quickLook' | 'toggle' | 'open' | 'pane' | 'up' | 'selectAll' | 'delete' | 'rename' | 'clear' | 'contextMenu' | 'noop' }
export function resolveExplorerKey(e: KeyInput, c: KeyContext): KeyCommand | null
export function useExplorerKeyboard(opts: { columns: number }): { onKeyDown: (e: React.KeyboardEvent) => void }
```

`resolveExplorerKey` (§8): `mod = ctrlKey || metaKey`; movement returns `null` when `count === 0`; targets clamp to `[0, count - 1]` and `activeIndex -1` moves to 0; `mode` = Shift → `'extend'`, else mod → `'focus'`, else `'select'`. Alt+↑ → `up` (before arrows). ↑/↓ step 1 (list) or `columns` (grid). ←/→ only in grid: "next" is → in LTR and ← in RTL. Home/End → 0 / `count - 1`. PageUp/PageDown → ±10 (list) or ±`3 * columns` (grid). Space: mod → `toggle`; file → `quickLook`; folder → `noop`. Enter: Alt → `pane`, else `open` (needs `activeIndex ≥ 0`). Backspace without modifiers → `up`. mod+`a` → `selectAll`. Delete → `delete`; F2 → `rename`; Escape → `clear`; Shift+F10 or `ContextMenu` → `contextMenu`. Anything else → `null`.

`onKeyDown` guards first and does nothing when: `e.defaultPrevented`; `!e.currentTarget.contains(e.target as Node)` (portal-bubbled); the target is an `input`, `textarea`, `select` or `[contenteditable]`; the target is inside `[role="menu"], [role="dialog"], [role="alertdialog"]`. Then it resolves with `view` from `view.mode`, `columns` from opts, `dir` from `useDirection()`, and the active index from `selection.activeKey`, runs the command and `preventDefault()`s: `move` → `selectOnly` / `extendTo` / `setActive` on `items[to].key`, then `focusItem(key)`; `quickLook` → `quickLook(doc.id)`; `toggle` → `selection.toggle(activeKey)`; `open` → `openItem(item, { focusFirst: true })`; `pane` → `view.setPaneOpen(true)` then, on the next frame, focus the first `button, a[href], textarea, [tabindex="0"]` inside `paneRef.current`; `up` → `history.up()` when `canUp`; `selectAll`; `delete` → `actions.run('delete')`; `rename` → `actions.run('rename')`; `clear` → `selection.clear()`; `contextMenu` → dispatch `new MouseEvent('contextmenu', { bubbles: true, clientX: rect.left + 24, clientY: rect.top + rect.height / 2 })` on the active element (`clientX` from `rect.right - 24` under RTL).

- [ ] **Step 1: Write the failing tests** — `resolveExplorerKey.test.ts`, with `L = { view: 'list', columns: 1, dir: 'ltr', count: 30, activeIndex: 5, activeKind: 'file' }` and `G = { ...L, view: 'grid', columns: 4 }`:

```ts
expect(resolveExplorerKey(k('ArrowDown'), L)).toEqual({ type: 'move', to: 6, mode: 'select' })
expect(resolveExplorerKey(k('ArrowDown', { shiftKey: true }), L)).toEqual({ type: 'move', to: 6, mode: 'extend' })
expect(resolveExplorerKey(k('ArrowUp', { ctrlKey: true }), L)).toEqual({ type: 'move', to: 4, mode: 'focus' })
expect(resolveExplorerKey(k('ArrowUp', { metaKey: true }), L)).toEqual({ type: 'move', to: 4, mode: 'focus' })
expect(resolveExplorerKey(k('ArrowRight'), L)).toBeNull()
expect(resolveExplorerKey(k('ArrowDown'), G)).toEqual({ type: 'move', to: 9, mode: 'select' })
expect(resolveExplorerKey(k('ArrowRight'), G)).toEqual({ type: 'move', to: 6, mode: 'select' })
expect(resolveExplorerKey(k('ArrowRight'), { ...G, dir: 'rtl' })).toEqual({ type: 'move', to: 4, mode: 'select' })
expect(resolveExplorerKey(k('ArrowLeft'), { ...G, dir: 'rtl' })).toEqual({ type: 'move', to: 6, mode: 'select' })
expect(resolveExplorerKey(k('PageDown'), L)).toEqual({ type: 'move', to: 15, mode: 'select' })
expect(resolveExplorerKey(k('PageDown'), G)).toEqual({ type: 'move', to: 17, mode: 'select' })
expect(resolveExplorerKey(k('End', { shiftKey: true }), L)).toEqual({ type: 'move', to: 29, mode: 'extend' })
expect(resolveExplorerKey(k('Home'), L)).toEqual({ type: 'move', to: 0, mode: 'select' })
expect(resolveExplorerKey(k('ArrowDown'), { ...L, activeIndex: 29 })).toEqual({ type: 'move', to: 29, mode: 'select' })
expect(resolveExplorerKey(k('ArrowDown'), { ...L, activeIndex: -1 })).toEqual({ type: 'move', to: 0, mode: 'select' })
expect(resolveExplorerKey(k('ArrowDown'), { ...L, count: 0, activeIndex: -1 })).toBeNull()
expect(resolveExplorerKey(k(' '), L)).toEqual({ type: 'quickLook' })
expect(resolveExplorerKey(k(' '), { ...L, activeKind: 'folder' })).toEqual({ type: 'noop' })
expect(resolveExplorerKey(k(' ', { ctrlKey: true }), L)).toEqual({ type: 'toggle' })
expect(resolveExplorerKey(k('Enter'), L)).toEqual({ type: 'open' })
expect(resolveExplorerKey(k('Enter', { altKey: true }), L)).toEqual({ type: 'pane' })
expect(resolveExplorerKey(k('ArrowUp', { altKey: true }), L)).toEqual({ type: 'up' })
expect(resolveExplorerKey(k('Backspace'), L)).toEqual({ type: 'up' })
expect(resolveExplorerKey(k('a', { metaKey: true }), L)).toEqual({ type: 'selectAll' })
expect(resolveExplorerKey(k('Delete'), L)).toEqual({ type: 'delete' })
expect(resolveExplorerKey(k('F2'), L)).toEqual({ type: 'rename' })
expect(resolveExplorerKey(k('Escape'), L)).toEqual({ type: 'clear' })
expect(resolveExplorerKey(k('F10', { shiftKey: true }), L)).toEqual({ type: 'contextMenu' })
expect(resolveExplorerKey(k('ContextMenu'), L)).toEqual({ type: 'contextMenu' })
```

`useExplorerKeyboard.test.tsx` (a fixture list of focusable `[data-explorer-key]` rows under `renderWithExplorer`, `onKeyDown` on the wrapper): ↓ on row 1 → `selectOnly('doc:d2')` and focus on row 2; Shift+↓ → `extendTo`; Ctrl+↓ → `setActive` only; Space on a file → `quickLook('d1')`; Space on a folder → nothing called, default prevented; Enter on a folder → `openItem(folder, { focusFirst: true })`; Alt+Enter → `setPaneOpen(true)`; Backspace → `history.up`; Delete → `actions.run('delete')`; F2 → `actions.run('rename')`; Shift+F10 → a `contextmenu` event reaches the active row. **Guards (Review Focus 2):** a `createPortal` input rendered inside a row receives Space, Delete, Backspace, Ctrl+A and F2 → no explorer function is called; the same keys in a plain `<input>` inside the list and inside an element with `role="menu"` → nothing.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/hooks/explorer/__tests__/resolveExplorerKey.test.ts src/hooks/explorer/__tests__/useExplorerKeyboard.test.tsx` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer keyboard model for Details and Tiles"`.

### Task 19: The explorer card: Explorer and ListStates

**Files:**
- Create: `src/components/explorer/Explorer.tsx`, `src/components/explorer/ListStates.tsx`
- Test: `src/components/explorer/__tests__/Explorer.test.tsx`, `src/components/explorer/__tests__/ListStates.test.tsx`

**Interfaces:**
- Consumes: everything from Tasks 8–18; `DndContext`, `DragOverlay`, `pointerWithin`; `EmptyState`, `ErrorState`, `useDesktopDrop`, `DropOverlay`, `EXPLORER_SEARCH_ID`.
- Produces: `Explorer()`; `EmptyFolder(p: { folderName: string; canUpload: boolean; onUpload(): void })`, `NoMatch(p: { query: string; folderName: string; onClear(): void })`, `FolderUnavailable(p: { kind: 'forbidden' | 'not-found'; onRoot(): void })`.

`Explorer`: `<DndContext sensors={dnd.sensors} collisionDetection={pointerWithin} onDragStart onDragEnd onDragCancel>` around `<section aria-label={t('explorer.region')}>` with `relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border bg-card shadow-sm max-[900px]:flex-none` and the desktop-drop handlers (`useDesktopDrop(files => uploadFiles(files), !!data.cwdId)`): `AddressBar`, `CommandBar`, body `flex min-h-0 flex-1 max-[900px]:flex-col` = `FolderTree className="hidden min-[1281px]:flex"` · list region `<div ref={listRef} className="flex min-h-0 min-w-0 flex-1 flex-col max-[900px]:min-h-[420px]" onKeyDown={keyboard.onKeyDown} onClick={clearOnBackground}>` · `{view.paneOpen && <ExplorerPane />}`; then `StatusBar`, `{dragOver && <DropOverlay folderName={data.cwdName} />}`, and `<DragOverlay>{dnd.activeDrag && <DragOverlayContent … />}</DragOverlay>`. The list region shows, in order: `FolderUnavailable` when `data.folderFailure`; `ErrorState` with Retry (`data.refetch`) when `data.error`; `NoMatch` when not loading, `search.q` is set and `items` is empty; `EmptyFolder` when not loading and `items` is empty; else `FileDetailsList` (`view.mode === 'list'`) or `FileTiles`. `clearOnBackground`: `selection.clear()` when the click target is not inside `[data-explorer-key], button, a, input, [role="menu"]`. Keyboard: `useExplorerKeyboard({ columns: view.mode === 'grid' ? view.columns : 1 })`.

`ListStates`: `EmptyFolder` = `EmptyState variant="plain" size="md"` FolderOpen, `explorer.empty.title`, `explorer.empty.text` (`folder: isolate(name)`), primary Upload (`explorer.cmd.upload`) when `canUpload`; `NoMatch` = plain md, `explorer.nomatch.title` (`query: isolate(q)`), `explorer.nomatch.text`, outline `actions.clear_search` → `onClear()` then focus `#explorer-search`; `FolderUnavailable` = Lock (403) or FolderX (404), `explorer.folder_forbidden` / `explorer.folder_missing`, outline `explorer.go_root` → `history.go(null)`.

- [ ] **Step 1: Write the failing tests** —
  - `Explorer.test.tsx` with `renderExplorerPage` and mocked APIs (workspace "Contracts", root folder "Root" `document_count: '2'` + folder "NDAs" `document_count: '1'`, two root files): folder row first, then files; double-click "NDAs" → URL `?folder=nda` and the list loads NDAs' file; Back enabled, clicking it returns to the root (`router.history.back` path); `?folder=gone` with `getFolder` 404 → "This folder no longer exists" + "Go to workspace root", Up enabled, Back disabled (Review Focus 5); 403 → "You can't open this folder"; empty folder → "This folder is empty" with an Upload button; `?q=zzz` with no results → "No files match “zzz”", "Clear search" empties the field and focuses `#explorer-search`; Ctrl+click two rows then a click on the empty list area clears the selection; `dragenter` with `types: ['Files']` shows "Drop to upload", a drop calls `uploadFiles` with the dropped files (useUpload mocked); the pane toggle removes `complementary` "Details"; Tiles mode renders the listbox; the status bar reads "3 items"; axe via `axeInModes` on the populated page.
  - `ListStates.test.tsx`: each state's texts and button callbacks; axe.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/explorer/__tests__/Explorer.test.tsx src/components/explorer/__tests__/ListStates.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.empty.*`, `explorer.nomatch.*`, `explorer.folder_forbidden|folder_missing|go_root` (en + ar).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): explorer card with list states, desktop drop and key handling"`.

### Task 20: WorkspaceHeader

**Files:**
- Create: `src/components/explorer/WorkspaceHeader.tsx`
- Test: `src/components/explorer/__tests__/WorkspaceHeader.test.tsx`

**Interfaces:**
- Consumes: `useExplorer()`, `PageHeader` (rich), `WorkspaceAccessBadge`, `AvatarStack`, `KebabMenu`, `WorkspaceSettingsDialog` (`focusSection`), `listWorkspaceMembers`, `fileKindIcon('workspace')`, `Skeleton`.
- Produces: `WorkspaceHeader()`.

`PageHeader` with `leading` = the workspace glyph (20px), `title` = workspace name, `titleAddon` = `WorkspaceAccessBadge sharedWithCount memberCount`, `description` = workspace description, `aside` = `AvatarStack` (`size={30}`, `max={3}`, people from `listWorkspaceMembers` (`['workspace-members', ws]`: id, `display_name ?? email`), label `explorer.header.members` with `count: num(member_count)`; `onClick` only for managers → settings with `focusSection="members"`; nothing on error), actions: outline Link "Ask this workspace" (Sparkles 16) to `/ask` with `search={{ workspace: workspaceId }}`; managers: outline "Share" (Share2) → settings with `focusSection="members"`; primary "Upload" (Upload 16, `data-testid="open-upload"`) → `openPicker()`, disabled with `aria-describedby="new-note-hint"` without a root folder; `KebabMenu triggerVariant="outline" size="md" label={t('explorer.header.more', { name: isolate(name) })}` items: managers `{ id: 'open-ws-settings', label: t('explorer.header.settings'), icon: Settings }` → settings (no `focusSection`); `{ id: 'open-ws-trash', label: t('explorer.header.trash'), icon: Trash2, onSelect: () => navigate({ to: '/trash', search: { workspace: workspaceId } }) }`. Owns the `WorkspaceSettingsDialog` state. Loading: skeletons 44px tile, 200×28 title, 320×20 lead.

- [ ] **Step 1: Write the failing tests** — h1 "Contracts" (not `sr-only`); badge text from `shared_with_count: 2` ("Shared · 2"); an owner sees a button named "3 members" (from `member_count: '3'`) that opens the settings dialog, a member sees `role="img"` with that name; Share present for an owner and absent for a member; "Ask this workspace" `href` ends `/ask?workspace=ws-1`; `open-upload` calls `openPicker`; the More menu ("More actions for Contracts") has `kebab-item-open-ws-settings` "Workspace settings" for owners only and "Open workspace trash", which navigates to `/trash?workspace=ws-1`; Share opens `WorkspaceSettingsDialog` with `focusSection="members"` (mock the dialog to record props); axe via `axeInModes`.
- [ ] **Step 2: Run to verify it fails** — `npx vitest run src/components/explorer/__tests__/WorkspaceHeader.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; strings `explorer.header.*` (members plural en + ar six forms).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): rich workspace header for the explorer"`.

### Task 21: Route switch, `/ask?workspace=`, deletions, dead keys

**Files:**
- Modify: `src/routes/_authenticated/workspaces/$workspaceId/index.tsx` (rewrite, ≤200 lines), `src/routes/_authenticated/ask.tsx`, `src/components/explorer/dnd.tsx` (drop `DraggableTile`, `LegacyDroppableFolder`), both `common.json`
- Delete: `src/components/folders/{BrowserTreeSidebar,BrowserTiles,BrowserDetailsPanel,FolderBreadcrumbs,FolderGrid}.tsx`, `src/components/folders/__tests__/BrowserDetailsPanel.test.tsx`, `src/components/documents/BulkActionBar.tsx` (and any SP1 test of it)
- Test: `src/routes/_authenticated/workspaces/__tests__/workspaceNotFound.test.tsx` (unchanged, must pass), `src/routes/_authenticated/workspaces/__tests__/explorerRoute.test.tsx` (create), `src/routes/__tests__/-ask.query-param.test.tsx` (extend)

**Interfaces:**
- Consumes: `ExplorerProvider`, `useExplorer`, `WorkspaceHeader`, `Explorer`, `PageLayout fill`, `DocumentViewerModal`, `parseExplorerSearch`, `lib/workspaceFailure.ts`.
- Produces: `Route = createFileRoute('/_authenticated/workspaces/$workspaceId/')({ staticData: <SP1's, kept>, validateSearch: parseExplorerSearch, component: WorkspaceExplorerPage })`; exports `WorkspaceUnavailable` (kept ids `workspace-forbidden` / `workspace-not-found`, now `EmptyState size="lg"` dashed) and `workspaceFailureKind` (re-export). Page: `<ExplorerProvider workspaceId search>` → body: `data.workspaceFailure` → `<WorkspaceUnavailable kind>`; else `<PageLayout fill header={<WorkspaceHeader />}><Explorer /></PageLayout>` (`min-h-[640px]` from 901px) and `<DocumentViewerModal open={!!search.doc} onOpenChange={(o) => { if (!o) closeQuickLook() }} documentId={search.doc ?? null} workspaceId />`.
- Produces (`ask.tsx`): `validateSearch` returns `{ q?: string; workspace?: string }` (`workspace` = non-empty string). `AskPage` preselects the scope once per distinct `workspace` value when `workspaces.data` contains it (unknown ids are dropped silently), never sends anything, and the existing clean-up effect clears both params (`search: {}`, replace) once either was used.

- [ ] **Step 1: Write the failing tests** — `explorerRoute.test.tsx`: `Route.options.validateSearch({ sort: 'x', folder: 'f1' })` equals `{ folder: 'f1' }`; rendering the page with a mocked 403 workspace shows `workspace-forbidden` and no `open-upload`; a valid workspace renders the h1, the `region` "File explorer" and, at `?doc=d1`, the Quick look dialog. `-ask.query-param.test.tsx`: `/ask?workspace=ws-1` with `ws-1` in the list → the scope select shows its name, no question is sent, the URL loses `workspace`; `/ask?workspace=nope` → "All workspaces"; every existing case still passes.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/routes/_authenticated/workspaces/__tests__/ src/routes/__tests__/-ask.query-param.test.tsx` → FAIL.
- [ ] **Step 3: Rewrite the route and extend `ask.tsx`** per the Interfaces block; then delete the files listed above; `grep -rn "BrowserTreeSidebar\|BrowserTiles\|BrowserDetailsPanel\|FolderBreadcrumbs\|FolderGrid\|BulkActionBar\|folders/dnd\|DraggableTile\|LegacyDroppableFolder" src` → no hits.
- [ ] **Step 4: Remove the dead `browse.*` keys** from both catalogues, keeping exactly `new_note`, `loading_folders`, `shared_with_workspace`, `recent_activity`, `no_recent_activity`, `open_folder`, `back_to_workspaces`, `delete_desc`, `delete_confirm`, `folder_created`, `private`, `private_title` (all plural forms of removed keys go too); `grep -rnoh "browse\.[a-z_]*" src | sort -u` lists only kept keys.
- [ ] **Step 5: Run** — `wc -l "src/routes/_authenticated/workspaces/\$workspaceId/index.tsx"` ≤ 200; `npx tsc --noEmit && npm run lint && npx vitest run` → all green (record counts; removed tests belong to deleted components, their cases were retargeted in Tasks 11, 16, 17).
- [ ] **Step 6: Commit** — `git commit -m "feat(web): workspace route renders the explorer; old browser components and BulkActionBar removed"`.

### Task 22: E2E: retarget 70, 71, 72; new journey 60

**Files:**
- Modify: `e2e/70-a11y.spec.ts`, `e2e/71-keyboard.spec.ts`, `e2e/72-rtl-geometry.spec.ts`
- Create: `e2e/60-workspace-explorer.spec.ts`

**Interfaces:**
- Consumes: the accessible names and ids of Tasks 10–21: region "File explorer", grid/listbox "Files", `complementary` "Details", buttons "Back", "Forward", "Up one folder", "Move", "Tiles", "Details", "Show folders", searchbox "Search …", `open-upload`, `new-note`, `kebab-item-open-ws-settings`.

Recipe (step-1 hand-back §2): Chromium libraries extracted locally and exported through `LD_LIBRARY_PATH`; `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`; run with `VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test <files>` (preview on 4173); Arabic through the `dms_locale` cookie; dark through the spec's `forceDark`.

- [ ] **Step 1: Run the three journeys on the new page** — `npx playwright test e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts` → record failures.
- [ ] **Step 2: Retarget 70** — extend `mockBrowse` to folders `Root` (the designated root folder, `document_count: '2'`), `NDAs` and `Drafts` (`document_count: '0'`), two files in `Root` and the members, folder and tag-suggestion mocks the pane calls; keep the tests "workspace browse (docs + folders grid)" and "dark: workspace browse" (now scanning Details with the pane open) and add `test.describe('workspace explorer matrix')` looping `[1440, 1180, 390]` × `light | dark | rtl`, each scanning four states: Details with the file pane, Tiles (click "Tiles"), a multi-selection (Ctrl+click two rows), the folder pane (click the "Drafts" row).
- [ ] **Step 3: Retarget 71** — "document move works without drag-and-drop (keyboard alternative)": focus the "Master Services Agreement" row, Ctrl+Space, command bar "Move" → dialog visible → Escape. Add "explorer keys: ↓, Enter into a folder, Backspace back up": focus the first row, ↓, Enter on "Drafts" (URL gets `folder=`), Backspace (URL loses it).
- [ ] **Step 4: Retarget 72** — `/workspaces/${WS}` stays in `ROUTES`; add to "RTL regressions pinned by name" at 1440: in Arabic, the tree `nav`'s right edge is within 2px of the explorer region's right edge, the Details pane's left edge within 2px of the region's left edge, and the Back button's svg has a transform with `-1` x-scale (`getComputedStyle(svg).transform` starts with `matrix(-1`).
- [ ] **Step 5: Write journey 60** (`test.describe('Journey 60 — workspace explorer')`, the same mocks): tree and double-click navigation; Back / Forward / Up; clicking the Name header sends `sort_by=title&sort_order=SORT_ORDER_DESC` after the default asc (assert on the intercepted request URL), and the default request has `sort_by=title&sort_order=SORT_ORDER_ASC`; typing in the search sends `query=`; Ctrl+click two rows → status "2 selected"; Upload through the file chooser hits `/storage/uploads/initiate`; "New note" navigates to `/documents/<id>?doctype=note`; More → "Add tags…" opens the bulk tag dialog; a mouse drag of a row onto the "Drafts" row calls `/documents/<id>/move` and the toast's Undo calls it again with the original folder; Tiles and Size sort survive a reload; Space on a row opens Quick look (`?doc=`) and Escape closes it with focus back on the row; at 1180×900 the tree is hidden and "Show folders" opens it in a dialog.
- [ ] **Step 6: Run** — `npx playwright test e2e/60-workspace-explorer.spec.ts e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts` → all pass, no new skips.
- [ ] **Step 7: Commit** — `git commit -m "test(web): journey 60 and the a11y, keyboard and RTL journeys on the explorer"`.

### Task 23: Screenshots, hand-back, backlog rows, full verification

**Files:**
- Create: `docs/superpowers/plans/assets/2026-10-27-redesign-sp3/*.png`, `docs/superpowers/plans/2026-10-27-redesign-sp3-workspace-explorer-handback.md`
- Modify: `e2e/60-workspace-explorer.spec.ts` (a `SCREENSHOTS=1`-gated capture test), `docs/superpowers/specs/redesign-backend-backlog.md` (rows BB-301…306 only)

- [ ] **Step 1: Capture** — `SCREENSHOTS=1 VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/60-workspace-explorer.spec.ts -g screenshots`: 1440×900, 1180×900, 390×844 × light, dark, RTL × states Details, Tiles, file pane, folder pane, multi pane, empty, no match, drop overlay (a `dragenter` with a `DataTransfer` holding a file) → `<state>-<width>-<mode>.png`. Open a sample of each width and compare with the artboard: Details 754px at 1440 with all columns, tree hidden and 726px at 1180, Name and Size only at 390 with the pane below and the search on its own row.
- [ ] **Step 2: Backlog rows** — in BB-301…306 append to the last column the exact hidden place and state, e.g. BB-301: "SP3: hidden — `MultiPane` shows 'Download {n} files' (sequential), Download with folders answers 'Select files to download'; no client code for the zip API yet". BB-302…306 likewise (status-bar size; folder pane size/descendant counts; Type header plain; row/tile Sparkles marker; Pages/Dimensions rows), each noting that the optional type field and the `Capable` branch already exist (deviation 14). No new id (the folder-to-root gap goes to the hand-back).
- [ ] **Step 3: Hand-back** — `…-handback.md`: what shipped and where (file map); verification table (tsc, lint, vitest counts before/after with removed tests named, build, Playwright journeys 60/70/71/72 + `i18n-rtl-shell`, axe results); the screenshot table; rulings and deviations (this plan's list plus any made during the run); defaults the user may override (Name ↑ remembered, Enter/double-click open the viewer and Space is Quick look, tree hidden ≤1280px with "Show folders", search kept on phones, `?tab=analysis`); leftovers: the folder-to-root backend gap (candidate backlog row for the user), `DocumentActionsMenu`/`FolderActionsMenu` item labels and `WorkspaceUnavailable` copy still English literals, `MoveDocumentDialog` single-item toasts still literals, SP4's `useDocumentActions` extraction point, BB-301 zip client.
- [ ] **Step 4: Full verification** — `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`, then `VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/60-workspace-explorer.spec.ts e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts e2e/i18n-rtl-shell.spec.ts` → all green; record the numbers in the hand-back.
- [ ] **Step 5: Commit** — `git commit -m "docs: SP3 explorer screenshots, hand-back and backlog rows"`.

---

## Spec coverage map

§3.1 header → Task 20 · §3.2 address bar → 10, 14; command bar → 11; tree → 14; Details → 12; Tiles → 13; status bar → 10 · §3.3 widths → 10, 11, 14, 19, 22 · §4.2 files → File Structure; menu variants → 6; `MoveDocumentDialog`, `RenameFolderDialog`, `uploadVersion` → 5; `TagEditor`, `TagSuggestionsPanel`, `VersionHistory` → 15; `uiStore` → 1; `/ask?workspace=` → 21; `?tab=analysis` → 16; `BulkActionBar` removal → 21 · §4.3 → 7, 11 · §4.4 → 15, 16, 17 · §5 → 2, 12, 13, 19, 21 · §6 → 2, 4, 12, 13 · §7 → 1, 3, 4, 9 · §8 → 4, 14, 18, 19 · §9 → 7, 8, 12, 13, 14, 19 · §10 kept features → 7 (bulk tag, export, sequential download, new note), 6/12 (context menus, Copy, Protect & share, Add to task, Manage access), 17 (folder visibility, folder activity), 15 (named versions, grouped suggestions, tag remove), 20 (settings, trash link), 12/13 (Load more), 10 (storage figure), 21 (`WorkspaceUnavailable`) · §11 → 2, 7, 15–17, 20 · §12 → Global Constraints, 10, 14, 18, 22 · §13 → each task's strings, 21 (dead keys) · §14 → every task's tests, 22 · §15 order → Tasks 1–23 · §19 → 1, 23.
