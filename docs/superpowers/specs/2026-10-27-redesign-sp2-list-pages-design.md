# Redesign SP2: list pages (Workspaces, Tasks, Trash, Shared with me)

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 2 of 7 · Builds on `2026-10-27-redesign-sp1-foundation-shell-design.md` (cited as "SP1 §n"; its component names, props and conventions are used as written and not redefined here)

Visual source: artboards `Workspaces.dc.html`, `Tasks.dc.html`, `Trash.dc.html`, `SharedWithMe.dc.html` of canvas `canvas-1793083648-e6f9`; gap analysis `redesign-inventory.md` §1, 5, 10, 11 and "Arabic / RTL". Paths are under `web/src/` unless they start with `docs/`, `services/` or `e2e/` (which is `web/e2e/`). Content widths below assume the SP1 shell: viewport minus the 240px rail minus 48px padding (1440 gives 1152, 1180 gives 892), and 358px at 390 (drawer nav, 16px padding).

## 1. Goal

Rebuild the four list pages on the SP1 parts and the canvas, on today's backend, with every working feature kept. Success: each page matches its artboard at 1440, 1180 and 390 px in light, dark and RTL; every feature in the "Kept features" tables has a stated home; every control without backend support is hidden through `Capable` and listed in section 10; en and ar strings ship in the same commits; `tsc`, lint (with `lint:rtl`), vitest, build, Playwright and catalogue parity stay green; no E2E journey is deleted.

How close each page is today: **Workspaces** similar (cards and rows exist; tabs, sort, result line, kebab, usage bar, table columns, create tile are new). **Tasks** similar (table and kanban exist; stats, grouping, quick add, checkbox completion are new; Approvals become a segment). **Trash** same content, different layout (three admin tabs become one selectable table with a segment). **Shared with me** different (card grids grouped by workspace become one table with sharer, access and a people filter).

## 2. Scope

**In:** the four routes (`routes/_authenticated/workspaces/index.tsx`, `tasks.tsx`, `trash.tsx`, `shared-with-me.tsx`); their page-local components under `components/{workspaces,tasks,trash,shared-with-me}/`; the lib and hooks of section 4; two optional-prop additions to shared dialogs (5.3); tests; en and ar strings; the SP2 rows of the backlog document.

