# Redesign SP3: workspace files explorer

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 3 of 7 (after SP1 foundation and shell, SP2 list pages)

Binding inputs: `2026-10-27-redesign-sp1-foundation-shell-design.md` (component names and props §6, label map §5, shell §8, conventions §9); artboard `WorkspaceFiles.dc.html` (canvas `canvas-1793083648-e6f9`); `redesign-inventory.md` §2. Paths are under `web/src/` unless they start with `web/`, `docs/` or `services/`.

## 1. Goal

Rebuild `/workspaces/$workspaceId` as the canvas's Explorer on today's backend: a rich workspace header, then one explorer card holding an address bar (Back, Forward, Up, folder path, folder search), a command bar, folder tree | file list (Details or Tiles) | details pane, and a status bar. Every feature the page has today stays reachable (§10); controls without backend are hidden through `can()` (SP1 §9.4) and recorded in §19.

Success: the page matches the artboard at 1440, 1180 and 390 px in light, dark and RTL; the keyboard model (§8) and drag-drop (§9) pass unit and E2E tests; axe is clean in all three themes; `tsc`, lint (with `lint:rtl`), vitest, build, Playwright and catalogue parity stay green; no E2E journey is deleted.

## 2. Scope

**In:** the route `routes/_authenticated/workspaces/$workspaceId/index.tsx` (814 lines today, at most 200 after); new `components/explorer/*` and `hooks/explorer/*`; restyles of `TagEditor`, `TagSuggestionsPanel` and `VersionHistory` (SP1 §7 gives them to SP3; SP4 reuses them); small extensions of `MoveDocumentDialog`, `DocumentActionsMenu`, `FolderActionsMenu`, `useUpload` and `uiStore`; the search param `/ask?workspace=` and links to the viewer's existing `?tab=analysis`; deleting `documents/BulkActionBar.tsx` once its actions live in the explorer; en + ar strings; tests; six backlog rows and their capability keys.

**Out:** backend changes (§19); the document viewer (SP4); the content of `WorkspaceSettingsDialog` and `workspaces/$workspaceId/settings.tsx`; the Workspaces list (SP2); type-ahead find (not drawn).

## 3. Layout

### 3.1 Page frame and header
`PageLayout fill` → `WorkspaceHeader` → explorer card (gap 16, canvas `sd-emain`). The route keeps SP1's `staticData: { rail: 'collapsed', homeCrumb: 'icon' }`. From 901px the page is height-locked: the card is `min-h-0 flex-1` (page min-height 640) and only tree, list and pane scroll. At ≤900px the page scrolls, the card is `flex-none`, the body stacks and the list gets `min-h-[420px]`.

