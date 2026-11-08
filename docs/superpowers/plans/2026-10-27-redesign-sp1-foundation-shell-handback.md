# Redesign SP1 hand-back: foundation and shell

For the engineers doing SP2 to SP7. Spec: `docs/superpowers/specs/2026-10-27-redesign-sp1-foundation-shell-design.md`. Plan: `docs/superpowers/plans/2026-10-27-redesign-sp1-foundation-shell.md`. Branch `feat/redesign-sp1-foundation-shell` (worktree `.worktrees/redesign-sp1`), cut from `new-ui` at `eef4ef85`; 36 commits, code frozen at `698a346b`. All paths below are under `web/` unless they start with `docs/`.

**State:** all 23 plan tasks are done and each passed its own review. The final whole-branch review (`eef4ef85..77948da2`) found no Critical issue, three Important issues and twelve Minor ones; one fix wave closed all fifteen (`2e33c977`, `453ae467`, `698a346b`) and its re-review was clean. Section 2 is the Task 23 verification of that final tree. Section 6 lists what the fix wave did; section 7 is everything left for SP2 to SP7.

## 1. What SP1 shipped, and where

**Foundations (spec section 4, 5, 9)**
- Tokens: `src/styles/globals.css` and `tailwind.config.js` gain the selection, tab, table-head and canvas tokens (`--selected`, `--tab-active-bg`, `--table-head`, `--canvas`; utilities `bg-selected`, `bg-tab-active`, `bg-table-head`, `bg-canvas`) in both themes; light `--muted-foreground` is `#6b6b6b` (deviation 2).
- Direction: `src/components/layout/direction-root.tsx` (Radix `DirectionProvider` over `RouterProvider` and the toaster, mounted in `src/main.tsx`); `@radix-ui/react-direction` pinned to the single `1.1.2` copy every Radix package uses.
- Formatting: `src/lib/formatters.ts` (`intlLocale`, `formatNumber`, `formatPercent`; both accept `number | string`), `src/lib/bidi.ts` (`isolate`), `src/i18n/number-format.ts` (`registerNumberFormat`, the `{{count, number}}` convention), `src/i18n/index.ts` (`visibleLocales`, `Locale`), plus the ESLint `no-restricted-syntax` warning for argument-less `toLocaleString()` and `Intl.*(undefined)`.
- Capabilities: `src/lib/capabilities.ts` (`CAPABILITIES`, `Capability`, `can`, `Capable`; the map is empty, SP1 uses no backlog id).
- Lifecycle: `src/lib/lifecycle.ts` (`LIFECYCLE_STATES`, `normalizeLifecycleState`, `LIFECYCLE_TONE`, `lifecycleLabel`, `lifecycleColor`, legacy `lifecycleVariant`), `src/lib/tones.ts` (`DotTone`, `toneVar`).
- Test tooling: `src/test/axe.ts` (`expectNoAxeViolations`, `AXE_MODES`, `inMode`).

**Shared components, spec section 6 (one line each)**
- 6.1 `PageLayout` (and `PageLayoutContext`): `src/components/layout/page-layout.tsx`
- 6.2 `PageHeader` (89 callers keep their props): `src/components/shared/PageHeader.tsx`
- 6.3 `SegmentedControl`: `src/components/ui/SegmentedControl.tsx`
- 6.4 `Tabs` (segmented look): `src/components/ui/shadcn/tabs.tsx`
- 6.5 `ViewModeToggle` (two buttons): `src/components/ui/ViewModeToggle.tsx`
- 6.6 `SearchInput`: `src/components/ui/SearchInput.tsx`
- 6.7 `ResultSummary`: `src/components/ui/ResultSummary.tsx`
- 6.8 `DataTable` (frame, row override, roving focus, virtual rows, container breakpoints): `src/components/ui/DataTable.tsx`
- 6.9 `SelectionBar`: `src/components/ui/SelectionBar.tsx`; `BulkActionBar` restyled on it, still the workspace page's caller: `src/components/documents/BulkActionBar.tsx`
- 6.10 `Checkbox`: `src/components/ui/shadcn/checkbox.tsx`; 6.11 `Switch`: `src/components/ui/shadcn/switch.tsx`; 6.12 `Select`: `src/components/ui/shadcn/select.tsx`
- 6.13 `EmptyState`: `src/components/ui/EmptyState.tsx`
- 6.14 `Badge`: `src/components/ui/shadcn/badge.tsx`; `StatusBadge`: `src/components/ui/StatusBadge.tsx`; `LifecycleBadge`: `src/components/documents/LifecycleBadge.tsx`
- 6.15 `FileTypeTile`, `FileIcon`, `fileKindOf`: `src/components/ui/FileIcon.tsx`
- 6.16 `Avatar`: `src/components/ui/shadcn/avatar.tsx`; `AvatarStack`: `src/components/ui/AvatarStack.tsx`; `initialsOf`: `src/lib/initials.ts`
- 6.17 `CountPill`: `src/components/ui/CountPill.tsx`
- 6.18 `SubNav`: `src/components/ui/SubNav.tsx`
- 6.19 `CardGrid`, `CreateTile`, `stretchedTarget`: `src/components/ui/CardGrid.tsx`
- 6.20 `KebabMenu`: `src/components/ui/KebabMenu.tsx`; `dropdown-menu` and `context-menu` restyled with `destructive`: `src/components/ui/shadcn/{dropdown-menu,context-menu}.tsx`
- 6.21 `InspectorPane` (plus the additive `InspectorSection`): `src/components/ui/InspectorPane.tsx`; `PropertyList`: `src/components/ui/PropertyList.tsx`
- 6.22 `CharCountTextarea`: `src/components/ui/CharCountTextarea.tsx`
- 6.23 `KpiCard` (compact density, tone dot, static target, optional icon): `src/components/dashboard/KpiCard.tsx`
- 6.24 `ConfirmDialog`, `TypedConfirmDialog`, `Dialog` frames: `src/components/ui/shadcn/{confirm-dialog,typed-confirm-dialog,dialog,alert-dialog}.tsx`, the `ui/Dialog` shim `src/components/ui/Dialog.tsx`, the shared focus-return hook `src/components/ui/shadcn/use-return-focus.ts`
- 6.25 `notify`: `src/lib/notify.ts`; `AppToaster`: `src/components/ui/AppToaster.tsx` (rendered by `main.tsx`)
- 6.26 `Sheet` (`side` `start` | `end`, `width`, `padded`): `src/components/ui/shadcn/sheet.tsx`

**Shell (spec section 8)**
- Route shell: `src/components/layout/route-shell.ts` (`useRouteShell`, `resolveRouteShell`, `useRailCollapsed`, `useToggleRail`; `StaticDataRouteOption` keys `shell`, `rail`, `homeCrumb`, `flush`); `src/store/uiStore.ts` (`railOverrides` is persisted; `commandPaletteOpen` is excluded from persistence, deviation 18); `src/components/layout/app-layout.tsx`.
- Rail and drawer: `src/components/layout/app-sidebar.tsx` (`NAV_GROUPS`, `visibleNavGroups`, the 64px collapsed rail with tooltips, the 280px `MobileSidebar` Sheet); `src/components/layout/brand-mark.tsx` (`BrandMark`, glyph `Files`).
- Header: `src/components/layout/app-topbar.tsx` (one search trigger that opens the palette, tasks link with `my-tasks-count`, bell with `notifications-unread-dot`, named account menu with My settings and Sign out); `src/components/layout/breadcrumbs.tsx` (`homeCrumb`).
- Command palette: `src/components/ui/CommandPalette.tsx` (recent searches, saved searches, Go to built from `NAV_GROUPS`, People and Tags suggestions; Ctrl/Cmd+K).

