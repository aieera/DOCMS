# Redesign SP2: List Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Workspaces, Tasks, Trash and Shared with me on the SP1 parts and the canvas artboards, on today's backend, keeping every working feature and hiding every control that has no backend.

**Architecture:** Each route becomes a thin composition of SP1 parts (`PageLayout` → `PageHeader` → toolbar → `ResultSummary` → `CardGrid` or `DataTable`). Page-local components sit under `components/{workspaces,tasks,trash,shared-with-me}/`; pure logic (sort, due date, trash and shared row building) sits in `lib/` with unit tests; data hooks wrap today's endpoints unchanged. Controls without a backend go through `can()`/`Capable` keys named in the backlog.

**Tech Stack:** React 18, TanStack Router/Query/Table, Zustand, Radix, Tailwind (logical utilities), i18next (`common`), vitest 4 + Testing Library + user-event + axe, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-27-redesign-sp2-list-pages-design.md` (cited "spec §n"); SP1 interface contract: `docs/superpowers/specs/2026-10-27-redesign-sp1-foundation-shell-design.md` §6 and §15; backlog: `docs/superpowers/specs/redesign-backend-backlog.md`. Executors read the spec for layout metrics, copy tables (§5.8, §6.8, §7.8, §8.8) and states; this plan fixes files, signatures, tests and order.

## Global Constraints

- Work in `web/` of worktree `.worktrees/redesign-sp2`. Verify with `npx tsc --noEmit`; `npm run lint` (eslint + `lint:rtl` + utf8 + tenant); `npx vitest run <path>`; `npm run build`. Every task ends green on tsc, lint and the vitest files it names, then one commit (`feat(web): …` / `test(web): …`, with the session's standing trailer).
- Strings: every visible string through `t()` (`common`); each key goes into `web/public/locales/en/common.json` AND `ar/common.json` in the same task (values from the spec tables verbatim). Arabic plurals carry `_zero,_one,_two,_few,_many,_other`. Approval wording: «موافق عليه» status, «موافقة» action, «إرسال للموافقة»; never «معتمد»/«اعتماد».
- Logical Tailwind utilities only (`ms/me/ps/pe/start/end`, `border-s`, `rtl:` variants); `npm run lint:rtl` enforces it.
- Bidi: user-supplied names (workspace, task title, document, folder, person) render under `dir="auto"` or in `<bdi>`; emails and ids `dir="ltr"`; dates, sizes and percentages in `<bdi>`; `isolate()` from `lib/bidi.ts` where markup cannot go (aria-label, title, toast text). Numbers and dates only through `formatNumber`, `formatPercent`, `formatDate`, `formatDayMonth`, `formatFileSize`.
- Toasts through `notify` (never `sonner`); hidden-for-now controls only through `can()`/`Capable` keys; role gating stays separate from capabilities; no wire value changes; no backend change.
- Proto int64 fields (`document_count`, `member_count`, `shared_with_count`, `total_size_bytes`) arrive as strings: `Number()` before any compare or sum.
- Page frame (spec §4): `PageLayout` → `PageHeader` (one `h1`, one-sentence lead, at most one primary button) → toolbar → `ResultSummary` → content. Destructive confirms open on Cancel.
- Test ids that must survive: `new-workspace`, `workspace-row-<id>`, `new-task`, `tab-my-tasks`, `tab-created-tasks`, `tab-approvals`, `view-table`, `view-kanban`, `task-table`, `task-kanban`, `col-open|col-in-progress|col-done`, `task-open-<id>`, `task-doc-link-<id>`, `approve-|reject-|delegate-<id>`, `empty-trash`, `empty-trash-confirm`, `trash-purge-confirm`, `trash-folder-purge-confirm`, `cleanup-empty-folders`, `empty-folder-cleanup`, `trash-row-<id>`, `my-trash-row-<id>`, `trash-folder-row-<id>`, `trash-restore-<id>`, `trash-purge-<id>`, `trash-folder-restore-<id>`, `trash-folder-purge-<id>`, `shared-with-me-list`, `shared-doc-<id>`, `shared-folder-<id>`.
- Axe in unit tests: `it.each(AXE_MODES)` rendering `inMode(ui, mode)` and awaiting `expectNoAxeViolations(container)`, all three from SP1's `src/test/axe.ts` (`light`; `dark` = a `dark bg-background text-foreground` wrapper, so dark text is measured on the dark surface; `rtl` = Radix `DirectionProvider dir="rtl"` + `dir="rtl"`). Never hand-roll the wrappers or name the modes `plain`.
- Playwright recipe (step-1 hand-back §2): Chromium libs extracted locally and exported via `LD_LIBRARY_PATH`; `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`, then `VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/<file>` (preview on 4173 is started by `playwright.config.ts`); locale through the `dms_locale` cookie. No journey is deleted, only retargeted.

## Spec deviations

1. **Catalogue path.** The brief and spec name `web/src/locales/*.json`; the files i18next loads (and `src/test/setup.ts` and `catalogue-parity.test.ts` read) are `web/public/locales/{en,ar}/common.json`. `src/locales/*.json` is a 1.8 KB legacy file nothing imports. The retired `folders:shared_with_me.*` group is in `public/locales/*/folders.json`.
2. **Route test files** live at `src/routes/__tests__/-<page>.page.test.tsx` (the `-` prefix keeps them out of the route tree, like `-tasks.tab-search.test.tsx`), not the spec's bare `*.page.test.tsx`.
3. **Order.** Spec §12's 14 steps become 19 tasks: dialog props (spec step 3) come first so the card's Upload is wired in Workspaces A; the list view ships with Workspaces A and the menu/rename/delete/share with B; Tasks A splits into hooks, parts and relabel+`ApprovalsPanel`; the 70-a11y trash and shared scans ride in the page tasks (13, 15) so axe findings surface early; `MyTrashSection` is deleted in Task 13, not step 8, because the admin view renders it until then.
4. **Signatures the spec leaves open:** `TaskList` takes `footer?: ReactNode` (the paging nav lives inside the card); `TrashTable`/`TrashRowActions` take `handlers: TrashRowHandlers` (spec §7.3 calls it `actions: TrashActions`, which is also the hook's return type) and `TrashTable` also takes `locationOf` so the page resolves locations once for the table and the restore toast; `useTrashActions(locationOf?)` takes the location resolver for the "Restored X to Workspace › Folder" toast; `useTrashLocations` accepts `{ workspace_id: string; folder_id?: string }[]` (a `TrashEntry` still fits); `usePeople` also returns `has(id)` (Shared by shows "—", not "Someone", for ids the directory cannot resolve); `SharedItem` gains `sizeBytes?: number` (spec §8.5 meta shows the size).
5. **Third optional prop on a shared dialog:** `TypedConfirmDialog.inputDir?: 'ltr' | 'auto'` (default `auto`) so the `DELETE`/`EMPTY` inputs can be `dir="ltr"` (spec §7.8); the component has no other way to set it.
6. **Keys the spec tables omit, added in en and ar** (Arabic written here, unreviewed): `workspaces.col_workspace|col_access|col_documents|col_members|col_created` (the actions column header reuses SP1's `table.actions`), `tasks.open_details` ("Open details"), `tasks.cancel_task` ("Cancel task"); `tasks.filter_pending|completed|all` become capitalised ("Pending", "Completed", "All").
7. **Cancelled tasks:** the row checkbox is disabled (checking would call `completeTask` on a cancelled task); the spec is silent.
8. **One day-arithmetic helper:** `taskDayDiff` (exported from `lib/taskDue.ts`) feeds both the row text and the Due today/Overdue stat counts so they cannot disagree.

## Review Focus

1. Proto int64 counts as strings (`document_count: "3"`): the delete guard, the "% of library" sums and the "Most documents" sort must not concatenate or compare as text (Tasks 2, 5).
2. Task rows from today's API or mocks that omit `assignees`/`documents`, or name people the directory cannot resolve: render "Someone", never crash (Tasks 9, 10).
3. A selection that outlives its rows (filter, segment, refetch) must never reach a bulk action, and the member path must never call an admin route (Tasks 12, 13).
4. Shared with me with a stale grant (document deleted), more than 50 grants, or one source failing: stale rows dropped, newest 50 kept, the other source still renders (Tasks 14, 15).
5. Due dates around local midnight in a non-UTC zone: Today, Tomorrow, Overdue and the stat counts agree (Tasks 2, 6).

## File Structure

Create (under `web/src/`): `lib/{workspaceAccess,workspaceSort,taskPriority,taskDue,trashRows,sharedItems}.ts`; `hooks/{usePeople,useTaskCounts,useTaskActions,useSharedItems}.ts`; `components/workspaces/{WorkspaceCard.tsx,workspaceColumns.tsx,workspaceMenu.ts,RenameWorkspaceDialog.tsx,CreateWorkspaceDialog.tsx}`; `components/tasks/{TaskStats,TaskQuickAdd,TaskList,TaskRow,TaskRowMenu,TaskBoard,TaskCard,TaskDue,ApprovalsPanel}.tsx`; `components/trash/{TrashTable,TrashRowActions,CleanupBanner}.tsx`, `components/trash/useTrashActions.ts`; `components/shared-with-me/{SharedTable,PeopleCard}.tsx`; tests beside each (`__tests__/`); `web/e2e/59-list-pages.spec.ts`, `web/e2e/support/list-pages-mocks.ts`.
Modify: the four routes (`routes/_authenticated/{workspaces/index,tasks,trash,shared-with-me}.tsx`); `lib/{capabilities,formatters}.ts`; `store/uiStore.ts`; `hooks/useTrash.ts`; `components/workspaces/{WorkspaceAccessBadge,WorkspaceSettingsDialog}.tsx`; `routes/_authenticated/workspaces/$workspaceId/settings.tsx`; `components/documents/DashboardUploadDialog.tsx`; `components/tasks/{TaskCreateDialog,TaskDetailDrawer}.tsx`; `components/trash/TrashLocation.tsx`; `components/ui/shadcn/typed-confirm-dialog.tsx`; both catalogues (`common.json`, `folders.json`); `e2e/{46,50,70,71,72}-*.spec.ts`; the backlog document.
Delete: `components/trash/MyTrashSection.tsx` and its test; `routes/_authenticated/__tests__/trashRows.test.ts`; `tenantTrashRows`, `accentFor`, the old task table/kanban code.

---

### Task 0: Worktree, install, baseline, predecessor check

**Files:** none changed.

**Interfaces:** Consumes (must already exist; SP1 merged into `new-ui`, `fix/live-defects` merged before it): under `web/src/`: `components/layout/page-layout.tsx` (`PageLayout`), `components/shared/PageHeader.tsx` (rich props), `components/ui/{SegmentedControl,ResultSummary,SearchInput,SelectionBar,CountPill,SubNav,CardGrid,KebabMenu,AvatarStack,StatusBadge,FileIcon,DataTable,EmptyState}.tsx` (`FileTypeTile` in `FileIcon.tsx`, `CreateTile`/`interactiveCard`/`stretchedTarget` in `CardGrid.tsx`), `components/ui/shadcn/{checkbox,switch,select,badge,avatar,confirm-dialog,typed-confirm-dialog}.tsx`, `components/documents/LifecycleBadge.tsx`, `components/dashboard/KpiCard.tsx` (`density="compact"`, `tone`, `hint`, optional `icon`), `lib/{capabilities,notify,bidi,tones}.ts`, `test/axe.ts`; `lib/lifecycle.ts` `normalizeLifecycleState`; `lib/formatters.ts` `intlLocale`, `formatNumber`, `formatPercent`; catalogue keys `filters.showing|n_items|clear`, `selection.count`, `table.select_all|select_row`, `segment.with_count`, `actions.view_grid|view_list|clear_search`.

- [ ] **Step 1: Create the worktree and install.** `cd /home/sedoc/DOCMS && git worktree add .worktrees/redesign-sp2 -b feat/redesign-sp2-list-pages new-ui`; then in `.worktrees/redesign-sp2/web`: `npm ci` (a real install, not a symlinked `node_modules`).
- [ ] **Step 2: Baseline.** `npx tsc --noEmit && npm run lint && npx vitest run` → all green; note the file and test counts for the hand-back.
- [ ] **Step 3: Check the predecessors.** From `web/src`: `for f in components/layout/page-layout.tsx components/ui/SegmentedControl.tsx components/ui/ResultSummary.tsx components/ui/SelectionBar.tsx components/ui/CountPill.tsx components/ui/SubNav.tsx components/ui/CardGrid.tsx components/ui/KebabMenu.tsx components/ui/AvatarStack.tsx components/ui/StatusBadge.tsx components/ui/shadcn/checkbox.tsx components/ui/shadcn/switch.tsx components/documents/LifecycleBadge.tsx lib/capabilities.ts lib/notify.ts lib/bidi.ts lib/tones.ts test/axe.ts; do test -e $f || echo "MISSING $f"; done` → no output. `grep -c getRowTestId components/ui/DataTable.tsx` ≥ 1 (and `footer`, `selection`); `grep -n testId components/ui/SegmentedControl.tsx`; `grep -n density components/dashboard/KpiCard.tsx`; `grep -n "warning" lib/notify.ts`; `grep -n "normalizeLifecycleState" lib/lifecycle.ts`; `grep -nE "export function (intlLocale|formatNumber|formatPercent)" lib/formatters.ts` (3 lines); `for k in showing n_items_one select_all select_row with_count view_grid clear_search; do grep -q "\"$k\"" ../public/locales/en/common.json || echo "MISSING $k"; done` → no output. DEF-03: `git log new-ui --oneline | grep -iE "DEF-03|task.*scope"` and `sed -n 240,262p ../../services/task/internal/service/tasks.go` shows a role predicate for `filter=all`. If anything is missing, stop and report; never stub an SP1 part.

### Task 1: Capability keys

**Files:** Modify `web/src/lib/capabilities.ts`; Test `web/src/lib/__tests__/capabilities.test.ts` (SP1's file).

**Interfaces:**
- Consumes: `CAPABILITIES`, `can(cap: Capability): boolean` (SP1 §9.4).
- Produces: keys `trash.purgeCountdown` (BB-201), `trash.memberFolders` (BB-202), `trash.memberPurge` (BB-203), `shared.workspaces` (BB-204), `shared.newBadge` (BB-205), `shared.rowActions` (BB-206), `workspaces.invitations` (BB-207), each `{ enabled: false, backlog }`; and `tasks.allFilter: { enabled: true, backlog: 'BB-210' }` (the DEF-03 fix delivered BB-210).

- [ ] **Step 1: Write the failing tests** in `capabilities.test.ts`:

```ts
const OFF = [['trash.purgeCountdown','BB-201'],['trash.memberFolders','BB-202'],['trash.memberPurge','BB-203'],
  ['shared.workspaces','BB-204'],['shared.newBadge','BB-205'],['shared.rowActions','BB-206'],['workspaces.invitations','BB-207']] as const
