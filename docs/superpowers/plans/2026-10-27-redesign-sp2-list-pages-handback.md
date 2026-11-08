# Redesign SP2 hand-back: list pages (Workspaces, Tasks, Trash, Shared with me)

For the engineers doing SP3 to SP7. Spec: `docs/superpowers/specs/2026-10-27-redesign-sp2-list-pages-design.md`. Plan: `docs/superpowers/plans/2026-10-27-redesign-sp2-list-pages.md`. Backlog: `docs/superpowers/specs/redesign-backend-backlog.md` (rows `BB-201` to `BB-213`). Branch `feat/redesign-sp2-list-pages` (worktree `.worktrees/redesign-sp2`), cut from `new-ui` at `3f67d0f2` (SP1 merged plus the live-defect fixes); 33 commits, product code frozen at `769cdeac`. All paths below are under `web/` unless they start with `docs/`.

**State:** all 19 plan tasks (Task 0 to Task 18) are done. Each product task passed its own review, several after a fix round. The final whole-branch review (`3f67d0f2..b9066633`) found no Critical issue, four Important issues and twelve Minor ones; one fix wave closed all sixteen (`fb8425cf`, `47399f6b`, `fd0e638a`, `c516873a`, `769cdeac`) and its re-review (`b9066633..769cdeac`) found every item addressed and no new breakage. One nit from that re-review is parked (section 6). Section 2 is the Task 18 verification of the final tree. Section 6 lists what the fix wave did. Section 7 is everything left for SP3 to SP7, including what SP3 can rely on (7.1) and the SP2 additions every later SP will meet (7.2).

## 1. What SP2 shipped, and where