**Out:** the workspace files route (SP3); `TaskDetailDrawer`, `TaskCreateDialog`, `DocumentTasksPanel` and `WorkspaceSettingsSections` content (they take only SP1's global restyles, plus the relabel in 6.5); the shell; any backend change; any wire value.

## 3. Rulings applied

- The user's decisions (SP1 §3) bind: keep every working feature, hide what has no backend (SP1 §9.4), one backlog (section 10), English and Arabic only.
- **Canvas words win when the wire value maps cleanly** (as SP1 did for Approved): task priority `normal` reads "Medium" everywhere (badge, filter, create dialog, drawer). Priority keeps four levels; Urgent has no canvas tone and takes `destructive`. Default; the user may override at review.
- **Copy the backend cannot back is left out, not softened**: no "30 days", no purge countdown, no "Delete forever" for members (they keep the honest "Remove from my trash"), no invitation banner, and no Tasks "All" segment because the service's `filter=all` lists every task in the tenant to any caller (BB-210; the service behaviour itself is defect DEF-03 in the backlog file, fixed independently of the redesign).
- **Role gating is unchanged** and separate from capabilities: admin trash tools stay admin-only; workspace Rename needs tenant admin or creator; Delete needs tenant owner or creator.
- **Where the artboards disagree with themselves or break at real widths** the app deviates and says so: Tasks rows stack at 640px and below (the canvas scrolls a 720px list on a phone); the Shared people card moves to a toolbar Select below 1320px (the canvas card clips the table between 1100 and 1320); the Shared "Workspaces" segment becomes "Folders", which is what the data holds; the true-empty Tasks and Trash states offer the primary create or restore action per SP1 6.13; the Restore toast offers "Open" instead of the canvas's Undo (an Undo would be a second delete recorded against whoever pressed it, 7.5).

## 4. Local building blocks

| Path (`src/`) | Exports | Notes |
|---|---|---|
| `lib/workspaceAccess.ts` | `workspaceSharedCount(ws)`, `isSharedWorkspace(ws)`, `workspaceShares(list)` | extracted from `WorkspaceAccessBadge` (which imports it); coerces proto int64 strings with `Number()`; `workspaceShares` returns Map id to rounded % of the summed document counts of all loaded workspaces (0 when the sum is 0) |
| `lib/workspaceSort.ts` | `WorkspaceSortKey = 'newest' \| 'oldest' \| 'name' \| 'docs'`, `sortWorkspaces(list, key)` | name uses `Intl.Collator(intlLocale())`; ties fall back to `created_at` descending |
| `lib/taskPriority.ts` | `PRIORITY_TONE`, `priorityLabel(p)` | urgent `destructive`, high `chart-1`, normal `chart-5`, low `muted` (SP1 6.14 names this map as SP2's) |
| `lib/taskDue.ts` | `taskDue(task, now?)` returns `{ kind: 'none' \| 'overdue' \| 'today' \| 'tomorrow' \| 'later' \| 'done' \| 'cancelled'; text }` | local calendar-day arithmetic; Today and Tomorrow come from `Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' })` with the first letter upper-cased for Latin scripts (SP1 9.7); Overdue and Done are catalogue strings with `formatDayMonth` |
| `lib/formatters.ts` | adds `formatDayMonth(date)` | `Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric' })` |
| `hooks/usePeople.ts` | `usePeople(ids)` returns `{ nameOf(id), ready }` | reads `listUserDirectory('')` under the `['mention-search', '']` key `AssigneePicker` already uses; the current user reads `people.you`, an unknown id reads `people.someone` |
| `hooks/useTaskCounts.ts` | `useTaskCounts()`, `useTaskStats(filter)` | 6.4 |
| `hooks/useTaskActions.ts` | `useTaskActions(task)` returns `{ start, complete, reopen, cancel, remove }` | the five `useAppMutation`s that `TaskRow` and `KanbanCard` each repeat today; success invalidates `['tasks']`, failure raises `notify.error(readErrorMessage(e) ?? tasks.task_error)` |
| `hooks/useSharedItems.ts` | `useSharedItems()` | 8.4 |
| `lib/trashRows.ts` | `TrashRow`, `buildTrashRows(...)` | replaces `tenantTrashRows` (7.3) |
| `store/uiStore.ts` | adds persisted `workspacesSort: WorkspaceSortKey` (default `newest`) and `tasksView: 'list' \| 'board'` (default `list`) | `workspacesViewMode` already exists |
| `lib/capabilities.ts` | eight keys | section 10 |

Common to the four pages: `PageLayout` with `PageHeader` (one `h1`, one-sentence lead, at most one primary button), then toolbar, then `ResultSummary` where a page has one; toasts go through `notify` (SP1 6.25) instead of `sonner`; destructive confirms open on Cancel; every user-supplied name (workspace, task title, document, folder, person) is rendered with `dir="auto"` or inside `<bdi>`; counts and dates use `formatNumber`, `formatDate` and `formatDayMonth` only.

## 5. Workspaces (`/workspaces`)

### 5.1 Target in one paragraph
`PageLayout` → `PageHeader` (title, lead, primary New workspace) → toolbar → `ResultSummary` → grid or table. Default view is the card grid with a trailing create tile; the list view is a six-column table. Per-workspace hashed accent colours (`accentFor`) and the `border-s-[3px]` stripe are dropped: the canvas is monochrome and the type tile uses `FileTypeTile kind="workspace"`.

### 5.2 Layout
| Block | 1440 (content 1152) | 1180 (892) | 390 (358) |
|---|---|---|---|
| Header | h1 at the start, lead max 680; primary "New workspace" (Plus, `data-testid="new-workspace"`) at the end, `items-end` | same | button wraps under the lead, start-aligned |
| Toolbar | `SegmentedControl` All / Shared / Private with counts · `SearchInput` (`flex-[1_1_220px] max-w-[320px]`) · spacer · "Sort by" label + `Select` · `ViewModeToggle`; gap 12, wraps | same | three rows: segments; search at full width; sort Select (its label visually hidden at ≤800, still its accessible name) and toggle |
| Summary | `ResultSummary placement="below"`: "4 workspaces · 6 documents"; filtered: "Showing 2 of 4 workspaces" and Clear filters | same | same |
| Grid | `CardGrid min={300} gap={16}`: 3 columns | 2 columns | 1 column |
| Card | `interactiveCard`, padding 20, gap 16: top row (type tile 40, then `WorkspaceAccessBadge` and kebab); title `h2` 16/24 600 truncated link; description 14/20 muted truncated; usage block; footer (members, created) with `border-t pt-3.5` | same | same |
| Create tile | last grid cell, `CreateTile minHeight={214}`, only in grid view and when unfiltered | same | same, full width |
| List | `DataTable density="comfortable" minWidth={840}`: Workspace 220+ (tile 32, name 14/20 500, description 12/16 muted) · Access 140 · Documents 200 (count, 96px `Progress`, %) · Members 96 · Created 132 · actions 56 | fits | scrolls inside the card |

### 5.3 Components
SP1 parts: `PageLayout`, `PageHeader`, `SegmentedControl`, `SearchInput`, `Select`, `ViewModeToggle`, `ResultSummary`, `CardGrid`/`interactiveCard`, `CreateTile`, `DataTable`, `KebabMenu`, `FileTypeTile`, `Badge` (through `WorkspaceAccessBadge`, now 500 weight instead of `font-normal`), `EmptyState`, `TypedConfirmDialog`, `Button`, `notify`; existing `Progress` (6px track, `chart-1` fill, `aria-hidden` because the text beside it carries the number), `Skeleton`, `ErrorState`, `Dialog`.

Page-local (all under `components/workspaces/`):
| File | Props | Purpose |
|---|---|---|
| `WorkspaceCard.tsx` | `{ ws: Workspace; pct: number; menu: KebabItem[]; onUpload: () => void }` | grid card; empty workspaces show a 30px dashed row "No documents yet" with a ghost sm Upload (`relative z-[1]`, named `workspaces.upload_to`) |
| `workspaceColumns.tsx` | `useWorkspaceColumns({ pct, menuFor }): ColumnDef<Workspace>[]` | list columns; name cell is the row link (SP1 6.8) |
| `workspaceMenu.ts` | `workspaceMenu({ ws, user, t, handlers }): KebabItem[]` | Open workspace (`to`), Share…, Rename, Settings, separator, Delete workspace (destructive). Role rules: Share… and Rename need tenant admin or `ws.created_by === user.id`; Delete needs tenant owner or creator; Settings and Open are always present. Items a user may not use are not rendered |
| `RenameWorkspaceDialog.tsx` | `{ workspace: { id: string; name: string; description?: string } \| null; onOpenChange: (o: boolean) => void }` | edits the name; the PATCH sends the name and the workspace's current description (BB-211: a body without it clears the description), `useUpdateWorkspace`, `maxLength={120}`, `notify.success(workspaces.renamed)`, a failure through `notify.error` with the server's reason |
| `CreateWorkspaceDialog.tsx` | `{ open: boolean; onOpenChange: (o: boolean) => void }` | moved out of the route; the hard-coded "Cancel", "Create workspace", "Enter a name." go through `t()` |
Shared-file changes: `WorkspaceSettingsDialog` gains `focusSection?: 'members'` (scrolls the Members section into view and focuses its first control; the sections already exist in `WorkspaceSettingsSections`); `DashboardUploadDialog` gains `initialWorkspaceId?: string` (preselects the workspace). Both are optional props with tests.

### 5.4 Data mapping
| UI | Source | Status |
|---|---|---|
| Cards, rows, counts, created date | `getWorkspaces()` (`['workspaces']`, `staleTime` 60s); `document_count` and `member_count` pass through `Number()`; date is `created_at` (today shows `updated_at`) | EXISTS |
| All / Shared / Private and counts | client, `workspaceSharedCount(ws) > 0` | EXISTS |
| Sort (4 keys), filter (name or description) | client | EXISTS |
| "N documents" and "% of library" | client, `workspaceShares(allLoaded)` (share of the workspaces this user can see) | EXISTS |
| Create | `createWorkspace` | EXISTS |
| Rename | `useUpdateWorkspace` | EXISTS |
| Share…, Settings | `WorkspaceSettingsDialog` (`addWorkspaceMember`, roles, AI, storage, ownership) | EXISTS |
| Delete | `useDeleteWorkspace` behind `TypedConfirmDialog` (type the name, as the Danger zone does today) | EXISTS |
| Upload from an empty card | `DashboardUploadDialog` | EXISTS |

### 5.5 Behaviour
- State: tab and query are page state; sort (`workspacesSort`) and view (`workspacesViewMode`) persist. Counts on the segments are always the unfiltered totals; "filtered" means tab is not All or the query is not empty. Clear filters resets tab and query (not sort) and returns focus to the search field.
- Sort keys: Newest first (default), Oldest first, Name A–Z, Most documents. Filter is trim + case-insensitive `includes` on name and description; Esc clears it.
- Delete: when `Number(ws.document_count) > 0` the item raises `notify.error(workspaces.delete_blocked)` instead of opening the dialog; so does `Number(ws.folder_count) > 1` with `workspaces.delete_blocked_folders` (the server allows the one auto-created Root folder and refuses more: `DocumentCount == 0 && FolderCount <= 1`). A refusal that gets past the guards is reported by the delete mutation's `onError` through `notify.error` (the server's reason, else `workspaces.delete_error`); a failed rename likewise (`workspaces.update_error`). Otherwise the typed confirm runs, then `notify.success(workspaces.deleted)`; the list refreshes through the hook's invalidation.
- Keyboard: Tab visits the segments, search, sort, toggle, then per card the title link (its `::after` covers the card; focus halo on the card edge) and the kebab; Esc closes a menu and returns focus to its trigger; Space/Enter on a segment selects it.

### 5.6 Kept features
| Feature (today) | Home |
|---|---|
| Whole-card link to the workspace | stretched title link; the whole list row is a link the same way |
| `WorkspaceAccessBadge` (Private, Shared · N, tooltips) | card top row and the Access column |
| Filter on name and description | the toolbar `SearchInput` |
| Workspace settings dialog (members, AI, storage, ownership, danger zone) | kebab Settings (and Share…, which opens it on Members) |
| Italic "No description" placeholder | description line |
| "Create your first workspace" empty state | true-empty `EmptyState` (primary action) |
| Grid/list choice remembered | `workspacesViewMode`, now a two-button toggle |
| Test ids `new-workspace`, `workspace-row-<id>` | kept; new `workspace-card-<id>` |

### 5.7 States
Loading: the toolbar is not drawn until data arrives (as today); 6 skeleton cards in `CardGrid`, or 5 skeleton table rows. Error: `ErrorState` with Retry in place of the grid. True empty (no workspaces): `EmptyState size="lg"` dashed, "No workspaces yet", primary "Create your first workspace". No match: `EmptyState size="md"` dashed, title `workspaces.no_matches_query` (query inside `<bdi>`) or `no_matches_view` when only the tab filters, text, outline "Clear filters". Create dialog and the other dialogs keep their loading and error behaviour.

### 5.8 i18n and RTL
Keys in `common` (en / ar). Plural keys carry all six Arabic forms (`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`).
| Key | en | ar |
|---|---|---|
| `workspaces.tabs_label` | Workspace access | الوصول إلى مساحات العمل |
| `workspaces.tab_all` · `tab_shared` · `tab_private` | All · Shared · Private | الكل · مشتركة · خاصة |
| `workspaces.sort_label` | Sort by | ترتيب حسب |
| `workspaces.sort_newest` · `sort_oldest` · `sort_name` · `sort_docs` | Newest first · Oldest first · Name A–Z · Most documents | الأحدث أولًا · الأقدم أولًا · الاسم (أ–ي) · الأكثر مستندات |
| `workspaces.filter_placeholder` (changed) | Filter by name or description… | تصفية حسب الاسم أو الوصف… |
| `workspaces.n_workspaces` (plural) | {{count}} workspace · {{count}} workspaces | zero {{count}} مساحة عمل · one مساحة عمل واحدة · two مساحتا عمل · few {{count}} مساحات عمل · many {{count}} مساحة عمل · other {{count}} مساحة عمل |
| `workspaces.doc_count` (changed text) | {{count}} document · {{count}} documents | unchanged |
| `workspaces.result_all` | {{workspaces}} · {{documents}} | {{workspaces}} · {{documents}} |
| `workspaces.of_library` | {{pct}} of library | {{pct}} من المكتبة |
| `workspaces.no_docs` · `upload_to` | No documents yet · Upload to {{name}} | لا توجد مستندات بعد · رفع إلى {{name}} |
| `workspaces.created_on` · `tile_desc` | Created {{date}} · Group documents by team or project | أُنشئت {{date}} · جمّع المستندات حسب الفريق أو المشروع |
| `workspaces.more_for` | More actions for {{name}} | المزيد من الإجراءات لـ {{name}} |
| `workspaces.menu_open` · `menu_share` · `menu_rename` · `menu_settings` · `menu_delete` | Open workspace · Share… · Rename · Settings · Delete workspace | فتح مساحة العمل · مشاركة… · إعادة تسمية · الإعدادات · حذف مساحة العمل |
| `workspaces.rename_title` · `renamed` | Rename workspace · Renamed to “{{name}}” | إعادة تسمية مساحة العمل · أُعيدت التسمية إلى «{{name}}» |
| `workspaces.delete_title` · `deleted` | Delete this workspace? · Workspace deleted | حذف مساحة العمل هذه؟ · حُذفت مساحة العمل |
| `workspaces.delete_desc` | “{{name}}” will be hidden from everyone. Folders and documents must be removed first, and the app has no undo. | ستُخفى «{{name}}» عن الجميع. يجب إزالة المجلدات والمستندات أولًا، ولا يمكن التراجع من التطبيق. |
| `workspaces.delete_blocked` | “{{name}}” still holds {{documents}}. Move or delete them first. | لا تزال «{{name}}» تضم {{documents}}. انقلها أو احذفها أولًا. |
| `workspaces.delete_blocked_folders` | “{{name}}” still has folders. Delete or move them first. | لا تزال في «{{name}}» مجلدات. احذفها أو انقلها أولًا. |
| `workspaces.update_error` · `delete_error` | Couldn't update the workspace · Couldn't delete the workspace | تعذّر تحديث مساحة العمل · تعذّر حذف مساحة العمل |
| `workspaces.no_matches_query` · `no_matches_view` | No workspaces match “{{q}}” · No workspaces in this view | لا توجد مساحات عمل تطابق «{{q}}» · لا توجد مساحات عمل في هذا العرض |
| `workspaces.no_matches_desc` (changed) | Try another name, or clear the filters to see every workspace. | جرّب اسمًا آخر، أو امسح عوامل التصفية لعرض كل مساحات العمل. |
| `workspaces.create_submit` · `name_required` | Create workspace · Enter a name. | إنشاء مساحة العمل · أدخل اسمًا. |
The generic `filters.showing`, `filters.n_items` and `filters.clear` come from SP1 §9.8 and are not redefined here. Retired: `workspaces.filter_label` and `clear_filter` (replaced by SP1 `SearchInput` names), `no_matches_title`.

RTL: the grid, the table columns, the card top row and the toolbar order follow `dir` with no page code; the kebab opens with `align="end"` (mirrors); the Search icon sits at the inline start; the usage bar fills from the inline start; percentages and dates sit in `<bdi>` so "42%" does not reorder inside an Arabic sentence; the mixed-script sample name from the artboard (Latin, CJK, Hebrew, markup-like text) renders as escaped text under `dir="auto"` in title, row link, menu heading and the delete confirm.

### 5.9 Tests
- Unit `WorkspaceCard.test.tsx`: name, description or placeholder, badge, usage bar and %, the empty-workspace row and its Upload, link target, menu items per role (member, creator, tenant admin, tenant owner), the mixed-script name as text. `workspaceMenu.test.ts` (the role matrix), `workspaceSort.test.ts`, `workspaceAccess.test.ts` (string counts such as `"3"`, missing `shared_with_count` fallback, zero total). `RenameWorkspaceDialog.test.tsx`, `CreateWorkspaceDialog.test.tsx` (validation, Arabic labels).
- Unit `workspaces.page.test.tsx` (route component, mocked API): loading, error with Retry, true empty, no match (Clear filters returns focus to the field), tab counts, each sort key, view toggle persists, summary wording filtered and unfiltered, create tile hidden when filtered, list columns, delete blocked by documents, delete typed confirm, rename, Share… opens the dialog on Members, Upload opens the dialog with the workspace chosen.
- a11y: `expectNoAxeViolations` for grid, list, empty, menu open, in light, dark and RTL.
- E2E re-targets: 70-a11y "workspaces home" and "dark: workspaces home" (`getByText('Contracts')` still matches; scans must pass on the new DOM); 71-keyboard skip-link test on `/workspaces`. New journey in section 9.

## 6. Tasks (`/tasks`)

### 6.1 Target in one paragraph
Header with List/Board segments and New task; four compact stat cards; a toolbar with Assigned to me / Created by me / Approvals segments (All joins when the server can scope it, BB-210), an inline quick-add field and today's sort, priority and show-completed controls; one card holding the To do / In progress / Done groups (or the 3-column board); today's Approvals list as the last segment's panel. Completion is the row checkbox.

### 6.2 Layout
| Block | 1440 (1152) | 1180 (892) | 390 (358) |
|---|---|---|---|
| Header | h1 + lead at the start; at the end a `SegmentedControl` List / Board (icons List and Columns3 with labels) and primary New task (`new-task`) | same | actions wrap under the lead |
| Stats | `KpiCard density="compact"` ×4 in `grid-cols-4 gap-4` (Due today `foreground`, Overdue `destructive`, In progress `chart-5`, Done `chart-2`) | 4 columns (the 2-column break is at 1100px viewport) | 2 columns |
| Toolbar | segments with counts · quick add (`flex-[1_1_280px] max-w-[460px]`: field + outline Add) · spacer · Sort `Select` · Priority `Select` · `Switch` Show completed; wraps to two rows | two rows | one control per row; the segment track sits in an `overflow-x-auto` wrapper with 4px padding so it scrolls instead of overflowing |
| List | one card (radius 14): per group a 40px header (8px tone dot: To do `muted`, In progress `chart-5`, Done `chart-2`; 13px 600 name, `CountPill inline`; `bg-muted` at 45%), then rows. Row grid: 28 checkbox · title+meta `minmax(220px,1fr)` · document chip `minmax(160px,220px)` · due 120 · priority 88 · assignees 56 · kebab 32, gap 14, padding 10/16, inside an `overflow-x-auto` wrapper at `min-width` 800 (it scrolls whenever the content is narrower than 800, below about 1090px viewport with the rail open) | fits (892) | at ≤640 rows stack: `[28px 1fr 32px]` with checkbox, title+meta, kebab; document chip, due, priority and assignees wrap on a second line under the title |
| Board | 3 equal columns, gap 16, each a `bg-muted/60` radius-14 lane (padding 12, gap 10) of radius-10 cards (padding 14) | 3 columns | 1 column, lanes stacked |
| Approvals | selecting the Approvals segment hides stats, quick add, sort, priority, show-completed and List/Board; the panel shows a `SegmentedControl size="sm"` Pending / Completed / All and the approval rows | same | rows wrap their actions |

### 6.3 Components
SP1 parts: `PageLayout`, `PageHeader`, `SegmentedControl` (counts, icons), `KpiCard` compact, `Select`, `Switch`, `Checkbox size="lg"` (18px), `StatusBadge`, `CountPill`, `AvatarStack`/`Avatar`, `FileTypeTile` (document chip), `KebabMenu`, `EmptyState`, `ConfirmDialog`, `notify`, existing `Input`, `Button`, `Skeleton`, `ErrorState`, `Dialog`. Unchanged and reused: `TaskCreateDialog`, `TaskDetailDrawer`.

Page-local (under `components/tasks/`):
| File | Props | Purpose |
|---|---|---|
| `TaskStats.tsx` | `{ stats?: { dueToday: number; overdue: number; inProgress: number; done: number }; capped: boolean; isError: boolean }` | the four `KpiCard`s (`value` undefined while loading, `isError` as KpiCard defines them); when `capped`, Due today and Overdue carry the hint `tasks.stat_capped` |
| `TaskQuickAdd.tsx` | `{ onAdd: (title: string) => Promise<void> }` | label "New task title" (sr-only), 36px field, Enter or Add submits, Add disabled while empty or pending, keeps focus in the field |
| `TaskList.tsx` | `{ tasks: Task[]; showCompleted: boolean; onToggleCompleted: () => void; onOpen: (id: string) => void; nameOf: (id: string) => string }` | the grouped card; groups To do = `open`, In progress = `in_progress`, Done = `done` and `cancelled` (as the kanban does today); `data-testid="task-table"` on the card |
| `TaskRow.tsx` | `{ task: Task; nameOf; onOpen }` | grid or stacked row (checkbox, title button, meta, document chip, `TaskDue`, priority `StatusBadge`, `AvatarStack` of assignees with the name `tasks.assigned_to`, `TaskRowMenu`) |
| `TaskBoard.tsx`, `TaskCard.tsx` | same props | `data-testid="task-kanban"`, lanes `col-open`, `col-in-progress`, `col-done` |
| `TaskDue.tsx` | `{ task: Task }` | text from `taskDue`; overdue = destructive, 500, `AlertCircle` 14px (lateness never rests on colour alone, QA SD-20); Today 600 and Tomorrow 500 in foreground |
| `TaskRowMenu.tsx` | `{ task: Task; onOpen: () => void }` | `KebabMenu` named `tasks.row_more`: Open details, Start (when `open`), Complete or Reopen, Cancel task (when not finished), separator, Delete (destructive; owns its `ConfirmDialog`); actions from `useTaskActions` |
| `ApprovalsPanel.tsx` | none | `ApprovalsSection` moved out of the route, restyled (6.7) |
Task title is the row's primary control: a `<button>` (`task-open-<id>`) opening `TaskDetailDrawer`, with the SP1 stretched-cover pattern; the checkbox, document chip and kebab sit above it (`relative z-[1]`). The document chip is a `Link` to the first linked document (`task-doc-link-<id>`), with "+N" when more are linked; the drawer lists all.

### 6.4 Data mapping
| UI | Source | Status |
|---|---|---|
| Groups, rows, board | `listTasks({ filter, priority, include_completed, sort, limit: 50, offset })`, key `taskKeys.list(params)` | EXISTS |
| Segment counts | `listTasks({ filter, limit: 1 }).total` for the inactive filter (open tasks only); the active filter takes its total from the stats query; Approvals count = pending `getMyTasks({ status: 'pending' })` length | EXISTS |
| Stats | In progress = `listTasks({ filter, status: 'in_progress', limit: 1 }).total`; Done = `listTasks({ filter, status: 'done', limit: 1 }).total` (a `status` overrides the open-only default); Due today and Overdue are counted client-side over `listTasks({ filter, limit: 100 })` (open and in-progress tasks; the service clamps `limit` to 100) and annotated with `tasks.stat_capped` when `total > 100` | EXISTS (approximate past 100, see BB-208) |
| All segment | `filter: 'all'` exists, but the service applies no visibility predicate to it, so it lists every task in the tenant to any caller (DEF-03) | HIDDEN, BB-210 |
| Quick add | `createTask({ title, assignee_ids: [me.id] })` (the service does not default the assignee; the create dialog sends the same) | EXISTS |
| New task, detail drawer | `TaskCreateDialog`, `TaskDetailDrawer` | EXISTS |
| Check, uncheck | `completeTask`, `reopenTask` | EXISTS |
| Start, Cancel, Delete | `startTask`, `cancelTask`, `deleteTask` | EXISTS |
| Names of creator and assignees | `usePeople(ids)`; tasks carry ids only | EXISTS (see BB-209) |
| Approvals | `getMyTasks({ status })`, `signalStep(instance_id, 0, outcome, opts)` | EXISTS |
| Board drag and drop | not drawn in the canvas | not built |

### 6.5 Behaviour
- Segments: Assigned to me → `filter: 'mine'`, Created by me → `'created'`, Approvals → the workflow-task panel; `Capable cap="tasks.allFilter"` adds All → `'all'` once BB-210 ships. `?tab=` keeps today's values (`my`, `created`, `approvals`) and only seeds the state. Changing a segment, priority, sort or show-completed resets `offset` to 0.
- Completion: the checkbox is named "Mark as done: {title}" and, once checked, "Mark as not done: {title}". Checking calls `completeTask`, unchecking `reopenTask`; it is not optimistic: the box stays disabled with `aria-busy` while the call runs, then the `['tasks']` family is invalidated (this also refreshes the topbar badge and the dashboard card). A failed call raises `notify.error(readErrorMessage(e) ?? tasks.task_error)`.
- Done and cancelled rows: title struck through and muted; the due cell reads "Done · {Mon D}" (from `completed_at`, else `due_at`) or the Cancelled badge. A done group is always drawn; with Show completed off it holds the line "Completed tasks are hidden." and a ghost sm "Show completed" that flips the same Switch.
- Quick add: Enter or Add creates the task for the current user, clears the field, shows `notify.success(tasks.added)` and invalidates; on failure the text stays and `notify.error` shows the server message.
- Row meta line (12/16 muted, truncated): `from_you` when creator and sole assignee are the current user; `you_asked` ("You asked Priya Nair", "+N" for more) when the user created it for others; `from_person` otherwise; `from_workflow` when `source === 'workflow'`; then " · " and the task description when there is one (today's description preview).
- Priority label: `normal` is now "Medium" (all places: badge, filter, create dialog); the `prio_*_badge` keys are retired and the badge shows `prio_*` through `StatusBadge` with `PRIORITY_TONE`.
- Paging: 50 per page; the footer inside the card shows "{from}–{to} of {total}" and Previous / Next (outline sm) in a `<nav aria-label>`; group counts are counts within the page.
- Keyboard: Tab order per row is checkbox, title button, document chip, kebab; Space toggles the checkbox; Enter on the title opens the drawer; the quick-add field takes Enter.

### 6.6 Kept features
| Feature (today) | Home |
|---|---|
| My tasks and Created by me tabs | the first two segments |
| Approvals tab: approve, reject, delegate, View flow, Pending / Completed / All filter | the Approvals segment and `ApprovalsPanel` |
| Sort (due, priority, newest), priority filter, Show completed | toolbar `Select`, `Select`, `Switch` |
| Server paging (50) | card footer |
| Table and kanban views | List and Board segments (`view-table`, `view-kanban` ids kept) |
| Start, Complete, Reopen, Cancel, Delete with confirm | checkbox (complete, reopen) and the row or card `KebabMenu` |
| Detail drawer (comments, activity, assignees, documents) | the title button |
| Deep link to the first linked document, overdue emphasis, description preview | document chip, `TaskDue`, row meta line |
| `?tab=` deep link from the dashboard's Awaiting approval card | unchanged (`approvals`) |

### 6.7 States
- Loading: four `KpiCard` skeletons; the card shows 6 skeleton rows (list) or 3 skeleton lanes (board); `aria-busy` on the card.
- Error: `ErrorState` with Retry replaces the groups (the stale list must not render beside it, as `ux-error-states` asserts) and the stats show SP1's failed state.
- True empty (the filter holds no tasks at all, no priority filter, completed hidden, nothing finished either): `EmptyState size="lg"` dashed, "No open tasks", the canvas text, primary "Create a task" (opens `TaskCreateDialog`). When nothing is open but finished tasks exist, the existing "You're all caught up" copy (`empty_mine_all`) is shown with a ghost "Show completed". The Created-by-me variants keep `empty_created*`.
- No match (priority filter set, nothing returned): `EmptyState size="md"` dashed, "No tasks match these filters", outline "Clear filters" (resets priority and show-completed).
- Approvals: loading skeleton rows, `ErrorState` with Retry, and `tasks.no_approvals` / `no_approvals_desc` as the empty state. Each row (`ApprovalRow`): step name 14/20 500, meta line "on {document}" · "Assigned {relative}" · "due {relative}" (document title as text because the workflow task carries no workspace id), a `StatusBadge` (pending `chart-5`, approved `chart-2`, rejected `destructive`, delegated `chart-3`, escalated `chart-4`), and for pending rows Approve (primary sm, `approve-<id>`), Reject (outline sm, `reject-<id>`), Delegate (ghost sm, `delegate-<id>`) and the View flow link. The delegate dialog and `signalStep` calls are unchanged; today's missing `tasks.status_pending|approved|rejected|delegated|escalated` keys (the badges currently show the raw key) are added.

### 6.8 i18n and RTL
Keys in `common` (en / ar); unchanged keys are not listed.
| Key | en | ar |
|---|---|---|
| `tasks.tab_my` (changed) · `tab_all` (used once BB-210 ships) | Assigned to me · All | المسندة إليّ · الكل |
| `tasks.layout_label` · `view_list` · `view_board` | Layout · List · Board | طريقة العرض · قائمة · لوحة |
| `tasks.stat_due_today` · `stat_overdue` · `stat_in_progress` · `stat_done` | Due today · Overdue · In progress · Done | مستحقة اليوم · متأخرة · قيد التنفيذ · منجزة |
| `tasks.add_label` | New task title | عنوان المهمة الجديدة |
| `tasks.add_placeholder` · `add` · `added` | Add a task for yourself and press Enter · Add · Task added | أضف مهمة لنفسك ثم اضغط Enter · إضافة · أُضيفت المهمة |
| `tasks.col_open` (changed) | To do | للتنفيذ |
| `tasks.nothing_here` · `completed_hidden` | Nothing here. · Completed tasks are hidden. | لا شيء هنا. · المهام المكتملة مخفية. |
| `tasks.mark_done` · `mark_undone` | Mark as done: {{title}} · Mark as not done: {{title}} | وضع علامة «منجزة»: {{title}} · إزالة علامة «منجزة»: {{title}} |
| `tasks.from_you` · `from_person` · `you_asked` · `from_workflow` | Your own task · From {{name}} · You asked {{name}} · From a workflow | مهمتك الخاصة · من {{name}} · طلبتَ من {{name}} · من سير عمل |
| `tasks.unassigned` · `assigned_to` | Unassigned · Assigned to {{names}} | غير مسندة · مسندة إلى {{names}} |
| `tasks.due_none` · `due_overdue` · `due_done` · `cancelled_badge` | No due date · Overdue · {{date}} · Done · {{date}} · Cancelled | بلا تاريخ استحقاق · متأخرة · {{date}} · أُنجزت · {{date}} · ملغاة |
| `tasks.row_more` | More actions for {{title}} | المزيد من الإجراءات لـ {{title}} |
| `tasks.prio_normal` (changed) · `prio_urgent` · `prio_high` · `prio_low` (now capitalised, badge reuses them) | Medium · Urgent · High · Low | متوسطة · عاجلة · مرتفعة · منخفضة |
| `tasks.stat_capped` | Based on the first 100 open tasks | بناءً على أول 100 مهمة مفتوحة |
| `tasks.empty_title` · `empty_text` · `create_first` | No open tasks · When someone asks you to review, approve or follow up on a document, the task shows up here. · Create a task | لا توجد مهام مفتوحة · عندما يطلب منك أحد مراجعة مستند أو الموافقة عليه أو متابعته، تظهر المهمة هنا. · إنشاء مهمة |
| `tasks.no_match` | No tasks match these filters | لا توجد مهام تطابق عوامل التصفية هذه |
| `tasks.pages_range` | {{from}}–{{to}} of {{total}} | {{from}}–{{to}} من {{total}} |
| `tasks.approvals_status` | Approval status | حالة الموافقات |
| `tasks.status_pending` · `status_approved` · `status_rejected` · `status_delegated` · `status_escalated` | Pending · Approved · Rejected · Delegated · Escalated | في الانتظار · موافق عليها · مرفوضة · مفوّضة · مصعّدة |
| `tasks.approval_on` · `approval_assigned` · `approval_due` | on {{title}} · Assigned {{when}} · due {{when}} | على {{title}} · أُسندت {{when}} · تستحق {{when}} |
| `tasks.approved_toast` · `rejected_toast` · `task_error` | Approval recorded · Rejection recorded · Could not update the task | سُجّلت الموافقة · سُجّل الرفض · تعذّر تحديث المهمة |
| `tasks.delete_desc` · `delegate_desc` (were template literals) | “{{title}}” will be removed from every inbox. Its comments and activity go with it. · Pass “{{step}}” to another user. | سيُزال «{{title}}» من كل صناديق الوارد مع تعليقاته ونشاطه. · تمرير «{{step}}» إلى مستخدم آخر. |
| `people.you` · `people.someone` | You · Someone | أنت · شخص ما |
Retired: `tasks.table_view`, `kanban_view`, `prio_*_badge` (`tasks.views` stays as the name of the segment group).

RTL: checkbox, title and kebab follow the inline direction; stat tiles keep icon-before-number order; the board lane order mirrors (To do at the inline start); overdue and due text sits in `<bdi>`; the sort `Select` and quick-add field mirror; the document chip truncates at its inline end; avatars overlap toward the inline end (SP1 6.16).

### 6.9 Tests
- Unit: `taskDue.test.ts` (none, overdue, today, tomorrow, later, done, cancelled; midnight boundaries; en and ar); `TaskStats.test.tsx` (values, the capped hint, loading, failed); `TaskQuickAdd.test.tsx` (Enter, Add disabled, failure keeps text); `TaskRow.test.tsx` (grouping inputs, checkbox complete and reopen, aria names, kebab items per status, delete confirm, tolerates a task without `assignees` or `documents`, which the E2E mocks omit); `TaskBoard.test.tsx`; `ApprovalsPanel.test.tsx` (approve, reject, delegate, filters, status labels); `useTaskCounts.test.ts` (request shapes). `tasks.page.test.tsx`: segment switching, no All segment while the capability is off, `?tab=` seeding, Show completed, paging, loading, error never beside stale rows, true empty, caught-up empty, no match.
- Retargeted unit tests: `-tasks.tab-search.test.tsx` (plus a case that `tab=all` is dropped while the capability is off), `ux-error-states.test.tsx` (still asserts Retry and no `task-table`).
- a11y: list, board, approvals, empty, in light, dark and RTL; priority and due never depend on colour alone.
- E2E: 50-tasks keeps all its ids; 46 unchanged (`tab-approvals`, `approve-`, `reject-`, `delegate-` kept); 71 "task completes via keyboard" now finds the checkbox by role and name and presses Space; 70 "tasks inbox" scan.

## 7. Trash (`/trash`)

### 7.1 Target in one paragraph
One selectable table of everything the viewer can restore. Members see the documents they deleted. Admins see two segments, "Deleted by anyone" (tenant-wide documents plus folder cohorts, default) and "Deleted by me", which replace today's three tabs. Selecting rows swaps the toolbar for a `SelectionBar`. Restore raises a toast that offers "Open", not Undo (canvas divergence, 7.5). The canvas's 30-day countdown, summary and lead sentence are left out (no backend, BB-201).

### 7.2 Layout
| Block | 1440 (1152) | 1180 (892) | 390 (358) |
|---|---|---|---|
| Header | h1 + lead (`trash.desc_member`, `desc_admin`, or the `?workspace=` scope line with its "Show all trash" link); admin only: outline destructive "Empty trash" (Trash2, `empty-trash`) at the end, hidden on a scoped view | same | button wraps under the lead |
| Banner | admin, only when empty folders exist: `CleanupBanner` full width under the header (radius 10, 1px border, `bg-muted/40`, text 12/16 muted + ghost sm "Clean up", `empty-folder-cleanup`) | same | text wraps above the button |
| Toolbar, nothing selected | admin: `SegmentedControl` Deleted by anyone / Deleted by me · `SearchInput` (`flex-[1_1_240px] max-w-[320px]`) · spacer · `ResultSummary placement="inline"` "N items"; member: search first, no segments | same | segments, then search at full width, then the summary |
| Toolbar, rows selected | `SelectionBar`: "N selected" · Clear (ghost sm) · Restore (outline sm) · admin Delete forever (destructive sm) or member Remove from my trash (outline sm) | same | actions wrap under the label |
| Table | `DataTable density="comfortable" minWidth={720}`: select 44 · Name (rest, min 240) · Deleted by 170 · Deleted 120 · actions 176 (admin) or 140 (member) | fits | scrolls inside the card |
| Footer | "Load more" (outline sm) in the table frame when `hasNextPage` | same | same |

### 7.3 Components
SP1 parts: `PageLayout`, `PageHeader`, `SegmentedControl`, `SearchInput`, `ResultSummary`, `DataTable` (selection, `footer`), `SelectionBar`, `Checkbox`, `FileTypeTile`, `Avatar`, `LifecycleBadge` (legal hold), `StatusBadge`, `KebabMenu`, `EmptyState`, `ConfirmDialog`, `TypedConfirmDialog`, `notify`, `Button`. Page-local (under `components/trash/`):
| File | Props | Purpose |
|---|---|---|
| `TrashTable.tsx` | `{ rows: TrashRow[]; canManage: boolean; selected: ReadonlySet<string>; onSelectedChange: (next: Set<string>) => void; actions: TrashActions; hasNextPage: boolean; loadingMore: boolean; onLoadMore: () => void; emptyState: ReactNode; isLoading: boolean }` | builds the columns; row ids are `TrashRow.key` |
| `TrashRowActions.tsx` | `{ row: TrashRow; canManage: boolean; busy: boolean; actions: TrashActions }` | Restore (ghost sm, text, hidden for a non-restorable folder) and the trash icon button (ghost sm icon, destructive): admin = Delete forever, member = Remove from my trash. Admin rows the viewer deleted and has not cleared also get a `KebabMenu` with Remove from my trash |
| `TrashLocation.tsx` | existing props plus `bare?: boolean` | `bare` returns plain text in `<bdi>` for the meta line; the icon form is kept for other callers |
| `CleanupBanner.tsx` | `{ count: number; truncated: boolean; busy: boolean; onClean: () => void }` | the maintenance line |
| `useTrashActions.ts` | `useTrashActions(): TrashActions` with `restore(rows)`, `purge(rows)`, `clear(rows)` and `emptyAll()` | runs `runBatched` (concurrency 5) over the per-kind client calls, invalidates `invalidateTrash`, `invalidateDocuments` and `['folders']`, reports through `notify` |
`lib/trashRows.ts`:
```ts
type TrashRow = { key: string /* 'doc:<id>' | 'folder:<id>' */; kind: 'document' | 'folder'; id: string; name: string; mime?: string
  workspaceId: string; folderId?: string; sizeBytes?: number; cohortDocs?: number; deletedBy?: string; deletedById?: string
  deletedAt?: string; legalHold: boolean; userCleared: boolean; restorable: boolean; isPrivate: boolean; mine: boolean }
function buildTrashRows(p: { view: 'anyone' | 'me'; canManage: boolean; meId: string; adminDocs: TrashEntry[]; myDocs: TrashEntry[]
  folders: TrashedFolder[]; workspaceScope?: string }): TrashRow[]  // newest deletion first; rows without a date last
```
Member: `myDocs`. Admin, anyone: `adminDocs` plus `folders` (a document is `mine` when its id is in `myDocs`). Admin, me: `myDocs` plus folders whose `deleted_by` is `meId`. The `?workspace=` scope filters by `workspaceId`; `legalHold` is `normalizeLifecycleState(lifecycle_state) === 'legal_hold'` (SP1 section 5). No de-duplication is needed any more, so `tenantTrashRows` is retired; its three tests (`routes/_authenticated/__tests__/trashRows.test.ts`) move to `lib/__tests__/trashRows.test.ts` as view cases (a cleared-by-user row stays visible under "anyone" with its badge).

### 7.4 Data mapping
| UI | Source | Status |
|---|---|---|
| Member list | `useMyTrash()` (`['my-trash']`, `listMyTrash`, token paging with the repeat-cursor guard) | EXISTS |
| Admin list | `listTrash` infinite query `['admin-trash']` | EXISTS (admin) |
| Folder cohorts | `listTrashedFolders` `['admin-trash-folders']` | EXISTS (admin only); member folders HIDDEN, BB-202 |
| Name, size, deleted date, legal hold, cleared-by-user | `TrashEntry` fields (`title`, `total_size_bytes`, `deleted_at`, `lifecycle_state`, `user_cleared`) | EXISTS |
| Deleted by | documents `deleted_by_name ?? created_by_name`; folders carry an id only, so the cell shows the viewer's own name when it matches and "—" otherwise | PARTIAL, BB-209 |
| "From" location | `useTrashLocations(rows)`: workspace name plus the immediate folder, at most 25 folder lookups; degrades to workspace alone, then "—" | EXISTS (no full path, BB-209) |
| Restore | member `restoreMyTrash`; admin `restoreFromTrash`; folders `restoreFolderFromTrash` | EXISTS |
| "Open" after a restore | router navigation to the document or the folder in its workspace | EXISTS |
| Delete forever (admin) | `purgeFromTrash`, `purgeFolderFromTrash` | EXISTS |
| Remove from my trash | `clearFromMyTrash` (hides the row, destroys nothing) | EXISTS |
| Member Delete forever | none | HIDDEN, BB-203 |
| Empty trash | `emptyTrash` (tenant-wide, reports skipped items) | EXISTS (admin) |
| Empty-folder cleanup | `listEmptyFolders`, `cleanupEmptyFolders` | EXISTS (admin) |
| Removed-for-good countdown, "removed within 3 days" summary, "30 days" copy | none | HIDDEN, BB-201 |

### 7.5 Behaviour
- **Selection:** by `TrashRow.key`; the header checkbox selects every rendered row (the loaded ones, after filters). Changing the segment, query or scope, or a refetch, prunes the selection to rows still shown, so a bulk action never reaches a hidden row. Clear returns focus to the select-all checkbox. Shift-click ranges are not added (`shiftKey` is ignored here).
- **Filter:** trim + case-insensitive `includes` on name over the loaded rows. Summary: `filters.n_items`, or `trash.summary_more` ("50+ items") while more pages exist. A count with a "+" (here, the Empty trash figure and the empty-folder banner and cleanup confirm) is built by `isolateCount` (`lib/bidi.ts`) and interpolated as `{{figure}}`, so the "+" stays behind the digits in a right-to-left sentence; plural strings keep `count` for the form. "Clear filters" clears query and returns the segment to its default.
- **Restore** (row or bar): runs per kind; one item toasts `trash.restored_to` ("Restored “X” to Workspace › Folder", or `restored_one` when the location is unresolved); several toast `trash.restored_many`. A bulk Restore acts on the restorable rows only (a legacy folder without a cohort is never attempted) and is disabled when none is restorable. Default: no Undo (the canvas draws one): undoing a restore would be a second delete, audited against whoever pressed Undo rather than the original deleter, and refused once a document comes under legal hold. Instead a one-item success toast carries the action "Open" (`notify.success` with `action`, SP1 6.25; 8 seconds), which goes to the restored document or to its folder in the workspace; a several-item toast has no action. A partial failure toasts `trash.restore_partial`. The user may override at review.
- **Delete forever (admin):** a row opens `TypedConfirmDialog` (type the document title, the existing `purge_doc_*` copy; type the folder name for a folder, `purge_folder_*`). The bar opens one `TypedConfirmDialog` for the selection where the word to type is `DELETE`, then purges with `runBatched`; the result toast reports `purged_many` and, when the server refused items under legal hold or retention, `purged_skipped` (kept from `emptyTrash`'s `skipped` handling). Empty trash keeps its `EMPTY` typed confirm and success or `notify.warning` toast.
- **Remove from my trash:** one `ConfirmDialog` (row or selection) with the honest copy: not erased, an administrator can still recover it (`my_trash.clear_*`, `trash.bulk_remove_*`); never the words "permanent", "forever" or "cannot be undone", and it never calls an admin route.
- **Keyboard:** Space toggles a row checkbox; Tab order per row is checkbox, location link, Restore, delete button, kebab; Esc closes dialogs; dialogs return focus to the control that opened them.

### 7.6 Kept features
| Feature (today) | Home |
|---|---|
| Member "My trash": Restore, Remove from my trash with honest copy | the member view of the same table |
| Admin tabs My trash, Folders, Deleted by other people | segments: My trash is "Deleted by me"; Folders and Others are inside "Deleted by anyone" as folder and document rows |
| Cohort folder Restore (hidden when `restorable` is false), purge, private-folder lock | folder rows; Lock 12px with the `trash.private` name after the folder name |
| "cleared by user" badge and its hint | `StatusBadge tone="muted"` after the name, the hint as its `title` and `aria-describedby` |
| Legal-hold badge | `LifecycleBadge state="legal_hold"` |
| Typed confirms (document title, folder name, `EMPTY`), Empty trash with the skipped report | same dialogs; Empty trash stays in the header |
| Empty-folder cleanup | `CleanupBanner` |
| `?workspace=` scope and "Show all trash" | the header lead |
| Original location (workspace and folder) | the meta line; the workspace part links to `/workspaces/$workspaceId` as the title did |
| Load more with the repeat-cursor guard | the table footer |
| Test ids | `trash-row-<id>` (admin documents), `my-trash-row-<id>` (member documents), `trash-folder-row-<id>`, `trash-restore-<id>`, `trash-purge-<id>`, `trash-folder-restore-<id>`, `trash-folder-purge-<id>`, `empty-trash`, `empty-trash-confirm`, `trash-purge-confirm`, `trash-folder-purge-confirm`, `cleanup-empty-folders`, `empty-folder-cleanup` stay; the tab and section ids (`trash-tab-*`, `my-trash-section`, `tenant-trash-section`, `trash-folders-section`) go with the tabs |

### 7.7 States
Loading: 5 skeleton rows, `aria-busy`. Error: `ErrorState` with Retry when the viewer's primary list fails; when only the admin folder list fails, a `role="alert"` line "Couldn't load deleted folders" with Retry sits above the table and the document rows still show (today that failure is silent). True empty (the default view has no rows and no query): `EmptyState size="lg"` dashed, "Trash is empty", replacing toolbar and table; "Empty trash" is disabled. Empty "Deleted by me" while others' deletions exist: the table's own empty line (`my_trash.empty`). No match: the table's empty line `trash.no_match` with an outline "Clear filters". Working: row buttons disable while their call runs; the bar disables while a batch runs.

### 7.8 i18n and RTL
Keys in `common` (en / ar).
| Key | en | ar |
|---|---|---|
| `trash.seg_label` · `seg_anyone` · `seg_me` | Deleted by · Deleted by anyone · Deleted by me | حُذف بواسطة · حذفه أي شخص · حذفته أنا |
| `trash.search_label` · `search_placeholder` | Filter trash · Filter by name… | تصفية المهملات · تصفية حسب الاسم… |
| `trash.summary_more` · `col_name` | {{figure}} items · Name | {{figure}} عنصر · الاسم |
| `trash.meta` · `meta_folder` · `meta_folder_empty` | From {{location}} · {{size}} · From {{location}} · {{documents}} · From {{location}} · Empty folder | من {{location}} · {{size}} · من {{location}} · {{documents}} · من {{location}} · مجلد فارغ |
| `trash.cleared_badge` | Cleared by user | مسحه المستخدم |
| `trash.restore_named` · `delete_named` · `remove_named` | Restore {{name}} · Delete {{name}} forever · Remove {{name}} from my trash | استعادة {{name}} · حذف {{name}} نهائيًا · إزالة {{name}} من مهملاتي |
| `trash.delete_permanently` (changed text) | Delete forever | حذف نهائي |
| `trash.restored_to` · `restored_one` · `restored_many` | Restored “{{name}}” to {{location}} · Restored “{{name}}” · Restored items: {{count}} | تمت استعادة «{{name}}» إلى {{location}} · تمت استعادة «{{name}}» · العناصر المستعادة: {{count}} |
| `trash.restore_partial` | Restored {{done}} of {{total}}; {{failed}} failed. | تمت استعادة {{done}} من {{total}}؛ فشلت {{failed}}. |
| `trash.open_restored` | Open | فتح |
| `trash.bulk_remove_title` · `bulk_remove_desc` | Remove the selected items from your trash? · They no longer appear in your trash. They are not erased: an administrator can still recover them. | إزالة العناصر المحددة من مهملاتك؟ · لن تظهر في مهملاتك بعد الآن. لم تُمحَ، ولا يزال بإمكان المسؤول استعادتها. |
| `trash.bulk_purge_title` · `bulk_purge_desc` · `bulk_purge_input` | Delete the selected items forever? · Selected items: {{count}}. They are removed right away, including their files in object storage. Items under legal hold or retention are skipped. This cannot be undone. Type DELETE to confirm. · Type DELETE | حذف العناصر المحددة نهائيًا؟ · العناصر المحددة: {{count}}. تُحذف فورًا مع ملفاتها في التخزين. تُتخطى العناصر الخاضعة لحجز قانوني أو احتفاظ. لا يمكن التراجع. اكتب DELETE للتأكيد. · اكتب DELETE |
| `trash.purged_many` · `purged_skipped` | Permanently deleted {{done}} of {{total}} · Skipped (legal hold or retention): {{count}} | حُذف نهائيًا {{done}} من {{total}} · تم التخطي (حجز قانوني أو احتفاظ): {{count}} |
| `trash.purge_folder_desc` (was a template literal) | This permanently deletes “{{name}}”, every subfolder deleted with it and its documents ({{documents}}), including their files in object storage. This cannot be undone. Type the folder name to confirm. | سيُحذف «{{name}}» نهائيًا مع كل مجلد فرعي حُذف معه ومستنداته ({{documents}}) بما في ذلك ملفاتها في التخزين. لا يمكن التراجع. اكتب اسم المجلد للتأكيد. |
| `trash.empty_trash_desc` · `emptied` (were template literals) | This permanently deletes everything in the trash (folders: {{folders}}, documents: {{documents}}), including their files in object storage. Items under legal hold or active retention are skipped. This cannot be undone. Type EMPTY to confirm. · Emptied the trash: {{folders}} folders and {{documents}} documents deleted | سيُحذف نهائيًا كل ما في المهملات (المجلدات: {{folders}}، المستندات: {{documents}}) بما في ذلك ملفاتها في التخزين. تُتخطى العناصر الخاضعة لحجز قانوني أو احتفاظ نشط. لا يمكن التراجع. اكتب EMPTY للتأكيد. · تم إفراغ المهملات: حُذف {{folders}} من المجلدات و{{documents}} من المستندات |
| `trash.empty_title` · `empty_text` | Trash is empty · Anything you delete shows up here, in case you need it back. | المهملات فارغة · يظهر هنا كل ما تحذفه تحسبًا لحاجتك إليه. |
| `trash.no_match` · `folders_load_failed` | Nothing in the trash matches these filters. · Couldn't load deleted folders. | لا شيء في المهملات يطابق عوامل التصفية هذه. · تعذّر تحميل المجلدات المحذوفة. |
Retired once unused: `trash.tab_*`, `others_*`, `all_empty`, `folders_empty` and the old column keys (a unit test lists unused `trash.*` keys).

RTL: the select column and Name sit at the inline start and the actions at the inline end; the "›" between workspace and folder is mirrored (`rtl:rotate-180`, as today); dates and sizes sit in `<bdi>`; the typed words `DELETE` and `EMPTY` and the input that takes them are `dir="ltr"`; the restore toast opens at the inline end (SP1 6.25); the selection label and its six Arabic count forms come from `selection.count`.

### 7.9 Tests
- Unit: `lib/__tests__/trashRows.test.ts` (member, anyone, me, workspace scope, newest first, undated last, `mine`, a cleared-by-user row stays under anyone, folders by `deleted_by`); `TrashTable.test.tsx` (columns, select-all and indeterminate, row names "Select {name}", selection pruned when the filter hides a row, location degrade, meta for folders); `TrashRowActions.test.tsx` (admin versus member controls and accessible names, non-restorable folder hides Restore, the kebab only on the viewer's own uncleared documents); `useTrashActions.test.ts` (per-kind calls, partial failure, the "Open" action on a one-item restore and none on several, no Undo, skipped report, and that the member path never reaches an admin route); `trash.page.test.tsx`: **member** (the five assertions of today's `MyTrashSection.test.tsx`, retargeted: lists, restores through the per-user route, removes through the per-user route and never calls `purgeFromTrash`, the dialog never says permanent, the empty copy, the repeat cursor stops paging) and **admin** (segments, folder rows, typed confirms for document, folder, bulk and Empty trash, the skipped toast, cleanup banner, scope line, Load more, a failing folder list, selection bar and focus return, true empty and no match).
- Retired with the code they test: `MyTrashSection.test.tsx` and the old `routes/_authenticated/__tests__/trashRows.test.ts` (their cases migrate as above). Kept: `trashLocation.test.tsx` (plus a `bare` case).
- a11y: table with a selection, selection bar, each dialog, empty and no-match states, in light, dark and RTL.
- E2E: 72-rtl-geometry (`/trash` at 1440 and 768 with the richer mock, and the h1 punctuation test untouched); 70-a11y gains a trash scan; new journey in section 9.

## 8. Shared with me (`/shared-with-me`)

### 8.1 Target in one paragraph
One flat table of documents and folders shared with the viewer, newest first, with the sharer, the viewer's access level and the date, a type segment, a name filter and a people filter. Today's two card grids (documents, then folders grouped by workspace) are replaced. The invitation banner, the "Workspaces" segment, the "New" badge and the row menu are hidden until their backend exists (BB-204 to BB-207).

### 8.2 Layout
| Block | 1440 (1152) | 1180 (892) | 390 (358) |
|---|---|---|---|
| Header | h1 + lead, no actions | same | same |
| Banners | invitation banner hidden (BB-207); `role="alert"` partial-load banner when one source failed (card, padding 14/16, text + ghost sm Retry) | same | same |
| Columns | main column (`min-w-0 flex-1`, gap 16) and, from 1320px viewport, the People card at the inline end, 300px wide | one column | one column |
| Toolbar | `SegmentedControl` All / Documents / Folders with counts · `SearchInput` (`flex-[1_1_220px] max-w-[320px]`) · spacer · `ResultSummary placement="inline"` | adds a "Shared by" `Select` after the search (the People card's job below 1320px) | segments, search at full width, Select, summary |
| Table | `DataTable density="comfortable" minWidth={720}`: Name (tile 32, name 14/20 500 link, meta 12/16 muted) · Shared by 190 (Avatar 24 + name) · Your access 130 (outline `Badge`) · Shared 120 | fits (892) | scrolls inside the card |
| People card | `Card` padding 16, gap 12: "People" 16/20 600 with a 12/16 muted line, `SubNav mode="filter"` (Everyone, then each sharer, 28px avatars, counts), 1px divider, 12/16 muted access note | not drawn | not drawn |

### 8.3 Components
SP1 parts: `PageLayout`, `PageHeader`, `SegmentedControl`, `SearchInput`, `Select`, `ResultSummary`, `DataTable`, `FileTypeTile`, `Avatar`, `Badge`, `SubNav`, `EmptyState`, `Capable`, existing `ErrorState`, `Card`, `Skeleton`. Page-local (under `components/shared-with-me/`):
| File | Props | Purpose |
|---|---|---|
| `SharedTable.tsx` | `{ items: SharedItem[]; isLoading: boolean; emptyState: ReactNode }` | columns and the row link; `data-testid="shared-with-me-list"` on the frame, `shared-doc-<id>` or `shared-folder-<id>` on rows |
| `PeopleCard.tsx` | `{ people: { id: string; name: string; count: number }[]; total: number; value: string; onValueChange: (id: string) => void }` | the card; `Everyone` uses a 28px `bg-muted` round tile with a Users icon, id `all` |
`lib/sharedItems.ts`:
```ts
type SharedItem = { key: string /* 'doc:<id>' | 'folder:<id>' */; kind: 'document' | 'folder'; id: string; name: string; mime?: string
  workspaceId: string; workspaceName?: string; folderId?: string; sharedById?: string; sharedByName?: string
  access?: 'view' | 'share' | 'edit' | 'delete' | 'admin'; via: 'user' | 'group'; sharedAt: string }
```

### 8.4 Data mapping
`hooks/useSharedItems.ts` is the only place that knows the sources; when the unified feed (BB-204) ships it is replaced behind the same `SharedItem` type and no component changes.
| UI | Source | Status |
|---|---|---|
| Folder rows | `useSharedWithMe()` (`['shared-with-me']`, `GET /folders/shared-with-me`): folder, workspace, `granted_via`, `granted_at`. No sharer and no access level | EXISTS, PARTIAL |
| Document rows | `getMyGrants()` (`GET /permissions/mine`) then `getDocument(id)` per document. Where a document has several grants the highest capability wins (`view` < `share` < `edit` < `delete` < `admin`) and its `granted_by`, `granted_at` and `principal_type` are used. Grants are sorted newest first **before** the 50-document cap (today they are sliced unsorted); `getDocument` runs with `runBatched` concurrency 5 and a document that fails to load (deleted, unreadable) is dropped | EXISTS (N+1, BB-204) |
| Shared by | `usePeople(grantedByIds)`; unresolved ids and folders show "—" | EXISTS, PARTIAL |
| Your access | capability mapped to `shared.access_*`; folders show "—" (folder shares carry no level); "Can comment" is not drawn because the policy service has no such capability (BB-204) | EXISTS, PARTIAL |
| Workspace name for documents | the `['workspaces']` cache; omitted when the viewer is not a member | EXISTS (partial) |
| Workspaces rows, "New" badge, invitations, row menu | none | HIDDEN: `shared.workspaces` (BB-204), `shared.newBadge` (BB-205), `workspaces.invitations` (BB-207), `shared.rowActions` (BB-206) |

### 8.5 Behaviour
- Segments: All, Documents, Folders with counts; `Capable cap="shared.workspaces"` adds Workspaces when it ships. Counts are the unfiltered totals; a count still loading is omitted, never 0.
- Filter: name or workspace name, trim, case-insensitive, Esc clears. People filter: `PeopleCard` or, below 1320px, the "Shared by" Select; both read and write one `person` state (`all` or a user id). People are the distinct resolved sharers of documents sorted by count then name (`Intl.Collator(intlLocale())`); Everyone counts every item. With nobody resolvable the card and the Select are not drawn. A person filter hides folder rows (they carry no sharer).
- "Filtered" means tab, query or person is set. Clear filters resets all three and returns focus to the search field.
- Row: the name is the link (`::after` covers the row): documents to `/workspaces/$workspaceId/documents/$documentId`, folders to `/workspaces/$workspaceId` with `search={{ folder: id }}`. Meta: documents "in {workspace}" (when known) and the size; folders "Folder in {workspace}"; group shares add a Users icon and "Via group" with the existing tooltip as `title`.
- Summary: `filters.n_items`; filtered `filters.showing`; `shared.summary_capped` replaces it when the 50-document cap is hit.
- Keyboard: Tab through segments, search, Select, then each row link; Enter follows a link; the People card is a group of toggle buttons (`aria-pressed`).

### 8.6 Kept features
| Feature (today) | Home |
|---|---|
| Folders shared directly or via a group, opened with the `?folder=` deep link | folder rows; the group case is the "Via group" meta |
| Documents shared directly with their capability badge | document rows and the Your access column |
| Grouping of folders under workspace headings | the flat table with "in {workspace}" in each row and workspace names matched by the filter (the canvas table is flat) |
| 50-document cap | kept, but newest first and disclosed by `shared.summary_capped` |
| Test ids `shared-with-me-list`, `shared-doc-<id>`, `shared-folder-<id>` | kept on the frame and rows (`shared-docs-list` goes with the document grid) |

### 8.7 States
Loading: 5 skeleton rows, `aria-busy`. Both sources fail: `ErrorState` ("Could not load shared items") with Retry. One fails: the partial banner (`partial_documents` or `partial_folders`) with Retry, and the other rows render (today a failed document source is silent). True empty (no items, no filters): `EmptyState size="lg"` dashed, "Nothing shared yet". No match: the table's empty block (plain `EmptyState size="md"`), "Nothing matches these filters", outline sm "Clear filters".

### 8.8 i18n and RTL
Keys in `common` (en / ar); the page moves from the `folders` namespace to `common` (SP1 9.8).
| Key | en | ar |
|---|---|---|
| `shared.title` · `description` | Shared with me · Documents and folders other people have shared with you. | تمت مشاركته معي · المستندات والمجلدات التي شاركها الآخرون معك. |
| `shared.seg_label` · `seg_all` · `seg_documents` · `seg_folders` | Shared item type · All · Documents · Folders | نوع العناصر المشتركة · الكل · المستندات · المجلدات |
| `shared.search_label` · `search_placeholder` | Filter shared items · Filter by name or workspace… | تصفية العناصر المشتركة · تصفية حسب الاسم أو مساحة العمل… |
| `shared.summary_capped` | Showing the {{count}} most recent documents | عرض أحدث {{count}} مستندًا |
| `shared.col_name` · `col_by` · `col_access` · `col_date` | Name · Shared by · Your access · Shared | الاسم · شاركه · صلاحيتك · تاريخ المشاركة |
| `shared.in_workspace` · `folder_in` · `via_group` | in {{name}} · Folder in {{name}} · Via group | في {{name}} · مجلد في {{name}} · عبر مجموعة |
| `shared.via_group_tooltip` (reworded: documents can be group-shared too) | You can see this because a group you belong to was granted access. | تستطيع رؤية هذا العنصر لأن مجموعة تنتمي إليها قد مُنحت الوصول. |
| `shared.access_view` · `access_share` · `access_edit` · `access_delete` · `access_admin` | Can view · Can share · Can edit · Can delete · Full access | يمكنك العرض · يمكنك المشاركة · يمكنك التعديل · يمكنك الحذف · تحكّم كامل |
| `shared.people_title` · `people_desc` · `everyone` | People · Show only what one person shared · Everyone | الأشخاص · اعرض فقط ما شاركه شخص واحد · الجميع |
| `shared.access_note` | Your access is set by the person who shared. Ask them if you need to edit something you can only view. | يحدّد صلاحيتك من شاركك العنصر. اطلب منه إن احتجت تعديل ما يمكنك عرضه فقط. |
| `shared.empty_title` · `empty_text` | Nothing shared yet · Documents and folders shared with you, directly or through a group, appear here. | لا توجد مشاركات بعد · تظهر هنا المستندات والمجلدات التي تُشارَك معك، مباشرة أو عبر مجموعة. |
| `shared.no_match_title` · `no_match_text` | Nothing matches these filters · Try another name, or show items from everyone. | لا شيء يطابق عوامل التصفية هذه · جرّب اسمًا آخر، أو اعرض عناصر الجميع. |
| `shared.error` · `partial_documents` · `partial_folders` | Could not load shared items. · Some shared documents could not be loaded. · Some shared folders could not be loaded. | تعذّر تحميل العناصر المشتركة. · تعذّر تحميل بعض المستندات المشتركة. · تعذّر تحميل بعض المجلدات المشتركة. |
Retired: the `folders:shared_with_me.*` group, once the page stops reading it.

RTL: the People card sits after the main column in the DOM, so it lands at the inline end (left in Arabic); Name, avatar and badge columns follow `dir`; person and workspace names use `dir="auto"`; dates and sizes sit in `<bdi>`; the "Via group" icon precedes its text in both directions.

### 8.9 Tests
- Unit: `sharedItems.test.ts` (merge of both sources, capability rank, newest-first order before the cap, `via`, cap flag); `useSharedItems.test.ts` (stale grant dropped, one source failing, sharer names, the 50-document cap, concurrency 5); `PeopleCard.test.tsx` (counts, pressed state, hidden when nobody resolves); `SharedTable.test.tsx` (columns, dashes for folders, links, meta); `shared.page.test.tsx` (segments and counts, name and workspace filter, person filter via card and via Select, Clear filters returns focus, loading, error, partial, empty, no match, capped summary, no Workspaces segment while the capability is off).
- a11y: table, people card, banners, empty and no-match, in light, dark and RTL.
- E2E: no existing journey visits this page. New journey in section 9.

## 9. Cross-page E2E and verification

| Spec | Pages | Change |
|---|---|---|
| `50-tasks.spec.ts` | Tasks | ids kept (`tab-my-tasks`, `tab-created-tasks`, `tab-approvals`, `view-table`, `view-kanban`, `task-table`, `task-kanban`, `col-*`, `new-task`, `task-open-<id>`, `task-doc-link-<id>`, `my-tasks-badge`); selectors that read a "Complete" button move to the row checkbox |
| `46-workflow-routing-patterns.spec.ts` | Approvals | unchanged ids (`approve-`, `reject-`, `delegate-`); passes through the Approvals segment |
| `70-a11y.spec.ts` | all four | existing workspaces, tasks and dark-workspaces scans keep passing; adds trash (admin, with a folder and a cleared-by-user row) and shared-with-me scans, light, dark and RTL |
| `71-keyboard.spec.ts` | Workspaces, Tasks | skip link on `/workspaces` unchanged; "task completes via keyboard" finds `getByRole('checkbox', { name: /mark as done/i })`, presses Space and still waits for `POST /tasks/t-1/complete`; the dialog test (`new task` button, `task-title`) is unchanged |
| `72-rtl-geometry.spec.ts` | Tasks, Trash | its `/tasks` mock moves to the real shape (`assignees: []`, `documents: []`; the page also tolerates their absence); `/trash` mock gains `deleted_by_name` and a folder; page content stays above its 120-character floor and no horizontal page overflow at 1440 and 768 (the tables scroll inside their cards) |
| `i18n-rtl-*`, `37`, `58`, `01` | none of the four pages | untouched |
| new `59-list-pages.spec.ts` | all four | (1) Workspaces: tab, filter, sort, list view, kebab Rename. (2) Tasks: quick add, check and uncheck, board, Approvals segment. (3) Trash: select two rows, Restore (toast without Undo), restore one row and follow "Open", Delete forever typed confirm, member variant shows "Remove from my trash". (4) Shared: filter, person filter, clear filters. Each at 1440 and 390, Arabic at 1440 |

Verification per SP1 §10: a Playwright pass on mocked APIs and an axe pass in light, dark and RTL at 1440, 1180 and 390 for every page, screenshots (empty, populated, selection, dialog open, Arabic) in the hand-back, and the gates `tsc`, lint with `lint:rtl`, vitest, build, Playwright, catalogue parity.

## 10. Backend backlog

SP2's block is `BB-201…` (SP1 9.4); these rows already exist in `docs/superpowers/specs/redesign-backend-backlog.md`, and SP2's plan only updates them. Eight are gated by a capability key in `lib/capabilities.ts` (`enabled: false`, `backlog: 'BB-2nn'`); flipping a key ships in the same PR as the backend and the client wiring (SP1 9.4).

| Id | Feature | What the UI needs | Stays hidden until it exists | Capability key |
|---|---|---|---|---|
| BB-201 | Trash retention window and countdown | tenant setting `trash_retention_days` (default 30, 0 = keep until purged); a purge job that hard-deletes expired items through the same crypto-shredding path as `DELETE /admin/trash/{id}` and skips legal hold and retention; `purge_at` (RFC3339, null when no policy) on every row of `GET /trash`, `GET /admin/trash` and `GET /admin/trash/folders`, and `retention_days` in the envelope | the "Removed for good in" column, the "N items removed within 3 days" summary, the "stay here for 30 days" lead and empty text, "instead of in N days" in confirms | `trash.purgeCountdown` |
| BB-202 | Members' folder trash | `GET /trash/folders` (cohort roots the caller deleted, the `TrashedFolder` shape), `POST /folders/{id}/restore` allowed to the deleter, `DELETE /trash/folders/{id}` to clear it from their own trash | folder rows for non-admins | `trash.memberFolders` |
| BB-203 | Members' permanent delete | `DELETE /trash/{id}?purge=true` and the folder equivalent, policy-gated to the deleter, refusing legal hold or retention with 409 and a reason | the member "Delete forever" (members keep "Remove from my trash") | `trash.memberPurge` |
| BB-204 | Shared-with-me feed | `GET /shared-with-me?kind=&q=&page_token=` returning `{ items: [{ kind: 'document' \| 'folder' \| 'workspace', id, name, mime_type?, location: { workspace_id, workspace_name, folder_id?, folder_name? }, shared_by: { id, name }, access: 'view' \| 'comment' \| 'edit' \| 'share' \| 'admin', via: 'user' \| 'group', shared_at }], next_page_token }`; one call instead of `/permissions/mine` + up to 50 `getDocument` + `/folders/shared-with-me`; workspace rows derived from member `added_by` and `added_at`; `comment` only if product adds that capability | the Workspaces segment (folder sharer and access show "—" meanwhile) | `shared.workspaces` |
| BB-205 | "New" state | `is_new` on feed items and `POST /shared-with-me/seen` (or a per-user `last_seen_at`) | the New badge | `shared.newBadge` |
| BB-206 | Row actions on shared items | `DELETE /shared-with-me/{kind}/{id}` (leave: revoke the caller's own grant, or hide) | the row menu | `shared.rowActions` |
| BB-207 | Workspace invitations | `GET /workspaces/invitations?status=pending` returning `[{ id, workspace_id, workspace_name, invited_by: { id, name }, role, sent_at }]`; `POST /workspaces/invitations/{id}/accept` and `/decline`; `POST /workspaces/{id}/invitations` for the inviter (today members are added directly); a notification type | the invitation banner on Shared with me | `workspaces.invitations` |
| BB-208 | Task summary | `GET /tasks/summary?filter=mine\|created\|all` returning `{ open, due_today, overdue, in_progress, done }` (day boundary in the tenant time zone) | nothing hidden: until then the stats take six cached requests and Due today and Overdue are approximate past 100 open tasks (the card hint says so) | none |
| BB-209 | Names and locations in list payloads | trash folder rows `deleted_by_name`; trash rows `location: { workspace_name, folder_name, path[] }` in place of per-row `getFolder` (capped at 25); tasks `created_by_name` and `assignees[].name`; `POST /trash/restore` and `POST /admin/trash/purge` taking an id list | nothing hidden: the UI shows "—", the workspace alone, or a directory lookup | none |
| BB-210 | Scope of the tasks "All" list | `GET /tasks?filter=all` (also the default when `filter` is omitted) lists every task in the tenant to any authenticated caller: `services/task/internal/service/tasks.go` `ListTasks` sets no assignee or creator predicate for it. Needed: a `filter=involved` (assigned to or created by the caller) or `all` restricted to tenant admins, enforced in the service, not the client. The service behaviour is defect DEF-03 (fix independently of the redesign); this row is the UI's dependency | the All segment | `tasks.allFilter` |

## 11. Relies on SP1

- `SegmentOption.testId` keeps the Tasks ids `tab-my-tasks`, `tab-created-tasks`, `tab-approvals`, `view-table`, `view-kanban` (SP1 6.3).
- `DataTable` `footer` (Trash Load more) and `getRowTestId` (`workspace-row-<id>`, `trash-row-<id>`, `shared-doc-<id>`) (SP1 6.8).
- `notify.warning`, `description` and `action` (Empty trash skipped report, Remove-from-trash detail, Restore "Open") (SP1 6.25).
- `KpiCard` compact with optional `icon` and the `hint` line (SP1 6.23).
- `filters.showing`, `filters.n_items`, `filters.clear` (SP1 9.8).
- Everything else as written in SP1 section 6: `SubNav` items with `avatar`, `Checkbox size="lg"`, `SelectionBar`, `Capable`, `AvatarStack`, `EmptyState` sizes, `KebabMenu` `separatorBefore`.

## 12. Migration order (one commit each; en and ar strings inside each)

1. The eight capability keys (rows BB-201 to BB-210 already exist in the backlog file; the plan updates them), `workspaceAccess`, `workspaceSort`, `taskPriority`, `taskDue`, `formatDayMonth`, `usePeople`, `people.*` keys, with unit tests. First step: check that the SP1 amendments listed in section 11 landed.
2. Workspaces A: page shell (header, toolbar, summary), grid with `WorkspaceCard`, `CreateTile`, all states, `workspacesSort` in `uiStore`, `CreateWorkspaceDialog` extracted and translated.
3. Workspaces B: list view, `workspaceMenu`, `RenameWorkspaceDialog`, delete flow, Share… (`focusSection`), Upload (`initialWorkspaceId`); retarget the 70 and 71 workspace steps.
4. Tasks A: `useTaskCounts`, `TaskStats`, `TaskQuickAdd`, `TaskDue`, the Medium relabel and capitalised priority keys, `ApprovalsPanel` extracted with the missing status keys (behaviour-preserving).
5. Tasks B: new page shell (header, segments, toolbar, `TaskList`, `TaskRow`, `TaskRowMenu`, paging footer, states).
6. Tasks C: `TaskBoard`, `TaskCard`, `tasksView`, Approvals wired as the last segment; retarget 50, 46, 71 and the two unit tests.
7. Trash A: `trashRows`, `useTrashActions`, `TrashLocation bare`, `CleanupBanner`, `tenantTrashRows` retired, unit tests.
8. Trash B: the member view on the new table (header, toolbar, `TrashTable`, selection, empty and no-match), `MyTrashSection` removed and its tests moved.
9. Trash C: the admin view (segments, folder rows, banners, typed confirms, bulk actions, Empty trash, the restore toast with "Open", Load more footer); retarget 72.
10. Shared A: `sharedItems`, `useSharedItems` (newest-first cap, partial failure), tests.
11. Shared B: page UI (header, toolbar, `SharedTable`, `PeopleCard` and the Select, banners, states); strings move from `folders` to `common`.
12. `59-list-pages.spec.ts` and the 70-a11y additions.
13. Sweep: retired keys and test ids, unused `trash.*` key test, catalogue parity, dark-mode contrast pass, Arabic read-through.
14. Screenshots (1440, 1180, 390; light, dark, RTL; empty, populated, selection, dialog open) and the hand-back.

## 13. Risks

- **Radix `Checkbox` is a `button role="checkbox"`:** tests and E2E steps that query `input[type=checkbox]` or a "Complete" button move to roles (50, 71 named above).
- **"Normal" becomes "Medium"** in the create dialog, drawer, filter and badges at once; wire values are unchanged. Release notes say so.
- **No Undo after Restore** (canvas divergence): a restore that was a mistake is undone by deleting the item again, which the audit trail records as a new delete by that user. A true "unrestore" needs backend work that is not planned.
- **Task stats are approximate past 100 open tasks** and cost six cached requests; the card hint says so; BB-208 removes both.
- **Shared with me keeps its N+1** (at most 50 `getDocument` calls) and shows "—" for the sharer and access of folders until BB-204; sharer names depend on the people directory.
- **Admin trash pages 50 documents at a time:** Select all covers the loaded rows and the summary reads "50+ items"; bulk purge is a client loop, so a mid-batch failure leaves a partial result, reported by count.
- **Members cannot see folders they deleted** (as today) and cannot destroy anything; the canvas's member "Delete forever" is deliberately not reproduced.
- **Per-workspace accent colours are dropped** with the canvas's monochrome cards.
- **Deviations from the artboards** (Tasks stacked rows at 640px, the People card moving to a Select below 1320px, a "Folders" segment, honest member copy, "Open" instead of Undo on the restore toast) are intentional and called out above; review them against the canvas before sign-off.
- **Arabic copy is written here, not reviewed by a native reader**; task 13 includes the read-through; Arabic stays behind `VITE_INCOMPLETE_LOCALES` until SP6's last task lifts the gate (SP1 8.1).