it.each(OFF)('%s is off and cites %s', (k, id) => { expect(can(k)).toBe(false); expect(CAPABILITIES[k].backlog).toBe(id) })
it('tasks.allFilter is on: BB-210 was delivered by DEF-03', () => {
  expect(can('tasks.allFilter')).toBe(true); expect(CAPABILITIES['tasks.allFilter'].backlog).toBe('BB-210') })
it('every SP2 id has a row in the backlog document', () => {
  const doc = readFileSync(resolve(__dirname, '../../../../docs/superpowers/specs/redesign-backend-backlog.md'), 'utf8')
  for (const id of ['BB-201','BB-202','BB-203','BB-204','BB-205','BB-206','BB-207','BB-210']) expect(doc).toContain(`| ${id} |`) })
```
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/capabilities.test.ts` → FAIL (keys missing; type error on `can('trash.purgeCountdown')`).
- [ ] **Step 3: Add the eight entries** to `CAPABILITIES` in `lib/capabilities.ts` (comment each with its feature name).
- [ ] **Step 4: Run** the same file plus `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `git add web/src/lib && git commit -m "feat(web): SP2 capability keys (BB-201..207 off, tasks.allFilter on)"`.

### Task 2: Shared libs, `formatDayMonth`, `usePeople`

**Files:**
- Create: `web/src/lib/{workspaceAccess,workspaceSort,taskPriority,taskDue}.ts`, `web/src/hooks/usePeople.ts`
- Modify: `web/src/lib/formatters.ts`, `web/src/components/workspaces/WorkspaceAccessBadge.tsx`, both `common.json` (`people.you|someone`, `tasks.due_none|due_overdue|due_done|cancelled_badge`, `tasks.prio_urgent|high|normal|low` per spec §6.8)
- Test: `web/src/lib/__tests__/{workspaceAccess,workspaceSort,taskPriority,taskDue}.test.ts`, `formatters.test.ts` (extend), `web/src/hooks/__tests__/usePeople.test.tsx`

**Interfaces:**
- Consumes: `intlLocale()` (SP1), `DotTone` (`lib/tones.ts`), `Task`/`TaskPriority` (`@/api/tasks`), `Workspace` (`@/types/api`), `listUserDirectory` (`@/api/auth`), `useAuthStore`.
- Produces:
  - `workspaceSharedCount(ws: { shared_with_count?: number | string; member_count?: number | string }): number` (explicit count when finite, else `max(0, members − 1)`, members defaulting to 1); `isSharedWorkspace(ws): boolean` (`> 0`); `workspaceShares(list: Workspace[]): Map<string, number>` (rounded % of the summed `Number(document_count)`; 0 when the sum is 0). `WorkspaceAccessBadge` keeps its props and calls `workspaceSharedCount`; its weight becomes `font-medium` (was `font-normal`).
  - `type WorkspaceSortKey = 'newest' | 'oldest' | 'name' | 'docs'`; `sortWorkspaces(list: Workspace[], key: WorkspaceSortKey): Workspace[]` (new array; name via `Intl.Collator(intlLocale())`; docs by `Number(document_count)` desc; ties `created_at` desc).
  - `PRIORITY_TONE: Readonly<Record<TaskPriority, DotTone>>` = `{ urgent: 'destructive', high: 'chart-1', normal: 'chart-5', low: 'muted' }`; `priorityLabel(p: TaskPriority): string` (catalogue `tasks.prio_<p>`; `normal` now reads "Medium" / «متوسطة», all four capitalised).
  - `type TaskDueKind = 'none'|'overdue'|'today'|'tomorrow'|'later'|'done'|'cancelled'`; `taskDue(task: Pick<Task,'status'|'due_at'|'completed_at'>, now?: Date): { kind: TaskDueKind; text: string }`; `taskDayDiff(dueAt: string, now?: Date): number` (local calendar days from `now` to the due date; negative = past). Rules: cancelled → "Cancelled"; done → `tasks.due_done` ("Done · {{date}}", date from `completed_at ?? due_at`); no due date → `tasks.due_none`; open/in_progress with diff < 0 → `tasks.due_overdue` ("Overdue · {{date}}"); 0 → `Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' }).format(0,'day')`; 1 → same with 1; later → `formatDayMonth`. First letter upper-cased only when it is a Latin letter.
  - `formatDayMonth(date: string | Date | null | undefined): string` in `formatters.ts` (`Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric' })`, `'—'` when not useful).
  - `usePeople(ids: ReadonlyArray<string | undefined>): { nameOf(id: string | undefined): string; has(id: string | undefined): boolean; ready: boolean }`: `useQuery(['mention-search', ''], () => listUserDirectory(''), { staleTime: 60_000, enabled: ids.some(Boolean) })`; `nameOf` returns `people.you` for the current user, the directory `display_name || email`, else `people.someone`.

- [ ] **Step 1: Write the failing tests.**

```ts
// workspaceAccess.test.ts
expect(workspaceSharedCount({ shared_with_count: '3', member_count: '1' })).toBe(3)        // string counts
expect(workspaceSharedCount({ member_count: '5' })).toBe(4)                                  // fallback: minus the creator
expect(workspaceSharedCount({})).toBe(0); expect(isSharedWorkspace({ shared_with_count: 0, member_count: 1 })).toBe(false)
const m = workspaceShares([{ id:'a', document_count:'3' }, { id:'b', document_count:'1' }] as never)
expect([m.get('a'), m.get('b')]).toEqual([75, 25])                                           // "3"+"1" must sum to 4, not "31"
expect(workspaceShares([{ id:'a', document_count:0 }] as never).get('a')).toBe(0)             // zero total
// workspaceSort.test.ts: newest/oldest by created_at; docs: ['9','10'] sorts 10 first; ties → newer created_at first;
//   name: 'Äpfel' sorts with 'Apfel' under 'en'; after i18n.changeLanguage('ar') Arabic names collate; input array not mutated
// taskPriority.test.ts: exact tone map; priorityLabel('normal') === 'Medium'; ar bundle: 'متوسطة'
// taskDue.test.ts — now = new Date(2026, 9, 27, 0, 1); at(d,h,m) = new Date(2026, 9, d, h, m).toISOString()
//   none → { kind:'none', text:'No due date' }; due 26 Oct 23:59 → overdue 'Overdue · Oct 26'; now 27 Oct 15:00 & due 27 Oct 09:00 → today 'Today' (not overdue);
//   now 27 Oct 23:59 & due 28 Oct 00:00 → tomorrow 'Tomorrow'; due 3 Nov → later, text === formatDayMonth(due); in_progress past due → overdue; done past due → 'Done · Oct 25' from completed_at; cancelled → 'Cancelled';
//   ar (addResourceBundle('ar','common', arCommon) + changeLanguage('ar'), restored in afterAll): today === new Intl.RelativeTimeFormat('ar-u-nu-latn',{numeric:'auto'}).format(0,'day'); overdue text starts 'متأخرة'
// formatters.test.ts: formatDayMonth('2026-10-27T10:00:00') === 'Oct 27'; formatDayMonth(null) === '—'
// usePeople.test.tsx: seeded directory → nameOf('u-2') 'Ada Lovelace'; current user id → 'You'; unknown → 'Someone'; has('u-2') true, has('zz') false;
//   no listUserDirectory call when ids is empty; a pre-seeded ['mention-search',''] cache is reused with zero calls
```
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/workspaceAccess.test.ts src/lib/__tests__/workspaceSort.test.ts src/lib/__tests__/taskPriority.test.ts src/lib/__tests__/taskDue.test.ts src/lib/__tests__/formatters.test.ts src/hooks/__tests__/usePeople.test.tsx` → FAIL (modules missing).
- [ ] **Step 3: Implement** the modules above and the catalogue rows; make `WorkspaceAccessBadge` import `workspaceSharedCount` (existing `WorkspaceAccessBadge.test.tsx` stays unchanged and green).
- [ ] **Step 4: Run** the files from Step 2 plus `src/components/workspaces/__tests__/WorkspaceAccessBadge.test.tsx src/i18n/__tests__/catalogue-parity.test.ts` and `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): workspace access/sort, task priority/due, usePeople libs"`.

### Task 3: Shared dialog props (`focusSection`, `initialWorkspaceId`)