**The four pages** (each is a route file plus components; every page is built from SP1's parts: `PageLayout`, `PageHeader`, `SegmentedControl`, `SubNav`, `SearchInput`, `ResultSummary`, `DataTable`, `SelectionBar`, `CardGrid`, `KebabMenu`, `KpiCard`, `EmptyState`, `StatusBadge`, `FileTypeTile`, `AvatarStack`, `ConfirmDialog`, `TypedConfirmDialog`, `notify`)
- **Workspaces** (`src/routes/_authenticated/workspaces/index.tsx`): segments All / Shared / Private with counts, a search field, a sort select (Newest first, Oldest first, Name A-Z, Most documents), a grid and a list view, a result summary with Clear filters. Grid: `WorkspaceCard` plus a `CreateTile` (`src/components/workspaces/WorkspaceCard.tsx`). List: `DataTable` columns from `src/components/workspaces/workspaceColumns.tsx` (Workspace, Access, Documents, Members, Created). Row and card menu from `src/components/workspaces/workspaceMenu.ts` (Open workspace, Share..., Rename, Settings, Delete workspace). Dialogs: `CreateWorkspaceDialog.tsx`, `RenameWorkspaceDialog.tsx`. An empty workspace's card offers Upload (preselects it in `DashboardUploadDialog`). Delete is refused with a toast while the workspace holds documents or any folder besides its root. The sort and the view mode are persisted in `src/store/uiStore.ts` (`workspacesSort`, `workspacesViewMode`).
- **Tasks** (`src/routes/_authenticated/tasks.tsx`): four stat cards (`TaskStats`), segments Assigned to me / Created by me / All / Approvals with counts (`useTaskCounts`), quick add (`TaskQuickAdd`), sort, priority filter and Show completed, a grouped list (To do, In progress, Done; `TaskList`, `TaskRow`, `TaskRowMenu`, `TaskDue`) or a three-lane board (`TaskBoard`, `TaskCard`), a pager, and the Approvals segment (`ApprovalsPanel`, which replaced the old approvals section and keeps the journey 46 test ids). The list/board choice is persisted (`uiStore.tasksView`). Priority `normal` reads "Medium".
- **Trash** (`src/routes/_authenticated/trash.tsx`): one route, two audiences. Owners and administrators get `AdminTrash` (`src/components/trash/AdminTrash.tsx`): segments Deleted by anyone / Deleted by me, one selectable table of documents and folder cohorts, Empty trash, the empty-folder clean-up banner (`CleanupBanner`), bulk Restore and Delete forever through `SelectionBar`. Members get `MemberTrash`: their own deleted documents with Restore and Remove from my trash. Both use `TrashTable` and `TrashRowActions`; the actions are `useTrashActions` and the keyboard-focus hand-offs are `useTrashFocus`. `MyTrashSection` and the three old tabs are deleted.
- **Shared with me** (`src/routes/_authenticated/shared-with-me.tsx`): one newest-first table of documents and folders (`SharedTable`), segments All / Documents / Folders, a name-or-workspace filter, and a person filter: the `PeopleCard` from 1320 px, a "Shared by" select below that. The model and the two sources are `src/hooks/useSharedItems.ts` and `src/lib/sharedItems.ts`.

**Libraries and hooks** (all new unless marked): `src/lib/workspaceAccess.ts`, `workspaceSort.ts`, `collator.ts`, `taskDue.ts`, `taskPriority.ts`, `groupTasks.ts`, `sharedItems.ts`, `trashRows.ts`, `afterMenuClose.ts`; `src/lib/bidi.ts` (gains `isolateCount`) and `src/lib/formatters.ts` (gains `formatDayMonth`) are edited; hooks `usePeople`, `useTaskActions`, `useTaskCounts` (also exports `useTaskStats`), `useTaskFocusRestore`, `useSharedItems`; `useTrash`, `useWorkspaces`, `useFolders`, `queryInvalidation` are edited.

**Capability keys** (`src/lib/capabilities.ts`, commit `236bcb56`): seven are off, one is on. Each names its backlog row.

| Key | State | Backlog | What stays hidden |
|---|---|---|---|
| `trash.purgeCountdown` | off | BB-201 | the "Removed for good in" column, the "removed within 3 days" summary and the 30-day copy |
| `trash.memberFolders` | off | BB-202 | folder rows in a member's trash |
| `trash.memberPurge` | off | BB-203 | a member's own "Delete forever" |
| `shared.workspaces` | off | BB-204 | the Workspaces segment (no branch is written for it; BB-204's PR adds segment, key and data together) |
| `shared.newBadge` | off | BB-205 | the "New" badge on unseen shares |
| `shared.rowActions` | off | BB-206 | the per-row menu on shared items |
| `workspaces.invitations` | off | BB-207 | the invitation banner on Shared with me |
| `tasks.allFilter` | **on** | BB-210 | nothing: the All segment ships (the task service scopes `filter=all` since DEF-03, `fix/live-defects`) |

**Catalogue:** every SP2 string is in `public/locales/{en,ar}/common.json`, in both files in the same commit, with the six Arabic plural forms wherever a count is pluralised. 36 base keys of the old pages were retired in Task 17 and `folders:shared_with_me.*` was removed from both `folders.json` files; `sidebar.shared_with_me` stays. Two guards were added: `src/i18n/__tests__/trash-keys.test.ts` (no unused `trash.*` or `my_trash.*` key) and `src/i18n/__tests__/sp2-plurals.test.ts` (plural forms in `workspaces`, `tasks`, `trash`, `shared`, `people`); both run on small failing fixtures first.

**E2E:** new `e2e/59-list-pages.spec.ts` (the four pages through real flows at 1440, 390, 1180 and Arabic 1440, plus a dark scan each), `e2e/support/list-pages-mocks.ts` (stateful mocks) and `e2e/support/axe.ts` (`scan`, `forceDark`, moved out of journey 70). Extended or retargeted: `70` (the SP2 scans, trash and shared mocks, the shared helpers), `71` (the Tasks row checkbox and Space) and `72` (the Tasks and Trash mocks and measurements). `46` and `50` needed no edit: the new Tasks page keeps their test ids (`approve-<id>`, `view-kanban`, `task-kanban`, `col-open`). No journey was deleted.

## 2. Verification

Run from `web/` on the final tree (product code at `769cdeac`), on 2026-10-28, after `node scripts/build-graphql-manifest.mjs && node scripts/build-load-test-index.mjs` had been run once for the worktree.

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean (exit 0) |
| `npm run lint` (eslint, `lint:rtl`, `lint:utf8`, `lint:tenant`) | exit 0; eslint 0 errors, 386 warnings (SP1 baseline 393, so 7 fewer); the three script checks print their success line |
| `npx vitest run` | 231 files, 3433 tests, all pass (baseline before Task 1 and after the SP1 merge: 185 files, 2292 tests; +46 files, +1141 tests) |
| `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build` | passes (built in 17.65 s; the only warnings are the pre-existing chunk-size one and TanStack Router's notices for test files under `src/routes`) |
| Playwright, the 8 files below, built preview, `CI=` empty | 92 passed, 0 failed, 0 flaky, 0 skipped (2.4 min). Per file: `46-workflow-routing-patterns` 3, `50-tasks` 5, `59-list-pages` 21, `70-a11y` 43, `71-keyboard` 6, `72-rtl-geometry` 7, `i18n-rtl-interactions` 3, `i18n-rtl-shell` 4 |
| Servers | Playwright's `webServer` started and stopped its own preview; port 4173 is free afterwards; the `sedoc-web` unit on :3000 was not touched; no `npm run dev` |

The eight Playwright files are `e2e/46-workflow-routing-patterns.spec.ts e2e/50-tasks.spec.ts e2e/59-list-pages.spec.ts e2e/70-a11y.spec.ts e2e/71-keyboard.spec.ts e2e/72-rtl-geometry.spec.ts e2e/i18n-rtl-shell.spec.ts e2e/i18n-rtl-interactions.spec.ts`. The full Playwright suite was not run for this task; the final fix wave ran the same eight files with the same 92 results. The `i18n-rtl-shell` "ltr is the fallback when no cookie is set" test, which SP1 recorded as a pre-existing flake, passed in this run.

**What the accessibility checks cover.** Journey 59 ends every run on an axe WCAG 2.1 AA scan at rest, at 1440, 390 and 1180 in English and at 1440 in Arabic, and adds one 1440 dark scan per page; each run also checks that the page does not scroll sideways. Journey 70 scans, in light, the workspaces home, the tasks inbox, the board, approvals, trash, trash with a selection and the typed confirm open, shared at two widths and shared with a failed source; in dark, the tasks board, trash (also with the typed confirm open), shared and workspaces; and in Arabic, trash and shared. Dark and Arabic axe scans therefore run at 1440 only, narrower than the full light/dark/RTL by 1440/1180/390 matrix of spec section 9; the screenshots below cover the whole matrix by eye only. **Open menus and open selects are not axe-scanned in a real browser.** Journey 59 and journey 70 scan menus and selects closed (the only SP2 overlay journey 70 scans open is the trash typed-confirm dialog; the command palette and the templates editor dialog are pre-existing open scans). The unit tests scan portalled menus through `document.body` in jsdom, which passes but does not prove the real-browser case. Real Chromium reports an `aria-hidden-focus` failure on an open Radix menu or select (`KebabMenu`, `LabeledSelect`) across the shell, because the rest of the page is hidden with `aria-hidden` while its links stay focusable; that is a property of the primitive and is listed in section 7.3 for the SP1 owner.

### Screenshots

44 PNGs in `docs/superpowers/plans/assets/2026-10-27-redesign-sp2/`, captured at 1440x900, 1180x900 and 390x844 on the built preview (`VITE_GATEWAY_URL` pointed at a dead port) with the journey 59 stateful mocks from `e2e/support/list-pages-mocks.ts`. Dark is `.dark` added to `<html>` after mount, as `forceDark` does in `e2e/support/axe.ts`; Arabic is the `dms_locale=ar` cookie. Each shot is the viewport only, so a long page is cut at the viewport height (the Workspaces 1180 shots cut the create tile). Fixture names (workspaces, tasks, documents, people) are data and stay Latin in the Arabic shots. Naming: `<page>-<width>-<light|dark|rtl>.png`, with `shared` for Shared with me.

Workspaces, owner, grid of four cards and the create tile (`workspaces-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [workspaces-1440-light.png](assets/2026-10-27-redesign-sp2/workspaces-1440-light.png) | [workspaces-1440-dark.png](assets/2026-10-27-redesign-sp2/workspaces-1440-dark.png) | [workspaces-1440-rtl.png](assets/2026-10-27-redesign-sp2/workspaces-1440-rtl.png) |
| 1180 | [workspaces-1180-light.png](assets/2026-10-27-redesign-sp2/workspaces-1180-light.png) | [workspaces-1180-dark.png](assets/2026-10-27-redesign-sp2/workspaces-1180-dark.png) | [workspaces-1180-rtl.png](assets/2026-10-27-redesign-sp2/workspaces-1180-rtl.png) |
| 390 | [workspaces-390-light.png](assets/2026-10-27-redesign-sp2/workspaces-390-light.png) | [workspaces-390-dark.png](assets/2026-10-27-redesign-sp2/workspaces-390-dark.png) | [workspaces-390-rtl.png](assets/2026-10-27-redesign-sp2/workspaces-390-rtl.png) |

Tasks, owner, list view with Show completed off (`tasks-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [tasks-1440-light.png](assets/2026-10-27-redesign-sp2/tasks-1440-light.png) | [tasks-1440-dark.png](assets/2026-10-27-redesign-sp2/tasks-1440-dark.png) | [tasks-1440-rtl.png](assets/2026-10-27-redesign-sp2/tasks-1440-rtl.png) |
| 1180 | [tasks-1180-light.png](assets/2026-10-27-redesign-sp2/tasks-1180-light.png) | [tasks-1180-dark.png](assets/2026-10-27-redesign-sp2/tasks-1180-dark.png) | [tasks-1180-rtl.png](assets/2026-10-27-redesign-sp2/tasks-1180-rtl.png) |
| 390 | [tasks-390-light.png](assets/2026-10-27-redesign-sp2/tasks-390-light.png) | [tasks-390-dark.png](assets/2026-10-27-redesign-sp2/tasks-390-dark.png) | [tasks-390-rtl.png](assets/2026-10-27-redesign-sp2/tasks-390-rtl.png) |

Trash, owner (administrator view: six documents and one folder cohort, the clean-up banner above) (`trash-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [trash-1440-light.png](assets/2026-10-27-redesign-sp2/trash-1440-light.png) | [trash-1440-dark.png](assets/2026-10-27-redesign-sp2/trash-1440-dark.png) | [trash-1440-rtl.png](assets/2026-10-27-redesign-sp2/trash-1440-rtl.png) |
| 1180 | [trash-1180-light.png](assets/2026-10-27-redesign-sp2/trash-1180-light.png) | [trash-1180-dark.png](assets/2026-10-27-redesign-sp2/trash-1180-dark.png) | [trash-1180-rtl.png](assets/2026-10-27-redesign-sp2/trash-1180-rtl.png) |
| 390 | [trash-390-light.png](assets/2026-10-27-redesign-sp2/trash-390-light.png) | [trash-390-dark.png](assets/2026-10-27-redesign-sp2/trash-390-dark.png) | [trash-390-rtl.png](assets/2026-10-27-redesign-sp2/trash-390-rtl.png) |

Shared with me, member (three documents from two sharers and one folder shared through a group; the People card from 1320 px, the "Shared by" select below) (`shared-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [shared-1440-light.png](assets/2026-10-27-redesign-sp2/shared-1440-light.png) | [shared-1440-dark.png](assets/2026-10-27-redesign-sp2/shared-1440-dark.png) | [shared-1440-rtl.png](assets/2026-10-27-redesign-sp2/shared-1440-rtl.png) |
| 1180 | [shared-1180-light.png](assets/2026-10-27-redesign-sp2/shared-1180-light.png) | [shared-1180-dark.png](assets/2026-10-27-redesign-sp2/shared-1180-dark.png) | [shared-1180-rtl.png](assets/2026-10-27-redesign-sp2/shared-1180-rtl.png) |
| 390 | [shared-390-light.png](assets/2026-10-27-redesign-sp2/shared-390-light.png) | [shared-390-dark.png](assets/2026-10-27-redesign-sp2/shared-390-dark.png) | [shared-390-rtl.png](assets/2026-10-27-redesign-sp2/shared-390-rtl.png) |

Eight extra states, all at 1440 in light and in English:

| Screenshot | What it shows |
|---|---|
| [workspaces-empty.png](assets/2026-10-27-redesign-sp2/workspaces-empty.png) | a tenant with no workspace: the empty state with Create your first workspace |
| [workspaces-list-menu-open.png](assets/2026-10-27-redesign-sp2/workspaces-list-menu-open.png) | the list view with the Contracts row's menu open (Open workspace, Share..., Rename, Settings, Delete workspace) |
| [tasks-board.png](assets/2026-10-27-redesign-sp2/tasks-board.png) | the three-lane board; the Done lane says completed tasks are hidden |
| [tasks-approvals.png](assets/2026-10-27-redesign-sp2/tasks-approvals.png) | the Approvals segment: two pending steps with Approve, Reject, Delegate and View flow; the stat cards and quick add are gone |
| [trash-selection.png](assets/2026-10-27-redesign-sp2/trash-selection.png) | two rows selected: the selection bar replaces the toolbar (Clear, Restore, Delete forever) |
| [trash-typed-confirm.png](assets/2026-10-27-redesign-sp2/trash-typed-confirm.png) | Delete forever on one row: the typed-confirm dialog with a partly typed title, the confirm button still disabled |
| [trash-member.png](assets/2026-10-27-redesign-sp2/trash-member.png) | the member's trash: no segments, no Empty trash, Restore and Remove from my trash only |
| [shared-no-match.png](assets/2026-10-27-redesign-sp2/shared-no-match.png) | a query with no match: the no-match state, "Showing 0 of 4 items", Clear filters |

**Running Playwright locally** is as in the SP1 hand-back section 2 and the step-1 hand-back section 2 (Chromium libraries through `LD_LIBRARY_PATH`, built preview on 4173, locale by the `dms_locale` cookie). Every build and run takes the prefix `VITE_GATEWAY_URL=http://127.0.0.1:1` (`VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test <files>`). Check that nothing listens on 4173 first: with `CI=` empty Playwright reuses any server already there and would serve a stale build. The extracted libraries live in a session scratchpad and may be gone; re-stage them with the `apt-get download` recipe in the step-1 hand-back. To make screenshots like these, import `e2e/support/list-pages-mocks.ts` (`mockApp`, `mockWorkspaces`, `mockTasks`, `mockApprovals`, `mockTrash`, `mockShared`) in a throwaway spec; the capture spec of this task was deleted before the commit.

### Visual check

All 44 PNGs were opened and read, and the layout was compared with the four canvas artboards (`Workspaces`, `Tasks`, `Trash`, `SharedWithMe`, rendered from `.dc.html` with their placeholders unbound, so layout and tokens only). Nothing is broken at the layout level: the header, segments, search, sort and view toggle, cards, grouped list, board, tables, selection bar, People card, dialogs, RTL mirroring and dark tokens hold at all three widths, and no page scrolls sideways at any width. What looks wrong or deserves a designer's decision:

1. **Chart-token hues change between light and dark, so a colour means a different thing per theme** (`workspaces-1440-light.png` against `workspaces-1440-dark.png`, `tasks-1440-light.png` against `tasks-1440-dark.png`, `trash-1440-dark.png`, `shared-1440-dark.png`). The workspace usage bar is orange in light and blue in dark; the "High" priority dot is orange-red in light and blue in dark; the "In progress" dot (group header and stat card) is amber in light and rose in dark, which is nearly the colour of the Overdue dot beside it; a PDF tile is orange in light and blue in dark, a Word tile blue in light and amber in dark. This follows the canvas's own token block (`--chart-1` is `#f54a00` in light and `#1447e6` in dark, `--chart-5` is `#fe9a00` and `#ff2056`), so it is as designed. Meaning never rests on colour alone (every dot has a word beside it), but a designer may want fixed semantic hues for status and priority.
2. **Tables that scroll sideways inside their card hide the row actions at 390** (`trash-390-light.png`, `trash-390-dark.png`, `trash-390-rtl.png`, `shared-390-light.png`, `shared-390-dark.png`, `shared-390-rtl.png`). The Trash table shows Name and a clipped "Deleted by" ("Alice", "Bob"); the Deleted date, Restore and the delete button are off to the side. The Shared table shows Name and a clipped "Shared by"; "Your access" and the date are off to the side. The page itself does not scroll (journey 59 checks it), but a phone user gets no cue that Restore exists. A stacked row layout or a visible action at 390 is a design decision.
3. **The fourth Tasks segment is cut at 390 in English** (`tasks-390-light.png`, `tasks-390-dark.png`): the segment row reads "Assigned to me, Created by me, All, Ap" and scrolls sideways; in Arabic all four fit (`tasks-390-rtl.png`).
4. **The first avatar of a two-person stack is half covered** (`tasks-1440-dark.png`, `tasks-1180-dark.png`, `tasks-1440-light.png`, `tasks-390-light.png`): in the "Review the NDA" row the 24 px `AvatarStack` overlaps "Y" under "AL", so the "Y" reads as a half letter. It is SP1's `AvatarStack` at the size the row asks for.
5. **Latin workspace names sit at the left of right-to-left cards in Arabic** (`workspaces-1440-rtl.png`, `workspaces-390-rtl.png`): workspace names and descriptions are data in `dir="auto"`, so "Board materials" starts at the left of the card while the folder icon and Arabic labels sit at the right and the badge and menu at the left (the mirrored end side). Task rows are not affected: their Latin titles sit at the right beside the checkbox (`tasks-1440-rtl.png`). This is the documented `dir="auto"` rule (the same cost as SP1 visual check 1), and a card holding an Arabic name aligns right.
6. **Placeholders are clipped or truncated at narrow widths** (`tasks-1180-rtl.png`, `shared-1180-light.png`, `shared-1180-dark.png`): the Arabic quick-add placeholder ends in "Enter", which touches and is clipped by the field's left edge at 1180; the Shared search placeholder reads "Filter by name or workspac" at 1180 because the "Shared by" select takes the width. Cosmetic.
7. **Two red trash buttons that do different things** (`trash-member.png` against `trash-1440-light.png`): the administrator's per-row button deletes forever; the member's identical red button only removes the row from their own list and erases nothing. Their accessible names differ ("Delete ... forever" and "Remove ... from my trash"), but a sighted user sees the same icon and colour.
8. **The typed confirm says the same thing twice** (`trash-typed-confirm.png`): "Type the document title to confirm." and then "To confirm, type `Archived vendor contracts` below." Ruled acceptable in PF-20 (the spec copy stays verbatim and the dialog's own hint is now translated); a designer may want one of them gone. The title in the first sentence also keeps straight quotes (a pre-existing English string).
9. **Artboard elements that are absent on purpose** (`trash-1440-light.png`, `shared-1440-light.png`): the Trash artboard's "Removed for good in" column and its 30-day subtitle (`trash.purgeCountdown`, BB-201); the Shared artboard's invitation banner and "You joined" notice (`workspaces.invitations`, BB-207), "New" badge (`shared.newBadge`, BB-205) and row menu (`shared.rowActions`, BB-206). Each returns with its backend row. The Trash artboard's Undo on a restore toast is absent by decision, not by capability: a restore toast is a plain report with an Open action, because undoing a restore would be a second delete.
10. **Search fields keep a heavy focus halo after typing** (`shared-no-match.png`): the field keeps its 2 px ring and wide halo while it holds focus and text. It is SP1's focus style (SP1 visual check 4 raised the same on `/search`), listed again here because the no-match state shows it large.
11. **Empty Workspaces carries two primary buttons** (`workspaces-empty.png`): the header's New workspace and the empty state's Create your first workspace do the same thing. The canvas shows the header button only in the populated state.

## 3. Release note

- **Task priority `normal` now reads "Medium" / «متوسطة»** in the badge, the filter, the create dialog and the detail drawer. The wire value stays `normal`.
- **Trash: "Delete permanently" is now "Delete forever" and exists only in the administrator view.** A member's trash has Restore and "Remove from my trash", which erases nothing (an administrator can still recover the item). The three tabs (My trash, Folders, Deleted by other people) are gone: owners and administrators get one table with the segments "Deleted by anyone" and "Deleted by me", folder cohorts included. Empty trash is disabled while a list it counts is failing, and a mixed batch restores or purges documents before folders.
- **Workspaces: rename keeps the description** (the dialog sends the name and the current description). A workspace cannot be deleted while it holds documents or any folder besides its root; the toast says which.
- **Shared with me is one table** of documents and folders with a person filter; a folder shows "—" for its sharer and access because the backend does not return them (BB-204).
- **Tasks: the All segment is on** (the task service scopes `filter=all` to what the caller may see since DEF-03). The stat cards are approximate past 100 open tasks (BB-208).
- **People the user directory cannot name read "Someone"**: the directory returns active users only, capped at 200.

## 4. Deviations from the plan and spec, as implemented

Items 1 to 8 are the plan's numbered spec deviations (`.superpowers/sdd/2026-10-27-redesign-sp2-list-pages/deviations.md`), each checked against the code at `769cdeac`. Items 9 and on were ruled during the build and had not been added to that file.

1. **Catalogue path.** Holds. The strings are in `public/locales/{en,ar}/common.json`; `src/locales/*.json` is untouched; the retired `folders:shared_with_me.*` group is gone from both `public/locales/*/folders.json`.
2. **Route test files** live at `src/routes/__tests__/-<page>.page.test.tsx`. Holds, with the shared page's file named `-shared.page.test.tsx` (not `-shared-with-me`): `-workspaces.page.test.tsx`, `-tasks.page.test.tsx`, `-trash.page.test.tsx`, `-shared.page.test.tsx`.
3. **Order.** Holds: 19 tasks (0 to 18). Dialog props came first (Task 3), Workspaces split into A and B (Tasks 4, 5), Tasks into hooks, parts, relabel plus `ApprovalsPanel`, page and board (Tasks 6 to 10), Trash into hooks, table plus member view, and the admin view (Tasks 11 to 13), Shared into model and page (Tasks 14, 15). The 70-a11y scans rode in the page tasks. `MyTrashSection` was deleted in Task 13.
4. **Signatures the spec leaves open.** All hold as written: `TaskList` takes `footer?: ReactNode`; `TrashTable` and `TrashRowActions` take `handlers: TrashRowHandlers` and `TrashTable` takes `locationOf`; `useTrashActions(locationOf?)`; `useTrashLocations` accepts `{ workspace_id: string; folder_id?: string }[]`; `usePeople` returns `has(id)`; `SharedItem` has `sizeBytes?: number`. Added on top during the build: `TaskRowMenu` takes the row's `actions` instead of calling `useTaskActions` again (PF-10), `TrashTable` takes an optional `busy`, and `TrashLocation` takes `workspaceId` with `bare` so the meta line's workspace part is the link (PF-15).
5. **`TypedConfirmDialog.inputDir?: 'ltr' | 'auto'`** (default `auto`). Holds, and it also sets `dir` on the `<code>` that shows the expected value. The dialog compares typed and expected values after NFC normalisation (Task 13).
6. **Keys the spec tables omit.** Hold, in en and ar (Arabic unreviewed): `workspaces.col_workspace|col_access|col_documents|col_members|col_created`, `tasks.open_details`, `tasks.cancel_task`; `tasks.filter_pending|completed|all` read "Pending", "Completed", "All".
7. **Cancelled tasks:** the row checkbox is natively `disabled` (`src/components/tasks/TaskParts.tsx`). Holds. Every other row checkbox stays enabled and is `aria-disabled` while a call runs (it keeps keyboard focus; Task 10).
8. **One day-arithmetic helper:** `taskDayDiff` from `src/lib/taskDue.ts`. Holds: the row text (`taskDue`) and the Due today and Overdue counts (`useTaskCounts.ts`) both call it.

Ruled during the build:

9. **Counts print `{{count, number}}`** (PF-2). The spec tables write `{{count}}` in seven places; SP1's convention won. Strings that print "N+" take a pre-formatted `{{figure}}` (`isolateCount`) and still pass `count` for plural selection (final fix wave).
10. **Seven workflow statuses are mapped, not five** (PF-8). The workflow API never returns `approved`; it returns `completed`, `skipped` and `in_progress` as well. New keys `tasks.status_completed`, `tasks.status_skipped`; `tasks.status_in_progress` reads "In progress"; an unknown status renders a neutral badge with a humanised label, never a key.
11. **Trash row name is plain text and the location is the link** (PF-15), as spec 7.5 and 7.6 say; the plan had moved the link to the name.
12. **Trash cleanup copy was reworded** (PF-19): the description no longer points at the retired Folders tab, and `trash.cleaned_up`, `trash.cleanup_more`, `trash.empty_failed` replace English literals. Task 17 turned `trash.cleanup_desc` into a plural group (it printed "1 folders" and one Arabic form for every count).
13. **`TypedConfirmDialog`'s hint sentence goes through `t()`** (`actions.typed_confirm_hint`, PF-20).
14. **Shared with me writes no Workspaces segment** (PF-4). A source that fails never reads as "Nothing shared yet": when a source failed and no row loaded the page shows the error state (`shared.error`, Retry) with no true-empty claim; when rows loaded from the other source a partial-failure banner with Retry sits above them, shown when every requested document failed with an outage (no response, or 5xx); a partial 5xx where some documents load keeps them without a banner; rows already loaded are kept on a background failure (Task 14 and 15 rulings).
15. **Rename sends the name and the current description** (Task 5). The spec said name only; a name-only PATCH erased the description because the service stores proto3's empty string. BB-211 and BB-212 were added.
16. **The task document chip uses a 12 px `FileText`, not `FileTypeTile`** (Task 9): the smallest tile is 28 px, taller than the 24 px chip, and task documents carry no MIME type, so the tile would always read "other".
17. **Board layout:** three lanes from 1100 px, one lane below (Task 10); a card carries its checkbox and document chip as the canvas shows, and `TaskParts.tsx` holds the pieces rows and cards share.
18. **Trash purge outcomes:** an HTTP 409, or a 423 whose `data.type` is `LEGAL_HOLD`, `RECORD_DECLARED` or `WORM_LOCKED`, counts as skipped; any other failure counts as failed (PF-12 amended; a licence write-lock 423 stays a failure). A folder purge refused because documents still reference the tree also reads "skipped (legal hold or retention)", which is slightly the wrong reason in that rare case.
19. **Workspace delete guard follows the server's rule** (final fix wave): `folder_count > 1` blocks, because the workspace's root folder is always there. The spec's delete-guard bullet was updated to say so.
20. **Additive changes to SP1 parts** (for the SP1 owner; none changes an existing caller): `ConfirmDialog` and `TypedConfirmDialog` take an optional `onCloseAutoFocus`; `TypedConfirmDialog` also takes `inputDir`; `DataTable`'s scroll wrapper is `relative`; `AvatarStack` wraps its "+N" chip text in `<bdi>`; `formatDayMonth` is added to `lib/formatters.ts`.

## 5. Rulings from the ledger

From `.superpowers/sdd/2026-10-27-redesign-sp2-list-pages/progress.md`, every line that starts with `Ruling`, up to the Task 18 dispatch: 69 lines. 27 are the controller's restatements of the pre-flight findings PF-1 to PF-27 (the findings themselves are ledger lines 86 to 138); the other 42 (the "PF-12 amended" line is counted with Task 11) are the task and phase rulings below. In ledger order, grouped by task and phase, each with its cost if wrong where the ledger gave one. Task numbers follow the plan: T1 capability keys, T2 libraries, T3 dialog props, T4 Workspaces page, T5 Workspaces menu, rename, delete and share, T6 task hooks, T7 task parts, T8 priority label and `ApprovalsPanel`, T9 tasks page, T10 board, Approvals segment and journeys, T11 trash hooks, T12 trash table and member view, T13 trash admin view, T14 shared item model and hook, T15 shared page, T16 journey 59, T17 sweep, T18 this task.

### Pre-flight rulings (before Task 1 was dispatched; each names its owning task)
- PF-1 (T0): skip the worktree and `npm ci` step (done at `3f67d0f2`); the Step 2 baseline is the SP1-merge verification on the same commit (tsc 0, lint 0 errors, vitest 185 files and 2292 tests). Cost if wrong: none.
- PF-2 (every catalogue task): every SP2 string whose count is a number prints `{{count, number}}` in en and ar, spec text otherwise verbatim; other interpolated numbers are passed already formatted with `formatNumber`; counts are numbers (`Number()` on int64 strings). SP1's convention outranks the spec's raw `{{count}}`. Cost if wrong: a later sweep of about ten strings.
- PF-3 (T1): drop the backlog-document test (it cannot fail; SP1's capabilities test already ties each key to a BB id). Cost: none.
- PF-4 (T3, T9, T15, T17): a negative test stays only beside a positive that fails first. T9 adds `validateSearch({ tab: 'all' })` kept while the capability is on; T15 writes no Workspaces segment (BB-204 brings segment, key and data together); T17's plural checker and `trash-keys` test run on small failing fixtures. Cost: none.
- PF-5 (T3): `initialWorkspaceId` applies only when it is in the loaded workspace list (re-checked when the list resolves; a user pick wins); an unknown id leaves Upload disabled. Cost: none.
- PF-6 (T5, T13 and any "open" axe case): pass `document.body` (RTL `baseElement`) to `expectNoAxeViolations` for portalled menus and dialogs; keep `inMode` for the page part. Cost: none.
- PF-7 (T5): the page test mocks `WorkspaceSettingsDialog` and asserts `focusSection="members"` for Share... and none for Settings (T3 owns the dialog behaviour). Cost: none.
- PF-8 (T8): map all seven workflow statuses (section 4, item 10). Cost: three extra strings.
- PF-9 (T8): retarget `TaskDetailDrawer.test.tsx:89` from `'high'` to `'High'`. Cost: none.
- PF-10 (T9): the brief names `tasks.tab_all`, `create_first`, `empty_title`, `empty_text`, `delete_desc`; the page names the hook result (`const st = useTaskStats(scope)`); `TaskRow` calls `useTaskActions` once and passes `actions` to `TaskRowMenu`. Cost: none.
- PF-11 (T9/T10, T12/T13): no mandated duplication: one `groupTasks`, one `pruneSelection` in `components/trash`, and the repeat-cursor guard exported from `hooks/useTrash.ts` (`nextTokenUnlessRepeated`). Cost: none.
- PF-12 (T11): the purge worker classifies inside its own `try/catch` (axios 409 is skipped, anything else rethrows and `runBatched` counts it failed). Cost: none. (Amended in T11, below.)
- PF-13 (T11): `{{plus}}` right after the count in every `trash.empty_folders_note_*` form, `plus: truncated ? '+' : ''`; the test asserts "3+ empty folders". Cost: none.
- PF-14 (T11): migrate the fourth `trashRows` case ("keeps other people's deletions") as an "anyone" view case. Cost: none.
- PF-15 (T12): follow spec 7.5 and 7.6: the name is plain text under `dir="auto"` and the meta line's workspace part is the `Link`; tab order checkbox, location link, Restore, delete, kebab. The plan contradicted the binding spec without declaring a deviation. Cost: one link moves.
- PF-16 (T12): `DataTable` is unchanged; the page wraps it in a ref'd div and focuses `thead [role="checkbox"]` on Clear; rows are mapped once for `useTrashLocations`; folder rows fall back to the folder's `workspace_name`. Cost: none.
- PF-17 (T13, T16): journey 72 registers the admin trash folders route after the documents route (Playwright tries the last-registered route first), adds a real folder item and mocks `**/api/v1/trash**`; same order in the new 70 scans and in `list-pages-mocks.ts`. Cost: none.
- PF-18 (T13): for admins the primary list is `['admin-trash']`; a `['my-trash']` failure leaves "Deleted by anyone" rendering and shows the error state with Retry only on "Deleted by me"; Load more and the "50+" summary follow the active segment's own source. Cost: none.
- PF-19 (T13): reword `trash.cleanup_desc` and add `trash.cleaned_up` and `trash.cleanup_more`, both through `notify` (the copy pointed at a retired tab and the toasts were English literals). Cost: three strings.
- PF-20 (T13): the `TypedConfirmDialog` hint sentence moves to `t()` plus `Trans` (`actions.typed_confirm_hint`), the `<code>` is `dir="ltr"`; the spec copy stays verbatim and the double instruction is accepted. Cost: one string.
- PF-21 (T13): reword the two `queryInvalidation.test.ts` comments that name `MyTrashSection` when deleting the component. Cost: none.
- PF-22 (T15): pass `data-testid="shared-with-me-list"` to `DataTable` (it accepts one); no wrapper div. Cost: none.
- PF-23 (T15, T17): T15 checks `grep -rn "shared_with_me\." src` and that `shared-with-me.tsx` no longer uses the `folders` namespace, removes `shared_with_me` from both `folders.json`, and keeps `sidebar.shared_with_me`; T17 drops its duplicate removal. Cost: none.
- PF-24 (T13, T15): journey 70 variant titles follow its convention (`'trash (admin)'`, `'dark: trash (admin)'`, `'rtl: trash (admin)'`, and the same for shared). Cost: none.
- PF-25 (T16): if the bare JSON import fails in Playwright, read the catalogue with `readFileSync(new URL(...))`. Cost: one run. (The bare import did fail; journey 59 reads the file.)
- PF-26 (T4, T12, T13, T15, T16): add the spec section 9 verification instead of declaring a deviation: journey 59 calls journey 70's `scan()` at the end of each page block in every variant, adds a 1180 variant and a dark pass at 1440; T4, T12/T13 and T15 each add a unit axe case for the true-empty and no-match states. Cost: test time. (See section 2 for what ended up covered.)
- PF-27 (global): the "As shipped by SP1" block in `global-constraints.md` (items 1 to 13) is part of the constraints every brief carries. Cost: none.

### Task 1
- Fix the three capability comments that state the opposite of their backlog rows now (memberPurge's wrong authority model could have misled T12 and T13). Cost: one small round.

### Task 2
- `usePeople.ready` is true once the lookup has settled (loaded or failed) or there is nothing to look up; names fall back to "Someone" on a failed directory. `WorkspaceAccessBadge` takes `font-medium` on both variants (the spec says "now 500 weight"). Cost: one class if only Shared was meant.

### Task 3
- Accept focusing the dialog element when `focusSection` is set (it keeps focus from staying behind the overlay while the workspace loads or errors); `initialWorkspaceId` is derived state, not an effect. Cost: none.

### Task 4
- Accept the new `components/shared/BdiSentence.tsx` (translate with a marker, split, wrap the number in `<bdi>`) so spec strings stay verbatim with no `<0>` markup in the catalogues; the review checks it renders text only. Cost: one small helper.
- `workspaces.member_count` prints `{{count, number}}`. Cost: none.
- The fix round folds in the two Important one-class fixes and the minors: title link before the kebab in the DOM (spec 5.5 order), no `title` on stretched links, a `BdiSentence` option-collision note. Cost: none.
- Keep the spec's two-sentence `workspaces.description` lead (the spec text binds over the "one-sentence lead" wording). Cost: none.

### Task 5
- Accept the new `lib/afterMenuClose.ts` (open the dialog once the menu trigger has regained focus, with a 600 ms fallback); it fixes the SP1 hand-back's "confirm from a menu item sends focus to body" in a real browser and is reusable by other kebabs. Cost: a timing helper.
- Rename sends `{ name, description: current }` (frontend only), and rows BB-211 (optional description) and BB-212 (name length in runes, not bytes) are added; SP2 makes no backend change. Cost: a concurrent description edit within `staleTime` can be reverted until BB-211.
- Fold the minors: focus `#workspaces-search` after a delete, `dir="auto"` on the rename and create inputs, a ref guard against a late rename closing another dialog, reword the `workspaceMenu` comment. Cost: none.

### Task 6
- `useTaskStats` skips null and zero-time due dates and done or cancelled items; `isPending` is held until the `invalidateTasks` refetch resolves; the approvals count shares `ApprovalsSection`'s `['workflow-tasks', 'pending']` key and query function. Cost: none.

### Task 7
- `TaskStats` drops the capped hint and forces `value` to undefined when `isError` (a failed `KpiCard` shows its hint in the alert tone; no stale counts beside the failure). Cost: none.
- Add backlog row BB-213 (task title length in runes, not bytes; about 100-character Arabic titles fail at the service). Cost: none.

### Task 9
- Accept `keepPreviousData` paging, Retry invalidating `['tasks']`, a skeleton until the done count is known (no empty-state flash), Open details through `afterMenuClose`, `TaskDue` `max-w-full`, and stepping back to the last page with rows. Cost: none.
- The step-back target is `max(0, min(lastPageOffset, offset - PAGE))`, so it always progresses (a render loop was reproduced and fixed). Cost: none.
- Fold the minors: `AvatarStack` size 24 in the 56 px track, Delete disabled while the row is busy, the Created-by-me caught-up title is `tasks.empty_created`, the due cell is `relative z-[1]` so its title tooltip is reachable. Cost: none.
- `TaskStats` keeps `min-[1100px]` (2x2 below 1100, four columns from 1100). Cost: none.
- Deviation, recorded for this hand-back: the task document chip uses a 12 px `FileText`, not `FileTypeTile` (section 4, item 16). Cost: none.

### Task 10
- Board: three lanes from 1100 px and one below (the brief fixed only 1180+ and 800 and below; 1100 matches the canvas and the `TaskStats` ruling). Cost: one breakpoint.
- Keep the card extras (checkbox and chip are in the canvas card; the meta line serves the "Someone" test and the section 6.6 description preview; an optional footer carries the pager into `task-kanban`) and `TaskParts.tsx` (PF-11). Cost: none.
- Card tab order is checkbox, title, kebab, chip, which is its visual reading order (the per-row order of spec 6.5 binds rows, not cards). Cost: none.

### Task 11
- Accept the three-line legacy `trash.tsx` edit (it passes `plus` so the old page survives the changed `empty_folders_note` until T13) and the new key `trash.empty_failed` (replacing an English literal). Member purge and empty-all are no-ops, clear ignores folders, restore filters non-restorable rows, folder rows are never `mine`. Cost: none.
- PF-12 amended: skipped means a 409, or a 423 with `data.type` in {`LEGAL_HOLD`, `RECORD_DECLARED`, `WORM_LOCKED`}; a licence write-gate 423 stays failed. The original premise (409 means hold) was wrong for documents. Cost: none.
- The bare separator stays a plain inline span; the browser mirrors U+203A itself, and `rtl:rotate-180` is inert. Cost: none.
- Accepted approximation: a folder purge refused for "live documents reference this tree" or "folder still referenced" also reads "skipped (legal hold or retention)". Cost: a slightly wrong reason in a rare case.
- Fold the minors: Clear filters returns to own documents, stable action functions, and an optional `{ suppressErrorToast }` on the seven trash write calls (default unchanged). Cost: none.

### Task 12
- Accept that "typing prunes the selection" is covered through the hook, a refetch and a scope change (the `SelectionBar` replaces the toolbar while rows are selected, spec 7.2). Cost: none.
- Accept the table cells as module-level components fed by context (`flexRender` remounts closures on refetch), `TrashTable`'s optional `busy`, `trash.delete_permanently` "Delete forever", and the keys `trash.row_more` and `errors.trash_load`. Cost: none.

### Task 13
- Accept an optional `onCloseAutoFocus` pass-through on `ConfirmDialog` and `TypedConfirmDialog` (an additive SP1 change) so a page can re-home focus after a confirm removes its opener. Cost: none.
- The typed-confirm `<code>` takes `dir={inputDir}`: `ltr` for `DELETE` and `EMPTY`, `auto` for possibly Arabic names (refines PF-20). Cost: none.
- Accept `AdminTrash` in `components/trash/AdminTrash.tsx`, a kebab-width spacer on rows without a kebab, a pointer-events-none halo box on the meta line with the link opting in, and Empty trash disabled while the lists load. Cost: none.

### Task 14
- A systemic failure must not read as "Nothing shared yet": the hook throws (so the page reports `docsFailed`) when at least one document was requested and every failure has no HTTP response or a status of 500 or more; 403 and 404 stay "dropped". Folded into T15. Cost: none.

### Task 15
- Outage rule: the banner shows when EVERY requested document failed AND every failure is an outage (no response or 5xx); a partial 5xx where some documents load keeps the loaded rows without a banner (a throwing query has no data). Cost: a partial outage is silent.
- Capped plus filtered: `shared.summary_capped` replaces the "Showing N of M" line, as the spec says. Cost: none.
- Failed and empty shows the error state (`shared.error` with Retry), no banner and no true-empty claim; the error state shows only when there are no rows (a background refetch failure keeps cached rows); people names are `isolate()`d; `suppressErrorToast` goes on `getMyGrants` and the shared-folders fetch (additive) because the page reports source failures. Cost: none.

### Task 16
- Accept the stateful mocks (six trash documents and a folder, `include_completed` fidelity), the `lang /^en/` check, and menus, selects and dialogs scanned closed. Cost: none.

### Tail order
- The order is T17, then the final whole-branch review and ONE fix wave, then T18 (as SP1). Cost: none.

### Final review and fix wave
- The final fix wave is Important 1 to 4 plus minors 5 to 16 per `final-fix-brief.md`, the reviewer's triage adopted. Cost: one wave.
- Accept hook-level optional `{ onError }` on `useUpdateWorkspace` and `useDeleteWorkspace` (a call-site `mutate` callback cannot replace the default without a double toast); `{{figure}}` interpolation for "N+" strings with `count` still selecting the plural; three spec lines aligned with what shipped. Cost: none.
- Park the 600 ms timer against the `>= 600` comparison in `useTrashFocus`: a failed-restore hand-off may linger until the next render or the 15 s cutoff, and its only effect would be a focus move if that row later vanished while focus was on the body. Cost: negligible.
- Empty trash is disabled on any `adminList.isError`, including a failed "Load more". Cost: an admin must retry before emptying.
- `workspaces.delete_blocked_folders` quotes the name (curly quotes in English, «» in Arabic) like its sibling `delete_blocked`. Cost: none.

## 6. Done in the final fix wave

Base `b9066633`; the re-review (`b9066633..769cdeac`) found all 16 items addressed and no new Critical or Important issue (it checked: one focus target, the first server reason in the description, `DataTable`'s `relative` safe for all six callers, the delete guard equal to the server rule, `updateWorkspace` callers sending both fields, the "+" isolate invisible in English, the NUL byte equivalent, nothing from the leave list touched). Details in `.superpowers/sdd/2026-10-27-redesign-sp2-list-pages/final-fix-report.md`.

**Important**
- `fb8425cf`, Restore dropped keyboard focus to `<body>`: the row buttons are `aria-disabled` (never `disabled`) with an in-flight guard; `useTrashFocus` hands focus to the next row's checkbox, else the previous one's, else select-all, else the filter field, else Empty trash while usable, else the heading, through one fallback chain shared with `onCloseAutoFocus`; a bulk action that empties the list lands on a stable target too.
- `fb8425cf`, batched trash failures hid the server's reason: the first failure's `readErrorMessage` becomes the summary toast's description (restore, purge, clear); a purge with both skipped and failed rows states both counts (`trash.purged_failed`).
- `fb8425cf`, Empty trash stated counts it did not know: it is disabled while the document or folder list is failing; the Empty-trash and clean-up dialogs keep the counts they opened with; the clean-up success awaits the scan refetch before closing.
- `47399f6b`, the Workspaces list view scrolled the whole page sideways below about 840 px: `DataTable`'s scroll wrapper is `relative` so its screen-reader-only header stays inside the scroller; journey 59's `test.fixme` now runs and passes, and `restScan` overflow-checks every page at all four widths.

**Minor**
- `fb8425cf`: mixed folder and document batches run documents first, then folders (items 5); the NUL byte in `hooks/useTrash.ts` is `'\u0000'` (item 9, the file is text again in diffs); purge dialogs' `loading` follows their own rows (item 13).
- `fd0e638a`: the delete guard follows the server's rule, `folder_count > 1` (item 6); `updateWorkspace` takes `{ name: string; description: string }` (item 7); rename and delete failures toast the server's reason or a catalogue fallback through `notify`, once (item 8); `BB-213` is added and the rename doc comment and spec line are brought up to date (items 15, 16).
- `c516873a`: `completed_at || due_at` (item 10); empty `dir="auto"` fields keep the placeholder on the page's side in `CreateWorkspaceDialog` and `TaskQuickAdd` (item 11).
- `769cdeac`: a count with a "+" stays whole in Arabic through `isolateCount`, and `AvatarStack`'s "+N" chip is in `<bdi>` (item 12).
- `47399f6b`: journey 59's member switch unroutes the owner's admin trash routes (`dropAdminTrash`, item 14).

**Ledger notes closed by earlier tasks** (they were queued for this wave and had already been done): the per-sort `Intl.Collator` (`lib/collator.ts`, Task 15).

**Left, by the review's own triage** (still true; they are in section 7.5): a DST regression test for `taskDayDiff`; `usePeople` closures; Task 3's dialog-focus nuances; the armed `focusAfterDelete` ref; Task 6 and 7's cosmetic minors; `useAppMutation`'s app-wide default toast; workspace menu gating against server policy; `?tab=` re-seeding; `signalStep` step 0; an orphaned restore under a trashed folder; the silent partial-5xx on Shared; dark axe scans at 1440 only; the task Delete confirm inside the row; the hard-coded cookie URL in journey 59.

## 7. Leftovers and contracts for SP3 to SP7

### 7.1 What SP3 can rely on (names checked against `web/src`)

| Name in the brief | What exists | Path | Contract |
|---|---|---|---|
| `WorkspaceSettingsDialog focusSection="members"` | the same: prop `focusSection?: 'members'` (the only value), forwarded to `WorkspaceSettingsSections` | `src/components/workspaces/WorkspaceSettingsDialog.tsx`, `src/routes/_authenticated/workspaces/$workspaceId/settings.tsx` | With it set, the dialog skips its first-tabbable auto-focus and parks focus on the dialog element; once the workspace has loaded the Members card is scrolled into view and focused (once per open). Focus returns to the opener on close. Without it nothing scrolls. Callers that omit it are unchanged. |
| `DashboardUploadDialog initialWorkspaceId` | the same: prop `initialWorkspaceId?: string` | `src/components/documents/DashboardUploadDialog.tsx` | Preselects the workspace picker while the dialog is open, only if the id is in the loaded workspace list; an unknown id leaves the placeholder and Upload stays disabled; the user's own pick always wins; closing clears it. |
| `usePeople` | the same: `usePeople(ids)` returns `{ nameOf, has, ready }` | `src/hooks/usePeople.ts` | Resolves user ids through the user directory (query key `['mention-search', '']`, shared with `AssigneePicker`). `nameOf(id)` is "You" for the signed-in user, the display name or email, else "Someone". `has(id)` says whether `nameOf` is a real answer (use it to show "—" instead of "Someone"). `ready` is true once the lookup settled or there was nothing to look up. The directory returns active users only, capped at 200. The returned functions are new on every render. |
| `workspaceAccess` | not an export name: it is the module `src/lib/workspaceAccess.ts`, exporting `workspaceSharedCount`, `isSharedWorkspace` and `workspaceShares`. The badge is `WorkspaceAccessBadge` | `src/lib/workspaceAccess.ts`, `src/components/workspaces/WorkspaceAccessBadge.tsx` | `workspaceSharedCount(ws)` and `isSharedWorkspace(ws)` read `shared_with_count`, falling back to `member_count - 1`; both coerce the int64 strings with `Number()`. `workspaceShares(list)` returns each workspace's rounded share of the documents across `list` (0 for an empty library). `WorkspaceAccessBadge` takes `sharedWithCount` and `memberCount`. |
| `PRIORITY_TONE` | the same, plus `priorityLabel` | `src/lib/taskPriority.ts` | `PRIORITY_TONE` maps `urgent` to `destructive`, `high` to `chart-1`, `normal` to `chart-5`, `low` to `muted` (a `DotTone`). `priorityLabel(p)` reads the catalogue; `normal` reads "Medium". A component that calls it (or `taskDue` in `src/lib/taskDue.ts`, which also reads `i18n.t` directly) must call `useTranslation()` itself to re-render on a language switch. |

### 7.2 SP2 additions the later SPs will meet

- **`src/lib/afterMenuClose.ts`**: `afterMenuClose(open)` runs `open` once the menu whose item was just selected has handed focus back to its trigger (600 ms fallback, exactly once). Call it from a menu item's `onSelect` to open a dialog; the dialog then records the kebab, not the vanishing item, as its opener, so focus returns to the kebab on close. With no menu around the focused element it runs `open` at once.
- **`isolateCount(formatted, more)` in `src/lib/bidi.ts`**: returns the formatted count as one LTR unit (`U+2066 ... U+2069`) with its "+" when `more` is true, otherwise the count unchanged. Pass it through a `{{figure}}` interpolation, and keep `count` in the options when the string is a plural.
- **`src/lib/collator.ts`**: `getCollator(locale?)` returns one cached `Intl.Collator` per locale (default: the UI locale with Latin digits). Use it for every name sort.
- **`src/components/shared/BdiSentence.tsx`**: `<BdiSentence i18nKey name value values? />` translates a `common` key with one interpolated value held in `<bdi>`, so the catalogue text stays plain (`{{pct}}`). `name` must be the variable the string uses and not an i18next option key (`count`, `context`, `ns`, `lng`, ...).
- **`{ suppressErrorToast }`** on `getDocument` (`src/api/documents.ts`), `getMyGrants` (`src/api/permissions.ts`), `getSharedWithMe` (`src/api/workspaces.ts`), `useSharedWithMe(opts)` (`src/hooks/useFolders.ts`) and the seven trash write calls (`src/api/trash.ts`): an optional second argument; client-side only, the request is unchanged; the axios interceptor then raises no toast, so a caller that reports the failure itself (a batch summary, a page-level error) does not toast twice. The default is unchanged, so existing callers are untouched. `useSharedWithMe`'s opts are not part of its query key (one caller today).
- **Hook-level `{ onError }`** on `useUpdateWorkspace` and `useDeleteWorkspace` (`src/hooks/useWorkspaces.ts`): replaces `useAppMutation`'s default English toast. A `mutate` call-site callback cannot replace the default (it would toast twice), so a caller that words its own failure passes `onError` to the hook.
- **`DataTable`'s scroll wrapper is `relative`** (`src/components/ui/DataTable.tsx`): its `meta.headerSrOnly` span is absolutely positioned and now stays inside the scroller. Any SP3 to SP7 table keeps this; do not remove the class.
- **`ConfirmDialog` and `TypedConfirmDialog`** (`src/components/ui/shadcn/`): both take an optional `onCloseAutoFocus(event)` (preventDefault and focus a stable target when the confirm removes the opener, as Workspaces delete and the trash confirms do). `TypedConfirmDialog` also takes `inputDir?: 'ltr' | 'auto'` (default `auto`; `ltr` for fixed words such as `DELETE` and `EMPTY`, applied to the expected-value `<code>` and the input), shows its hint sentence through the catalogue (`actions.typed_confirm_hint`), and compares typed and expected values after NFC normalisation.
- **`AvatarStack` wraps its "+N" overflow chip in `<bdi>`** (`src/components/ui/AvatarStack.tsx`), so an Arabic page does not render it as "N+".
- **`e2e/support/axe.ts`** exports `scan(page, context)` (axe WCAG 2.0/2.1 A and AA; any violation fails and the message lists every node) and `forceDark(page)` (adds `.dark` to `<html>` after mount; call it once the page has content). Journey 70 and journey 59 both import them.
- **`e2e/support/list-pages-mocks.ts`** exports `mockApp(page, role)` (catch-all abort first, then the shell calls; callable again to switch role), `mockWorkspaces`, `mockTasks`, `mockApprovals`, `mockTrash(page, role)`, `dropAdminTrash(page)`, `mockShared`, and the ids `WS`, `ME`, `ADA`, `OMAR`, `SHARED_DOC_A|B|C`. Register a broad glob before a narrower one it also matches (Playwright tries the last-registered route first). The mocks are stateful (a rename shows in the refetched list, a restored document leaves the trash).
- **The eight SP2 capability keys** (`src/lib/capabilities.ts`) and their backlog rows: `trash.purgeCountdown` BB-201, `trash.memberFolders` BB-202, `trash.memberPurge` BB-203, `shared.workspaces` BB-204, `shared.newBadge` BB-205, `shared.rowActions` BB-206, `workspaces.invitations` BB-207 (all off) and `tasks.allFilter` BB-210 (on). The PR that ships a backend row flips its key and wires the client in the same change. BB-208 (task summary), BB-209 (names and locations in list payloads), BB-211 to BB-213 carry no key.
- **Also new and reusable:** `useTrashFocus` and `useTaskFocusRestore` (the hand-off patterns for a row that leaves the list while it holds focus: `aria-disabled` plus an in-flight guard, never a native `disabled` on the focused control), `groupTasks`, `pruneSelection`, `formatDayMonth`, `taskDue` and `taskDayDiff`, `sortWorkspaces`.

### 7.3 Leftovers, by owner

**Backend and backlog**
- **BB-208, stats approximation:** the four Tasks stat cards take six cached requests and are approximate past 100 open tasks (the card says "Based on the first 100 open tasks"); `GET /tasks/summary` removes it.
- **BB-209, names:** the lists show "—", the workspace alone, or a directory lookup where the payload carries only ids (`deleted_by_name` on trash folders, trash locations, task `created_by_name` and assignee names).
- **No Undo after Restore:** a restore toast is a plain report with an "Open" action; undoing it would be a second delete.
- **BB-211, BB-212, BB-213:** rename sends the cached description, so a concurrent description edit within the list's `staleTime` can be reverted until BB-211; workspace names and task titles are length-checked in bytes, so a long Arabic name or title the field accepts can be refused with a 400 (BB-212, BB-213).
- **Menu gating is narrower than server policy:** the Workspaces menu follows spec 5.3, while the server also lets tenant administrators and workspace administrators rename and delete; an ownership-transfer creator who is a plain member is offered Rename and Delete and refused with a 403.
- **The user directory** returns active users only, capped at 200, so deactivated creators and large tenants read "Someone".
- **A partial 5xx on Shared with me is silent:** the banner shows only when every requested document failed with an outage; the page loads at most `SHARED_DOC_CAP` (50) documents.
- **The document route prefetches `getWorkspace` without suppression**, so a non-member viewer opening a shared document may see an "Access denied" toast (pre-existing).

**The SP1 owner (shell and shared parts)**
- **Open Radix menus and selects fail axe `aria-hidden-focus` in real Chromium** (`KebabMenu`, `LabeledSelect`, seen on Workspaces and Shared): the rest of the page is `aria-hidden` while its links stay focusable. Journeys 59 and 70 scan menus and selects closed, so nothing gates it.
- **Two toasts for one failure:** the axios interceptor toasts 400-with-detail, 401, 402, 403, 423, 429 and 5xx, and a hook with its own `onError` toasts as well, app-wide for every `useAppMutation` caller. SP2 fixed it only where it owns the call (`suppressErrorToast`, hook-level `onError`). `useAppMutation`'s default `onError` still calls sonner directly with English fallbacks, against the "toasts through `notify`" constraint.
- **`TaskDetailDrawer` has its own mutations**, so completing or deleting from the drawer still drops focus to `<body>`.
- **`SelectionBar`'s Restore and Delete forever stay natively `disabled` while busy** (the fix wave named the row buttons): a bulk action that ends with rows still selected can drop focus to `<body>`. The Remove-from-my-trash confirm's `loading` still follows the global `busy`.
- **A one-row failed restore** now carries the server's reason as the toast description; the batch summary otherwise reads "Restored 0 of 1; 1 failed." because `runBatched` keeps only the transport message.

**i18n**
- **The task dialogs keep about nine English literals:** `TaskCreateDialog` and `TaskDetailDrawer` still toast and error with English strings ("Task created", "Could not start task", and so on); only their `sonner` import changed (spec 2 puts their content out of SP2). `WorkspaceSettingsDialog`, `DashboardUploadDialog` and the settings sections also hold literal English (pre-existing; SP3 and SP6).
- **`tasks.empty_created_open` says "add one below"** while quick add sits above the list (the spec keeps the copy).
- **Approval wording in Arabic:** the existing «اعتماد» and «اعتمد» strings in `ar/common.json` (`clauses.approve`, `revoke`, `approved_toast`, `approve_error`, `revoked`, lines 665 to 693) and `ar/workflows.json` (lines 52, 59, 118, 128, 172) predate the rule «موافق عليه» (status), «موافقة» (action), «إرسال للموافقة»; no SP2 namespace uses them. SP5 and the workflows owners change them.
- **Arabic strings awaiting a native reader** (all written by the build, none reviewed): the deviation 6 strings (`workspaces.col_*`; `tasks.open_details` «فتح التفاصيل»; `tasks.cancel_task` «إلغاء المهمة»; `tasks.filter_pending|completed|all` «في الانتظار / مكتملة / الكل»); `tasks.status_completed` «مكتملة» and `tasks.status_skipped` «تم تخطيها»; the six `trash.cleanup_desc` forms, above all the 11 to 99 form's agreement («مجلدًا لا يحتوي» then «تنتقل ... استعادتها»); `trash.cleaned_up`, `trash.cleanup_more` «شغّله مرة أخرى», `trash.empty_failed`, `trash.row_more`, `actions.typed_confirm_hint`; the final-wave strings `trash.purged_failed` «تعذّر: ...», `workspaces.update_error`, `workspaces.delete_error` and `workspaces.delete_blocked_folders`; `shared.summary_capped` «مستندًا», which is right only while `SHARED_DOC_CAP` is 50 (it would be wrong at 100 and above); `trash.summary_more` «{{figure}} عنصر» (one form, as the spec has it; the figure is the page size with its "+"); `workspaces.shared_title_zero` «مُنح 0 شخص»; the choice of «مسح» over «إزالة» for the selection Clear; and `shared.col_by` «شاركه», seen as both the Shared by select label and the column header, which reads as a verb ("shared it").

**Coverage**
- **Dark and Arabic axe scans run at 1440 only** (spec section 9 asks for 1440, 1180 and 390); the screenshots in section 2 cover the matrix by eye.
- **No RTL or dark screenshot baseline is committed**; the 44 PNGs are review artefacts, not diff baselines (as in SP1).
- **Journey 59's cookie URL is hard-coded** to `http://localhost:4173` and ignores `E2E_BASE_URL`; the `dir="rtl"` assertion catches a mismatch.

### 7.4 Contracts and gotchas the next SPs hit

- **Gateway int64 counts arrive as JSON strings** (`document_count`, `member_count`, `shared_with_count`, `folder_count`, `total_size_bytes`): `Number()` them before a plural, a compare or a sum (`"0" + "2"` is `"02"`); `src/lib/workspaceAccess.ts` is the example. A plural string needs a numeric `count`.
- **A row that leaves the list while it holds focus** drops focus to `<body>` unless a hand-off exists: use `aria-disabled` plus an in-flight guard, never a native `disabled` on a focused control (HTML focus fixup), and hand focus to a stable target (`useTrashFocus`, `useTaskFocusRestore`).
- **A confirm opened from a menu item:** open it through `afterMenuClose`, and pass `onCloseAutoFocus` when the confirm removes the opener.
- **Playwright route order:** the last-registered route is tried first; a broad glob (`**/admin/trash**`) must be registered before a narrower one it also matches (`**/admin/trash/folders**`), or the narrow request is answered with the broad mock. The catch-all abort goes first.
- **A fixed noun after a count** (`shared.summary_capped`) is right only for the counts it gets; use a plural group wherever the count can vary.
- **The `?tab=` Tasks parameter only seeds the segment** (the dashboard's Awaiting approval card links to `?tab=approvals`); switching afterwards is local state, and `?tab=all` would be dropped if `tasks.allFilter` were ever turned off (it is on).
- **`useSharedWithMe`'s `opts` are not in its query key**, so two callers with different options would share one cache entry.
- **SP1's leftovers still apply to the SP3 to SP7 pages:** raw checkboxes, `Badge` lifecycle variants, `EmptyState` `variant="plain"` call sites, `PageHeader` callers, the `toLocaleString()` warnings (section 7.1 of the SP1 hand-back). SP2 added no new migration debt of that kind: its pages use `formatNumber`, `formatDate`, `formatDayMonth` and `isolate`.

### 7.5 Minors the reviews left, by area

Ruled "leave" by the final review (the NOT list of `final-fix-brief.md`): a fixed-timezone DST regression test for `taskDayDiff`; `usePeople` returns fresh closures each render (memoise if a consumer needs stable dependencies); Task 3's dialog-focus nuances (no test for the cached-workspace opener path, the Members focus does not yield to a user who already moved focus, `focusedRef` re-fires after an error-to-success remount); the `focusAfterDelete` ref stays armed if the refetch keeps the workspace; Task 6 and 7's cosmetic minors (due counts stale across midnight, no test pinning `isPending` held until refetch, `isRealDate` duplicates `taskDue`'s parser, the segment count vanishes on a scope switch until the stats total loads, the quick-add `inFlight` ref has no independent test, refocus in `finally` can steal focus from a control the user moved to, `TaskDue`'s title on every cell, a dead id on the quick-add label); `useAppMutation`'s app-wide default toast; the workspace menu gating against server policy; `?tab=` re-seeding; `ApprovalsPanel` calls `signalStep(instance_id, 0, ...)` with step 0 as the section it replaced did; an orphaned restore under a trashed folder; the silent partial 5xx on Shared; dark axe scans at 1440 only; the task Delete confirm inside the row; the hard-coded cookie URL in journey 59.

Other deferred or accepted minors from the task reviews:
- **Workspaces cards (T4):** the kebab sits 1 px lower and the badge 2 px higher than the first build (now concentric; the spec gives no px).
- **Tasks (T8, T9, T10):** no literal double-click test on Approve (disabled-in-flight covers it); clicking the raised due text does not open the task (same trade-off as the chip); "+12" overflow chips spill about 4 px into the kebab gap; the "focus was lost" check is "focus is on `<body>` now", so a Safari click or a background click during a call still gets a hand-off; `aria-disabled` `opacity-50` also dims the focus halo to about half (the same trade-off as `SegmentedControl`).
- **Trash (T12):** the Remove dialog closes even when every remove fails (a toast reports it).
- **Shared (T15):** `ErrorState` hides the toolbar and filters (their state is kept).
- **Sweep (T17):** `sp2-plurals.test.ts` adds the ar bundle without an `afterAll` removal; `trash-keys.test.ts`' `keyLiterals` counts any dotted string literal as a key read (a theoretical false negative); English straight quotes remain in `my_trash.clear_desc` and `trash.purge_doc_desc` (pre-existing).
- **Parked by the final re-review:** `useTrashFocus` uses a 600 ms timer against a `>= 600` comparison, so a failed-restore hand-off can linger until the next render or the 15 s cutoff; the only effect is a focus move if that row later vanished while focus was on `<body>`.

### 7.6 Process notes

- **Backlog:** `docs/superpowers/specs/redesign-backend-backlog.md` was edited in this task for BB-210 only (its last column now says `tasks.allFilter` is on since SP2, commit `236bcb56`, and the All segment ships). BB-211 and BB-212 were added in Task 5 and BB-213 in the final fix wave, each at the end of SP2's block with no renumbering; BB-201 to BB-209 stand as written.
- **Product code is frozen at `769cdeac`;** the commit that carries this document, the screenshots and the backlog row changes no file under `web/`.
- **The throwaway capture spec** (`web/e2e/zz-sp2-shots.spec.ts`) was deleted before the commit, and the capture helpers used to crop and compare images live only in a session scratchpad.