**E2E (spec section 10)**: retargeted or extended `e2e/01-login`, `40-autocomplete`, `41-saved-searches`, `50-tasks`, `70-a11y` (palette open in light, dark and Arabic), `71-keyboard`, `72-rtl-geometry`, `i18n-rtl-shell`, `i18n-rtl-interactions`.

## 2. Verification

Run from `web/` on `698a346b` (after `node scripts/build-graphql-manifest.mjs && node scripts/build-load-test-index.mjs`).

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean (exit 0) |
| `npm run lint` (eslint, `lint:rtl`, `lint:utf8`, `lint:tenant`) | exit 0; eslint 0 errors, 393 warnings; the three script checks print their success line. The base `eef4ef85` has 330 warnings: the 63 added are 59 `no-restricted-syntax` (argument-less `toLocaleString()`, the new SP1 Intl rule, which is a warning) + 6 net `react-refresh/only-export-components` (7 added by exports the brief mandates: `FileIcon.tsx` 3, `app-sidebar.tsx` 2, `page-layout.tsx` 1, `CommandPalette.tsx` 1; `main.tsx` lost 1) - 2 `react-hooks/set-state-in-effect` |
| `npx vitest run` | 181 files, 2274 tests, all pass (Task 0 baseline 133 files, 1193 tests: +48 files, +1081 tests) |
| `VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build` | passes (built in 17s; only the pre-existing chunk-size warning) |
| Playwright, the 9 brief files, built preview | 67 passed, 1 failed on the first run: `i18n-rtl-shell` "ltr is the fallback when no cookie is set", a pre-existing flake (below). Per file: `01-login` 2, `40-autocomplete` 5, `41-saved-searches` 7, `50-tasks` 5, `70-a11y` 30, `71-keyboard` 6, `72-rtl-geometry` 6, `i18n-rtl-interactions` 3, `i18n-rtl-shell` 3 of 4 |
| Playwright, full suite `CI= npx playwright test` | 130 passed, 9 skipped, 0 failed (139 tests). `i18n-rtl-shell` 4 of 4 in this run. The 9 skips are `test.fixme` in `37-rag-citation` (3) and the platform-build skips in `42-federated-search` (6); none is touched by SP1. Baseline: the step-1 hand-back's full run was 116 passed, 14 skipped, 0 failed; the 5 fewer skips are `40-autocomplete`, a `test.describe.fixme` at the base that runs again since Task 20 (`90e8807a`) |
| New vs pre-existing failures | 0 new. The one failure seen (the `i18n-rtl-shell` fallback test) fails on the branch base too |
| Servers | each preview ran only for the length of its run (Playwright's `webServer`, plus one short manual `vite preview` for a probe, stopped); port 4173 is free afterwards; the `sedoc-web` unit on :3000 was not touched |

**The flaky spec, checked against the base.** `e2e/i18n-rtl-shell.spec.ts` "ltr is the fallback when no cookie is set" failed once in the targeted run (`Expected pattern /^en/, Received "ar"`), then passed in the full run. Run alone with `--repeat-each=15 --workers=1`: HEAD failed 2 of 15; a temporary worktree at `eef4ef85` (deps by `npm ci`, built with the same prefix) failed 3 of 15 with the identical message. Cause: the spec's shared `beforeEach` mocks `/auth/me` with `locale: 'ar'`, so once the mocked response lands the auth store switches the page to Arabic; the test's `dir` and `lang` assertions pass only when they run before that. The test is unchanged by SP1. The base worktree was removed afterwards (`git worktree remove`, `df -h /` 94 G used before and after, 16 G free); no preview server is left running.

### Screenshots

Captured at 1440x900, 1180x900 and 390x844 on the built preview with the `70-a11y` API mocks (dark by adding `.dark` to `<html>` after mount, Arabic by the `dms_locale=ar` cookie), directory `docs/superpowers/plans/assets/2026-10-27-redesign-sp1/`. The 390 px "rail" shots show the workspace page without a rail on purpose: the rail exists from 801 px up and a phone gets the drawer.

Dashboard with the command palette open (`shell-palette-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [shell-palette-1440-light.png](assets/2026-10-27-redesign-sp1/shell-palette-1440-light.png) | [shell-palette-1440-dark.png](assets/2026-10-27-redesign-sp1/shell-palette-1440-dark.png) | [shell-palette-1440-rtl.png](assets/2026-10-27-redesign-sp1/shell-palette-1440-rtl.png) |
| 1180 | [shell-palette-1180-light.png](assets/2026-10-27-redesign-sp1/shell-palette-1180-light.png) | [shell-palette-1180-dark.png](assets/2026-10-27-redesign-sp1/shell-palette-1180-dark.png) | [shell-palette-1180-rtl.png](assets/2026-10-27-redesign-sp1/shell-palette-1180-rtl.png) |
| 390 | [shell-palette-390-light.png](assets/2026-10-27-redesign-sp1/shell-palette-390-light.png) | [shell-palette-390-dark.png](assets/2026-10-27-redesign-sp1/shell-palette-390-dark.png) | [shell-palette-390-rtl.png](assets/2026-10-27-redesign-sp1/shell-palette-390-rtl.png) |

`/workspaces/<id>` with the collapsed rail (`shell-rail-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [shell-rail-1440-light.png](assets/2026-10-27-redesign-sp1/shell-rail-1440-light.png) | [shell-rail-1440-dark.png](assets/2026-10-27-redesign-sp1/shell-rail-1440-dark.png) | [shell-rail-1440-rtl.png](assets/2026-10-27-redesign-sp1/shell-rail-1440-rtl.png) |
| 1180 | [shell-rail-1180-light.png](assets/2026-10-27-redesign-sp1/shell-rail-1180-light.png) | [shell-rail-1180-dark.png](assets/2026-10-27-redesign-sp1/shell-rail-1180-dark.png) | [shell-rail-1180-rtl.png](assets/2026-10-27-redesign-sp1/shell-rail-1180-rtl.png) |
| 390 (no rail) | [shell-rail-390-light.png](assets/2026-10-27-redesign-sp1/shell-rail-390-light.png) | [shell-rail-390-dark.png](assets/2026-10-27-redesign-sp1/shell-rail-390-dark.png) | [shell-rail-390-rtl.png](assets/2026-10-27-redesign-sp1/shell-rail-390-rtl.png) |

Dashboard with the account menu open (`shell-account-<width>-<mode>.png`):

| | Light | Dark | RTL (Arabic) |
|---|---|---|---|
| 1440 | [shell-account-1440-light.png](assets/2026-10-27-redesign-sp1/shell-account-1440-light.png) | [shell-account-1440-dark.png](assets/2026-10-27-redesign-sp1/shell-account-1440-dark.png) | [shell-account-1440-rtl.png](assets/2026-10-27-redesign-sp1/shell-account-1440-rtl.png) |
| 1180 | [shell-account-1180-light.png](assets/2026-10-27-redesign-sp1/shell-account-1180-light.png) | [shell-account-1180-dark.png](assets/2026-10-27-redesign-sp1/shell-account-1180-dark.png) | [shell-account-1180-rtl.png](assets/2026-10-27-redesign-sp1/shell-account-1180-rtl.png) |
| 390 | [shell-account-390-light.png](assets/2026-10-27-redesign-sp1/shell-account-390-light.png) | [shell-account-390-dark.png](assets/2026-10-27-redesign-sp1/shell-account-390-dark.png) | [shell-account-390-rtl.png](assets/2026-10-27-redesign-sp1/shell-account-390-rtl.png) |

The section 13 sweep, ten routes at 1440 light (`sweep-<route>.png`; viewport height only, so long pages are cut at 900 px):

| Route | Screenshot | What it shows |
|---|---|---|
| `/` | [sweep-dashboard.png](assets/2026-10-27-redesign-sp1/sweep-dashboard.png) | populated dashboard; the ring legend reads "Approved" |
| `/workspaces` | [sweep-workspaces.png](assets/2026-10-27-redesign-sp1/sweep-workspaces.png) | one workspace card, rich `PageHeader`, `ViewModeToggle` |
| `/workspaces/<id>` | [sweep-workspace.png](assets/2026-10-27-redesign-sp1/sweep-workspace.png) | 64px rail, icon Home crumb, folder tree and file grid |
| `/search?q=agreement` | [sweep-search.png](assets/2026-10-27-redesign-sp1/sweep-search.png) | one result with the Approved status |
| `/tasks` | [sweep-tasks.png](assets/2026-10-27-redesign-sp1/sweep-tasks.png) | two open tasks |
| `/trash` | [sweep-trash.png](assets/2026-10-27-redesign-sp1/sweep-trash.png) | My trash, Folders and Deleted by other people tabs |
| `/shared-with-me` | [sweep-shared-with-me.png](assets/2026-10-27-redesign-sp1/sweep-shared-with-me.png) | one shared document, one shared folder |
| `/admin` | [sweep-admin.png](assets/2026-10-27-redesign-sp1/sweep-admin.png) | administration card grid |
| `/admin/users` | [sweep-admin-users.png](assets/2026-10-27-redesign-sp1/sweep-admin-users.png) | the admin `DataTable` with two users |
| `/settings` | [sweep-settings.png](assets/2026-10-27-redesign-sp1/sweep-settings.png) | profile card and the settings hub; "My settings" active in the rail |

**Running Playwright locally** is as in the step-1 hand-back section 2 (Chromium libraries through `LD_LIBRARY_PATH`, built preview on 4173, locale by the `dms_locale` cookie). Every build and run takes the prefix `VITE_GATEWAY_URL=http://127.0.0.1:1` (`VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test <files>`). The extracted libraries live in a session scratchpad and may be gone; re-stage them with the `apt-get download` recipe there.

### Visual check

All 37 PNGs were opened and read. The throwaway capture spec was deleted before the commit. Nothing is broken at the shell level: the palette, rail, account menu, dark tokens and RTL mirroring hold at all three widths. What looks wrong or worth a decision:

1. **Account menu under Arabic with a Latin display name** (`shell-account-1440-rtl.png`, `shell-account-390-rtl.png`): the name "Me" sits at the left of the menu (the `dir="auto"` rule puts a Latin name by its own first strong character) while the e-mail sits at the right (inline start). An Arabic name would align right, with the e-mail. This is the documented intent of the `dir="auto"` comment in `app-topbar.tsx`; the cost is a two-sided header for Latin names in an Arabic UI.
2. **File tile titles truncate at the wrong end under RTL** (`shell-rail-1440-rtl.png`, `shell-rail-1180-rtl.png`): "Master Services Agreement" reads "...r Services Agreement" (the Latin title's start is cut). In LTR the same tile cuts at about 160 px ("Master Services Agre...") with room to spare. Both are the existing `FileTile` in `src/components/folders/BrowserTiles.tsx`; SP3 rebuilds the grid.
3. **Bell badge sits on the glyph** (every 1440 and 1180 shot with the bell): the 18px count badge overlaps the corner of the bell icon, mirrored under RTL. The bell is still recognisable and journey 72 pins the badge geometry, so it is as specified; a designer may want a larger offset.
4. **`/search`**: the page input carries a heavy dark focus ring (it takes `autoFocus`, `search.tsx:495`), the Workspace, Size and Sort controls are native `<select>` elements (`search.tsx:370,417,586`), the dates are native date inputs and the facet checkboxes are raw, and the count reads "1 results in 5ms". All three are unmigrated call sites, not SP1 regressions.
5. **`/tasks`**: "Show completed" is a raw checkbox (`tasks.tsx:189`) that sits below the baseline of the Select and toggle beside it; the tabs are the old underline tabs. Unmigrated.
6. **`/admin/users`**: rows are about 60 px (the default `comfortable` density; the old table was about 44 px) because `UserTable` passes no density (section 7.1).
7. **EmptyState double frames** (probed separately, not among the 37 PNGs): the dashed default frame sits inside a card that already has a solid border on `admin/tenant/identity/ldap.tsx` (the `NoConfigYet` card), on `integrations/erp.tsx` (the no-customers `Card`) and in `WorkspaceUnavailable` (a dashed block inside the white workspace panel). All three read as a frame inside a frame. The fix is `variant="plain"` at the call sites (no caller passes it yet).
8. **Dialog widths** (probed): `NewFolderDialog` (a direct `DialogContent`) measures 440 px, down from 512 as the spec intends; `ShareDialog` (through the `ui/Dialog` shim) measures 480 px; neither clips. `FolderGrid`'s rename dialog is the other direct caller, but no route renders `FolderGrid` (tests only), so its width change is unreachable today.
9. **Palette list hover-scroll** (probed): hovering the option that is only 4 px visible at the list's bottom edge scrolls the list by one step (32 px), as cmdk scrolls a hovered option into view; hovering a fully visible option does not scroll. A small jump, harmless.
10. **DataTable row focus ring**: not visible in any screenshot. No current caller turns `rowFocus` on (`UserTable`, `AuditLogTable` and `api-keys` use the plain table), so the ring is pinned by unit tests only and SP3's workspace table is its first real view; look at it there.

## 3. Release note

- **Lifecycle `active` now reads "Approved" / «موافق عليه»** everywhere the one label map is used (badges, filter chips, ring legend, properties rows). Wire values and the `approved` query keyword are unchanged (`lib/searchParser.ts` already mapped `approved` to `active`). "Awaiting approval" stays the caption of approval-queue counts. An UNSPECIFIED or empty state now reads an em dash (it read "Unknown").
- **Five lifecycle ring colours changed** so the dashboard ring and every badge dot agree (hand-back M6, the draft and in-review slices 1.24:1 apart, is resolved): draft `--chart-4` to `--muted-foreground`; active `--chart-1` to `--chart-2`; retained `--chart-2` to `--chart-1`; archived `--muted-foreground` to `--chart-4`; disposed `--ring` to `--destructive`. Legal hold gains `--foreground` (a 12px Lock icon in the badge).

## 4. Deviations from the plan (all 20)

1. **Catalogue path**: every SP1 string is in the `common` namespace, `public/locales/{en,ar}/common.json` (loaded by `src/i18n/index.ts`, imported by `src/test/setup.ts`, checked by `src/i18n/__tests__/catalogue-parity.test.ts`); `src/locales/{en,ar}.json` are legacy and untouched.
2. **Light `--muted-foreground` `#6f6f6f` to `#6b6b6b`**: the spec's value measured 4.42:1 on `--selected` over the card and 4.25:1 on `--canvas`, failing the pairs section 4 requires; `#6b6b6b` gives 4.69, 4.51 and 4.89 on `--muted`. Same precedent as step 1.
3. **lucide 0.311 icon names** (no `SquareCheck`, `CircleCheck`, `CircleAlert`, `TriangleAlert`): `CheckSquare`, `CheckCircle2`, `AlertCircle`, `AlertTriangle` (same glyphs).
4. **`SearchInput` Esc inside a dialog**: Radix registers its Escape listener on `document` in the capture phase, so `stopPropagation` in the input cannot keep a dialog open; `SearchInput` adds a `window` capture-phase `keydown` listener that clears a non-empty value and stops propagation.
5. **Tooltip provider**: no app-level `TooltipProvider` exists; `Tooltip` in `ui/shadcn/tooltip.tsx` wraps its Root in `TooltipProvider delayDuration={300}` (shadcn v4 pattern), so the new components' tooltips work anywhere; exports unchanged.
6. **Default test ids** apply to NEW components only: restyled primitives (Badge 62 callers, Select 29, Tabs 19) keep today's behaviour (a caller's `data-testid` passes through, no new default). The three composite restyles (`SearchInput`, `EmptyState`, `DataTable`) do carry section 6.0 default ids (ruling PF-22).
7. **`ui/Dialog` shim widths**: `size` sm is `width={440}`, md (default) `480`; `lg`, `xl` and `full` keep `max-w-2xl`, `max-w-4xl` and `max-w-[90vw]` as a className override, because 440 to 560 would shrink nine callers (templates, saved-search subscribers, ProtectShare, DashboardUpload, RedactionTool, ManageAccess, BulkInvite, UploadReview, DocumentViewer `full`).
8. **Menu width**: `DropdownMenuContent` defaults to `min-w-52` (208 px minimum, not fixed) so the 9 existing menus with longer items do not clip; `KebabMenu` sets `w-52`. `DropdownMenuItem` and `ContextMenuItem` gain `destructive?: boolean`.
9. **Avatar naming**: section 6.16's "alone it carries the name" needs a switch, so `Avatar` gains `standalone?: boolean` (default false, which is `aria-hidden`).
10. **Toaster component**: the restyled Toaster is `AppToaster` in `src/components/ui/AppToaster.tsx`, rendered by `main.tsx` in place of `ThemedSonner`, so it is unit-testable.
11. **`hideBelowContainer`** (a dynamic px value) cannot be a Tailwind class and Tailwind 3.4 has no `@container` without a plugin: the table wrapper gets `container-type: inline-size` and a named container, and `DataTable` emits one `<style>` with `@container <name> (max-width: <n - 0.02>px)` rules (CSP `style-src` allows `'unsafe-inline'`, `pkg/middleware/secheaders.go:122`).
12. **Palette per-item actions** (Save, Remove) are sibling cmdk options in the same row, not buttons inside an option: an option's children are presentational, so nested buttons fail axe `nested-interactive`.
13. **`segment.with_count`** joins the existing `segment` object (breadcrumb labels such as `segment.home`); URL segments are kebab-case, so no collision.
14. **Keys beyond section 9.8**: `notify.*`, `charcount.*`, `a11y.account_menu_named`, `actions.view_mode`, `table.no_results`, `selection.move|tag|download|export|delete`.
15. **`lifecycleLabel('LIFECYCLE_STATE_UNSPECIFIED')`** is an em dash (was "Unknown"), as section 5 specifies (`UNSPECIFIED` to `null` to an em dash).
16. **`KpiCard` default without an icon** uses the Reports metrics of section 6.23 (`px-5 py-[18px] gap-2.5`); with an icon the default card is byte-for-byte today's.
17. **`Locale`** is exported from `src/i18n` as an alias of the existing `SupportedLocale`; `visibleLocales()` reads `VITE_INCOMPLETE_LOCALES` at call time (testable with `vi.stubEnv`).
18. **Palette state** lives in `uiStore` (`commandPaletteOpen`, excluded from persistence like `notificationsOpen`).
19. **Language control** already matched section 8.1's breakpoints (step 1: `hidden shell:block`, label `hidden wide:inline`); Task 21 only pinned it with tests.
20. **`NotifyOpts`** is a union (`undo` xor `action`), so section 6.25's "a toast carries `undo` or `action`, not both" is a type error rather than a convention; callers passing either shape compile unchanged.

## 5. Rulings from the ledger

From `.superpowers/sdd/2026-10-27-redesign-sp1-foundation-shell/progress.md`, every line containing `Ruling`: 99 lines. 23 of them are the pre-flight findings PF-1 to PF-23, each of which was logged twice (the finding at ledger lines 155 to 177, whose text ends in a `Ruling:` clause, and the controller's restatement at lines 182 to 204), so those 46 lines appear below as 23 bullets; the other 53 lines are 53 bullets. In ledger order, grouped by task, each with its cost if wrong (where the ledger gave none, the cost is stated from the ruling's own reasoning). Task numbers follow the plan: T1 tokens and direction, T2 formatting and capabilities, T3 lifecycle, T4 badges, T5 Checkbox/Switch/Select, T6 SegmentedControl/Tabs, T7 SearchInput/PageLayout/PageHeader, T8 EmptyState/CardGrid, T9 SubNav, T10 and T11 DataTable, T12 SelectionBar, T13 FileTypeTile/Avatar, T14 menus, T15 InspectorPane/CharCountTextarea, T16 KpiCard, T17 dialogs and Sheet, T18 notify/Toaster, T19 route shell and rail, T20 command palette, T21 tasks link/badges/account menu, T22 journeys.

### Task 0 and process
- Task 0 does not require `fix/live-defects` merged; SP1 consumes none of it and the user sees fix results before any merge. Cost if wrong: none for SP1.
- Every implementer runs the two generator scripts before `npx tsc --noEmit` (tsc fails on the missing `@/generated/*` otherwise). Cost if wrong: none.

### Pre-flight rulings (before Task 1 was dispatched; each names its owning task)
- PF-1 (T2): `can()` indexes a widened `Record<string, CapabilityEntry>` view of `CAPABILITIES`; the exported signatures are unchanged (tsc TS2339 on `never` otherwise). Cost if wrong: none.
- PF-2 (T4): Badge radius is `rounded-sm` (6px here; `rounded-md` is 8px), in code and test, per spec 6.14. Cost if wrong: one class.
- PF-3 (T8, T13): the `EmptyState` lg tile and `FileTypeTile` 52 use `rounded-[12px]` and the tests assert it (`rounded-xl` is 14px here). Cost if wrong: one class.
- PF-4 (T17 with T19): T19 passes `width={280}` and `padded={false}` to the MobileSidebar Sheet, otherwise the phone drawer becomes 400px. Cost if wrong: a 400px drawer on phones.
- PF-5 (T19 to T21): `useMatches` is added to the partial router mocks in the app-topbar and ux-breadcrumbs tests; the app-sidebar test gets `staticData` on a real test route. Cost if wrong: test-only.
- PF-6 (T20): People suggestion rows render `palette.doc_count` as Tags do (Step 4 expects "12 documents"). Cost if wrong: one key.
- PF-7 (T20): keep the save-search failure toast, as `notify.error(t('saved_search.save_error'))`, today's behaviour. Cost if wrong: a silent failed save.
- PF-8 (T4 to T18): every section 6 component's test file gets `it.each(AXE_MODES)` axe cases (light, dark, RTL) as spec sections 1 and 10 require. Cost if wrong: test time.
- PF-9 (T1): keep the dark axe run with a comment that jsdom cannot check contrast (the theme-contrast test and journey 70 cover it). Cost if wrong: a reader takes the jsdom dark run for contrast evidence.
- PF-10 (T10): T10 does not declare `hideBelowContainer`; T11 owns it. Cost if wrong: none.
- PF-11 (T10): DataTable rows are `relative` and the row checkbox `relative z-[1]` (the stretched link of 6.8). Cost if wrong: SP2's stretched row link would cover the checkbox.
- PF-12 (T10, T11): select-all selects all of `data`, not only the virtual window. Cost if wrong: select-all on 500 virtualised rows would select about 30.
- PF-13 (T20): journey 72's chip retarget moves into T20 and 72 runs there, not in T22. Cost if wrong: 72 red from T20 until T22.
- PF-14 (T13): keep the Avatar default (`aria-hidden`); the three lone-avatar callers that go silent are listed in section 7.3. Cost if wrong: three callers lose announced initials.
- PF-15 (T1): accept the self-providing Tooltip's 300ms over callers' 200ms and note it here. Cost if wrong: `ClassificationBadge` waits 300ms instead of 200ms and tooltips share no skip-delay across a group.
- PF-16 (T5): the LanguageSelector ghost trigger adds `shadow-none` (the Select's `shadow-xs` leaked onto it). Cost if wrong: a resting shadow on the header language control.
- PF-17 (T21 into T2): the LanguageSelector `visibleLocales` cases move to T2 and the wrapper check is dropped from T21 (T21's cases could not fail). Cost if wrong: none.
- PF-18 (T2): keep `vi.resetModules()` plus a dynamic import so the metrics spy sees the formatter-cache miss. Cost if wrong: a spy test that cannot fail.
- PF-19 (T2): the capability key-format test runs its pattern on fixtures (the map is empty in SP1). Cost if wrong: a loop that asserts nothing.
- PF-20 (T1): `tokens.test.ts` lines 35 and 61, which pin `#6f6f6f`, are updated to `#6b6b6b`. Cost if wrong: two red assertions.
- PF-21 (T22): Playwright commands carry the `VITE_GATEWAY_URL=http://127.0.0.1:1` prefix. Cost if wrong: a run that escapes to a live gateway on a dev machine.
- PF-22 (T7 to T15): Global Constraints govern: new components accept `className` and `data-testid`; deviation 6 covers the shadcn primitives only. Cost if wrong: none. (`search-input` already exists as a test id on the search page's own input, `routes/_authenticated/search.tsx:496`; no clash today.)
- PF-23 (T3): the test governs: an unknown state's label capitalises the first letter only ("Something new"). Cost if wrong: none.

### Task 1
- Keep `@radix-ui/react-direction` at the single `1.1.2` copy all Radix packages pin (`npm install` resolved 1.2.0 plus nested copies, which splits the direction context). Cost if wrong: a later bump must move Radix together.
- Subagent commit trailers name the model that actually wrote the commit (Sonnet or Opus): accurate attribution over uniformity. Cost if wrong: none.

### Task 2
- `formatNumber` and `formatPercent` accept `number | string` and coerce with `Number()`, because the gateway sends int64 counts as JSON strings; additive to the section 6 signature. Cost if wrong: none.
- Blank strings (`''`, `'   '`) format as an em dash, not 0, matching `formatFileSize`: a blank count is missing data. Cost if wrong: none.

### Task 3
- `lifecycleVariant` disagrees with `LIFECYCLE_TONE` for published, retained and legal_hold, so `LifecycleBadge` and `StatusBadge` derive tone from `normalizeLifecycleState` plus `LIFECYCLE_TONE`, never from `lifecycleVariant`. Cost if wrong: badge and ring colour drift.

### Task 7
- `PageLayoutContext` wraps only the header slot (a `PageHeader` inside children keeps `mb-6`): a defensible narrowing of 6.1, pinned by a test. Cost if wrong: an SP2 to SP7 page that puts a header in children gets 24px extra; widen the context then.
- Keep `PageLayoutContext` beside `PageLayout` despite the react-refresh warning (the rule is warn-only; `theme-provider` is the precedent). Cost if wrong: no HMR for that file.
- `PageLayout` slots render on a `hasContent` check (0 is content; null, undefined, false and `''` leave no row) rather than a literal `!= null`, to avoid an empty 40px toolbar row for `cond && <X/>`. Cost if wrong: none.

### Task 8
- `EmptyState` groups title and text in an inner wrapper so the text sits 4px under the title (6.13); the brief's flat DOM gave 16px; gaps of 12/14 are between tile, text group and action. Cost if wrong: one wrapper div.
- The `EmptyState` lg tile icon and the `CreateTile` glyph are 20px (the spec is silent; matches the md tile). Cost if wrong: none.
- The `EmptyState` action wrapper drops its legacy `mt-1` so every block gap is 12/14. Cost if wrong: 4px less above the button.
- `stretchedTarget`'s overlay radius is `after:rounded-[var(--card-radius,14px)]`; a card with another radius sets `[--card-radius:Npx]` (custom properties inherit, `inherit` on `::after` does not). Cost if wrong: one class string.
- `EmptyState` gains `className` and `data-testid` (6.0 asks every root for both). Cost if wrong: none.

### Task 9
- `SubNav` links mode: the `Link` gets `activeOptions {exact: true}`; `value` stays the source of `aria-current` and selected styling; items without `to` render as a non-interactive span (no `to="."` fallback), because TanStack Link 1.170.42 force-sets `aria-current="page"` on any active (fuzzy) route. Cost if wrong: a caller needing fuzzy parent matching passes its own `value`.
- `SubNav` accepted calls: `idleTone` defaults to `'foreground'`; re-clicking the selected item is silent (as `SegmentedControl`); the raw label goes in `title` and `aria-label` (no `isolate`); the heading is `w-full`; the description is not truncated. Cost if wrong: small class or prop changes.

### Task 10
- The `DataTable` sticky header divider is an inset bottom shadow on the sticky `th`, in `maxHeight` mode only (`border-collapse` loses the row border on scroll). Cost if wrong: a visual check, now done in section 2.
- `isLoading` shows skeletons even when rows are passed (callers pass React Query's `isLoading`, which has no data). Cost if wrong: a caller passing `isFetching` would blank its rows; callers must pass `isLoading`.
- Keep `aria-selected="false"` on unselected rows (valid, and consistent with Task 11's grid mode). Cost if wrong: some screen-reader "not selected" chatter in plain tables.
- The `getRowId`-missing-with-selection dev warning is folded into Task 11 (same file). Cost if wrong: none.

### Task 11
- No `scrollToIndex` handle on `DataTable`: SP3's plan scrolls the table's scroll container itself (`registerScroller`: `scrollTop = 36 + index*42 - clientHeight/2`) with `rowHeight` 42 and compact. Cost if wrong: none.
- Accept the roving tab-stop fallback (the first painted row gets `tabIndex` 0 when `activeId` matches no painted row), so the grid stays keyboard-enterable. Cost if wrong: none.
- A polish round now, because no later SP1 task touches `DataTable` and it is SP3's hot path: zero-height spacers not rendered, inset row focus ring under `rowFocus`, the fallback tab stop is the first row in view, `\n\r\f` escaped in the container CSS, JSDoc for the `maxHeight="100%"` frame and scroll-then-focus. Cost if wrong: one extra round.

### Task 12
- "Clear then focus select-all" is page behaviour (spec), not `SelectionBar`'s; SP2 and SP3 pages wire it. Cost if wrong: the workspace page's Clear does not move focus until SP3.
- The `SelectionBar` count label gets `tabular-nums` (a Global Constraint outranks the brief's class list); done in the final fix wave. Cost if wrong: none.

### Task 13
- A standalone `Avatar`'s `aria-label` is the bare name (no `isolate`: a lone name has no surrounding text to isolate from; consistent with `SegmentedControl` and `SubNav`). Cost if wrong: none.
- `Avatar` 40/lg keeps a 14px font (spec silent); `Avatar` drops the old `shadow-xs` (the brief's class list); the `FileIcon` react-refresh warnings are accepted (binding exports, warn-only). Cost if wrong: none.

### Task 14
- Accept the one-class edit in `app-topbar.tsx` (`text-foreground` on the account-menu name), which keeps an existing caller visually unchanged under the muted `DropdownMenuLabel`. Cost if wrong: none.
- Accept disabled-with-description items at full row opacity (icon and label dimmed) so the reason stays AA; accept the checkbox, radio, sub-trigger and sub-content restyle for consistency. Cost if wrong: none.

### Task 15
- `InspectorPane` does NOT auto-wrap children or tab content into sections (SP4's OverviewTab and SP5's ClauseDetail build their own padded sections, which would double the padding; SP3 passes `<FileDetailsTab/>` as one element). Instead an exported `InspectorSection({children, className?, data-testid?})` gives section 6.21's "padding 16 (or padding), gap 8, border-b" with the padding from pane context: an additive section 6 contract change for SP3, SP4 and SP5. Cost if wrong: one export unused.
- `CharCountTextarea`'s `aria-describedby` points at the `aria-hidden` counter ("3 / 500"), not the live line (empty most of the time). Cost if wrong: none.

### Task 16
- A failed compact `KpiCard` (`isError`) draws the dot in the muted tone regardless of `tone`, because a positive colour on a failed number misleads. Cost if wrong: one condition.
- `tracking-tight` on the no-icon default numeral only (spec 6.23; the with-icon card is unchanged per deviation 16). Cost if wrong: none.

### Task 17
- Accept `AlertDialogContent` opener-tracking focus return (a controlled `ConfirmDialog` has no Radix Trigger; 34 callers). Cost if wrong: a little code in a primitive.
- Keep `slide-in-from-top-1/2` and `slide-out-to-top-1/2` on dialogs (tailwindcss-animate replaces the whole transform, so the motion is fade and zoom only); the brief's "no slide-*" is read as "no horizontal slide". Cost if wrong: none.
- One shared return-focus hook (record the opener on open unless it is `body`; on close refocus it if still connected and the caller did not `preventDefault`) used by `AlertDialogContent`, `SheetContent` and `DialogContent`; `TypedConfirmDialog` focuses its input from `onOpenAutoFocus` instead of `autoFocus` (sections 6.24 and 6.26: "focus returns to the opener"). Cost if wrong: one hook.
- `DialogFooter` is `mt-1` inside `DialogContent`'s `grid gap-4` (20px in all, equal to the alert dialog's `mt-5`). Cost if wrong: none.
- Accept the `relatedTarget` fallback, which reads the opener from the first outside focus when Radix skips `onOpenAutoFocus` because a child has `autoFocus` (TaskCreateDialog, NewFolderDialog, RenameDocumentDialog and others). Cost if wrong: one prop; drop it if it misbehaves.

### Task 18
- Accept `unstyled: true` with extra icon, content and title classNames (sonner's own CSS out-ranks single Tailwind classes) and `--width: 440px`; the review checked every existing `toast.*` usage (loading, promise, custom). Cost if wrong: possible restyle of a loading toast.
- Accept `useDirection` from `@/hooks/useDirection` (`DirectionRoot`'s own source) and an async `runUndo`. Cost if wrong: none.
- The toaster region's `aria-label` is translated through sonner's `containerAriaLabel`, a new `notify.region` "Notifications" / «الإشعارات» (Arabic is the client language). Cost if wrong: one string.
- Tab order Dismiss then Undo is accepted as a sonner 2.0.7 limitation (the DOM order is hard-coded, no placement option). Cost if wrong: a WCAG 2.4.3 mismatch in a transient toast.

### Task 19
- Accept the `NAV_GROUPS` and `visibleNavGroups` react-refresh warnings (brief-mandated exports). Cost if wrong: no HMR for `app-sidebar`.

### Task 20
- cmdk values are positions and ids, not `recent:<q>` text, because cmdk 0.2.1 lower-cases values and builds a `[data-value="..."]` selector (case collisions; a `"` in a recent search throws `SyntaxError`). Cost if wrong: the brief's literal is changed, uniqueness kept.
- Accept `<bdi>` for user values, a no-matches state that also requires `!isError`, Ctrl+K via `e.code === 'KeyK'` on non-Latin layouts, footer hints hidden below `shell`, and no saved-search alert bell (the bell was an indicator only; alerts stay on `/saved-searches`). Cost if wrong: none.
- Input `dir` is unset while empty and `auto` once typed (ratified: an Arabic placeholder keeps its side); no `/search`-without-term entry below `wide` (spec 8.1 sanctions it); the raw `{{count}}` in palette plurals goes to the final wave (done, section 6); a file split is optional. Cost if wrong: an unformatted count until the final wave (fixed there).
- A polish round now: alertdialog and menu in the `/` guard, a muted trigger icon, `!altKey` and `!repeat` on the chord, a 150ms debounce with `keepPreviousData` and an `AbortSignal` through `suggest`, Esc through cmdk's `onKeyDown` (the e2e retries removed), the Recent group after saved searches settle, Ctrl+K-over-dialog and unmount tests. Cost if wrong: one round.

### Tail (after Task 21)
- Order the tail as T22, the final whole-branch review with its single fix wave, then T23 (verification, screenshots, this hand-back), so the screenshots and this document describe the final branch. Cost if wrong: none (T23 is docs and verification only).

### Task 22
- The badge test routes `**/api/v1/tasks/mine**` (the badge's real endpoint) instead of the brief's `**/api/v1/tasks*`. Cost if wrong: none.

### Final review and fix wave
- The final fix wave is Important 1 to 3 plus Minors 4 to 15 per `final-fix-brief.md` (plural count through an i18next formatter to `formatNumber`; `tabular-nums` on `SelectionBar` and `CountPill`; Select `min-h-8`; macro-enabled mimes; Badge duration; TabsContent halo; `axe.ts` comments; pin `react-direction` 1.1.2; BulkActionBar gutter; SubNav span hover; stale comments; CardGrid fixture). The reviewer's triage was adopted, including dropping the items already done (the failed KPI dot, the toaster label, log-out destructive, the sidebar retarget) and re-grading the `inMode` portal item to a comment fix. Cost if wrong: one wave.
- i18next's built-in `number` formatter is overridden with `formatNumber` (Latin digits, grouping); `registerNumberFormat()` is called from `main.tsx` and `test/setup.ts` (`initI18n` cannot, because of the import cycle with `lib/formatters`). Cost if wrong: any new i18n bootstrap (Storybook, a new entry) must call it.
- Parked: the topbar avatar takes its initial from the first word only, so a name whose first "word" is only format characters (for example U+200F, a space, then "Amal") shows `?`. Cost if wrong: a `?` avatar for such names (rare).

## 6. Done in the final fix wave

Base `77948da2`; the re-review (`698a346b`) found all 15 items addressed and no new breakage. Details in `.superpowers/sdd/2026-10-27-redesign-sp1-foundation-shell/final-fix-report.md`.

**Important**
- `2e33c977`, shell re-rendered on every URL change: `useRouteShell()` is `useMatches({ select: resolveRouteShell, structuralSharing: true })` and `useToggleRail` derives `collapsed` from one shell read, so a `?doc=` or `?folder=` change no longer re-renders the shell (tests on a real memory router with render counters).
- `2e33c977`, `SearchInput` put an Arabic placeholder on the wrong side: `dir` is unset while the input is empty, `auto` once it holds text.
- `2e33c977`, `initialsOf` returned invisible or wrong initials: format characters (`\p{Cf}`, except the ZWJ inside emoji) are stripped before the word split, and an upper-cased `ß` yields `S`; the topbar shows a visible initial for a name led by U+200F.

**Minor**
- `453ae467`, plural counts: `palette.doc_count`, `selection.count` and `filters.n_items` print through `{{count, number}}` (section 7.4 has the convention).
- `698a346b`, items 5 to 15: `tabular-nums` on the `SelectionBar` label and the `CountPill` badge; Select items `min-h-8 py-1.5`; `fileKindOf` matches xlsm, pptm and docm by `startsWith`; Badge `duration-150 motion-reduce:transition-none`; `TabsContent` takes the section 6.0 focus halo; the `axe.ts` comments (PF-9, and that `inMode` wrappers do not reach portalled content); `@radix-ui/react-direction` pinned `1.1.2` (the lockfile changed one line); `BulkActionBar` gets `max-w-[calc(100%-2rem)]`; a to-less `SubNav` item drops its hover and focus classes; the stale `DataTable` and `CharCountTextarea` comments; the CardGrid fixture uses `rounded-[12px]`.

## 7. Leftovers for SP2 to SP7

### 7.1 Call sites not migrated (counts from `698a346b`)

- **Raw checkboxes**: 49 `type="checkbox"` inputs in 30 files outside tests; move them to `Checkbox` (the new one is Radix, 16px; wrap in a `Label` for a 24px hit area).
- **`Badge` lifecycle variants**: 6 `lifecycleVariant(...)` callers (`search.tsx:637`, `MetadataPanel.tsx:32`, `$documentId.tsx:821`, `DocumentCard.tsx:41`, `DocumentViewerModal.tsx:89`, `admin/retention.tsx:376`) and 8 direct `variant="in_review" | "active" | "draft" | "archived"` uses used as generic colours (`settings/index.tsx:161`, `admin/connectors.tsx:130,134`, `admin/permissions.tsx:156`, `RetentionExemptToggle.tsx:70`, `OcrPageReviewDrawer.tsx:250`, `OcrQualityPanel.tsx:142`, `EntitiesPanel.tsx:298`); move lifecycle uses to `LifecycleBadge` and the rest to `StatusBadge`. `admin/retention.tsx:376` renders the raw `lifecycle_state` string inside the Badge and bypasses the label map (SP7).
- **`EmptyState` callers**: 38 uses in 30 files, none passing `variant="plain"`; the three double-framed ones are `admin/tenant/identity/ldap.tsx` (the `NoConfigYet` card), `integrations/erp.tsx` (lines 176, 227, 237, 281) and `WorkspaceUnavailable` in the workspace route. Pass `variant="plain"` wherever the caller already draws the card.
- **`PageHeader` callers**: 98 uses in 89 files, restyled in place (items-end, wrapping actions, 680px lead cap); each caller moves to `PageLayout` with its own header slot when its SP rebuilds the page. A `PageHeader` placed inside `PageLayout` children keeps `mb-6` (Task 7 ruling).
- **`DropdownMenuContent` callers relying on `min-w-52`**: 11 uses; 4 set no width (`workflows/index.tsx:311`, `admin/UserTable.tsx:197`, `folders/FolderActionsMenu.tsx:111`, `folders/FolderGrid.tsx:262`) and widened from 128 to 208px per deviation 8; the other 7 set their own width (the notifications panel in `app-topbar.tsx:287` is `w-80`). Review the four with their pages.
- **Admin `DataTable` callers** (`UserTable`, `admin/api-keys.tsx`) pass no `density` and now render at the default `comfortable` density (about 60px rows against about 44px before); `AuditLogTable` passes `compact`. Callers should pass a density.
- **`BulkActionBar`** (`src/components/documents/BulkActionBar.tsx`) stays, restyled on `SelectionBar`, for the workspace page (`workspaces/$workspaceId/index.tsx:701`); SP3 removes it when the page moves to `SelectionBar`.
- **Argument-less `toLocaleString()` and `Intl.*(undefined)`**: 59 lint warnings left in 28 files (the largest: `admin/intelligence/models.tsx` 6, `admin/intelligence/usage.tsx` 6, `DocQAChat.tsx` 5, `DocumentsAddedChart.tsx` 4, `dashboard/metrics.ts` 4); move each to `formatNumber`, `formatPercent` or `intlLocale()` as its page is rebuilt. `trendSummary` in `metrics.ts` still uses `toLocaleString` (the Task 2 minor).
- **The Arabic gate** (`VITE_INCOMPLETE_LOCALES`, `visibleLocales()`) stays closed until SP6's last task flips it; Arabic is still flagged incomplete in the picker.
- **Approval wording in Arabic**: the existing «اعتماد» and «معتمد» strings in `public/locales/ar/common.json` (`clauses.*`, for example `approve` at line 523 and `revoke` at 524) and in `ar/workflows.json` (lines 59, 128) predate the §14 rule («موافق عليه» for the status, «موافقة» for the action, «إرسال للموافقة»); SP5 and the workflows owners change them. «بيانات الاعتماد» (credentials) is a different word and stays.

### 7.2 Contracts and gotchas the next SPs hit

- **`InspectorPane`**: `InspectorSection` is an additive section 6.21 export; Radix `TabsContent` unmounts inactive tabs, so drafts (SP4's description `CharCountTextarea`) must live above the pane; tabs share one scroller, so `scrollTop` carries across tab switches; a `value` matching no tab renders an empty body; tabs plus children lose the divider between the panel and child sections.
- **`DataTable` for SP3**: jsdom needs `clientHeight` and `clientWidth` mocks as well as `getBoundingClientRect` for virtual-core 3.19.8; with `maxHeight="100%"` the frame needs a definite-height flex column; scroll-then-focus must wait for the row to mount; a focused row scrolled out by the wheel unmounts; the multi-row header `aria-rowindex` and `aria-rowcount` assume one header row; the row ring and padding edges follow column position and are lost if the outermost column is hidden.
- **Dropdown to confirm**: a `ConfirmDialog` opened from a dropdown menu item records that item as the opener, which is disconnected on close, so focus lands on `body` (as before); pages should move focus deliberately after a delete.
- **`SelectionBar`**: its live region mounts populated, so the first selection may not be announced; SP2 and SP3 decide on a persistent live container. "Clear then focus select-all" is the page's job (Task 12 ruling).
- **Toast**: tab order is Dismiss then Undo (sonner 2.0.7 DOM order; accepted limitation); the Arabic region name carries sonner's Latin "alt+T" suffix (`hotkeyLabel`).
- **Route shell**: `railOverrides` is keyed by `routeId`, so a renamed route orphans its key (it starts collapsed again); `useRouteShell()` returns a structurally shared object now, so it is safe as an effect dependency only by reference equality; `flush` drops the flex-col wrapper, so flush page roots need `flex-1 min-h-0`; `AppLayout`'s `<main>` is a flex column that `PageLayout` fill relies on (SP3).
- **Tooltips**: a self-providing `Tooltip` shadows any outer `TooltipProvider`, so there is no shared skip-delay (the PF-15 cost; `DocumentHeaderToolbar`'s about 9 tooltips lose theirs, SP4 rewrites that header; each collapsed rail item waits 300ms and Radix adds an `aria-describedby` that duplicates the name). A single provider around the collapsed nav needs a `Tooltip` API change. The comment in `ui/shadcn/tooltip.tsx` still says an outer provider "still works".
- **Standalone `Avatar` tooltip** is hover-only on a non-focusable span (spec "aria-label + Tooltip"), and Radix adds an `aria-describedby` that duplicates the name while it is open.
- **Disabled menu items**: Radix removes disabled items from keyboard focus, so a disabled item's description (the legal-hold reason) cannot be reached with arrow keys; SP4 may need focusable `aria-disabled` items.
- **`useRouteShell` and the shell hooks** re-render only when the shell metadata changes (final fix wave); keep the `select` plus `structuralSharing` pair if the hook is changed.
- **`inMode` axe wrappers** do not reach portalled content (dialogs, menus, toasts); acceptable because jsdom loads no CSS, so dark and RTL coverage of portalled UI is journey 70 plus the theme-contrast test.
- **`LanguageSelector.test`** re-inits i18n and drops the `number` override for that file only; a subdivision-flag emoji loses its tag characters under the `\p{Cf}` strip in `initialsOf` and becomes a plain flag; `route-shell.router.test` waits a real 20ms per navigation (low flake risk).

### 7.3 Lone avatars that stopped announcing initials (PF-14)

`Avatar` is `aria-hidden` unless `standalone`, so three callers with no visible name beside the avatar no longer announce initials: `src/components/workflow/TaskList.tsx:16`, `src/components/tasks/TaskComments.tsx:100` (which passes an `author_id` UUID as the name, so the initials themselves are meaningless), and `src/components/documents/VersionHistory.tsx:103`. The SPs that rebuild them should pass `standalone` and a real name. The standalone avatar's tooltip is hover-only (section 7.2).

### 7.4 i18n conventions

- Plural strings need a **numeric** `count`: i18next returns the bare key for a numeric string, and gateway int64 counts arrive as strings, so call `Number()` first.
- Only `palette.doc_count`, `selection.count` and `filters.n_items` use `{{count, number}}` so far; other plurals (the dashboard `doc_count_*`, `workspaces.*_count`, trash notes and so on) still print a raw `{{count}}` until their owners move them. Arabic plurals ship all six CLDR forms wherever a count is pluralised (step-1 rule, still binding).
- `registerNumberFormat()` (`src/i18n/number-format.ts`) overrides i18next's built-in `number` formatter with `formatNumber`; it must be called by any new i18n bootstrap (it is called from `main.tsx` and `src/test/setup.ts`).
- Digits stay Latin in both locales (`formatNumber` pins `-u-nu-latn`).

### 7.5 Minors the final review left (by area)

Ruled "leave" by the final review (the NOT list of `final-fix-brief.md`): `EmptyState` call-site `variant="plain"` migrations; the `CreateTile` prop union (the type allows neither or both of `to` and `onClick`; `to` wins); `menus.test` hygiene (multi-class `not.toHaveClass` assertions at lines 502, 519, 526, 598, 605 are near-vacuous; no test activates a `to` item; a first item with `separatorBefore` draws a stray hairline); the Task 11 outermost-column ring edges; a `SelectionBar` rerender test (the region name following a count change); `AvatarStack` (the "imageUrl passes through" test asserts initials only, the `KIND_COLORS` vs `KIND_TEXT_CLASSES` drift cross-check, an inline dynamic `user-event` import); the per-item `TooltipProvider`; the `MobileSidebar` stub in `app-layout` tests that returns null; the `uiStore` pre-SP1 fixture (default `viewMode` is `grid`, use `table`); the palette file split; the Task 22 e2e minors (the badge geometry test runs only in `ar`, the rail test waits 250ms for a 200ms transition, `i18n-rtl-shell` lacks a first-registered `**/api/v1/**` abort, the centring test is symmetry-only, the login regex absorbs isolates); the admin `DataTable` density drift; the `retention.tsx` raw lifecycle badge; the «اعتماد» strings.

Deferred minors that were never queued (the ledger's "other deferred minors"), minus the ones the fix wave closed:
- **Tokens, tooling (T1 to T3, T6)**: a duplicate light Button axe case in `a11y.test.tsx`; the Tooltip nested-provider test asserts only no-crash; `tokens.test` reads `tailwind.config.js` by regex; a redundant `expect` after a throw in `axe.ts`; the axe helper's jsdom canvas `getContext` noise (stub in `axe.ts` or setup); no test row for an unknown state with a wire prefix (`LIFECYCLE_STATE_QUARANTINED` to "Quarantined"); `lifecycleLabel` lost its `defaultValue` for known states, so a keys-as-strings boot shows `lifecycle.in_review`; dead catalogue keys `lifecycle.published` and `lifecycle.unspecified` (remove from both files together); orphan keys `actions.switch_list` and `actions.switch_grid` (both catalogues); two near-identical per-locale formatter caches (`metrics.ts`, `formatters.ts`).
- **Badges (T4)**: `BadgeLink`'s focus ring is `rounded-full` around a 6px badge (`$documentId.tsx:521`, use `rounded-sm`); `whitespace-nowrap` on free-text badges (version label, long tags) wants `max-w-full truncate` plus a title; the `@deprecated` JSDoc attaches only to `draft`; `StatusBadge` accepts every span attribute; the bespoke pill badges (Sensitivity, WorkflowStatus, TagSuggestion, SignatureValidity) are still `rounded-full`.
- **Select, Checkbox, Switch (T5)**: `ask.tsx:311`'s borderless trigger inherits `shadow-xs` (add `shadow-none` when SP5 rebuilds Ask); fixed `h-8` triggers with unbounded labels (workspace-settings member select, Ask workspace select) want `min-h-8` or truncate; the Select panel is at least the trigger plus 10px (check visually); the Select test title promises `p-1` without asserting it; `defaultChecked="indeterminate"` shows the Check icon; an open listbox is not axe-scanned; the 16px checkbox and 34x20 switch are below the WCAG 2.2 target size, so consumers wrap them in a `Label` hit area.
- **SegmentedControl, Tabs, SearchInput (T6, T7)**: re-clicking the pressed `SegmentedControl` option is silent (add a JSDoc line); counts are hidden visually on icon-only and `collapseLabels` options (the name and tooltip keep them); the segment metrics are duplicated between `SegmentedControl` and `tabs.tsx` (plan-mandated); `TabsList`'s `overflow-x-auto` clips the 4px focus halo; a duplicate React key on the button-plus-Fragment path; `SearchInput` has no default placeholder; an echo of an OLDER emission arriving after a newer one (latency above `debounceMs`) still reads as a reset, and there is no clear-type-echo-empty test.
- **SubNav (T9)**: the real-router test lacks "value wins when the URL disagrees" and search-exactness cases; axe never covers a selected description item or selected span; "works without `onValueChange`" asserts presence only; the description must be phrasing content (JSDoc).
- **DataTable (T10, T11)**: no test for accessor plus custom-cell sort; no axe for `maxHeight` or compact; skeleton-cell `hideBelow` and `align` unasserted; the last visible cell lacks `pe-4` when the last column is hidden (spec is position-based); the unsorted `ArrowUpDown` is invisible on touch (spec); the `Custom` row helper is defined three times in tests; the `onActiveChange` tests lack call counts; `DataTable.tsx` is 554 lines (split points: a `useVirtualRows` hook, the container-CSS builder, the skeleton, message and spacer renderers).
- **`CardGrid` (T8)**: `--card-radius` has no token, so a card with another radius sets both its `rounded-*` and the variable.
- **Avatar, FileIcon (T13)**: see the NOT list above.
- **InspectorPane, CharCountTextarea (T15)**: no 501-to-500 clearing test; no nested-pane context test; `max` below 20 puts the near band at 0 (`Math.max`).
- **KpiCard (T16)**: a static `role="group"` re-exposes inner text after the group name (as the link variant does); `bars` and `barMax` are computed in compact; compact label and hint truncate without a `title` (existing behaviour).
- **Dialogs (T17)**: the `use-return-focus` "ignores from nowhere" test never reaches the null branch alone (the first call latches); no nested-overlay test.
- **Toast (T18)**: the loading-to-success replacement test does not assert the loading text is gone or that one toast remains.
- **Command palette (T20)**: the controlled cmdk highlight ignores hover, Ctrl+N and Ctrl+J and counts ArrowLeft and ArrowRight as movement; recents are hidden while the saved-searches request is paused offline or hung (no axios timeout); the failure-path test does not prove `retry: false` (the global test retry is already false); `keepPreviousData` can flash an older unrelated term after the input drops below 2 characters; the stacked-dialog Esc race is unreachable today.
- **Pre-existing and out of scope (unchanged from step 1)**: the mobile drawer stays open after a nav tap; hard-coded data colours (step-1 section 5.2); jsdom's "not implemented: getContext" noise (about 114 lines in the full vitest output now, mostly from axe runs); the CSP still ships report-only; `npm run i18n:check` points at a missing script; month names follow the browser locale in `metrics.ts`; `dashboard.kpi.oldest_waiting` in Arabic is a single string ("5 يوم").

### 7.6 Process notes

- **Backlog**: `docs/superpowers/specs/redesign-backend-backlog.md` was checked and needs no edit: SP1 adds no row and `BB-101` stays unused (spec section 11; the file's own preamble says "SP1 `BB-101...` (none used)").
- **The flaky journey** (section 2) is racy by construction: the fix is to override the `/auth/me` mock in that one test so it carries no `locale`.
- **Playwright**: no RTL screenshot baseline is committed (step-1 section 5.5), so `i18n-rtl-shell` still records its `skipped-assertion` annotation; the 37 PNGs above are review artefacts, not diff baselines.