**Files:**
- Modify: `web/src/routes/_authenticated/workspaces/$workspaceId/settings.tsx` (`WorkspaceSettingsSections`, `MembersSection`), `web/src/components/workspaces/WorkspaceSettingsDialog.tsx`, `web/src/components/documents/DashboardUploadDialog.tsx`
- Test: `web/src/components/workspaces/__tests__/WorkspaceSettingsDialog.test.tsx` (create; mock pattern of `routes/_authenticated/workspaces/__tests__/memberPicker.test.tsx`), `web/src/components/documents/__tests__/DashboardUploadDialog.test.tsx` (extend)

**Interfaces:**
- Produces (SP3 consumes the first): `WorkspaceSettingsDialog(p: { open: boolean; onOpenChange: (open: boolean) => void; workspaceId: string; focusSection?: 'members' })`; `WorkspaceSettingsSections(p: { workspaceId: string; onDeleted: () => void; focusSection?: 'members' })`; `DashboardUploadDialog(p: { open: boolean; onOpenChange: (open: boolean) => void; initialFiles?: File[]; initialWorkspaceId?: string })`.
- Behaviour: with `focusSection="members"` the dialog's `onOpenAutoFocus` is prevented; once the workspace query has resolved, the Members `<section data-testid="ws-settings-members">` is scrolled (`scrollIntoView({ block: 'start' })`) and focus moves to `ws-member-picker-search` when it renders (managers), else to the section's `h2` (`tabIndex={-1}`). `initialWorkspaceId` preselects `#dash-upload-workspace` whenever the dialog opens; the user's later pick wins; closing resets as today.

- [ ] **Step 1: Write the failing tests.**

```ts
// WorkspaceSettingsDialog.test.tsx
it('focusSection="members" scrolls Members into view and focuses the picker', async () => {
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView')
  renderWithProviders(<WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" focusSection="members" />)
  await waitFor(() => expect(screen.getByTestId('ws-member-picker-search')).toHaveFocus())
  expect(spy).toHaveBeenCalledTimes(1) })
it('without focusSection nothing is scrolled', async () => { /* spy not called after the sections render */ })
it('a non-manager (member role, not the creator) gets focus on the Members heading', async () => {
  expect(await screen.findByRole('heading', { name: 'Members' })).toHaveFocus() })
// DashboardUploadDialog.test.tsx
it('initialWorkspaceId preselects the workspace', async () => {
  render(<DashboardUploadDialog open onOpenChange={vi.fn()} initialWorkspaceId="w2" />)
  await waitFor(() => expect(screen.getByLabelText('Workspace')).toHaveValue('w2')) })
it('an unknown initialWorkspaceId leaves the placeholder selected', async () => { /* value stays '' */ })
```
- [ ] **Step 2: Run** `npx vitest run src/components/workspaces/__tests__/WorkspaceSettingsDialog.test.tsx src/components/documents/__tests__/DashboardUploadDialog.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the props and behaviour above (a `useEffect` in `WorkspaceSettingsSections` keyed on the resolved workspace; `SectionCard` gains an optional `id`/`testId`; the dialog passes `focusSection` through and prevents default auto-focus only when it is set).
- [ ] **Step 4: Run** the Step 2 files plus `src/routes/_authenticated/workspaces/__tests__/memberPicker.test.tsx` and `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(web): WorkspaceSettingsDialog focusSection, DashboardUploadDialog initialWorkspaceId"`.

### Task 4: Workspaces page — shell, grid, list view, create dialog

**Files:**
- Create: `web/src/components/workspaces/{WorkspaceCard.tsx,workspaceColumns.tsx,CreateWorkspaceDialog.tsx}`
- Modify: `web/src/routes/_authenticated/workspaces/index.tsx` (page only; `accentFor`, the palette and the inline card/row/dialog go), `web/src/store/uiStore.ts`, both `common.json` (every spec §5.8 row except `menu_share|menu_rename|menu_settings|menu_delete`, `rename_title`, `renamed`, `delete_*` (Task 5), plus `workspaces.col_*` from deviation 6)
- Test: `web/src/components/workspaces/__tests__/{WorkspaceCard,CreateWorkspaceDialog}.test.tsx`, `web/src/routes/__tests__/-workspaces.page.test.tsx`, `web/src/store/__tests__/uiStore.test.ts` (extend)

**Interfaces:**
- Consumes: Tasks 2–3 outputs; SP1: `PageLayout`, `PageHeader`, `SegmentedControl`, `SearchInput`, `Select` (`LabeledSelect`), `ViewModeToggle`, `ResultSummary`, `CardGrid`, `interactiveCard`, `stretchedTarget`, `CreateTile`, `DataTable`, `KebabMenu`/`KebabItem`, `FileTypeTile`, `EmptyState`, `Progress`.
- Produces: `WorkspaceCard(p: { ws: Workspace; pct: number; menu: KebabItem[]; onUpload: () => void })` (`data-testid="workspace-card-<id>"`); `useWorkspaceColumns(p: { pct: ReadonlyMap<string, number>; menuFor: (ws: Workspace) => KebabItem[] }): ColumnDef<Workspace>[]`; `CreateWorkspaceDialog(p: { open: boolean; onOpenChange: (o: boolean) => void })`; `useUIStore`: `workspacesSort: WorkspaceSortKey` (persisted, default `'newest'`) and `setWorkspacesSort(k: WorkspaceSortKey): void`.
- Page rules (spec §5.2, §5.5, §5.7): state `tab: 'all'|'shared'|'private'` and `query`; sort and view from `useUIStore`; segment counts are unfiltered totals (`isSharedWorkspace`); `SearchInput id="workspaces-search"` with label and placeholder both `workspaces.filter_placeholder`; Esc clears; "filtered" = tab ≠ all or non-empty trimmed query; Clear filters resets tab and query (not sort) and focuses `#workspaces-search`; `ResultSummary placement="below"`: unfiltered `workspaces.result_all` with `{ workspaces: t('workspaces.n_workspaces', {count}), documents: t('workspaces.doc_count', {count: Σ Number(document_count)}) }`, filtered `t('filters.showing', { shown, total: t('workspaces.n_workspaces', { count: total }) })`; grid = `CardGrid min={300} gap={16}` plus `CreateTile minHeight={214}` (icon Plus, title `workspaces.new`, description `workspaces.tile_desc`) only in grid view and unfiltered; list = `DataTable density="comfortable" minWidth={840} getRowId getRowTestId={(w) => \`workspace-row-${w.id}\`}` with the six columns of spec §5.2; the toolbar is not drawn until data arrives or when there are no workspaces; states per spec §5.7 (no-match title is `no_matches_query` with the query in `<bdi>` when a query is set, else `no_matches_view`). Until Task 5 the kebab holds one item, `{ id: 'open', label: t('workspaces.menu_open'), to: '/workspaces/$workspaceId', params: { workspaceId } }`. A card's Upload opens `DashboardUploadDialog` with `initialWorkspaceId={ws.id}`. `CreateWorkspaceDialog` keeps its behaviour (`createWorkspace`, invalidate `['workspaces']`, `notify.success(workspaces.created)`, server message via `notify.error`), `maxLength` 120/280, and puts "Cancel" (`actions.cancel`), `workspaces.create_submit` and `workspaces.name_required` through `t()`.

- [ ] **Step 1: Write the failing tests** (mock `@/api/workspaces`, `@/lib/notify`, the router `Link`):

```ts
// WorkspaceCard.test.tsx
it('title is the link to /workspaces/$workspaceId; no description shows the italic "No description"')
it('shows the access badge, "12 documents", an aria-hidden Progress and "42% of library" with the % inside <bdi>')
it('an empty workspace shows the dashed "No documents yet" row; its ghost Upload is named "Upload to Contracts" and calls onUpload')
it('the kebab is named "More actions for Contracts" and is absent when menu is []')
it('a mixed-script name `Q4 合同 עברית <b>x</b>` renders as text under dir="auto" with no <b> element')
it.each(AXE_MODES)('has no axe violations (%s)')
// CreateWorkspaceDialog.test.tsx: "Enter a name." after blur on an empty name and Create disabled; submit trims and calls createWorkspace('Q4', 'desc') then notify.success + closes;
//   server message surfaces via notify.error; ar bundle renders «إنشاء مساحة العمل»
// -workspaces.page.test.tsx
it('loading draws 6 skeleton cards and no toolbar'); it('error shows Retry'); it('true empty offers "Create your first workspace"')
it('segment counts stay the unfiltered totals while a query is typed (All 4, Shared 2, Private 2)')
it.each(['newest','oldest','name','docs'])('sort %s orders the cards') // docs with string counts '10' > '9'
it('sort and view persist in useUIStore'); it('summary reads "4 workspaces · 6 documents" and, filtered, "Showing 2 of 4 workspaces"')
it('no match: Clear filters resets tab and query and focuses #workspaces-search'); it('create tile hidden when filtered and in list view')
it('list view renders workspace-row-<id> rows with Workspace/Access/Documents/Members/Created columns')
it('Upload on an empty workspace opens the upload dialog with that workspace chosen')
// uiStore.test.ts: workspacesSort defaults to 'newest'; setWorkspacesSort persists; 'workspacesSort' joins the sorted key list of `still persists every other preference`
```
- [ ] **Step 2: Run** `npx vitest run src/components/workspaces src/routes/__tests__/-workspaces.page.test.tsx src/store/__tests__/uiStore.test.ts` → FAIL.
- [ ] **Step 3: Implement** the files and page above; card anatomy per spec §5.2 (`interactiveCard`, `stretchedTarget` on the title `Link`, kebab and Upload `relative z-[1]`, `FileTypeTile kind="workspace" size={40}`, footer `border-t pt-3.5` with `workspaces.member_count` and `workspaces.created_on` using `formatDate(created_at)`); Arabic strings from spec §5.8.
- [ ] **Step 4: Run** the Step 2 command plus `src/i18n/__tests__/catalogue-parity.test.ts` and `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): workspaces page on SP1 parts (grid, list, create)"`.

### Task 5: Workspaces menu, rename, delete, share

**Files:**
- Create: `web/src/components/workspaces/{workspaceMenu.ts,RenameWorkspaceDialog.tsx}`
- Modify: `web/src/routes/_authenticated/workspaces/index.tsx`, both `common.json` (`workspaces.menu_share|menu_rename|menu_settings|menu_delete`, `rename_title`, `renamed`, `delete_title`, `delete_desc`, `deleted`, `delete_blocked` — spec §5.8), `web/e2e/70-a11y.spec.ts` and `web/e2e/71-keyboard.spec.ts` only if a selector breaks
- Test: `web/src/components/workspaces/__tests__/{workspaceMenu.test.ts,RenameWorkspaceDialog.test.tsx}`, `-workspaces.page.test.tsx` (extend)

**Interfaces:**
- Consumes: `WorkspaceSettingsDialog focusSection`, `DashboardUploadDialog initialWorkspaceId` (Task 3), `useUpdateWorkspace`, `useDeleteWorkspace` (`hooks/useWorkspaces.ts`), `TypedConfirmDialog`, `KebabItem`, `useCurrentUser`.
- Produces: `workspaceMenu(p: { ws: Workspace; user: { id?: string; role?: string } | null; t: TFunction; handlers: { onShare(ws: Workspace): void; onRename(ws: Workspace): void; onSettings(ws: Workspace): void; onDelete(ws: Workspace): void } }): KebabItem[]` — ids `open` (with `to`), `share`, `rename`, `settings`, `delete` (`destructive`, `separatorBefore`); Share… and Rename need tenant admin/owner or `ws.created_by === user.id`; Delete needs tenant owner or creator; Settings and Open always; unusable items are not rendered. `RenameWorkspaceDialog(p: { workspace: { id: string; name: string } | null; onOpenChange: (open: boolean) => void })` (Dialog `ui/Dialog`, input `workspaces.name_label`, `maxLength={120}`, Save disabled while empty or unchanged, `useUpdateWorkspace`, `notify.success(t('workspaces.renamed', { name }))`).
- Page: one `menuFor(ws)` feeds cards and list rows. Share… opens `WorkspaceSettingsDialog` with `focusSection="members"`; Settings opens it without. Delete: `Number(ws.document_count) > 0` → `notify.error(t('workspaces.delete_blocked', { name, documents: t('workspaces.doc_count', { count }) }))` and no dialog; otherwise `TypedConfirmDialog` (`expectedValue={ws.name}`, destructive, title `delete_title`, `delete_desc`, confirm label `menu_delete`) → `useDeleteWorkspace` → `notify.success(t('workspaces.deleted'))`.