Header = `PageHeader` rich variant: `leading` 44px tile, radius 10, `bg-muted`, the `workspace` glyph of `FileTypeTile` at 20px; title = workspace name (h1 20/28 600, `dir="auto"`; replaces today's `sr-only` h1); `titleAddon` = `WorkspaceAccessBadge` ("Shared · 2" / "Private"); lead = workspace description; `aside` = `AvatarStack` (size 30, max 3, label "{count} members", a button opening Share for managers, `role="img"` otherwise); actions: "Ask this workspace" (outline link, Sparkles 16), "Share" (outline, Share2; managers only), "Upload" (primary, Upload; `data-testid="open-upload"`), then `KebabMenu` (outline, md, "More actions for {name}").

### 3.2 Explorer card (`<section aria-label="File explorer">`: radius 14, 1px border, `bg-card`, `shadow-sm`, overflow hidden)

| Band | Height | Content and metrics |
|---|---|---|
| Address bar | 52 | `px-3 gap-2 border-b`. At ≤1280px only, a "Show folders" ghost 32×32 icon button (FolderTree 16, Tooltip) comes first and opens the tree in a `Sheet side="start"` (SP1 6.26, width 300; picking a folder navigates and closes it; focus returns to the button). Nav group (gap 2): Back, Forward, Up = ghost 32×32 icon buttons, radius 8, 16px icons (`DirectionalIcon` ArrowLeft / ArrowRight; ArrowUp not mirrored), named + Tooltip. Path field: `flex-1`, 36px (canvas 34, aligned to SearchInput), radius 8, 1px `--input`, `bg-outline-bg`, `shadow-xs`, `ps-2.5 pe-1`, gap 2, Folder 16 muted `me-1`; crumbs are ghost buttons 26px, px 6, radius 6, 14px muted; separators ChevronRight 14 muted (mirrored); the last crumb is a span 14px 500, truncated, `aria-current="location"`. Paths over 4 segments keep root + last two and fold the rest into a `KebabMenu` (sm, "Show hidden folders in the path"). Search: `SearchInput` `w-[260px] flex-none`, `debounceMs={300}`, label and placeholder "Search {folder}". |
| Command bar | 44 | `px-2 gap-0.5 border-b overflow-x-auto`. Ghost sm buttons 32px, px 10, gap 6, radius 8, 14px 500, 16px icons: New folder (FolderPlus), Upload (Upload), New note (StickyNote, kept) · separator 1×20 `mx-1.5` · Download, Share (Share2), Rename (TextCursorInput), Move (FolderInput), Delete (Trash2, `text-destructive`, hover `bg-destructive/10`), More (§4.3) · `flex-1` · `ViewModeToggle` sm (Details, Tiles) · pane toggle ghost 32×32 `ms-1` (PanelRight, `rtl:-scale-x-100`), `aria-pressed`, pressed `bg-accent`. |
| Body | rest | tree 232 · list `flex-1 min-w-0` (`@container/list`) · pane 340 |
| Status bar | 32 | `px-3 gap-2 border-t bg-table-head`, 12/16 muted, nowrap, overflow hidden: "{n} items" (n = folder `document_count` + child folders; with nothing selected and every page loaded, " · {size}" of its files, the kept storage figure) · "{k} selected · {size}" (foreground) · `flex-1` · "Sorted by …" · "Workspace: {n} files" (+ ", {size}" with BB-302) |

**Tree** (`<nav aria-label="Folders">`): width 232, `border-e`, `py-2.5 px-2`, sections gap 16, `overflow-y-auto`. Section label 28px, px 8, 12px 500 muted. Root item 32px, radius 8, `ps-1 pe-2`, gap 6: chevron 16 + Folder 16 + workspace name. Folder items 32px, `ps-7` plus 16px per depth, `pe-2`, gap 8: Folder 16, name (truncate, `dir="auto"`), count 12px 400 muted tabular at the end. Current item `bg-accent` 500, `aria-current="location"`. "Other workspaces": links 32px, px 8, gap 8, 14px muted, workspace glyph 16. Default: the inline tree follows the canvas breakpoint and is hidden at ≤1280px; there the address bar's "Show folders" button opens the same tree in a Sheet. The user may override at review.

**Details view**: SP1 `DataTable`, `density="compact"` (rows 42, header 36), `frame="none"`, `maxHeight="100%"`, selection on, `manualSorting`. Columns (canvas grid `36px minmax(160px,1fr) 108px 112px 64px 80px`, gap 12):

| id | Header | Width | Cell | Sort key → API | Hidden when list is |
|---|---|---|---|---|---|
| select | "Select all" | 44 (SP1) | `Checkbox` "Select {name}" | – | – |
| name | Name | `minmax(160px,1fr)` | `FileTypeTile` 28 + name 14/20 (500 when selected), truncate, `title`, `dir="auto"`, gap 10; AI marker (BB-305) | `name` → `title` | – |
| status | Status | 108 | `LifecycleBadge`; folders "—" muted | – | < 680px |
| modified | Modified | 112 | `formatDate(updated_at ?? created_at)`, 14 muted | `modified` → `updated_at` | < 440px (SP3 addition, phones) |
| type | Type | 64 | extension upper-cased, 12px muted, `dir="ltr"`; folders "Folder" | `type` (BB-304) | < 680px |
| size | Size | 80 (72 below 680) | `formatFileSize`, end, tabular muted; folders "{n} items" | `size` → `size_bytes` | – |

**Tiles view**: `role="listbox"` grid `repeat(auto-fill,minmax(148px,1fr))`, gap 12, padding 16. Tile: column, centred, gap 8, `pt-[18px] px-2.5 pb-3`, radius 10, 1px transparent border; hover `bg-muted/60`; selected `bg-selected` + `border-foreground/22`; `FileTypeTile` 52 (SP1 6.15); name 14/20 truncated; meta 12/16 muted ("{n} items" or "PDF · 1.2 MB"); `Checkbox` at `top-2 start-2`, opacity 0 until hover, checked or any selection, `aria-hidden` and `tabIndex={-1}` (each tile is an `option` carrying `aria-selected`; Ctrl/⌘+Space toggles, Space opens Quick look, §8).

### 3.3 Widths

| Width | Rail | Tree | List | Pane | Also |
|---|---|---|---|---|---|
| 1440 | 64 (route default) | 232 | 754px: all columns | 340 | — |
| 1180 | 64 | hidden (≤1280); "Show folders" Sheet | 726px: all columns (rail expanded by the user: 550px, Status and Type drop) | 340 | — |
| 390 | none (SP1 Sheet) | hidden; "Show folders" Sheet | 356px, `min-h-[420px]`: Name, Size | below the list, full width, `border-t` | search on its own row; command labels `sr-only` with Tooltips; "Sorted by" dropped |

At ≤800px the folder search leaves the address bar for a row under it (`px-3 pb-2`, full width): the canvas hides it there, which would remove a feature that works on phones today.

## 4. Components

### 4.1 SP1 components used (not redefined)
`PageLayout` (fill), `PageHeader` (rich), `AvatarStack`, `KebabMenu`, `SearchInput`, `ViewModeToggle` (`labels={{ grid: 'Tiles', list: 'Details' }}`, `size="sm"`, `order="list-first"`), `Sheet` (`side="start"`, the tree at ≤1280px), `DataTable`, `Checkbox`, `Switch`, `LifecycleBadge`, `FileTypeTile` + `fileKindOf`, `Badge` (`default` sm "Current"), `InspectorPane` (340) + `PropertyList` (96), `CharCountTextarea` (500), `EmptyState` (plain), `ConfirmDialog`, `notify`, `Tabs`, `Avatar`, `can` / `Capable`, `DirectionalIcon`.

### 4.2 Page-local (one concern per file)

```ts
// components/explorer/explorerItem.ts — types and pure helpers only
type ExplorerItem =
  | { kind: 'folder'; key: `folder:${string}`; id: string; name: string; folder: Folder; itemCount: number; modified?: string }
  | { kind: 'file'; key: `doc:${string}`; id: string; name: string; doc: Document; size: number; modified?: string }
type ExplorerSort = 'name' | 'modified' | 'size' | 'type'
type ExplorerSearch = { folder?: string; doc?: string; q?: string; sort?: ExplorerSort; dir?: 'asc' | 'desc' }
function extOf(item: ExplorerItem): string; function sortFolders(f: Folder[], sort: ExplorerSort, dir): Folder[]
```

| File | Export and props | Responsibility |
|---|---|---|
| `routes/…/$workspaceId/index.tsx` | `Route` (`validateSearch` → `ExplorerSearch`), `WorkspaceUnavailable`, `workspaceFailureKind` (kept, tested) | Terminal 403/404 states; renders `ExplorerProvider` > `WorkspaceHeader` + `Explorer`; `DocumentViewerModal` for `?doc=` |
| `explorer/ExplorerProvider.tsx` | `ExplorerProvider(p: { workspaceId: string; search: ExplorerSearch; children })`, `useExplorer()` | Composes the six hooks below into one context; owns the hidden file input (`openPicker()`) |
| `explorer/WorkspaceHeader.tsx` | `WorkspaceHeader()` | §3.1 header; Share and Settings open `WorkspaceSettingsDialog` (`focusSection="members"` for Share, the prop SP2 adds) |
| `explorer/Explorer.tsx` | `Explorer()` | The card: the four bands, the body (tree, `FileDetailsList` or `FileTiles`, pane), `DndContext`, the desktop drop zone, the list `onKeyDown` |
| `explorer/AddressBar.tsx` | `AddressBar()` | "Show folders" button and its tree `Sheet` (≤1280px), Back/Forward/Up, `PathField` crumbs (droppable), folder `SearchInput` |
| `explorer/CommandBar.tsx` | `CommandBar()` | Commands per §4.3, More menus, view toggle, pane toggle |
| `explorer/FolderTree.tsx`, `FolderTreeItem.tsx` | `FolderTree()`; `FolderTreeItem(p: { folder: Folder; depth: number })` | `role="tree"`, lazy children (`useFolders`), counts, drop targets, auto-expand, other workspaces |
| `explorer/FileDetailsList.tsx`, `explorerColumns.tsx`, `ExplorerRow.tsx` | `FileDetailsList(p: { items: ExplorerItem[] })`; `ExplorerRow` = DataTable `RowComponent` | Columns, server sort mapping, row focus, click/double-click, drag source/target, context menu |
| `explorer/FileTiles.tsx`, `FileTile.tsx` | `FileTiles(p: { items: ExplorerItem[] })`; `FileTile(p: { item: ExplorerItem; active: boolean; selected: boolean })` | Listbox grid, same interactions as rows |
| `explorer/ItemContextMenu.tsx` | `ItemContextMenu(p: { item: ExplorerItem; children })` | Right-click menu: `DocumentActionsMenu` / `FolderActionsMenu` `variant="context"` |
| `explorer/pane/ExplorerPane.tsx` | `ExplorerPane()` | Picks `FilePane`, `FolderPane` (one folder or nothing selected) or `MultiPane` |
| `explorer/pane/FilePane.tsx`, `FilePreview.tsx`, `FileDetailsTab.tsx`, `FileActivityTab.tsx` | `FilePane(p: { doc: Document })`, `FilePreview(p: { doc })`, `FileDetailsTab(p: { doc })`, `FileActivityTab(p: { documentId })` | §4.4 |
| `explorer/pane/FolderPane.tsx` | `FolderPane(p: { folder: Folder \| null; isCwd: boolean })` (`null` = workspace root) | §4.4 |
| `explorer/pane/MultiPane.tsx` | `MultiPane(p: { items: ExplorerItem[] })` | §4.4 |
| `explorer/StatusBar.tsx` | `StatusBar()` | §3.2 texts; live region |
| `explorer/DropOverlay.tsx`, `explorer/dnd.tsx` | `DropOverlay(p: { folderName: string })`; `DraggableItem`, `DroppableFolder`, `DragOverlayContent` (moved from `folders/dnd.tsx` with its test) | §9 |
| `hooks/explorer/useExplorerData.ts` | `(workspaceId, search) → { workspace, folder, ancestors, rootFolder, cwdId, items, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage }` | Queries (§11), folders first, root-folder rule (`lib/rootFolder`) |
| `hooks/explorer/useExplorerHistory.ts` | `(workspaceId, cwdKey) → { canBack, canForward, canUp, back(), forward(), up(), go(folderId \| null) }` | §7 |
| `hooks/explorer/useExplorerSelection.ts` | `(items) → { selected: Set<string>, anchor, activeKey, click(key, e), toggle(key, shift), selectAll(), clear(), setActive(key) }` | Explorer selection; prunes on refetch; clears on folder change |
| `hooks/explorer/useExplorerKeyboard.ts` | `(opts: { columns: number }) → { onKeyDown }` | §8 |
| `hooks/explorer/useExplorerActions.ts` | `() → { download, downloadMany, remove, move, rename, share, tag, exportMetadata, newFolder, newNote, dialogs }` | Mutations with `runBatched` (concurrency 5), plural toasts, Undo for moves |
| `hooks/explorer/useExplorerDnd.ts` | `() → { sensors, onDragStart, onDragEnd, onDragCancel, activeDrag, movingKeys }` | §9 |

Changed outside SP1: `documents/MoveDocumentDialog.tsx` gains `folderIds?: string[]` (folders move with `updateFolder(id, { new_parent_folder_id })`; moved folders cannot be picked as target). `folders/RenameFolderDialog.tsx` is extracted from `FolderActionsMenu` (same mutation and test ids). `DocumentActionsMenu` and `FolderActionsMenu` gain `variant: 'context'` (context menu only, no ⋯ trigger), added by SP3 to the two existing menus first; SP4 later extracts `useDocumentActions` from `DocumentActionsMenu` with these variants in place (SP4 §5), keeping every id; `FolderActionsMenu` also gains `variant: 'inline'` and `hideActions?: string[]`; their inline trigger takes the `KebabMenu` look (MoreHorizontal, ghost sm). `TagSuggestionsPanel` gains `variant?: 'panel' | 'callout'`. `VersionHistory` becomes `{ documentId: string; legalHold?: boolean }` with Restore and Upload new version. `useUpload` adds `uploadVersion(file: File, documentId: string): Promise<void>` (initiate → PUT → complete → `createVersion`; the same storage steps as `uploadFiles`). `uiStore` adds persisted `explorerPaneOpen` (default true) and `explorerSort: { sort: ExplorerSort; dir: 'asc' | 'desc' }` (default name ↑), and `browserViewMode` defaults to `'list'` (persisted users keep theirs). `ask.tsx` accepts `workspace?: string` (preselects the scope, prefill only, like `?q=`). "Ask about this file" links to the viewer's existing `?tab=analysis` (SP4 §10); SP3 adds no document-route param. `WorkspaceSettingsDialog` is opened on Members with SP2's `focusSection="members"` (SP2 §5.3; SP3 adds no prop of its own).

Deleted in task 14: `folders/BrowserTreeSidebar.tsx`, `BrowserTiles.tsx`, `BrowserDetailsPanel.tsx` (tests retargeted to the pane), `FolderBreadcrumbs.tsx`, `FolderGrid.tsx` (unused today), `documents/BulkActionBar.tsx` (its Move, Tag, Download, Export, Delete and Clear live in the command bar and `MultiPane`; this route is its only caller).

### 4.3 Command matrix ("–" = `disabled`; a rule block keeps the button enabled and answers with `notify.info(reason)`, today's `disabledHint` pattern)

| Command | None | One file | One folder | Several | Rule blocks |
|---|---|---|---|---|---|
| New folder / Upload / New note | ✓ | ✓ | ✓ | ✓ | no root folder: Upload and New note disabled + `aria-describedby` hint (kept) |
| Download | – | latest version | block | files: zip with BB-301, else sequential (today's loop) | any folder in the selection |
| Share | – | `ShareDialog` | `ManageFolderAccessDialog` | – | folder without manage role |
| Rename (F2) | – | `RenameDocumentDialog` | `RenameFolderDialog` | – | folder without manage role |
| Move | – | `MoveDocumentDialog` | `folderIds` | mixed | legal hold |
| Delete (Del) | – | confirm | confirm | confirm, `runBatched` | legal hold; folder without manage role |
| More | hidden | `DocumentActionsMenu` inline, `hideActions` = rename, move, download, share, delete; extra: Quick look | `FolderActionsMenu` inline, `hideActions` = open, rename, delete | `KebabMenu`: Add tags…, Export metadata (files) | — |

Manage role = `user.role` owner or admin (today's `isAdmin`). Share for several items stays disabled although the canvas enables it: there is no multi-share call.

### 4.4 Details pane (`InspectorPane`, `aria-label="Details"`, width 340; closed by the pane toggle)

**One file** (`FilePane`). Header (padding 16, gap 16): `FilePreview` 176px, radius 10, `bg-muted`: the thumbnail (`has_thumbnail` + `thumbnail_url`; max 168×150, radius 6, `shadow-sm`, `alt=""`) or the drawn placeholder (page 116×150 with grey lines for documents, 168×124 tinted frame with Image 32 for images), `aria-hidden`; extension chip at `bottom-2.5 start-2.5`: 20px, px 6, radius 4, `bg-background`, 1px border, 11/14 600, tracking .02em, kind colour, `dir="ltr"`. Name h2 16/22 600 −0.01em, `[overflow-wrap:anywhere]`, `dir="auto"`; meta 12/16 muted "{kind label} · {size}" (+ " · {n} pages" or dimensions with BB-306). Buttons (gap 8, 32px): Open (primary, `flex-1`, Eye 16; link to `/workspaces/$ws/documents/$doc`), Download, Share, Ask about this file (outline icon buttons with Tooltips; Ask links to the document route with `?tab=analysis`, the viewer's Analysis tab with its Ask section). Tabs (`fill`): Details | Activity | Versions; the tab survives selection changes and resets to Details on folder change.
- *Details*: `CharCountTextarea` id `file-desc`, "Description", max 500, rows 4, placeholder "Add a description so others know what this file is for"; saves on blur or Ctrl/⌘+Enter when changed and within 500 (`updateDocument({ description })`), then `notify.success` with Undo (writes the previous text back); over 500 nothing is saved and `notify.error` asks to shorten it. AI callout (`TagSuggestionsPanel variant="callout"`, only with a pending suggestion): padding 12, radius 10, 1px border, `bg-muted/55`, gap 10, Sparkles 16; "Suggested tag: {tag}" 14/20 500; "Based on this document's content" 12/16 muted (`mt-0.5 mb-2.5`); Accept (primary, 28px, radius 6, px 10, 12px 500, Check 14) and Dismiss (ghost 28px) call `reviewTagSuggestions` accept / reject on the highest-confidence pending row; with more pending a "{n} more suggestions" link expands the full grouped panel (kept). Tags (`TagEditor` restyle, `size="sm"`): label 14/14 500; chips 24px, px 8, radius 6, `bg-secondary`, 12px 500, Tag 12, remove X 12 named "Remove {tag}" (kept); "Add tag" 24px dashed ghost chip opening a 24px inline input. `TagEditor` gains `size?: 'sm' | 'md'` (default sm); `md` is the viewer's look (SP4 §8: chips 26px, 20px remove button, a 32px "Add a tag" input with an Add button); both sizes share behaviour, test ids and the `common:tags.*` strings. Properties (`PropertyList`, heading "Properties"): Lifecycle (`LifecycleBadge`), Uploaded by (`Avatar` 22 + `created_by_name`), Type, Size, Pages and Dimensions (BB-306), Location (path segments in `<bdi>` joined by " › "), Version ("v{version_count}"), Uploaded, Modified.
- *Activity*: `useActivityForDocument`; rows padding 10/0, border-b, gap 10: `Avatar` 28 (initials; "AI" for the intelligence actor), "**{actor}** {summary}" 14/20 (`humanizeEventSummary`), time 12/16 muted (`formatRelativeTime`); "Show more" follows the cursor; empty "No activity yet".
- *Versions*: `VersionHistory` rows padding 10/0, border-b, gap 10: 28px tile radius 8 `bg-muted` (History 14), "Version {n}" 14/20 500 + `Badge` "Current" on the latest + its label badge and rename pencil (kept); meta "{date} · {size} · {name}" 12/16 muted; older rows: ghost 28px "Restore" (`restoreVersion`, `notify.success`). Full-width outline 32px "Upload new version" (Upload 16) → file picker → `uploadVersion`; under legal hold a rule block.

**One folder, or nothing selected** (`FolderPane`, padding 16, gap 16): 140px `bg-muted` preview with Folder 48 (fill `color-mix(currentColor 10%)`); name h2; meta "{n} items" (+ " · {size}" with BB-303); "Open folder" primary 32px unless it is the open folder; `PropertyList`: Location (path, "Workspaces" for the root), Contains ("{files} files, {folders} folders", direct children; descendants with BB-303), Size (BB-303), Modified. Kept sections after them: "Shared with workspace" `Switch` (managers; `setFolderVisibility`) and Recent activity (owners and admins; `getAuditLog`, as today). For the open folder: a dashed hint box (padding 12, radius 10, 12/16 muted) "Select a file to see its preview, description, tags and version history."

**Several** (`MultiPane`): 140px `bg-muted` with two tilted 64×82 sheets and the count (20px 600); h2 "{n} items selected"; meta "{size} in total" (files only; with folders "{size} in {k} files" until BB-303); the first 5 names with an 8px kind-colour square, then "+{n} more"; buttons (column, gap 8, 32px): "Download as .zip" (primary, BB-301) or, while hidden, "Download {n} files" (primary, sequential, files only), "Move to folder…" (outline), kept "Add tags…" and "Export metadata" (outline), "Clear selection" (ghost, muted).

## 5. Loading, empty, error and permission states

| State | Rendering |
|---|---|
| Workspace loading | Header skeletons (44 tile, 200×28 title, 320×20 lead); bars rendered, commands disabled; DataTable loading (5 rows, `aria-busy`) or 8 tile skeletons; tree 4×32px rows; pane 176px block + 3 lines |
| Folder change | List and pane show skeletons at once (no stale contents); tree and bars stay |
| Next page | Last list row: Spinner 16 + "Loading more…" 12px muted; the "Load more files" outline sm button stays at the end (kept fallback) |
| Empty folder | `EmptyState` plain md, FolderOpen: "This folder is empty" / "Upload files or drag them here to add them to {folder}." + Upload (primary) |
| No match | "No files match “{q}”" / "Only {folder} is searched. Try another name or go up a folder." + "Clear search" (outline; focus returns to the search field) |
| List or tree error | DataTable `error` = `ErrorState` with Retry; tree: inline `ErrorState size="sm"` |
| Workspace 403 / 404 / 400 | `WorkspaceUnavailable` (kept, test ids `workspace-forbidden`, `workspace-not-found`) replaces header and card; `EmptyState` lg dashed |
| Folder 403 / 404 (`?folder=`) | In the list: Lock / FolderX icon, "You can't open this folder" (403) or "This folder no longer exists" (404) + "Go to workspace root"; Up stays enabled |
| Action 403 / 409 | `notify.error(readErrorMessage)`; optimistic hides roll back; selection kept |

## 6. Performance

- Documents: `getDocuments` with `pagination.page_size=100` (server maximum; today 20) and server sort and `query`, so a filter no longer pulls every page (today's auto-paginate-while-filtering loop is removed). Folders are unpaginated and sorted on the client.
- Over 200 rendered items the view virtualises (`@tanstack/react-virtual`): Details through DataTable `virtualize` (threshold 200, row 42, overscan 10; SP1 6.8), Tiles by rows (148px: tile 136 + gap 12, columns from a ResizeObserver). The next page loads when the last rendered index is within 20 of the end.
- Selection is a `Set` of keys; range selection uses a memoised key → index map; Ctrl/⌘+A selects loaded rows only and the status bar shows "{n} of {total} selected" while pages remain.
- Pane queries run for one document only and per visible tab (suggestions `staleTime` 60s; versions and activity on tab open). Tiles show type tiles, not thumbnails. One invalidation set after bulk work: `['documents']`, `['folders', ws]`, `['workspace', ws]`, `['folder', cwd]`.

## 7. State model

| State | Lives in | Default | Notes |
|---|---|---|---|
| Open folder | URL `folder` | workspace root (designated root folder) | push; browser Back works as today |
| Quick look | URL `doc` | — | push; `DocumentViewerModal` (kept); opened by Space on a file, the More menu or the context menu |
| Folder search | URL `q` | '' | `replace`; debounced 300ms; cleared on folder change |
| Sort | URL `sort`, `dir`; last choice in `uiStore.explorerSort` (persisted) | `name`, `asc` | Default: Name ↑ (canvas), remembered per user on this device: a URL without `sort` takes `explorerSort`, and every sort change writes it; the user may override at review. `replace`; a new key starts asc for name and type, desc for modified and size (canvas); `type` coerced to `name` while BB-304 is off |
| View mode | `uiStore.browserViewMode` (persisted) | `'list'` (Details) | existing key |
| Pane open | `uiStore.explorerPaneOpen` (persisted) | true | |
| Pane tab | `FilePane` state | details | |
| Back / forward stacks | `useExplorerHistory` (zustand, memory, keyed by workspace) | empty | see below |
| Selection, anchor, active item | `useExplorerSelection` (provider state) | empty | cleared on folder change; pruned when items disappear |
| Drag state, moving keys, dialogs | `useExplorerDnd`, `useExplorerActions` | — | |
| Rail | SP1 `railOverrides` | collapsed | |

History: `go(id)` navigates with push, pushes the old folder on `back` and clears `forward`. Back and Forward call `router.history.back()` / `forward()`, so they equal the browser buttons. A location listener reconciles every folder change: new folder = top of `back` → pop it and unshift the old one on `forward`; = head of `forward` → the reverse; anything else → treated as `go`. Back is disabled with an empty stack, so it never leaves the workspace; Up is disabled at the root.

## 8. Keyboard model

Tab order: header actions → address bar ("Show folders" at ≤1280px, Back, Forward, Up, crumbs, search) → command bar → tree (one stop, roving) → list header (Select all, sort buttons) → list (one stop: the active item, roving `tabIndex`) → pane. Row and tile checkboxes are `tabIndex={-1}`; Ctrl/⌘+Space does their job. List keys apply when focus is on a row, tile or the list itself, never inside inputs, textareas, menus or dialogs.

| Key | Action |
|---|---|
| ↑ / ↓ | Previous / next item; selects it alone and sets the anchor. Tiles: ↑/↓ move by the column count |
| ← / → (Tiles) | Previous / next item; mirrored under RTL (→ = previous) |
| Shift + arrows, Shift+Home/End | Extend the range from the anchor |
| Ctrl/⌘ + arrows | Move focus without changing the selection |
| Home / End, PageUp / PageDown | First / last item; 10 rows (Tiles: 3 rows) |
| Space | Quick look: open the active file in `DocumentViewerModal` (`?doc=`); Esc closes it and focus returns to the row. On a folder, nothing |
| Ctrl/⌘+Space | Toggle the active item in the selection |
| Click / Ctrl/⌘+click / Shift+click | Select alone / toggle / range (checkbox Shift-click range kept); click on empty list background clears |
| Enter, double-click | Open: folder → navigate (focus moves to its first item); file → the full viewer (document route). Default, with Space for Quick look; the user may override at review |
| Alt+Enter | Open the pane if closed and move focus into it |
| Backspace, Alt+↑ | Up one folder (also from the tree) |
| Ctrl/⌘+A | Select all loaded items |
| Delete | Delete the selection (confirm) |
| F2 | Rename the one selected item |
| Esc | Clear the selection; Esc in the search field is `SearchInput`'s |
| Shift+F10, ContextMenu key | Open the active item's context menu |
| Tree: ↑/↓, Home/End | Move between visible tree items |
| Tree: → / ← (mirrored in RTL) | Expand, or go to the first child / collapse, or go to the parent |
| Tree: Enter, Space | Open that folder |

Browser Back/Forward (and Alt+←/→) are left to the browser; §7 keeps the stacks in step. The 220ms deferred single-click of today is removed: the pane no longer mounts on selection, so the list does not reflow between the clicks of a double-click. Folder changes announce "{folder}, {n} items" through the status bar's live region (`aria-live="polite"`, `aria-atomic`, on the items and selection segment only). Type-ahead is not drawn and not built.

## 9. Drag and drop

- **Upload from the desktop** (kept): the explorer card is the drop zone (`dragenter` counter as today; only when `dataTransfer.types` has `Files`). `DropOverlay`: `absolute inset-0 z-40`, `bg-background/80 backdrop-blur-sm`, centred box with 2px dashed `--primary`, radius 14, `bg-card`, padding `py-8 px-10`, 48px round primary Upload tile, "Drop to upload" 16px 600, "Files will be added to {folder}." 14px muted; `aria-hidden` (keyboard users use Upload). Files go to `useUpload.uploadFiles` for the open folder (root folder at the root); progress and the duplicate prompt stay global.
- **Move** (kept, dnd-kit): sources are rows and tiles (whole item; PointerSensor distance 6 so click and double-click still work; portal-event guard kept from `dnd.tsx`). Targets are folder rows and tiles, tree items (auto-expand after 700ms hover, kept) and address-bar crumbs (new: the only "up" target when the tree is hidden ≤1280px). Dragging a selected item moves the whole selection, documents and folders (`moveDocument`, `updateFolder`). Valid target `ring-2 ring-primary ring-offset-2 ring-offset-background`; a folder over itself or the folder it already sits in shows `ring-destructive` and `cursor-not-allowed` and drops nothing. Moved items are hidden at once and come back on failure; the toast reports "Moved {n} items" with Undo (moves them back to the source folder) or "{ok} of {n} moved, {failed} failed". `DragOverlayContent`: card, radius 8, px 12 py 8, 14px 500, `shadow-md`, the name or "{n} items".
- **Keyboard alternative:** the Move command (§4.3), as journey 71 checks. dnd-kit's `KeyboardSensor` is dropped because Space and Enter now belong to the list.

## 10. Kept features (SP1 §9.5)

| Feature today | Pattern | Place |
|---|---|---|
| Drag-drop upload, upload progress, duplicate prompt | in place | explorer card drop zone; global `UploadProgress` and `DuplicateUploadDialog` |
| Drag-and-drop move, multi-item, rollback, tree auto-expand | in place | rows, tiles, tree, crumbs (§9) |
| New note (`data-testid="new-note"`, root-folder hint) | 2: appended to the drawn create group | command bar after Upload |
| Bulk tag (`BulkTagDialog`) | 1 + 3 | multi-selection More menu; `MultiPane` button after Move |
| Export selected metadata (NDJSON) | 1 + 3 | multi-selection More menu; `MultiPane` button |
| Bulk download (sequential) | in place | Download command; `MultiPane` primary while BB-301 is off |
| Copy to folder, Protect & share, Add to task, Manage access | 1 | single-file More menu; row context menu |
| Folder Make private / shared, Manage access | 1 + 3 | single-folder More menu; context menu; `FolderPane` switch |
| Right-click menus on items | in place | `ItemContextMenu` on rows and tiles |
| Quick look modal and `?doc=` deep links | 1 | Space on a file; single-file More menu, context menu |
| Workspace settings dialog (`open-ws-settings` id moves to the menu item) | 1 | header `KebabMenu` "Workspace settings" |
| Workspace trash link | 1 | header `KebabMenu` "Open workspace trash" → `/trash?workspace=` |
| Smart folders | SP1 | expanded rail; palette saved searches |
| Storage figure (bytes in view; the bar against a made-up 2 GB cap goes) | in place | status bar items segment "{n} items · {size}" (§3.2) |
| Shift-click ranges, background click clears | in place | list, tiles, checkboxes |
| Infinite list + "Load more files" | in place | end of list |
| Folder search | in place | address bar; own row ≤800px (default: kept on phones, unlike the canvas; the user may override at review) |
| File and folder recent activity | 2 / 3 | Activity tab; `FolderPane` section (admins) |
| Named versions | in place | Versions tab rows |
| Grouped AI suggestion review | 3 | callout "{n} more suggestions" |
| Tag remove | in place | X on each chip |
| Legal-hold blocks | in place | rule blocks (§4.3) |
| Workspace not found / no access | in place | `WorkspaceUnavailable` |

## 11. Data mapping

| UI field or action | Source | Status |
|---|---|---|
| Header name, description, badge, members count | `getWorkspace` (`name`, `description`, `shared_with_count`, `member_count`) | EXISTS |
| Avatar stack | `listWorkspaceMembers` (`display_name` ?? `email`); hidden on error | EXISTS |
| Ask this workspace | `/ask?workspace={id}` (new search param, no API change) | EXISTS (`queryRAG` takes `workspaceId`) |
| Share, Settings | `WorkspaceSettingsDialog` (members, `addWorkspaceMember`) | EXISTS |
| Folder path, Up target | `getFolder(cwd).ancestors` (root folder dropped) | EXISTS |
| Folder search | `getDocuments(…, { folder_id, query })` (title ILIKE); folders filtered on the client | EXISTS |
| Folder rows, tree levels | `getFolders(ws, parent)` / `useFolders` | EXISTS |
| File rows | `getDocuments(ws, { folder_id, sort_by, sort_order, query, 'pagination.page_size': '100', 'pagination.page_token' })` | EXISTS |
| Sort Name / Modified / Size | `sort_by` = `title` / `updated_at` / `size_bytes`; `sort_order` = `SORT_ORDER_ASC` / `SORT_ORDER_DESC` | EXISTS |
| Sort Type | `sort_by=mime_type` | HIDDEN → BB-304 |
| Status, Type, Size, Modified | `lifecycle_state`, `mime_type` + title extension, `total_size_bytes`, `updated_at ?? created_at` | EXISTS |
| Folder "{n} items", tree counts | `document_count + (child_folder_count ?? children_count)` (direct) | EXISTS |
| Row AI marker | per-document `listTagSuggestions` only | HIDDEN → BB-305 |
| New folder | `createFolder` via `useCreateFolder` (`NewFolderDialog`, visibility picker kept) | EXISTS |
| Upload / New note | `useUpload.uploadFiles` / `createNote` + navigate `?doctype=note` | EXISTS |
| Download one / several | `getVersions` + `getDownloadURL` (sequential for several) | EXISTS |
| Download as .zip, folders | — | HIDDEN → BB-301 |
| Share | `ShareDialog` / `ManageFolderAccessDialog` | EXISTS |
| Rename | `updateDocument({ title })` / `updateFolder({ name })` | EXISTS |
| Move, Undo | `moveDocument` / `updateFolder({ new_parent_folder_id })` | EXISTS |
| Delete | `deleteDocument` / `deleteFolder` (`runBatched`, concurrency 5) | EXISTS |
| Tag several, export | `BulkTagDialog` (`updateDocument({ tags })`); client NDJSON | EXISTS |
| Preview | `has_thumbnail`, `thumbnail_url` | EXISTS |
| Pages, dimensions | — | HIDDEN → BB-306 |
| Description, tags | `updateDocument({ description })`, `TagEditor` (`updateDocument({ tags })`) | EXISTS |
| Suggested tag Accept / Dismiss | `listTagSuggestions`, `reviewTagSuggestions` | EXISTS |
| Lifecycle, uploaded by, version, uploaded | `lifecycle_state`, `created_by_name`, `version_count`, `created_at` | EXISTS |
| Activity tab | GraphQL `useActivityForDocument` | EXISTS |
| Versions, restore, label | `getVersions`, `restoreVersion`, `setVersionLabel` | EXISTS |
| Upload new version | `initiateUpload` → `uploadToPresigned` → `completeUpload` → `createVersion` (new `uploadVersion`) | EXISTS |
| Folder size, recursive counts | — | HIDDEN → BB-303 |
| Folder visibility, folder activity | `setFolderVisibility`; `getAuditLog` (owners, admins) | EXISTS |
| Selection size | sum of selected files' `total_size_bytes` | EXISTS (folders → BB-303) |
| Status "Workspace: {n} files" | `workspace.document_count` | EXISTS |
| Status workspace size | — | HIDDEN → BB-302 |
| Other workspaces | `getWorkspaces` minus the current one (first 8, then "All workspaces" → `/workspaces`) | EXISTS |

## 12. RTL and bidi

- DOM order is tree, list, pane (start to end), so under `dir="rtl"` the tree sits at the right edge and the pane at the left; borders are `border-e` / `border-s`; the tile checkbox, the preview's extension chip and the drop box use logical insets.
- Mirrored: Back and Forward (`DirectionalIcon`), path and tree chevrons, the pane-toggle icon, Tiles ←/→ and tree ←/→ keys, the status bar order. Not mirrored: Up, sort arrows, Alt+↑.
- `dir="auto"` per value: file, folder and workspace names (rows, tiles, tree, crumbs, pane title, multi list, toasts through `<bdi>`), descriptions, tags, search input. `dir="ltr"`: extensions, the Type column, `Kbd`. Sizes and dates come from `lib/formatters` (Latin digits, LRI/PDI sizes); counts through `formatNumber`. The Location value isolates each segment in `<bdi>`; "›" is a bidi-mirrored character and flips by itself.
- The sample workspace name with markup, CJK and Hebrew renders as text (React escapes it) and stays isolated.

## 13. i18n (`common`, en + ar in the same commit as their component; plurals with all six Arabic forms)

```
explorer.region "File explorer" · explorer.files "Files" · explorer.details "Details"
explorer.header.ask "Ask this workspace" · .share "Share" · .upload "Upload" · .more "More actions for {{name}}" · .settings "Workspace settings" · .trash "Open workspace trash" · .members_* "{{count}} members"
explorer.nav.back "Back" · .forward "Forward" · .up "Up one folder" · .path "Folder path" · .path_more "Show hidden folders in the path" · .search "Search {{folder}}" · .folders "Show folders"
explorer.cmd.new_folder "New folder" · .upload "Upload" · .download · .share · .rename · .move · .delete · .more_selection "More actions for the selection" · .tag "Add tags…" · .export "Export metadata" · .quick_look "Quick look" · .pane "Details pane" (browse.new_note reused)
explorer.view.details "Details" · .tiles "Tiles"
explorer.col.name · .status · .modified · .type · .size · explorer.type_folder "Folder" · explorer.ai_pending "AI tag suggestion waiting"
explorer.tree.this_workspace "This workspace" · .other "Other workspaces" · .all "All workspaces"
explorer.status.items_* "{{count}} items" · .selected_* "{{count}} selected" · .selected_of "{{count}} of {{total}} selected" · .sorted_name "Sorted by name" · .sorted_modified "Sorted by date modified" · .sorted_size "Sorted by size" · .sorted_type "Sorted by type" · .workspace_files_* "Workspace: {{count}} files" · .opened "{{folder}}, {{items}}"
explorer.empty.title "This folder is empty" · .text "Upload files or drag them here to add them to {{folder}}." · explorer.nomatch.title "No files match “{{query}}”" · .text "Only {{folder}} is searched. Try another name or go up a folder." · the "Clear search" button reuses SP1's `common:actions.clear_search`
explorer.folder_forbidden "You can't open this folder" · .folder_missing "This folder no longer exists" · .go_root "Go to workspace root"
explorer.drop.title "Drop to upload" · .text "Files will be added to {{folder}}."
explorer.pane.open "Open" · .download "Download" · .share "Share" · .ask "Ask about this file" · .tab_details "Details" · .tab_activity "Activity" · .tab_versions "Versions" · .description "Description" · .description_placeholder · .description_saved "Description saved" · .description_too_long "Shorten the description to 500 characters to save it" · .suggested "Suggested tag: {{tag}}" · .suggested_basis "Based on this document's content" · .accept "Accept" · .dismiss "Dismiss" · .more_suggestions_* · (tag strings are shared with SP4's viewer, so they live in `common:tags.*`: `tags.title` "Tags" · `tags.add` "Add tag" · `tags.add_placeholder` "Add a tag" · `tags.remove` "Remove {{tag}}") · .properties "Properties" · .no_activity "No activity yet" · .show_more "Show more" · .hint "Select a file to see its preview, description, tags and version history."
explorer.prop.lifecycle · .uploaded_by · .type · .size · .pages · .dimensions · .location · .version · .uploaded · .modified · .contains · .location_root "Workspaces"
explorer.versions.version "Version {{n}}" · .current "Current" · .restore "Restore" · .restored "Version {{n}} restored" · .upload "Upload new version"
explorer.multi.title_* "{{count}} items selected" · .size_total "{{size}} in total" · .size_files_* "{{size}} in {{count}} files" · .more "+{{count}} more" · .zip "Download as .zip" · .download_* "Download {{count}} files" · .move "Move to folder…" · .clear "Clear selection"
explorer.toast.moving_* · .moved_* (Undo) · .move_partial "{{ok}} of {{total}} moved, {{failed}} failed" · .deleting · .deleted_* · .delete_partial · .downloading · .downloads_started_* · .download_partial · .exported_*
explorer.block.legal_hold_* "{{count}} selected items are under legal hold" · .folder_download "Select files to download" · .manage_role "Only workspace admins can do this with folders"
```
Reused `browse.*` keys: `new_note`, `loading_folders`, `shared_with_workspace`, `recent_activity`, `no_recent_activity`, `open_folder`, `back_to_workspaces`, `delete_desc`, `delete_confirm`, `folder_created`, `private`, `private_title`. Every other `browse.*` key is used only by this page and its deleted components today, and is removed in task 14 from both catalogues.

## 14. Tests

**Unit** (vitest, Testing Library, user-event; each file under `__tests__/`; `expectNoAxeViolations` in light, dark and RTL for every component):
- `useExplorerHistory`: go / back / forward stacks, reconcile on browser back and forward, disabled states, reset per workspace.
- `useExplorerSelection`: click, Ctrl/⌘-click, Shift ranges from the anchor, select all, prune on refetch, clear on folder change.
- `useExplorerKeyboard`: every row of §8 in Details and Tiles, LTR and RTL (Space opens Quick look on a file and does nothing on a folder; Ctrl/⌘+Space toggles); ignored inside inputs and menus.
- `useExplorerData`: root-folder rule, folders first, sort key and order mapping, `query`, page size 100, `type` coerced while BB-304 is off.
- `AddressBar` (crumb folding, droppable crumbs, search clear and focus, "Show folders" only at ≤1280px opening the tree Sheet and returning focus), `CommandBar` (the §4.3 matrix, rule-block toasts, More menus, view and pane toggles pressed state), `FolderTree` (tree roles, `aria-expanded`, `aria-level`, keys, lazy load, counts, other workspaces), `FileDetailsList` (columns and container hiding, sort callbacks, Type not sortable, no AI marker while BB-305 is off, double-click opens, context menu), `FileTiles` (listbox semantics, checkbox hidden from AT, selection), `StatusBar` (texts, Arabic plural forms, no workspace size while BB-302 is off).
- Pane: mode switching; description blur save, over-limit refusal, Undo; callout accept / dismiss and "more" expansion; tags add and remove; hidden properties; Activity paging; Versions restore and upload new version; `MultiPane` sequential download label while BB-301 is off; `FolderPane` switch for managers and audit activity for owners only (the six `BrowserDetailsPanel` cases retargeted).
- `useExplorerDnd` and `DropOverlay`: multi-item move with Undo, self-drop refused, crumb and tree targets, rollback on failure, desktop files uploaded to the open folder; `dnd.test.tsx` moves with `dnd.tsx`.
- `WorkspaceHeader`: badge, avatar stack, Share and Settings only for managers, Ask link carries `workspace`; `workspaceNotFound.test.tsx` unchanged.
- `useUpload.uploadVersion`, `MoveDocumentDialog` `folderIds`, `RenameFolderDialog`, menu `variant="context"`, `VersionHistory` (existing label tests kept), `TagSuggestionsPanel` callout.
- Capabilities: the six `files.*` keys name BB-301…BB-306 and those ids exist in the backlog document (SP1 test).

**E2E** (Playwright on the built preview, mocked APIs, SP1 §10 recipe; none deleted):
- `70-a11y` "workspace browse" → scans Details with the pane open, Tiles, a multi-selection and the folder pane, in light, dark and RTL at 1440, 1180 and 390.
- `71-keyboard` "document move works without drag-and-drop" → focus the row, Ctrl/⌘+Space to select it, command bar Move, dialog open, Esc; plus a case for ↓, Enter into a folder, Backspace back up.
- `72-rtl-geometry`: `/workspaces/${WS}` stays in `ROUTES`; adds tree at the right edge, pane at the left, Back arrow pointing right.
- New `60-workspace-explorer.spec.ts`: tree and double-click navigation, Back / Forward / Up, Name sort sends `sort_by=title&sort_order=SORT_ORDER_ASC`, search sends `query`, multi-select status text, Upload through the file chooser hits `/storage/uploads/initiate`, New note navigates, bulk tag dialog, mouse drag move with Undo, view mode and sort survive reload, Space and `?doc=` open Quick look, "Show folders" at 1180.
- Screenshots for the hand-back: 1440, 1180, 390 × light, dark, RTL; Details, Tiles, the three pane modes, empty, no match, drop overlay.

## 15. Migration order (one commit each; en + ar strings inside each)

1. `explorerItem.ts`; capability keys `files.*` (all `enabled: false`; rows BB-301…BB-306 already in the backlog file); `uiStore` `explorerPaneOpen`, `explorerSort` and the `'list'` default.
2. `useExplorerData` (server sort, `query`, page size 100, root folder, folders first).
3. `useExplorerHistory` and `useExplorerSelection`.
4. Supporting changes: `MoveDocumentDialog` `folderIds`, `RenameFolderDialog` extraction, menu `context` / `inline` variants, `useUpload.uploadVersion`.
5. `ExplorerProvider`, `useExplorerActions` (download, delete, move with Undo, rename, share, tag, export, new folder, new note).
6. `AddressBar` and `StatusBar`.
7. `CommandBar` with the More menus and the view and pane toggles.
8. `FileDetailsList`, `explorerColumns`, `ExplorerRow`, `ItemContextMenu` (needs the SP1 6.8 extensions).
9. `FileTiles` and `FileTile`.
10. `FolderTree` and `FolderTreeItem`; the "Show folders" Sheet at ≤1280px.
11. `ExplorerPane`, `FolderPane`, `MultiPane`.
12. `FilePane`, `FilePreview`, `FileDetailsTab` (with `TagEditor` and the `TagSuggestionsPanel` callout restyles), `FileActivityTab`, `VersionHistory` restyle.
13. `explorer/dnd.tsx`, `useExplorerDnd`, `DropOverlay`, `useExplorerKeyboard`, virtualisation.
14. `WorkspaceHeader`; route rewrite; `/ask?workspace=` and the `?tab=analysis` link; old `Browser*`, `FolderBreadcrumbs`, `FolderGrid` and `BulkActionBar` deleted with their tests retargeted; dead `browse.*` keys removed.
15. E2E (70, 71, 72 retargeted; 60 new), screenshots, hand-back.

## 16. Risks

- **SP1 extensions.** Task 8 needs SP1's DataTable extensions (6.8: row override, frame, roving focus, virtualise, container hiding) and tiles need `FileTypeTile` 52 (6.15). Both are in SP1's spec; if SP1's plan lands without them, task 8 adds them to `ui/DataTable.tsx` and `ui/FileIcon.tsx` in a separate commit with tests, to SP1's API.
- **Changed defaults.** Name ↑ (remembered per user) replaces newest-first, Details replaces the grid for new users, Enter / double-click open the full viewer instead of the modal, and Space opens the modal as Quick look (Ctrl/⌘+Space now toggles selection). Release notes say so; `?doc=` links still work.
- **Tree hidden at ≤1280px** (today it shows from 1024px): at 1180 folders are reached through "Show folders" (the tree in a Sheet), the path, folder rows and Back/Up; crumbs are drop targets so moving up still works by drag (the Sheet is not a drop target).
- **Folders join the selection.** Bulk actions now mix documents and folders; partial failures report per item and roll back; folder delete stays manager-only.
- **History reconciliation** relies on the folder param alone; `replace` updates (`q`, `sort`, `doc`) never touch the stacks. Covered by unit tests over browser back and forward.
- **Server search** matches titles with ILIKE like today's client filter, but folders still filter on the client; a folder whose name matches shows while its files do not.
- **Virtualised rows unmount while dragged**; dnd-kit's `DragOverlay` keeps the preview, and the drop uses ids, not nodes.
- **Pane width.** A persistent 340px pane narrows the list at 1180 (726px); the toggle is remembered.

## 17. Relies on SP1

- `DataTable` `frame="none"`, `RowComponent`, `rowFocus`, `virtualize`, `ColumnMeta.hideBelowContainer` (SP1 6.8).
- `FileTypeTile` size 52, `fileKindIcon`, `fileKindColor` (SP1 6.15).
- `ViewModeToggle` `size="sm"` and `order="list-first"` (SP1 6.5).
- `context-menu.tsx` restyled like `dropdown-menu` (SP1 6.20).
- `Sheet side="start"` for the tree at ≤1280px (SP1 6.26).
- Backlog id block `BB-301…` (SP1 9.4).

## 18. Open questions

None. Defaults decided at consolidation, each stated where it applies (the user may override at review): Name ↑ remembered per user (§7); Enter and double-click open the full viewer, Space opens Quick look (§8); the canvas tree breakpoint with a "Show folders" Sheet (§3.2); folder search kept on phones (§3.3); "Ask about this file" links the viewer's `?tab=analysis` (§4.4); SP3 adds the menu variants and SP4 then extracts `useDocumentActions` from them (§4.2).

## 19. Backend backlog (SP3's block `BB-301…`; the rows exist in `redesign-backend-backlog.md` and SP3's plan updates them; capability keys in `lib/capabilities.ts`, all `enabled: false` until the backend ships, flipped in the PR that wires the client)

| id | Feature | Backend needed (shape the UI needs) | Capability key | Hidden until then |
|---|---|---|---|---|
| BB-301 | Download several files or folders as one .zip | `POST /api/v1/workspaces/{workspace_id}/exports/zip` body `{ document_ids: string[], folder_ids: string[] }` → `202 { export_id }`; `GET /api/v1/exports/{export_id}` → `{ status: 'pending' \| 'ready' \| 'failed', download_url?: string, expires_at?: string, size_bytes?: string, skipped: { id: string, reason: string }[] }`. Policy check per document (unreadable ones land in `skipped`), latest version of each, folders recursive with paths kept, limit 2 GiB or 1,000 files (`413`). Built as a job in the document service, signed URL from storage | `files.zipDownload` | `MultiPane` "Download as .zip" (the sequential "Download {n} files" shows instead); Download for selections with folders answers with a rule block |
| BB-302 | Workspace size total | `Workspace.total_size_bytes` (int64, string on the wire) on `GET /workspaces/{id}` = sum of `documents.total_size_bytes` where `deleted_at IS NULL` | `files.workspaceSize` | ", {size}" in the status bar's workspace segment |
| BB-303 | Folder size and recursive counts | On `GET /workspaces/{id}/folders` and `GET /folders/{id}`: `total_size_bytes`, `descendant_document_count`, `descendant_folder_count` (int64, recursive, deleted rows excluded) | `files.folderSize` | Folder pane " · {size}" meta and Size row; Contains switches to descendants; selection and multi sizes include folders |
| BB-304 | Server sort by file type | `ListDocumentsRequest.sort_by = "mime_type"` in `sortColumn` with a text cursor (`cursor.Text` = mime) and index `(tenant_id, folder_id, mime_type, id) WHERE deleted_at IS NULL` | `files.sortByType` | Type header stays a plain label; `?sort=type` falls back to name |
| BB-305 | Per-row "AI suggestion waiting" flag | `Document.pending_tag_suggestion_count` (int32) on `ListDocuments`, from `tag_suggestions` where `status = 'pending'` (same service and database) | `files.rowSuggestionFlag` | Sparkles 14 marker after the name (rows and tiles) with `sr-only` "AI tag suggestion waiting" |
| BB-306 | Page count and image dimensions | `Document.page_count` (int32, 0 = unknown) and `image_width_px`, `image_height_px` (int32), filled by the preview or OCR pipeline on version upload | `files.pageInfo` | " · {n} pages" / " · {w} × {h}" in the file meta; Pages and Dimensions properties |

SP3 needs nothing else: folder search (`query`), Name / Modified / Size sorting, moves, renames, deletes, shares, tags, suggestions, activity, versions, restore and new-version upload all exist today.