- [ ] **Step 1: Write the failing tests.**

```ts
// workspaceMenu.test.ts — the role matrix (ids in order):
member (not creator)      → ['open','settings']
creator (role member)     → ['open','share','rename','settings','delete']
tenant admin (not creator)→ ['open','share','rename','settings']
tenant owner              → ['open','share','rename','settings','delete']; 'delete' has destructive:true and separatorBefore:true; 'open' carries to/params
// RenameWorkspaceDialog.test.tsx: prefilled with the name; Save disabled when empty/unchanged; submit calls updateWorkspace(id,{name:'New'}) and notify.success; maxLength 120; closed when workspace is null
// -workspaces.page.test.tsx (additions)
it('delete is blocked while documents remain: document_count "3" (string) → notify.error with "3 documents", no dialog, deleteWorkspace not called')
it('delete on an empty workspace: typing the name enables Delete workspace; success notify.success("Workspace deleted")')
it('rename from the kebab updates the list through the hook invalidation')
it('Share… opens the settings dialog and focuses the member picker; Settings opens it without scrolling')
it('a plain member sees only Open workspace and Settings')
it.each(['grid','list'])('has no axe violations with the menu open (%s, each of AXE_MODES)')
```
- [ ] **Step 2: Run** `npx vitest run src/components/workspaces src/routes/__tests__/-workspaces.page.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the menu builder, dialog and page wiring (icons FolderOpen, UserPlus, Pencil, Settings, Trash2).
- [ ] **Step 4: Run** the Step 2 command, `npx tsc --noEmit && npm run lint`, then build and run `e2e/70-a11y.spec.ts -g "workspaces"` and `e2e/71-keyboard.spec.ts -g "skip link"` per the recipe → PASS (retarget a selector only if a scan names the old DOM).
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): workspace menu, rename, delete guard and share-to-members"`.

### Task 6: Task data hooks

**Files:**
- Create: `web/src/hooks/{useTaskCounts.ts,useTaskActions.ts}`
- Modify: both `common.json` (`tasks.task_error`)
- Test: `web/src/hooks/__tests__/{useTaskCounts.test.tsx,useTaskActions.test.tsx}`

**Interfaces:**
- Consumes: `listTasks`, `taskKeys`, `invalidateTasks`, `completeTask|reopenTask|startTask|cancelTask|deleteTask` (`@/api/tasks`), `getMyTasks` (`@/api/workflows`), `taskDayDiff` (Task 2), `useAppMutation`, `readErrorMessage`, `notify`.
- Produces:
  - `type TaskScope = 'mine' | 'created' | 'all'`
  - `useTaskStats(filter: TaskScope, opts?: { enabled?: boolean }): { stats?: { dueToday: number; overdue: number; inProgress: number; done: number }; total?: number; capped: boolean; isError: boolean }` — `listTasks({ filter, limit: 100 })` (open and in-progress; `total`, due counts over its items by `taskDayDiff` 0 / < 0), `listTasks({ filter, status: 'in_progress', limit: 1 }).total`, `listTasks({ filter, status: 'done', limit: 1 }).total`; all under `taskKeys.list(params)`; `stats` is undefined until all three resolve; `capped = total > 100`.
  - `useTaskCounts(p: { active: TaskScope | 'approvals'; activeTotal?: number; scopes: TaskScope[] }): Partial<Record<TaskScope | 'approvals', number>>` — inactive scopes from `listTasks({ filter, limit: 1 }).total`; the active scope takes `activeTotal`; `approvals` = length of `getMyTasks({ status: 'pending' })` under key `['workflow-tasks', 'pending']`; a count still loading is absent.
  - `useTaskActions(task: Pick<Task, 'id'>): { start; complete; reopen; cancel; remove }` — five `useAppMutation`s (`UseMutationResult<unknown, unknown, void>`); success `invalidateTasks(qc)`; failure `notify.error(readErrorMessage(e) ?? t('tasks.task_error'))` ("Could not update the task").

- [ ] **Step 1: Write the failing tests** (mock `@/api/tasks`, `@/api/workflows`, `@/lib/notify`; `vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime(new Date(2026, 9, 27, 12))`):

```ts
it('useTaskStats("mine") issues exactly three requests', () => {
  expect(listTasks).toHaveBeenCalledWith({ filter: 'mine', limit: 100 })
  expect(listTasks).toHaveBeenCalledWith({ filter: 'mine', status: 'in_progress', limit: 1 })
  expect(listTasks).toHaveBeenCalledWith({ filter: 'mine', status: 'done', limit: 1 }) })
it('counts due today and overdue by local calendar day over open and in-progress tasks', /* due 27 Oct 23:59 → dueToday; 26 Oct 23:59 → overdue; 28 Oct 00:00 and null → neither */)
it('capped is true at total 101 and false at 100'); it('stats is undefined until all three resolve; isError when any rejects'); it('enabled:false sends no request')
it('useTaskCounts requests limit 1 only for inactive scopes, takes the active total as given, and reads approvals from getMyTasks({ status: "pending" })')
it('approvals active: every task scope is requested')
// useTaskActions.test.tsx: complete() posts and invalidates ['tasks']; a 409 with a server message → notify.error(message); no envelope → notify.error('Could not update the task')
```
- [ ] **Step 2: Run** `npx vitest run src/hooks/__tests__/useTaskCounts.test.tsx src/hooks/__tests__/useTaskActions.test.tsx` → FAIL.
- [ ] **Step 3: Implement** both hooks.
- [ ] **Step 4: Run** the Step 2 command + `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): task stats, counts and action hooks"`.

### Task 7: `TaskStats`, `TaskQuickAdd`, `TaskDue`

**Files:**
- Create: `web/src/components/tasks/{TaskStats,TaskQuickAdd,TaskDue}.tsx`
- Modify: both `common.json` (`tasks.stat_*`, `stat_capped`, `add_label`, `add_placeholder`, `add`, `added`)
- Test: `web/src/components/tasks/__tests__/{TaskStats,TaskQuickAdd,TaskDue}.test.tsx`

**Interfaces:**
- Consumes: `KpiCard` (`density="compact"`, `tone`, `hint`, `isError`, `value: undefined` = loading), `Input`, `Button`, `taskDue` (Task 2).
- Produces: `TaskStats(p: { stats?: { dueToday: number; overdue: number; inProgress: number; done: number }; capped: boolean; isError: boolean })` — four compact cards in `grid grid-cols-2 gap-4 min-[1100px]:grid-cols-4`, tones `foreground`, `destructive`, `chart-5`, `chart-2`; `capped` puts `tasks.stat_capped` on Due today and Overdue only. `TaskQuickAdd(p: { onAdd: (title: string) => Promise<void> })` — a `<form>`: sr-only label `tasks.add_label`, 36px field, outline Add; Enter or Add submits the trimmed title; Add disabled while empty or pending; success clears and keeps focus; a rejected `onAdd` keeps the text. `TaskDue(p: { task: Task })` — text from `taskDue` inside `<bdi>`; overdue = `text-destructive font-medium` with a 14px `AlertCircle` (lateness never rests on colour alone); Today 600, Tomorrow 500 foreground; others muted.

- [ ] **Step 1: Write the failing tests.**

```ts
// TaskStats: shows 3/1/2/10 under "Due today/Overdue/In progress/Done"; capped → the hint on exactly two cards;
//   stats undefined → four kpi-skeleton, no "0"; isError → four kpi-failed
// TaskQuickAdd: typing "  Call Ada  " + Enter calls onAdd('Call Ada'), field cleared and focused; Add disabled when empty; a double click while pending calls onAdd once;
//   a rejecting onAdd leaves "Call Ada" in the field; the field has the accessible name "New task title"
// TaskDue: overdue → has the AlertCircle svg, class text-destructive, text "Overdue · Oct 3"; today font-semibold; done "Done · Oct 3"; cancelled "Cancelled"; none "No due date"; text inside <bdi>
```
- [ ] **Step 2: Run** `npx vitest run src/components/tasks/__tests__/TaskStats.test.tsx src/components/tasks/__tests__/TaskQuickAdd.test.tsx src/components/tasks/__tests__/TaskDue.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the three components and the catalogue rows (spec §6.8).
- [ ] **Step 4: Run** the Step 2 command + catalogue parity + `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): task stats, quick add and due-date cell"`.

### Task 8: "Medium" relabel and `ApprovalsPanel`

**Files:**
- Create: `web/src/components/tasks/ApprovalsPanel.tsx`
- Modify: `web/src/routes/_authenticated/tasks.tsx` (the Approvals tab renders `<ApprovalsPanel />`; `ApprovalsSection` and its imports go), `web/src/components/tasks/TaskCreateDialog.tsx` (priority options from `priorityLabel`), `web/src/components/tasks/TaskDetailDrawer.tsx` (priority badge), both `common.json` (`tasks.status_pending|approved|rejected|delegated|escalated`, `approvals_status`, `approval_on|assigned|due`, `approved_toast`, `rejected_toast`, `delegate_desc`, capitalised `filter_*`)
- Test: `web/src/components/tasks/__tests__/ApprovalsPanel.test.tsx` (create), `TaskCreateDialog.test.tsx` and `TaskDetailDrawer.test.tsx` (extend)

**Interfaces:**
- Consumes: `getMyTasks`, `signalStep`, `WorkflowTask` (`@/api/workflows`), `SegmentedControl size="sm"`, `StatusBadge`, `notify`, `formatRelativeTime`, `PRIORITY_TONE`, `priorityLabel`.
- Produces: `ApprovalsPanel()` (no props): a `SegmentedControl size="sm"` named `tasks.approvals_status` (Pending / Completed / All; query key stays `['workflow-tasks', filter]`), skeleton rows, `ErrorState` with Retry, `tasks.no_approvals` empty state, and `ApprovalRow`: step name 14/20 500, meta `approval_on` · `approval_assigned` · `approval_due`, `StatusBadge` (pending `chart-5`, approved `chart-2`, rejected `destructive`, delegated `chart-3`, escalated `chart-4`), and for pending rows Approve (primary sm, `approve-<id>`), Reject (outline sm, `reject-<id>`), Delegate (ghost sm, `delegate-<id>`) and the View flow link; delegate dialog ids and `signalStep` calls unchanged (`delegate-to-input`, `delegate-note-input`, `delegate-submit`); toasts through `notify` (`approved_toast`, `rejected_toast`); the dead `me?.id` span is dropped.

- [ ] **Step 1: Write the failing tests.**

```ts
// ApprovalsPanel.test.tsx
it('Approve calls signalStep("inst-1", 0, "approve") and notify.success("Approval recorded")'); it('Reject → "Rejection recorded"')
it('Delegate posts signalStep(..., "delegate", { delegate_to: "u-9", notes: "fyi" }) and closes the dialog')
it('Pending/Completed/All request getMyTasks({ status: "pending" | "completed" | undefined })')
it('status badges read Pending/Approved (never the raw "pending")'); it('empty list shows "No approvals waiting"'); it('failure shows Retry')
// TaskCreateDialog.test.tsx: the priority options read Low, Medium, High, Urgent and 'Medium' submits priority 'normal'
// TaskDetailDrawer.test.tsx: a normal-priority task's badge reads "Medium"
```
- [ ] **Step 2: Run** the three files → FAIL.
- [ ] **Step 3: Implement**; remove the `prio_*_badge` consumers only in Task 9/10 (the old table still reads them until then).
- [ ] **Step 4: Run** the three files, `src/routes/__tests__/-tasks.tab-search.test.tsx`, `src/routes/__tests__/ux-error-states.test.tsx`, `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): Medium priority label and ApprovalsPanel"`.

### Task 9: Tasks page — stats, segments, quick add, grouped list

**Files:**
- Create: `web/src/components/tasks/{TaskList,TaskRow,TaskRowMenu}.tsx`
- Modify: `web/src/routes/_authenticated/tasks.tsx` (page, `validateSearch`; old `TaskTable`/`TaskRow`/`TaskKanban`/`priorityBadge`/`statusBadge` go; the kanban returns in Task 10), both `common.json` (spec §6.8 rows incl. `tab_my`, `col_open`, `mark_*`, `from_*`, `you_asked`, `unassigned`, `assigned_to`, `row_more`, `empty_*`, `no_match`, `pages_range`, `nothing_here`, `completed_hidden`; plus `tasks.open_details`, `tasks.cancel_task`; retire `prio_*_badge`)
- Test: `web/src/components/tasks/__tests__/{TaskRow,TaskList}.test.tsx`, `web/src/routes/__tests__/-tasks.page.test.tsx`; retarget `-tasks.tab-search.test.tsx`, `ux-error-states.test.tsx`

**Interfaces:**
- Consumes: Tasks 2, 6, 7, 8 outputs; SP1 `PageLayout`, `PageHeader`, `SegmentedControl` (`testId`, `count`), `Select`, `Switch`, `Checkbox size="lg"`, `StatusBadge`, `CountPill`, `AvatarStack`, `FileTypeTile`, `KebabMenu`, `EmptyState`, `ConfirmDialog`, `can`; `TaskCreateDialog`, `TaskDetailDrawer`, `createTask`.
- Produces: `TaskList(p: { tasks: Task[]; showCompleted: boolean; onToggleCompleted: () => void; onOpen: (id: string) => void; nameOf: (id: string) => string; footer?: ReactNode })` (`data-testid="task-table"` on the card; groups To do = `open`, In progress, Done = `done` + `cancelled`, headers per spec §6.2 with `CountPill inline`; an empty group reads `tasks.nothing_here`; Done with `showCompleted` false holds `tasks.completed_hidden` and a ghost sm "Show completed"); `TaskRow(p: { task: Task; nameOf; onOpen })`; `TaskRowMenu(p: { task: Task; onOpen: () => void })`; route search `{ tab?: 'my' | 'created' | 'all' | 'approvals' }` (`all` kept only while `can('tasks.allFilter')`).
- Row (spec §6.2–§6.5; grid tracks, 800px scroll wrapper and the ≤640 stacking exactly as §6.2). Checkbox named `tasks.mark_done` / `mark_undone`: checked = `status === 'done'`; not optimistic — disabled with `aria-busy` while `useTaskActions(task).complete|reopen` runs; disabled for `cancelled` (deviation 7). Title `<button data-testid="task-open-<id>">` with `stretchedTarget` (struck through and muted when finished). Meta (12/16 muted, truncated): `source === 'workflow'` → `from_workflow`; else creator = me and (no assignees or only me) → `from_you`; creator = me otherwise → `you_asked` with the first other assignee's name and `+N` for more; else `from_person` with the creator's name; then ` · ` and the description. Chip: `Link` to `/workspaces/$workspaceId/documents/$documentId` of `documents[0]` with `+N`, `data-testid="task-doc-link-<taskId>"`. Priority `StatusBadge` from `PRIORITY_TONE`/`priorityLabel`. Assignees `AvatarStack` labelled `tasks.assigned_to`, or a muted "—" named `tasks.unassigned`. `TaskRowMenu` (`KebabMenu` named `tasks.row_more`): Open details; Start (status `open`); Complete or Reopen; Cancel task (not finished); separator; Delete (destructive, owns a `ConfirmDialog` with `tasks.delete_desc`), all via `useTaskActions`. `task.assignees ?? []`, `task.documents ?? []` everywhere.
- Page (spec §6.1–§6.7): header with `new-task`; `TaskStats` from `useTaskStats(scope)`; toolbar `SegmentedControl` (aria-label `tasks.views`): Assigned to me (`tab-my-tasks`), Created by me (`tab-created-tasks`), All (`tab-all-tasks`, only while `can('tasks.allFilter')`), Approvals (`tab-approvals`), counts from `useTaskCounts({ active: scope | 'approvals', activeTotal: stats.total, scopes })` (tab `my|created|all` maps to scope `mine|created|all`); quick add `createTask({ title, assignee_ids: [me.id] })` then invalidate + `notify.success(tasks.added)`, failure `notify.error` and rethrow; Sort and Priority `Select`s, `Switch` Show completed; `?tab=` only seeds state; segment, priority, sort and show-completed changes reset `offset` to 0; list query `listTasks({ filter, priority, include_completed, sort, limit: 50, offset })` under `taskKeys.list`; a route-local `TasksPager` ("{from}–{to} of {total}" + outline sm Previous/Next in `<nav aria-label={t('tasks.pages')}>`) is the list's `footer` and renders under the board in Task 10. Approvals renders `ApprovalsPanel` (Task 10 hides the rest). States per spec §6.7: error replaces the groups (never beside stale rows); "nothing open" splits on `stats.done`: 0 → "No open tasks" + primary "Create a task", > 0 → `empty_mine_all` + ghost "Show completed"; Created-by-me keeps `empty_created*`; a priority filter with no result → `tasks.no_match` + outline Clear filters (resets priority and show-completed).

- [ ] **Step 1: Write the failing tests.**

```ts
// TaskRow.test.tsx
it('checkbox "Mark as done: Send NDA" calls completeTask once, stays disabled+aria-busy until it resolves, no optimistic flip')
it('a done task is checked "Mark as not done: …" and unchecking calls reopenTask'); it('cancelled: checkbox disabled, struck title, "Cancelled" badge')
it('meta: "Your own task" / "You asked Ada Lovelace +1" / "From Ada Lovelace" / "From a workflow"; the description follows after " · "')
it('tolerates assignees and documents undefined and a creator the directory cannot resolve ("From Someone")')   // Review Focus 2
it('chip links to documents[0] with "+2" for three documents, test id task-doc-link-<taskId>'); it('Space toggles the checkbox; Enter on the title button calls onOpen(id)')
it('kebab: open → Open details, Start, Complete, Cancel task, Delete; in_progress → no Start; done → Reopen and no Cancel; Delete opens the confirm on Cancel and calls deleteTask')
// TaskList.test.tsx: three groups with counts; Done shows "Completed tasks are hidden." + Show completed when showCompleted=false; empty group "Nothing here."; footer rendered inside [data-testid=task-table]
// -tasks.page.test.tsx (listTasks/getMyTasks/createTask/listUserDirectory mocked; useAuthStore user u-1)
it('segments are Assigned to me, Created by me, All, Approvals — All present because tasks.allFilter is on')
it('with can("tasks.allFilter") mocked false there is no All segment and validateSearch drops tab=all')
it('?tab=approvals seeds the pressed segment'); it('changing priority from offset 50 requests offset 0')
it('paging shows "51–100 of 120" and Next/Previous move by 50'); it('quick add posts assignee_ids [u-1], clears the field, notify.success("Task added")')
it('loading → four skeleton cards and aria-busy; error → one Retry and no task-table'); it('true empty → "No open tasks" + "Create a task" opens the dialog')
it('caught-up: nothing open, done total 4 → "You\'re all caught up." + Show completed'); it('priority filter with no result → "No tasks match these filters"; Clear filters resets')
it.each(AXE_MODES)('has no axe violations (list and true-empty state, %s)')
```
Retarget: `-tasks.tab-search.test.tsx` → `aria-pressed` instead of `aria-selected`, mock `createTask` and `@/api/auth`, add "tab=all is dropped while the capability is off" (`vi.mock('@/lib/capabilities')`); `ux-error-states.test.tsx` → drive the stale-list case by params (`mockImplementation(async (p) => p.limit === 50 && !failing ? stalePage : reject)`), and assert exactly one Retry button.
- [ ] **Step 2: Run** `npx vitest run src/components/tasks/__tests__/TaskRow.test.tsx src/components/tasks/__tests__/TaskList.test.tsx src/routes/__tests__/-tasks.page.test.tsx src/routes/__tests__/-tasks.tab-search.test.tsx src/routes/__tests__/ux-error-states.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the components, page and route search per the Interfaces block.
- [ ] **Step 4: Run** the Step 2 command, catalogue parity, `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): tasks page — stats, segments, quick add, grouped list"`.

### Task 10: Tasks board, view toggle, Approvals segment, E2E retarget

**Files:**
- Create: `web/src/components/tasks/{TaskBoard,TaskCard}.tsx`
- Modify: `web/src/routes/_authenticated/tasks.tsx`, `web/src/store/uiStore.ts` (`tasksView`), both `common.json` (`tasks.view_list|view_board`, `layout_label`), `web/e2e/{46-workflow-routing-patterns,50-tasks,71-keyboard,72-rtl-geometry,70-a11y}.spec.ts`
- Test: `web/src/components/tasks/__tests__/TaskBoard.test.tsx`, `-tasks.page.test.tsx` (extend), `web/src/store/__tests__/uiStore.test.ts` (extend)

**Interfaces:**
- Produces: `TaskBoard(p: { tasks: Task[]; showCompleted: boolean; onToggleCompleted: () => void; onOpen: (id: string) => void; nameOf: (id: string) => string })` (`data-testid="task-kanban"`; lanes `col-open`, `col-in-progress`, `col-done` = done + cancelled; `bg-muted/60` radius-14 lanes padding 12 gap 10; the Done lane shows `completed_hidden` when `showCompleted` is false); `TaskCard(p: { task: Task; nameOf; onOpen })` (`kanban-card-<id>`, title button `kanban-open-<id>`, priority `StatusBadge`, `TaskDue`, `AvatarStack`, `TaskRowMenu`); `useUIStore`: `tasksView: 'list' | 'board'` (persisted, default `'list'`), `setTasksView`.
- Page: header gains a `SegmentedControl` (aria-label `tasks.layout_label`; List/Board with `List`/`Columns3` icons, ids `view-table`/`view-kanban`); the Approvals segment hides stats, quick add, sort, priority, show-completed and the layout control and shows `ApprovalsPanel`; list queries are `enabled` only off the Approvals segment (`useTaskStats(..., { enabled })`). The board is 3 columns at 1180 and above, one column at ≤800.

- [ ] **Step 1: Write the failing tests.**

```ts
// TaskBoard.test.tsx: tasks land in the right lane (cancelled in col-done); lane headers carry counts; showCompleted=false → "Completed tasks are hidden." in col-done;
//   a task without assignees/documents and an unresolved creator renders ("Someone")   // Review Focus 2
// -tasks.page.test.tsx: view-kanban shows task-kanban and hides task-table, and the choice persists in tasksView; selecting Approvals hides stats, quick add, the toolbar controls and the layout control,
//   and shows approve-<id>; switching back restores them
//   the paging nav appears under the board too; it.each(AXE_MODES) axe for the board and the Approvals segment
// uiStore.test.ts: tasksView defaults to 'list'; 'tasksView' joins the sorted key list of `still persists every other preference`
```
- [ ] **Step 2: Run** `npx vitest run src/components/tasks/__tests__/TaskBoard.test.tsx src/routes/__tests__/-tasks.page.test.tsx src/store/__tests__/uiStore.test.ts` → FAIL.
- [ ] **Step 3: Implement** board, card, store field and page wiring.
- [ ] **Step 4: Retarget E2E.** `50-tasks`: ids kept, nothing else expected to change (assert `task-table` then `view-kanban` → `task-kanban` still passes); `46`: unchanged, passes through `tab-approvals`; `71` "task completes via keyboard": `const done = page.getByRole('checkbox', { name: /mark as done/i }); await done.focus(); await page.keyboard.press('Space')` and still `expect.poll(() => completed)`; `72`: the `/tasks` mock moves to the real shape (`assignees: [{ user_id: USER, added_by: USER, added_at }]`, `documents: []`), content stays above the 120-character floor, no horizontal overflow at 1440 and 768; `70` "tasks inbox" scan must pass on the new DOM.
- [ ] **Step 5: Run** the unit files, `npx tsc --noEmit && npm run lint`, build, then `e2e/46-workflow-routing-patterns.spec.ts e2e/50-tasks.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts` and `e2e/70-a11y.spec.ts -g "tasks"` → PASS.
- [ ] **Step 6: Commit** `git add web && git commit -m "feat(web): tasks board, layout toggle, Approvals segment; retarget journeys 46/50/70/71/72"`.

### Task 11: Trash data layer — `trashRows`, `useTrashActions`, `CleanupBanner`

**Files:**
- Create: `web/src/lib/trashRows.ts`, `web/src/components/trash/{useTrashActions.ts,CleanupBanner.tsx}`
- Modify: `web/src/components/trash/TrashLocation.tsx` (`bare?: boolean`), `web/src/hooks/useTrash.ts` (`useTrashLocations` parameter widened), both `common.json` (`trash.restored_to|restored_one|restored_many|restore_partial|open_restored|purged_many|purged_skipped|emptied` — spec §7.8)
- Test: `web/src/lib/__tests__/trashRows.test.ts`, `web/src/components/trash/__tests__/{useTrashActions.test.tsx,CleanupBanner.test.tsx,trashLocation.test.tsx}` (extend the last)

**Interfaces:**
- Consumes: `TrashEntry`, `TrashedFolder`, `restoreMyTrash|restoreFromTrash|restoreFolderFromTrash|purgeFromTrash|purgeFolderFromTrash|clearFromMyTrash|emptyTrash` (`@/api/trash`), `runBatched`, `invalidateTrash|invalidateDocuments`, `normalizeLifecycleState`, `notify`, `useNavigate`, `useAuthStore`.
- Produces: `TrashRow` and `buildTrashRows(p)` exactly as spec §7.3 (member = `myDocs`; admin anyone = `adminDocs` + `folders`, `mine` when the id is in `myDocs`; admin me = `myDocs` + folders with `deleted_by === meId`; `?workspace=` scope filters on `workspaceId`; newest deletion first, undated last; `deletedBy = deleted_by_name ?? created_by_name`; folder rows carry `deletedById` only; `legalHold` from `normalizeLifecycleState(...) === 'legal_hold'`).
  `type TrashActions = { restore(rows: TrashRow[]): Promise<void>; purge(rows: TrashRow[]): Promise<void>; clear(rows: TrashRow[]): Promise<void>; emptyAll(): Promise<void>; busy: boolean }`; `useTrashActions(locationOf?: (row: TrashRow) => TrashLocation): TrashActions` (`TrashLocation` is the type in `hooks/useTrash.ts`) — `runBatched` concurrency 5. Restore routes: member `restoreMyTrash`, admin `restoreFromTrash`, folders `restoreFolderFromTrash`. One restored row → `notify.success(t('trash.restored_to', { name, location: 'Workspace › Folder' }))` (or `restored_one` when the location is unresolved) with `action: { label: t('trash.open_restored'), onClick }` navigating to the document (`/workspaces/$workspaceId/documents/$documentId`) or the folder (`/workspaces/$workspaceId`, `search: { folder }`), never `undo`; several → `restored_many` without an action; failures → `notify.warning(t('trash.restore_partial', { done, total, failed }))`. `purge`: document `purgeFromTrash`, folder `purgeFolderFromTrash`; an HTTP 409 counts as skipped, other errors as failed; toast `purged_many` ({ done, total }) with `description: t('trash.purged_skipped', { count })` when any were skipped. `clear`: `clearFromMyTrash` per row, toast `my_trash.toast_cleared` + description `my_trash.toast_cleared_desc`. `emptyAll`: `emptyTrash()` → `notify.success(emptied)` or `notify.warning(emptied, { description: purged_skipped })`. Every action then runs `invalidateTrash`, `invalidateDocuments` and invalidates `['folders']`.
  `CleanupBanner(p: { count: number; truncated: boolean; busy: boolean; onClean: () => void })` (`data-testid="empty-folder-cleanup"`, button `cleanup-empty-folders`; text `trash.empty_folders_note` with `+` when truncated; `trash.clean_up` / `trash.cleaning`). `TrashLocation` with `bare` returns `<bdi>Workspace › Folder</bdi>` (the `›` carries `rtl:rotate-180`); the icon form is unchanged.

- [ ] **Step 1: Write the failing tests.**

```ts
// trashRows.test.ts — the three old tenantTrashRows cases become view cases
it('member sees only myDocs and never folders'); it('admin "anyone" lists adminDocs + folder cohorts once; mine is true for ids in myDocs')
it('a cleared-by-user row stays visible under "anyone" with userCleared: true')   // old case 3
it('admin "me" lists myDocs plus folders deleted_by meId'); it('workspaceScope filters by workspaceId'); it('newest deletion first, undated rows last')
it('folder rows: key folder:<id>, cohortDocs, restorable, isPrivate; LIFECYCLE_STATE_LEGAL_HOLD → legalHold')
// useTrashActions.test.tsx
it('member path calls restoreMyTrash and never an admin route (restoreFromTrash/purgeFromTrash/purgeFolderFromTrash/emptyTrash)')   // Review Focus 3
it('one-row restore → notify.success with an "Open" action, no undo; several rows → no action'); it('partial failure → notify.warning "Restored 1 of 2; 1 failed."')
it('purge counts a 409 as skipped and a 500 as failed; toast carries the skipped description'); it('clear calls clearFromMyTrash per row and keeps the honest description')
it('emptyAll with skipped items → notify.warning with description'); it('every action invalidates trash, documents and folders')
// CleanupBanner.test.tsx: "3 empty folders…" (+ when truncated), Clean up disabled while busy, ids kept; trashLocation.test.tsx: bare renders text in <bdi>, no icon
```
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/trashRows.test.ts src/components/trash/__tests__` → FAIL.
- [ ] **Step 3: Implement** the modules; leave `tenantTrashRows` and its old test in place (the admin legacy view still uses them until Task 13).
- [ ] **Step 4: Run** the Step 2 command + `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): trash row builder, bulk actions hook, cleanup banner"`.

### Task 12: `TrashTable`, `TrashRowActions` and the member view

**Files:**
- Create: `web/src/components/trash/{TrashTable,TrashRowActions}.tsx`
- Modify: `web/src/routes/_authenticated/trash.tsx` (`TrashPage` renders new `MemberTrash` for non-admins and the unchanged old body as `AdminTrash` for admins), both `common.json` (`trash.search_*`, `summary_more`, `col_name`, `meta`, `meta_folder`, `meta_folder_empty`, `cleared_badge`, `restore_named|delete_named|remove_named`, `delete_permanently`, `bulk_remove_*`, `empty_title|empty_text`, `no_match` — spec §7.8)
- Test: `web/src/components/trash/__tests__/{TrashTable,TrashRowActions}.test.tsx`, `web/src/routes/__tests__/-trash.page.test.tsx`

**Interfaces:**
- Consumes: Task 11 outputs; `DataTable` (`selection`, `getRowId`, `getRowTestId`, `footer`, `density="comfortable"`, `minWidth={720}`), `SelectionBar`, `SearchInput`, `ResultSummary placement="inline"`, `Checkbox`, `FileTypeTile`, `Avatar`, `LifecycleBadge`, `StatusBadge`, `KebabMenu`, `EmptyState`, `ConfirmDialog`.
- Produces: `type TrashRowHandlers = { restore(row: TrashRow): void; requestDelete(row: TrashRow): void; requestRemove(row: TrashRow): void }`; `TrashTable(p: { rows: TrashRow[]; canManage: boolean; selected: ReadonlySet<string>; onSelectedChange: (next: Set<string>) => void; handlers: TrashRowHandlers; hasNextPage: boolean; loadingMore: boolean; onLoadMore: () => void; emptyState: ReactNode; isLoading: boolean; locationOf: (row: TrashRow) => TrashLocation })` (row ids = `TrashRow.key`; Name cell: `FileTypeTile`, `dir="auto"` name linking to `/workspaces/$workspaceId`, a 12px Lock named `trash.private` for private folders, `StatusBadge tone="muted"` "Cleared by user" with the hint as `title` + `aria-describedby`, `LifecycleBadge state="legal_hold"`; meta `trash.meta`/`meta_folder`/`meta_folder_empty` with `TrashLocation bare`; Deleted by `Avatar 24` + name (folders: the viewer's own name when `deletedById` matches, else "—"); Deleted `formatDate`; test ids `trash-row-<id>` (admin docs), `my-trash-row-<id>` (member docs), `trash-folder-row-<id>`); `TrashRowActions(p: { row: TrashRow; canManage: boolean; busy: boolean; handlers: TrashRowHandlers })` — Restore ghost sm named `trash.restore_named` (hidden for a non-restorable folder; ids `trash-restore-<id>` / `trash-folder-restore-<id>`) and a destructive ghost sm icon button: admin `trash.delete_named` (`trash-purge-<id>` / `trash-folder-purge-<id>`), member `trash.remove_named` (`trash-remove-<id>`); admin rows that are `mine`, not `userCleared`, documents also get a `KebabMenu` with Remove from my trash.
- Member page: lead `trash.desc_member` or the `?workspace=` scope line with its "Show all trash" link; toolbar `SearchInput` (label `trash.search_label`, placeholder `trash.search_placeholder`) + inline summary (`filters.n_items`, or `trash.summary_more` while `hasNextPage`); rows from `buildTrashRows({ view: 'me', canManage: false, ... })`; selection pruned to the shown rows on query, scope or data change; `SelectionBar` with Restore and Remove from my trash; Clear returns focus to the table's select-all checkbox; Remove opens one `ConfirmDialog` (single: `my_trash.clear_*`; bulk: `trash.bulk_remove_*`; never "permanent", "forever" or "cannot be undone"); states per spec §7.7 (5 skeleton rows; `ErrorState` Retry; true empty `EmptyState size="lg"` "Trash is empty"; no match → `trash.no_match` + outline Clear filters).

- [ ] **Step 1: Write the failing tests.** The five `MyTrashSection.test.tsx` assertions move to `-trash.page.test.tsx` (member):

```ts
it('lists the items this user deleted'); it('Restore uses restoreMyTrash("doc-1"), never the admin route')
it('Remove from my trash confirms, calls clearFromMyTrash and NEVER purgeFromTrash'); it('the dialog says an administrator can still recover it and never "permanent|cannot be undone|forever"')
it('nothing deleted → "Trash is empty" with its explanation'); it('a repeating page token stops paging (no Load more)')
it('selecting two rows swaps the toolbar for "2 selected"; typing a filter that hides one prunes the selection to "1 selected"')   // Review Focus 3
it('bulk Restore calls restoreMyTrash for each selected row only'); it('Clear returns focus to the select-all checkbox')
it('?workspace= scope shows the scope line and filters the rows'); it.each(AXE_MODES)('table with a selection has no axe violations (%s)')
// TrashTable.test.tsx: columns Name/Deleted by/Deleted/actions; select-all is indeterminate with one row selected; row checkboxes are named "Select <name>";
//   folder meta "From Legal · 3 documents" and "· Empty folder"; legal-hold and cleared badges; location degrades to the workspace then "—"
// TrashRowActions.test.tsx: admin → "Delete <name> forever", member → "Remove <name> from my trash"; non-restorable folder hides Restore; kebab only on the viewer's own uncleared documents
```
- [ ] **Step 2: Run** `npx vitest run src/components/trash src/routes/__tests__/-trash.page.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the components and `MemberTrash`; keep `MyTrashSection` and its test for the admin legacy tab.
- [ ] **Step 4: Run** the Step 2 command + `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): trash table and member view"`.

### Task 13: Trash admin view; retire the tabs and `MyTrashSection`

**Files:**
- Modify: `web/src/routes/_authenticated/trash.tsx` (`AdminTrash` rebuilt; old tabs, `tenantTrashRows`, inline dialogs go), `web/src/components/ui/shadcn/typed-confirm-dialog.tsx` (`inputDir`), both `common.json` (`trash.seg_*`, `bulk_purge_*`, `folders_load_failed`, and `purge_folder_desc`, `empty_trash_desc`, which replace template literals — spec §7.8), `web/e2e/{70-a11y,72-rtl-geometry}.spec.ts`
- Delete: `web/src/components/trash/MyTrashSection.tsx`, `web/src/components/trash/__tests__/MyTrashSection.test.tsx`, `web/src/routes/_authenticated/__tests__/trashRows.test.ts`
- Test: `-trash.page.test.tsx` (admin), `web/src/components/ui/__tests__/TypedConfirmDialog.test.tsx` (extend)

**Interfaces:**
- Consumes: Tasks 11–12; `listTrash` infinite query `['admin-trash']`, `listTrashedFolders` `['admin-trash-folders']`, `useMyTrash`, `listEmptyFolders`/`cleanupEmptyFolders`, `TypedConfirmDialog`.
- Produces: `TypedConfirmDialog` prop `inputDir?: 'ltr' | 'auto'` (default `auto`, applied to the input). Admin page per spec §7.1–§7.7: header "Empty trash" (outline destructive, `empty-trash`, hidden when `?workspace=` scopes the view, disabled when nothing is purgeable) with `EMPTY` typed confirm (`empty-trash-confirm`, `inputDir="ltr"`); `CleanupBanner` only when the scan finds empty folders (confirm → `cleanupEmptyFolders`); toolbar `SegmentedControl` Deleted by anyone (default) / Deleted by me + `SearchInput` + inline summary; rows from `buildTrashRows` (`view` = the segment); `SelectionBar`: Restore (outline sm) and Delete forever (destructive sm) → one `TypedConfirmDialog` expecting `DELETE` (`inputDir="ltr"`, copy `bulk_purge_*`) → `purge(rows)`; a row's Delete forever opens the typed confirm for the document title (`purge_doc_*`, `trash-purge-confirm`) or folder name (`purge_folder_*`, `trash-folder-purge-confirm`); rows that are `mine`, uncleared documents get the kebab Remove from my trash (`ConfirmDialog`, `clearFromMyTrash`, never an admin route); only folder-list failure → `role="alert"` "Couldn't load deleted folders" + Retry above the table with document rows still shown; primary list failure → `ErrorState`; true empty `size="lg"` "Trash is empty"; "Deleted by me" empty while others exist → `my_trash.empty`; Load more in the table footer (`trash.load_more`) with `useMyTrash`'s repeat-cursor guard applied to the admin query's `getNextPageParam` too.

- [ ] **Step 1: Write the failing tests** (`-trash.page.test.tsx`, role `admin`):

```ts
it('defaults to Deleted by anyone: documents and folder cohorts; Deleted by me lists own documents and own folders')
it('a folder row hides Restore when restorable is false and shows the lock named "Private" for a private folder')
it('a cleared-by-user row keeps its badge; a legal-hold row shows the hold badge')
it('row Delete forever opens a typed confirm for the document title; confirm calls purgeFromTrash(id); folder → purgeFolderFromTrash')
it('bulk Delete forever needs DELETE (input dir=ltr), purges only the selected visible rows, and the 409 rows are reported as skipped')
it('switching segment or typing a filter prunes the selection; a bulk action never reaches a hidden row')       // Review Focus 3
it('bulk Restore skips non-restorable folders and is disabled when none is restorable'); it('no match: Clear filters empties the query and returns the segment to Deleted by anyone')
it('Empty trash: hidden when scoped, disabled when empty, EMPTY typed confirm, warning toast lists skipped items')
it('the cleanup banner appears only when empty folders exist and runs cleanupEmptyFolders after confirm; ids kept')
it('a failing folder list shows the alert with Retry while document rows still render')
it('Remove from my trash (kebab) calls clearFromMyTrash and no admin route'); it('Load more appends the next page and disappears at the end')
it.each(AXE_MODES)('has no axe violations (table, selection bar, typed confirm open: %s)')
// TypedConfirmDialog.test.tsx: inputDir="ltr" sets dir on the input; default is auto
```
- [ ] **Step 2: Run** `npx vitest run src/routes/__tests__/-trash.page.test.tsx src/components/ui/__tests__/TypedConfirmDialog.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the admin page and the dialog prop; delete the three retired files; remove `tenantTrashRows`.
- [ ] **Step 4: Retarget E2E.** `72-rtl-geometry`: the `/trash` mock gains `deleted_by_name`, one folder item in `/admin/trash/folders` and a `user_cleared` row; the h1 punctuation test untouched; content above the 120-character floor and no page-level horizontal overflow at 1440 and 768. `70-a11y`: add `trash (admin: documents, a folder, a cleared-by-user row)` scans in light (plain), `forceDark`, and Arabic (`dms_locale` cookie, `dir="rtl"` asserted).
- [ ] **Step 5: Run** the unit files, full `npx vitest run src/components/trash src/routes` and `npx tsc --noEmit && npm run lint`; build; `e2e/72-rtl-geometry.spec.ts` and `e2e/70-a11y.spec.ts -g "trash"` → PASS.
- [ ] **Step 6: Commit** `git add -A web && git commit -m "feat(web): trash admin view on the shared table; retire tabs and MyTrashSection"`.

### Task 14: Shared-with-me data — `sharedItems`, `useSharedItems`

**Files:**
- Create: `web/src/lib/sharedItems.ts`, `web/src/hooks/useSharedItems.ts`
- Test: `web/src/lib/__tests__/sharedItems.test.ts`, `web/src/hooks/__tests__/useSharedItems.test.tsx`

**Interfaces:**
- Consumes: `getMyGrants`, `Permission` (`@/api/permissions`), `getDocument`, `useSharedWithMe` (`@/hooks/useFolders`; key `['shared-with-me']`), `useWorkspaces`, `usePeople`, `runBatched`, `SharedFolder`.
- Produces: `SharedItem` exactly as spec §8.3 plus `sizeBytes?: number`; `ACCESS_RANK = ['view','share','edit','delete','admin'] as const`; `SHARED_DOC_CAP = 50`; `pickHighestGrants(grants: Permission[]): Permission[]` (document grants only, one per `resource_id` — the highest capability, ties by newest `granted_at` — sorted newest first); `toSharedItems(p: { docs: { doc: Document; grant: Permission }[]; folders: SharedFolder[]; workspaceNames: ReadonlyMap<string, string>; sharerName: (id: string | undefined) => string | undefined }): SharedItem[]` (docs + folders, newest `sharedAt` first; `via` = `'group'` when `principal_type === 'group'` or `granted_via === 'group'`; folders carry no sharer and no access); `useSharedItems(): { items: SharedItem[]; counts: { documents?: number; folders?: number }; capped: boolean; isLoading: boolean; docsFailed: boolean; foldersFailed: boolean; bothFailed: boolean; retry: () => void }` — the document source keeps key `['shared-with-me', 'documents']`: grants → `pickHighestGrants` → slice to 50 **before** fetching → `getDocument` via `runBatched` concurrency 5, a document that fails to load is dropped; `capped` when more than 50 unique documents were granted; counts are absent while their source loads; sharer names from `usePeople(...).has/nameOf`, workspace names from the `['workspaces']` cache (absent when the viewer is not a member).

- [ ] **Step 1: Write the failing tests.**

```ts
// sharedItems.test.ts
it('highest capability wins (view < share < edit < delete < admin) and its granted_by/granted_at/principal_type are used')
it('60 document grants → pickHighestGrants returns newest first; toSharedItems merges folders by sharedAt desc'); it('group principal → via "group"')
// useSharedItems.test.tsx (api mocked)
it('slices to the 50 NEWEST grants before fetching: getDocument is called with exactly those ids and capped is true')   // Review Focus 4
it('a grant whose getDocument rejects is dropped, not shown and not an error'); it('never more than 5 getDocument calls in flight')
it('docs failing while folders succeed → docsFailed true, folder items still returned, bothFailed false'); it('both failing → bothFailed')
it('sharer names come from the directory; an id it cannot resolve leaves sharedByName undefined'); it('workspace name is absent for a workspace the viewer is not a member of')
it('counts are undefined while a source is loading (never 0)')
```
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/sharedItems.test.ts src/hooks/__tests__/useSharedItems.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the lib and hook (the folder source stays `useSharedWithMe()`; this hook is the only place that knows the sources, so BB-204 replaces it later behind `SharedItem`).
- [ ] **Step 4: Run** the Step 2 command + `npx tsc --noEmit && npm run lint` → PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "feat(web): shared-with-me item model and hook"`.

### Task 15: Shared with me page

**Files:**
- Create: `web/src/components/shared-with-me/{SharedTable,PeopleCard}.tsx`
- Modify: `web/src/routes/_authenticated/shared-with-me.tsx`, `public/locales/{en,ar}/common.json` (`shared.*` — spec §8.8), `public/locales/{en,ar}/folders.json` (remove `shared_with_me.*`), `web/e2e/70-a11y.spec.ts`
- Test: `web/src/components/shared-with-me/__tests__/{SharedTable,PeopleCard}.test.tsx`, `web/src/routes/__tests__/-shared.page.test.tsx`

**Interfaces:**
- Consumes: Task 14; SP1 `SegmentedControl`, `SearchInput`, `Select`, `ResultSummary`, `DataTable` (`getRowTestId`), `SubNav mode="filter"`, `FileTypeTile`, `Avatar`, `Badge`, `EmptyState`, `Capable`, `ErrorState`, `Card`.
- Produces: `SharedTable(p: { items: SharedItem[]; isLoading: boolean; emptyState: ReactNode })` (a wrapper `<div data-testid="shared-with-me-list">` around the `DataTable`, whose frame keeps SP1's fixed `data-table` id because `DataTableProps` takes no `data-testid`; rows `shared-doc-<id>` / `shared-folder-<id>`; columns Name 14/20 500 link with meta, Shared by 190, Your access 130 (outline `Badge`, `shared.access_*`; folders "—"), Shared 120 `formatDate`; documents link to `/workspaces/$workspaceId/documents/$documentId`, folders to `/workspaces/$workspaceId` with `search={{ folder: id }}`; meta: `shared.in_workspace` (when known) + `formatFileSize`, folders `shared.folder_in`, group shares add a Users icon and `shared.via_group` with the tooltip text as `title`); `PeopleCard(p: { people: { id: string; name: string; count: number }[]; total: number; value: string; onValueChange: (id: string) => void })` (`Card` padding 16; `SubNav mode="filter"`, first item `all` with a 28px `bg-muted` Users tile and count = total, then each sharer with a 28px `Avatar`; divider; `shared.access_note`).
- Page (spec §8.1–§8.7): no actions in the header; `role="alert"` partial banner (`partial_documents` / `partial_folders`, ghost sm Retry) when exactly one source failed; both failed → `ErrorState` (`shared.error`); toolbar `SegmentedControl` All / Documents / Folders (counts omitted while loading; `can('shared.workspaces')` adds Workspaces to the options), `SearchInput` (name or workspace, trim, case-insensitive, Esc clears), a "Shared by" `Select` (label `shared.col_by`) shown below 1320px, inline `ResultSummary` (`filters.n_items`; filtered `filters.showing`; `shared.summary_capped` when `capped`); `PeopleCard` shown from 1320px at the inline end; one `person` state (`all` or a user id) feeds both; people = distinct resolved document sharers sorted by count then name (`Intl.Collator(intlLocale())`); none resolvable → neither control; a person filter hides folder rows; Clear filters resets tab, query and person and focuses the search field; states: 5 skeleton rows, true empty `EmptyState size="lg"` "Nothing shared yet", no match plain `EmptyState size="md"` "Nothing matches these filters" + outline sm Clear filters.

- [ ] **Step 1: Write the failing tests.**

```ts
// SharedTable.test.tsx: columns; folder rows show "—" for Shared by and Your access; Link targets (mock Link → data-to/data-params/data-search); meta "in Legal · 12 KB", "Folder in Legal", group row has "Via group" and the tooltip title
// PeopleCard.test.tsx: counts; the pressed item has aria-pressed=true; clicking calls onValueChange(id); hidden (no group) when people is []
// -shared.page.test.tsx
it('segments All/Documents/Folders with counts; no Workspaces segment while shared.workspaces is off'); it('filter matches name and workspace name; Esc clears')
it('person filter via the People card and via the Shared by Select drive the same rows and hide folder rows'); it('Clear filters resets tab, query and person and returns focus to the search field')
it('loading → 5 skeleton rows aria-busy; both sources failing → ErrorState; one failing → alert banner and the other rows render')   // Review Focus 4
it('true empty and no-match states'); it('capped → "Showing the 50 most recent documents"')
it.each(AXE_MODES)('has no axe violations (table + people card + banner: %s)')
```
- [ ] **Step 2: Run** `npx vitest run src/components/shared-with-me src/routes/__tests__/-shared.page.test.tsx` → FAIL.
- [ ] **Step 3: Implement**; the page reads `useTranslation('common')`; delete the `folders:shared_with_me.*` rows once nothing reads them (`grep -rn "shared_with_me" src` → none).
- [ ] **Step 4: E2E scans.** `70-a11y`: add `shared with me` (mock `/folders/shared-with-me`, `/permissions/mine`, `/documents/<id>` for two docs and one folder, directory) in plain, `forceDark` and Arabic.
- [ ] **Step 5: Run** the unit files + catalogue parity + `npx tsc --noEmit && npm run lint`; build; `e2e/70-a11y.spec.ts -g "shared"` → PASS.
- [ ] **Step 6: Commit** `git add -A web && git commit -m "feat(web): shared-with-me table, people filter and partial-failure banner"`.

### Task 16: Journey 59 — `59-list-pages.spec.ts`

**Files:**
- Create: `web/e2e/support/list-pages-mocks.ts`, `web/e2e/59-list-pages.spec.ts`

**Interfaces:**
- Produces (also used by Task 18's screenshot script): `mockApp(page: Page, role: 'owner' | 'member'): Promise<void>` (catch-all `**/api/v1/**` abort registered first, then `/auth/me`, notifications, `/tasks/mine`, directory with `u-1` Me and `u-2` Ada Lovelace), and page mocks `mockWorkspaces(page)`, `mockTasks(page)`, `mockApprovals(page)`, `mockTrash(page, role)`, `mockShared(page)`; the same helpers shape as `70-a11y.spec.ts` `mockCore`.

- [ ] **Step 1: Write the spec.** Four `test.describe` blocks, each looped over `[{ w: 1440, h: 900, lng: 'en' }, { w: 390, h: 844, lng: 'en' }, { w: 1440, h: 900, lng: 'ar' }]` (`page.setViewportSize`; Arabic via `addCookies({ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' })`, then `html[dir=rtl]` asserted). Labels come from the catalogues (`import en from '../public/locales/en/common.json'`, same for `ar`; `const L = lng === 'ar' ? ar : en`), so the Arabic run reuses the steps. Assert no horizontal page overflow (`document.documentElement.scrollWidth <= innerWidth`) after each journey.
  1. **Workspaces:** open `/workspaces` (4 workspaces, 2 shared); click the Shared segment → 2 cards; type a query → summary reads "Showing…"; Clear filters; change Sort to Most documents and assert the first card; switch to the list view (`workspace-row-<id>`); open the kebab of one row → Rename → submit → `PATCH /workspaces/<id>` carries the new name.
  2. **Tasks:** `/tasks` with three tasks; quick add "Call Ada" + Enter → `POST /tasks` body `assignee_ids: ['u-1']`; check the row checkbox → `POST /tasks/t-1/complete`, uncheck (task now done) → `POST /tasks/t-1/reopen`; `view-kanban` → `task-kanban` with `col-open`; `tab-approvals` → `approve-<id>` visible and the quick-add field gone.
  3. **Trash (admin):** two documents and a folder; select two document rows (`SelectionBar` shows the count); Restore → the toast has no Undo button; restore one row and click the toast's "Open" → URL matches `/workspaces/<ws>/documents/<id>`; Delete forever on a row → type the title → `DELETE /admin/trash/<id>`; owner → member (`mockApp(page, 'member')`): rows show "Remove from my trash" and no "Delete forever".
  4. **Shared:** three documents (two sharers) and one folder; type a filter; pick a person (card at 1440, "Shared by" select at 390) → folders disappear; Clear filters restores all rows and focuses the search field.
- [ ] **Step 2: Build and run** (recipe in Global Constraints): `e2e/59-list-pages.spec.ts` → first run FAIL where a selector or mock is wrong; fix the spec (not the app) until PASS in all three variants of each block.
- [ ] **Step 3: Commit** `git add web/e2e && git commit -m "test(web): journey 59 — list pages at 1440/390 and Arabic"`.

### Task 17: Sweep — retired keys and ids, parity, contrast, Arabic read-through

**Files:**
- Create: `web/src/i18n/__tests__/{trash-keys,sp2-plurals}.test.ts`
- Modify: `public/locales/{en,ar}/common.json` (remove retired keys), any file `grep` still finds

**Interfaces:** none produced.

- [ ] **Step 1: Write the failing tests.** `trash-keys.test.ts`: every leaf key under `trash.*` in `en/common.json` (plural suffix stripped) appears as a string literal `'trash.<key>'` (or inside a `t('trash.<key>'…)`) in some non-test `src/**/*.{ts,tsx}` file — the failure message lists the unused keys. `sp2-plurals.test.ts`: in `ar/common.json` every `_one`/`_other` pair under `workspaces`, `tasks`, `trash`, `shared`, `people` has all six forms `_zero,_one,_two,_few,_many,_other`.
- [ ] **Step 2: Run** `npx vitest run src/i18n` → FAIL listing `trash.tab_*`, `others_*`, `all_empty`, `folders_empty`, the old column keys and any other orphan.
- [ ] **Step 3: Remove what is retired** (spec §5.8, §6.8, §7.8, §8.8): `workspaces.filter_label|clear_filter|no_matches_title`; `tasks.table_view|kanban_view|prio_*_badge`; the `trash.tab_*`/`others_*`/`all_empty`/`folders_empty`/old column keys and `my_trash.*` keys with no remaining reader (check each with `grep -rn`); `folders:shared_with_me.*`. Then confirm each of these returns nothing: `grep -rn "accentFor\|WORKSPACE_ACCENTS\|tenantTrashRows\|MyTrashSection\|shared-docs-list\|trash-tab-\|my-trash-section\|tenant-trash-section\|trash-folders-section" src e2e`; `grep -rn "from 'sonner'" src/routes/_authenticated/{workspaces/index,tasks,trash,shared-with-me}.tsx src/components/{workspaces,tasks,trash,shared-with-me}` (only tests may mock it); `npm run lint:rtl`.
- [ ] **Step 4: Contrast and Arabic pass.** Run the four pages once at 1440 in dark and in Arabic against the built preview (any of the Task 16 mocks) and read them: priority and due never depend on colour alone; the `StatusBadge` tones, `bg-selected` rows and `Progress` read in dark; every ar string from spec §5.8–§8.8 and deviation 6 is checked for plural forms, quotes «», and for the words «موافق عليه»/«موافقة» (no «معتمد»/«اعتماد»). Fix in place; list anything for a native reader in the hand-back.
- [ ] **Step 5: Run** `npx vitest run` (whole suite), `npx tsc --noEmit && npm run lint && npm run build` → all green.
- [ ] **Step 6: Commit** `git add -A web && git commit -m "chore(web): retire SP2 keys and ids, add unused-key and plural-form tests"`.

### Task 18: Screenshots, hand-back, backlog, full verification

**Files:**
- Create: `docs/superpowers/plans/assets/2026-10-27-redesign-sp2/*.png`, `docs/superpowers/plans/2026-10-27-redesign-sp2-list-pages-handback.md`, a throwaway `web/e2e/zz-sp2-shots.spec.ts` (deleted before the commit)
- Modify: `docs/superpowers/specs/redesign-backend-backlog.md`

- [ ] **Step 1: Capture.** The throwaway spec imports `e2e/support/list-pages-mocks.ts` and, for each of Workspaces, Tasks, Trash (admin) and Shared with me, saves `<page>-<1440|1180|390>-<light|dark|rtl>.png` (36 files; dark by adding `.dark` after mount as `forceDark` does, RTL via the `dms_locale` cookie) plus 1440-light extras: `workspaces-empty`, `workspaces-list-menu-open`, `tasks-board`, `tasks-approvals`, `trash-selection`, `trash-typed-confirm`, `trash-member`, `shared-no-match` (44 files). Open a sample at each width and check the layout against the artboards before committing.
- [ ] **Step 2: Backlog rows.** In `redesign-backend-backlog.md` change BB-210's last column to "`tasks.allFilter` is **on** since SP2 (commit `<sha>`); the All segment ships". Leave BB-201 to BB-209 as written unless the build found a changed shape; add `BB-211…` at the end of SP2's block only for a gap found while building, never renumbering.
- [ ] **Step 3: Hand-back doc** next to the plan: the deviations list as implemented, rulings made during the build, Arabic strings awaiting a native reader, the screenshot table, the verification table (test counts), what SP3 can rely on (`WorkspaceSettingsDialog focusSection="members"`, `DashboardUploadDialog initialWorkspaceId`, `usePeople`, `workspaceAccess`, `PRIORITY_TONE`), leftovers (BB-208 stats approximation, BB-209 names, no Undo after Restore), and the release-note lines ("Normal" is now "Medium"; Trash "Delete forever" for admins only).
- [ ] **Step 4: Full verification** from `web/`: `npx tsc --noEmit`; `npm run lint`; `npx vitest run`; `npm run build`; then with the recipe `npx playwright test e2e/46-workflow-routing-patterns.spec.ts e2e/50-tasks.spec.ts e2e/59-list-pages.spec.ts e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts e2e/i18n-rtl-shell.spec.ts e2e/i18n-rtl-interactions.spec.ts` → all pass; record the counts in the hand-back.
- [ ] **Step 5: Commit** `git rm -f web/e2e/zz-sp2-shots.spec.ts` (if staged) then `git add docs web && git commit -m "docs: SP2 screenshots, hand-back and backlog"`.
