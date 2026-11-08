# Redesign SP1: foundation and shell

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 1 of 7 (SP2 list pages, SP3 workspace files explorer, SP4 document viewer, SP5 Ask/Clauses/Reports, SP6 sign-in + settings, SP7 admin + integrations)

Continues `2026-10-25-design-system-shell-dashboard-design.md` (step 1) and its hand-back `../plans/2026-10-26-design-system-shell-dashboard-handback.md`. Visual source: design canvas `canvas-1793083648-e6f9` (14 artboards, `ds/shadcn-ui/tokens.json`); gap analysis: `redesign-inventory.md`. Paths are under `web/` unless they start with `docs/` or `services/`.

## 1. Goal

Give SP2–SP7 one set of shared components, one lifecycle vocabulary and one set of conventions, and bring the app shell to the canvas, without changing any page's content. After SP1 a later SP only decides page content and composes it from these parts.

Success: every component in section 6 exists with unit and axe tests in light, dark and RTL; the shell matches the canvas header and rail on every route at 1440, 1180 and 390 px; the command palette is mounted and journey 40 runs again; no current caller of a restyled component changes behaviour; `tsc`, lint (incl. `lint:rtl`), vitest, build and Playwright stay green.

## 2. Scope

**In:** four tokens; `lib/lifecycle.ts` (the label map) and the labels it drives; the 26 components of section 6 (new ones and restyles of `PageHeader`, `EmptyState`, `SearchInput`, `DataTable`, `ViewModeToggle`, `FileIcon`, `BulkActionBar`, `badge`, `avatar`, `tabs`, `select`, `dropdown-menu`, `context-menu`, `alert-dialog`/`confirm-dialog`, `ui/Dialog`, `sheet`, the sonner Toaster, `KpiCard`); route `staticData` for shell mode, flush frame and rail default; `app-layout`, `app-sidebar`, `app-topbar`, `breadcrumbs`, `CommandPalette`, `uiStore`, the `BrandMark` glyph; `lib/capabilities.ts`, `lib/notify.ts`, `lib/bidi.ts`, `visibleLocales()`, `formatNumber`/`formatPercent`; en + ar strings for every new key; tests; the capability test against the existing backlog document (`redesign-backend-backlog.md`).

**Out:** page content of every screen (SP2–SP7); backend changes; moving the document viewer route to the bare shell (SP4, with its own header); the tabbed settings page (SP6); migrating call sites beyond the visual restyle (the 49 raw checkboxes, 62 Badge, 28 EmptyState and 89 PageHeader callers move to the new APIs as each SP rebuilds their pages); `UnsavedChangesBar` and `FilterChip` (section 7).

## 3. Rulings applied

- **User decisions (binding):** seven SPs in this order; keep every working feature (homes: 9.5); build on today's backend, hide controls that have none (9.4) and record every gap in one backlog (11); the language switch offers English and Arabic only.
- Where artboards disagree, the majority wins and the outlier is named. The axe gate (ADR 0120) and step-1 security rulings outrank the canvas.
- The artboards use physical CSS (`left`, `right`, `border-left`); everything is ported to logical utilities and `lint:rtl` enforces it.
- Shared = used by at least two later screens. Single-screen candidates from the inventory are built in their own SP (section 7).

## 4. Foundations

**Tokens** (`src/styles/globals.css`, mapped in `tailwind.config.js` through `token()`):

| token | light | dark | use |
|---|---|---|---|
| `--selected` | `color-mix(in oklab, var(--foreground) 6%, transparent)` | same at 9% | selected rows and list items (`bg-selected`) |
| `--tab-active-bg` | `#ffffff` | `rgb(255 255 255 / .10)` | pressed segment, active tab (`bg-tab-active`) |
| `--table-head` | `color-mix(in oklab, var(--muted) 45%, var(--card))` | same formula | table header row, opaque so a sticky header covers rows (`bg-table-head`) |
| `--canvas` | `#ececec` | `#141414` | page background behind rendered document pages (`bg-canvas`; SP4 viewer, value from the DocumentViewer artboard) |

Row hover is `bg-muted/60` (canvas `color-mix(muted 60%)`). New pairs in `theme-contrast.test.ts`: muted-foreground on `--selected` over card, on `--table-head`, on `--canvas`, and foreground on `--tab-active-bg` over muted, AA in both themes.

**Direction.** The app root gets Radix `DirectionProvider` (`@radix-ui/react-direction`, today only transitive; add it to `package.json`) fed by `useDirection()`, so Tabs arrow keys, menus and roving focus follow RTL.

**Route shell metadata** (`src/components/layout/route-shell.ts`):

```ts
declare module '@tanstack/react-router' {
  interface StaticDataRouteOption { shell?: 'app' | 'bare'; rail?: 'collapsed'; homeCrumb?: 'icon'; flush?: true }
}
export function useRouteShell(): { shell: 'app' | 'bare'; rail?: 'collapsed'; railRouteId?: string; homeCrumb?: 'icon'; flush: boolean }
```

Read with `useMatches()`; the deepest match that sets a key wins; `railRouteId` is the id of the match that set `rail`. `flush` (app shell only; SP5 Ask) makes `AppLayout` drop the content padding wrapper (`p-4 shell:p-6`) and, from 801px, sets `main` to `overflow-hidden` so the page owns its scroll; topbar and rail stay.

**Formatting** (`src/lib/formatters.ts`): export `intlLocale()` (already `${lng}-u-nu-latn`: Latin digits, locale grouping); add `formatNumber(n: number, opts?: Intl.NumberFormatOptions): string` and `formatPercent(ratio: number, digits = 0): string`. An ESLint `no-restricted-syntax` rule (warn) flags `new Intl.*(undefined…)` and argument-less `toLocaleString()`; `MONTH_LABEL` in `components/dashboard/metrics.ts` (hand-back 5.5) moves to `intlLocale()`.

**Capabilities** (`src/lib/capabilities.ts`) and **notify** (`src/lib/notify.ts`): 9.4 and 6.25.

## 5. Lifecycle label map

One source: `src/lib/lifecycle.ts`. Wire values do not change; this decides labels and dot tones.

```ts
export const LIFECYCLE_STATES = ['draft', 'in_review', 'active', 'superseded', 'retained', 'archived', 'disposed', 'legal_hold'] as const
export type LifecycleState = (typeof LIFECYCLE_STATES)[number]
export function normalizeLifecycleState(raw: string | null | undefined): LifecycleState | 'unknown' | null
  // strips LIFECYCLE_STATE_, lower-cases, maps legacy 'published' to 'active'; '' and UNSPECIFIED give null
export const LIFECYCLE_TONE: Readonly<Record<LifecycleState, DotTone>>   // DotTone: lib/tones.ts (6.14)
export function lifecycleLabel(state: string | null | undefined): string  // common:lifecycle.<key>; unknown: Title-cased raw; null: '—'
export function lifecycleColor(state: string): string                    // CSS var for charts; unknown: var(--border)
export function lifecycleVariant(state: string | undefined): LifecycleVariant // kept for legacy <Badge variant> callers
```

| state | en | ar | dot | WorkspaceFiles | DocumentViewer | app today |
|---|---|---|---|---|---|---|
| `draft` | Draft | مسودة | `--muted-foreground` | Draft | Draft | Draft |
| `in_review` | In review | قيد المراجعة | `--chart-5` | In review | **Awaiting approval** | In review |
| `active` | **Approved** | **موافق عليه** | `--chart-2` | Approved | not drawn | **Active** |
| `superseded` | Superseded | مستبدَل | `--chart-3` | not drawn | not drawn | Superseded |
| `retained` | Retained | محتفَظ به | `--chart-1` | not drawn | not drawn | Retained |
| `archived` | Archived | مؤرشف | `--chart-4` | not drawn | not drawn | Archived |
| `disposed` | Disposed | متلَف | `--destructive` | not drawn | not drawn | Disposed |
| `legal_hold` | Legal hold | حجز قانوني | 12px Lock icon in `--foreground` instead of a dot | not drawn | not drawn | Legal hold |

Default: `active` reads "Approved" (the canvas word) everywhere; the user may override at review, and the Arabic word awaits a native check (section 14). Why: in `services/document/internal/model/lifecycle.go`, `active` is reached only by `approve` from `in_review` (or `restore` of a retained record that was approved), so "Approved" is true; it is the canvas word, and `lib/searchParser.ts` already maps `approved` to `active`. "Awaiting approval" names a queue, not a state: it stays the caption of approval-queue counts (dashboard KPI; Reports/Admin KPIs that count approval tasks). Every badge, filter, legend and properties row shows the map's label, so the viewer's badge reads "In review" after submission while its button says "Submitted for approval". The Main, Reports and Admin artboards use lifecycle words only in captions ("Drafts", "All still in draft"), which follow the map. Clause status (Approved / Draft / In review, SP5) is a separate map that reuses the same words and tones on purpose.

Consequences: `common:lifecycle.active` changes in en and ar; `formatters.lifecycleStateLabel` delegates to `lifecycleLabel`; `chartTheme.LIFECYCLE_COLORS` and `lifecycleColor` derive from `LIFECYCLE_TONE`, so the dashboard ring and every badge agree. Five ring colours change (draft chart-4 → muted, active chart-1 → chart-2, retained chart-2 → chart-1, archived muted → chart-4, disposed ring → destructive; legal hold gains `--foreground`), which resolves hand-back M6 (draft and in_review were 1.24:1 apart).

## 6. Shared components

### 6.0 Overview and common rules

| # | Export(s) | Path under `src/components/` | Kind | Later users |
|---|---|---|---|---|
| 1 | `PageLayout` | `layout/page-layout.tsx` | new | SP2–SP7 |
| 2 | `PageHeader` | `shared/PageHeader.tsx` | restyle + rich variant | SP2–SP7 |
| 3 | `SegmentedControl` | `ui/SegmentedControl.tsx` | new | SP2 Workspaces, Shared, Tasks, Trash; SP4 viewer modes; SP5 Clauses, Reports; SP7 Integrations |
| 4 | `Tabs*` | `ui/shadcn/tabs.tsx` | restyle | SP3 pane tabs, SP4 inspector, SP5 Reports Overview / Custom report, SP7 eSignature sub-tabs |
| 5 | `ViewModeToggle` | `ui/ViewModeToggle.tsx` | restyle | SP2 Workspaces, SP3 Files |
| 6 | `SearchInput` | `ui/SearchInput.tsx` | restyle | SP2, SP3, SP5, SP7 |
| 7 | `ResultSummary` | `ui/ResultSummary.tsx` | new | SP2 Workspaces, Shared, Trash; SP5 Clauses; SP7 Integrations |
| 8 | `DataTable` | `ui/DataTable.tsx` | restyle + extend | SP2 lists, SP3 Files details, SP5 Reports table, SP7 admin |
| 9 | `SelectionBar`, `BulkActionBar` | `ui/SelectionBar.tsx`, `documents/BulkActionBar.tsx` | new, restyle | SP2 Trash; `BulkActionBar` until SP3 replaces it with the explorer command bar and deletes it |
| 10 | `Checkbox` | `ui/shadcn/checkbox.tsx` | new | SP2 Trash, Tasks; SP3 Files; SP6 sign-in |
| 11 | `Switch` | `ui/shadcn/switch.tsx` | new | SP3 details pane, SP6 Settings, SP7 admin |
| 12 | `Select*` | `ui/shadcn/select.tsx` | restyle | SP2 sort, SP4 translate, SP5 Ask scope, Reports range, SP6 |
| 13 | `EmptyState` | `ui/EmptyState.tsx` | restyle | SP2–SP7 |
| 14 | `Badge`, `StatusBadge`, `LifecycleBadge` | `ui/shadcn/badge.tsx`, `ui/StatusBadge.tsx`, `documents/LifecycleBadge.tsx` | restyle, new, new | SP2–SP7 |
| 15 | `FileTypeTile`, `fileKindOf`, `fileKindIcon`, `fileKindColor`, `FileIcon` | `ui/FileIcon.tsx` | new + restyle | SP2 Shared, Trash, Tasks; SP3; SP4 header; SP5 Ask, Clauses |
| 16 | `Avatar`, `AvatarStack` | `ui/shadcn/avatar.tsx`, `ui/AvatarStack.tsx` | restyle, new | SP2, SP3 header, SP4 presence, SP6 |
| 17 | `CountPill` | `ui/CountPill.tsx` | new | SP1 header, SP2, SP5, SP7 |
| 18 | `SubNav` | `ui/SubNav.tsx` | new | SP2 Shared people, SP5 Ask + Clauses, SP6 Settings, SP7 Admin |
| 19 | `CardGrid`, `CreateTile`, `interactiveCard`, `stretchedTarget` | `ui/CardGrid.tsx` | new | SP2 Workspaces, SP7 Integrations + Admin |
| 20 | `KebabMenu` | `ui/KebabMenu.tsx` (+ `ui/shadcn/dropdown-menu.tsx` and `ui/shadcn/context-menu.tsx` restyle) | new | SP2 Workspaces, Tasks, Trash; SP3 header, path, command bar and row context menus; SP4 More; SP5 Clauses |
| 21 | `InspectorPane`, `PropertyList` | `ui/InspectorPane.tsx`, `ui/PropertyList.tsx` | new | SP3, SP4, SP5 Clauses |
| 22 | `CharCountTextarea` | `ui/CharCountTextarea.tsx` | new | SP3, SP4 |
| 23 | `KpiCard` | `dashboard/KpiCard.tsx` | extend | SP2 Tasks, SP5 Reports |
| 24 | `ConfirmDialog`, `TypedConfirmDialog`, `Dialog` | `ui/shadcn/confirm-dialog.tsx`, `alert-dialog.tsx`, `typed-confirm-dialog.tsx`, `dialog.tsx` (and the `ui/Dialog.tsx` shim) | restyle | SP2, SP3, SP5 Clauses, SP6 TOTP and passkeys, SP7 |
| 25 | `notify` + Toaster | `lib/notify.ts`, `main.tsx` | new + restyle | SP2 Trash, SP3, SP6 |
| 26 | `Sheet` | `ui/shadcn/sheet.tsx` | restyle + logical sides | SP3 folder tree (start), SP4 versions and insights (end), SP5 Ask history (start), SP7 admin drawer (end) |

Common to all: focus-visible = 1px `ring` + `shadow-focus-halo` (step 1); disabled = opacity .5, no pointer events; colour transitions 150ms, none under reduced motion; every visible string through `t()`; icons are lucide at 16px unless stated; roots accept `className` and `data-testid` (default: the kebab-case component name); logical utilities only. Restyles keep every existing export, prop and test id; new props are optional.

### 6.1 PageLayout
`PageLayout(p: { header: ReactNode; toolbar?: ReactNode; summary?: ReactNode; children: ReactNode; fill?: boolean; className?: string })`. A `flex flex-col gap-5` stack (canvas `sd-main` gap 20). `toolbar` row: `flex min-h-10 flex-wrap items-center gap-3`. `summary` sits 8px closer (`-mt-2`). `fill` makes the content area take the remaining height (`min-h-0 flex-1`, gap 16) for pane pages (SP3). Padding stays in `AppLayout` (24px, 16px at ≤800px); no max-width. A context tells `PageHeader` it is inside a layout so it drops its own margin.

### 6.2 PageHeader (restyle; 89 callers keep their props)
New optional props: `leading?: ReactNode` (rich variant: icon tile), `titleAddon?: ReactNode` (badges after the title), `aside?: ReactNode` (before the actions, e.g. `AvatarStack`). Page variant: `flex flex-wrap items-end justify-between gap-4`; h1 `.page-title` 24/32 600 −0.025em (0 under Arabic, step 1); lead (`description`) 14/20 muted, 2px top margin, max-width 680; actions `flex flex-wrap items-center gap-2`. Rich variant (when `leading` is set): `items-center`; 44px tile, radius 10, `bg-muted`, 20px icon; gap 12; h1 20/28 600 −0.025em; `titleAddon` gap 8 wraps. `dir="auto"` stays on title and lead. Margin `mb-6` unless `noMargin` or inside `PageLayout`. `variant="section"` unchanged.

### 6.3 SegmentedControl (new)
```ts
type SegmentOption<T extends string> = { value: T; label: string; count?: number; icon?: LucideIcon; iconOnly?: boolean; disabled?: boolean
  disabledReason?: string; testId?: string }
export function SegmentedControl<T extends string>(p: { 'aria-label': string; value: T; onValueChange: (v: T) => void;
  options: SegmentOption<T>[]; size?: 'md' | 'sm'; fill?: boolean; collapseLabels?: boolean; className?: string }): JSX.Element
```
`testId` sets the option button's `data-testid` (SP2 keeps `tab-my-tasks`, `tab-created-tasks`, `tab-approvals`, `view-table`, `view-kanban`). `collapseLabels` renders every labelled option icon-only (label `sr-only`, Tooltip with the label), for containers too narrow for text (SP4 toolbar ≤1000px); options without an icon keep their text. `disabledReason` (with `disabled`) shows a Tooltip on the disabled option and joins its `aria-describedby`; the button uses `aria-disabled` so it stays focusable for the tooltip.
Track md: 36px, padding 3, gap 2, radius 10, `bg-muted`; sm (Reports, Clauses): 32px, padding 2, radius 9. Button md 30px / sm 28px, px 10 (icon-only 30×30 / 28×28), radius 7, 14px / 13px 500 `text-muted-foreground`, gap 6; hover foreground; pressed `bg-tab-active text-foreground shadow-xs`. `fill` = equal-width grid, labels truncate. `count` renders `CountPill inline` after the label. Semantics: `role="group"` with the given name; each option is `<button type="button" aria-pressed>`; with a count the name is `t('segment.with_count', { label, count })` ("All, 4") and the visible count is `aria-hidden`; icon-only options use `label` as name plus a Tooltip. Tab moves between buttons, Enter/Space selects. Counts still loading are omitted, never shown as 0. It filters state; anything that swaps a panel uses Tabs (6.4).

### 6.4 Tabs (restyle; 19 callers)
`TabsList` and `TabsTrigger` take the segmented look (the only tab style in the canvas): same metrics as 6.3 md, active trigger `bg-tab-active text-foreground shadow-xs`. New `TabsList` props `fill?: boolean` (equal columns, as in the panes), `dense?: boolean` (13px labels, px 4: four-tab inspector) and `columns?: number` (a wrapping equal-width grid of that many columns, rows gap 2, labels truncate with a `title`: SP4's eight viewer tabs in two rows of four). Radix supplies tablist/tab/tabpanel, arrow keys (direction-aware through `DirectionProvider`), Home/End. Horizontal overflow scroll stays.

### 6.5 ViewModeToggle (restyle; 2 callers unchanged)
Same export, `ViewMode` type and `{ value, onChange, className }`; adds `labels?: { grid: string; list: string }` (SP3 passes Tiles / Details), `size?: 'md' | 'sm'` (passed to `SegmentedControl`; sm = 32px track, 28×28 buttons, SP3 command bar) and `order?: 'grid-first' | 'list-first'` (default `grid-first`; SP3 passes `list-first`, as the canvas draws Details before Tiles). Renders a two-option icon-only `SegmentedControl` (LayoutGrid, List; 30×30 buttons at md) named "Grid view" / "List view" (`actions.view_grid`, `actions.view_list`) instead of the single flip button. Test id `view-mode-toggle` stays on the group; `ViewModeToggle.test.tsx` is rewritten for pressed state.

### 6.6 SearchInput (restyle; no callers today)
`SearchInput(p: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; debounceMs?: number; id?: string; autoFocus?: boolean; className?: string })`. 36px, radius 8, 1px `--input`, `bg-outline-bg`, `shadow-xs`, 14px; Search icon 16px muted at inline-start 11px (`ps-[34px]`); while non-empty a 28×28 ghost clear button (radius 6, X 16px muted) at inline-end 4px (`pe-9`), named `actions.clear_search`. Toolbar width `flex-[1_1_240px] max-w-[320px]`. `label` renders an `sr-only` `<label>`; `type="search"` with the native cancel button hidden; `dir="auto"`; `autoComplete="off"`. Esc clears a non-empty value and stops propagation (a dialog around it stays open); on an empty field Esc bubbles. Clearing keeps focus in the input. `debounceMs` defaults to 0 (client filters are instant); server-backed filters pass 300.

### 6.7 ResultSummary (new)
`ResultSummary(p: { children: ReactNode; filtered: boolean; onClearFilters: () => void; placement?: 'below' | 'inline'; size?: 'md' | 'sm'; className?: string })`. 14/20 muted (sm: 12/16, for pane toolbars such as the SP5 Clauses list), gap 8. `children` is the caller's pluralised text ("4 workspaces · 6 documents", "Showing 2 of 4") inside `aria-live="polite"`. When `filtered`: an `aria-hidden` "·" and a "Clear filters" text button (14px 500 foreground, underline, offset 4px, focus halo). `below` = the line under the toolbar (Workspaces); `inline` = at the toolbar end after the spacer (Trash, Shared). After clearing, the page returns focus to its search field.

### 6.8 DataTable (restyle + extend; the 3 admin callers keep their props)
```ts
interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[]; data: T[]; 'aria-label'?: string; caption?: string
  getRowId?: (row: T) => string                         // required with selection
  density?: 'comfortable' | 'regular' | 'compact'       // rows 60 / 52 / 42 px, header 40 / 40 / 36 px
  minWidth?: number                                      // px; horizontal scroll below it
  maxHeight?: string                                     // body scrolls inside the card, header sticky
  selection?: { selected: ReadonlySet<string>; rowLabel: (row: T) => string
                onChange: (next: Set<string>, e: { id?: string; shiftKey: boolean }) => void }
  sorting?: SortingState; onSortingChange?: OnChangeFn<SortingState>; manualSorting?: boolean
  isLoading?: boolean; error?: ReactNode; emptyState?: ReactNode; toolbar?: ReactNode
  onRowClick?: (row: T) => void                          // legacy; new code links from the primary cell
  rowClassName?: (row: T) => string | undefined
  getRowTestId?: (row: T) => string                      // data-testid per row (SP2: workspace-row-<id>, trash-row-<id>, shared-doc-<id>)
  footer?: ReactNode                                     // inside the frame, below the rows, border-t (SP2 Trash "Load more")
  frame?: 'card' | 'none'                                // 'none': no card chrome, for a table inside another card (SP3)
  RowComponent?: ComponentType<DataTableRowProps<T>>     // row override: refs for dnd-kit, double-click, context menu (SP3)
  rowFocus?: { activeId: string | null; onActiveChange: (id: string) => void }  // grid with roving focus (SP3)
  virtualize?: { threshold: number; rowHeight: number; overscan?: number }      // needs maxHeight (SP3: 200, 42, 10)
}
type DataTableRowProps<T> = { row: T; index: number; selected: boolean; children: ReactNode } & HTMLAttributes<HTMLTableRowElement>
// ColumnMeta: { width?: string; align?: 'start' | 'end'; hideBelow?: 'shell' | 'wide'; hideBelowContainer?: number; headerSrOnly?: boolean }
```
Frame: card (radius 14, 1px border, `bg-card`, `shadow-sm`, overflow hidden), or none with `frame="none"` (the wrapper keeps scrolling and the sticky header); the `toolbar` slot stays for legacy callers (new pages use `PageLayout.toolbar`). Header row: `bg-table-head`, border-b, 12/16 500 muted, `text-start`. Cells `px-2`, first `ps-4`, last `pe-4` (16px edges and gaps, canvas column-gap 14–16); selection column 44px with a 16px `Checkbox`. Sortable header: a button (12px 500, gap 4); the sorted column is foreground with ArrowUp/ArrowDown 12px after the label, unsorted shows a muted ArrowUpDown on hover; `aria-sort` on the sorted `th`. Rows: border-b except the last; hover `bg-muted/60`; selected `bg-selected` + `aria-selected="true"`. Primary-cell pattern: `FileTypeTile` 32 + name 14/20 500 (truncate, `title`, `dir="auto"`) over meta 12/16 muted, gap 12. Person cells: `Avatar` 24 + name, gap 8. Numbers `tabular-nums`, end-aligned. Actions column: id `actions`, `headerSrOnly` "Actions", end-aligned `flex gap-0.5` of ghost sm buttons or a `KebabMenu`. Row navigation is a real `<a>` in the primary cell whose `::after` covers the row (`relative` row); checkboxes and action buttons sit above it (`relative z-[1]`); the legacy `<tr onClick>` remains only for existing callers.
Selection: header checkbox "Select all" (`table.select_all`) toggles every rendered row and is indeterminate when some are selected; row checkbox named `table.select_row` ("Select {{name}}"); Space toggles; `shiftKey` is reported so pages can range-select (SP3 keeps today's shift-click). Sorting is client-side by default; controlled with `manualSorting` for server sort.
States: loading = 5 skeleton rows at row height and `aria-busy="true"`, no text; empty = one full-width cell, `py-8 px-4`, centred muted text or `emptyState`; error = the same cell holding the caller's `ErrorState` with Retry. Scroll: wrapper `overflow-x-auto`, table `min-width: {minWidth}px` (canvas 640–820). With `maxHeight` the wrapper scrolls both axes and `th` cells are `sticky top-0 z-[2] bg-table-head`; without it the header is not sticky (the page scrolls). `hideBelow` drops low-value columns at narrow viewport widths; `hideBelowContainer` (px) drops them by the wrapper's own width through a container query (`@container`), for tables beside panes (SP3). RTL: logical padding, scroll starts at the inline start, sort arrows are not mirrored.
Extensions: `rowFocus` turns the table into `role="grid"` with `gridcell`s and one roving `tabIndex` on the active row (arrow keys belong to the caller); row checkboxes get `tabIndex={-1}` and the caller maps keys to selection. `RowComponent` receives the row props and must render a `<tr>` with them. `virtualize` (adds `@tanstack/react-virtual` 3.x) renders only visible rows plus `overscan` once `data.length` exceeds `threshold`, keeping the sticky header and `aria-rowcount`/`aria-rowindex`. `footer` sits inside the frame under the last row (`border-t px-4 py-3`). `getRowTestId` overrides the row's `data-testid`.

### 6.9 SelectionBar (new) and BulkActionBar (restyle)
`SelectionBar(p: { count: number; label?: string; onClear: () => void; children: ReactNode; className?: string })`. Replaces the toolbar row while `count > 0` (canvas Trash): card with radius 10, 1px border, `bg-card`, `shadow-xs`, `py-1.5 pe-1.5 ps-4`, gap 8, wraps; label flex-1 14px 500 (default `selection.count`, six Arabic forms) in `aria-live="polite"`; "Clear" ghost sm; then the caller's sm actions (outline first, destructive last). `role="region"` named by the label. On Clear the page moves focus to the table's select-all checkbox. `BulkActionBar` keeps its props and `bulk-action-bar` id and renders `SelectionBar` floating (fixed, bottom 24px, centred by `inset-x-0 mx-auto w-fit`; the current `-translate-x-1/2` is wrong under RTL), with its English literals moved to `t()`, until SP3 moves its actions into the explorer command bar and `MultiPane` and deletes it.

### 6.10 Checkbox (new, Radix)
`Checkbox = forwardRef<…, CheckboxPrimitive.Root props & { size?: 'md' | 'lg' }>`. 16px (md) or 18px (lg, Tasks), radius 4, 1px `--input`, `bg-outline-bg`, `shadow-xs`; checked and indeterminate: `bg-primary border-primary` with Check / Minus (12px; 14px at lg) in `text-primary-foreground`; focus halo; disabled .5. Requires `aria-label` or an associated `<label>`. Space toggles. Pass `name` inside forms (Radix renders a hidden input).

### 6.11 Switch (new, Radix)
Track 34×20, `rounded-full`, unchecked `bg-input`, checked `bg-primary`; thumb 16px inset 2px, `bg-background` (dark: `bg-foreground`; dark and checked: `bg-primary-foreground`), `shadow-xs`; checked thumb moves 14px toward the inline end (`translate-x-3.5`, `rtl:-translate-x-3.5`). `role="switch"`, Space/Enter toggle, requires a name. The two hand-rolled switches (`folders/BrowserDetailsPanel.tsx`, `admin/metadata-schema.tsx`) migrate in SP3 and SP7.

### 6.12 Select (restyle; 29 callers, visual only)
Trigger: 36px, radius 8, 1px `--input`, `bg-outline-bg`, `shadow-xs`, 14px, px 12, ChevronDown 14px muted at the inline end; drops `bg-muted`, `rounded-lg`, the `shadow-neu-inset` remnant and `opacity-50` (hand-back 5.7). Content: radius 10, padding 4, 1px border, `bg-popover`, `shadow-md`; item 32px, radius 6, `ps-2 pe-8`, check at the inline end. A visible label or `aria-label` is required (existing `label` sugar).

### 6.13 EmptyState (restyle; 28 callers keep their props)
New optional props: `size?: 'sm' | 'md' | 'lg'` (default md), `variant?: 'dashed' | 'plain'` (default dashed), `headingLevel?: 2 | 3 | 4` (default 3). Dashed: 1px dashed `--border`, radius 14, `bg-card`, no shadow; plain: no frame (inside tables, panes, the Files list). md: `py-14 px-6`, gap 12, 40px tile radius 10 `bg-muted` with a 20px foreground icon; lg: `py-16`, gap 14, 48px tile radius 12; sm: `py-12`, no tile. Title 16/24 600; text 14/20 muted, 4px above, max-width 420; the action is the caller's button. Rule for later SPs: a no-match empty always offers "Clear filters" or "Clear search" (outline); a true empty offers the create action (primary) when the user may create.

### 6.14 Badge (restyle), StatusBadge (new), LifecycleBadge (new)
**Badge** (62 callers): base 22px, radius 6, px 8, gap 6, 12/16 500, nowrap; new `size="sm"` 20px, px 6, 11px. Variants keep their names: `secondary` (`bg-secondary`), `outline` (1px border, foreground), `default` (primary: the "Current" version chip), `count` (18px pill, 10/14 600, min-w 18, px 4; overlaid on an icon button add `ring-2 ring-background`); the lifecycle variants stay for legacy callers, deprecated in favour of `LifecycleBadge`.
**StatusBadge**: `StatusBadge(p: { tone: DotTone; children: ReactNode; size?: 'sm' | 'md'; icon?: LucideIcon; className?: string })` with `type DotTone = 'muted' | 'chart-1' | 'chart-2' | 'chart-3' | 'chart-4' | 'chart-5' | 'destructive' | 'foreground'` exported from `src/lib/tones.ts` (with `toneVar(tone)` returning the CSS variable), so `lib/` never imports from `components/`. An outline Badge with an `aria-hidden` 6px dot in the tone colour (`muted` = `--muted-foreground`), or a 12px icon in its place. The text carries the meaning; colour never does alone. Tone maps live with their domain: lifecycle in `lib/lifecycle.ts`; task priority in SP2 (High chart-1, Medium chart-5, Low muted); clause status in SP5; integration status in SP7 (Connected chart-2).
**LifecycleBadge**: `LifecycleBadge(p: { state: string | null | undefined; size?: 'sm' | 'md' })` normalises, labels and tones from section 5; `null` renders nothing; `legal_hold` shows the Lock icon.

### 6.15 FileTypeTile (new) and FileIcon (restyle; 9 callers)
`type FileKind = 'folder' | 'pdf' | 'image' | 'text' | 'word' | 'sheet' | 'slides' | 'video' | 'note' | 'wiki' | 'workspace' | 'other'`; `fileKindOf(mime?: string | null, docType?: string | null): FileKind`; `fileKindIcon(kind: FileKind): LucideIcon` (the glyph, so headers, trees and links draw the same one: SP3); `fileKindColor(kind: FileKind): string` (the CSS variable below: SP3 multi-select squares, SP5 Ask source chips); `FileTypeTile(p: { kind?: FileKind; mime?: string | null; docType?: string | null; size?: 28 | 32 | 40 | 52; className?: string })`. Square, radius 7 / 8 / 10 / 12 for 28 / 32 / 40 / 52, background `color-mix(in oklab, <colour> 12%, transparent)`, glyph 16px (20px at 40, 26px at 52, the SP3 Tiles view) in the colour, `aria-hidden` (the type is read from the row). Colours from the canvas: folder, sheet, workspace `--foreground`; pdf, slides `--chart-1`; image `--chart-2`; text, word, wiki `--chart-3`; video `--chart-4`; note `--chart-5`; other `--muted-foreground`. `FileIcon` keeps its API and swaps its fixed palette (`text-red-500` …) for the same map, so it follows dark mode.

### 6.16 Avatar (restyle; 10 callers) and AvatarStack (new)
Avatar sizes `22 | 24 | 28 | 30 | 32 | 36 | 56` with fonts 11 / 10 / 11 / 12 / 12 / 12 / 20px, weight 600, `bg-muted text-foreground`, round; `sm`/`md`/`lg` remain aliases for 24/32/40. New `initialsOf(name)` in `lib/initials.ts`: first grapheme of the first two words, Latin upper-cased, Arabic-safe. Next to a visible name the avatar is `aria-hidden`; alone it carries the name (`aria-label` + Tooltip).
`AvatarStack(p: { people: { id: string; name: string; imageUrl?: string }[]; label: string; max?: number; size?: 24 | 28 | 30; onClick?: () => void })`, `max` default 3. Overlap `-ms-2`, 2px `--background` ring per avatar; overflow chip "+N" `bg-secondary text-muted-foreground` 12px 500. The group is `role="img"` named `label` ("3 members"), or a button with that name when `onClick` is set. Overlap mirrors in RTL.

### 6.17 CountPill (new)
`CountPill(p: { count: number; variant?: 'inline' | 'badge'; max?: number; className?: string })`, `max` default 99. inline: 12px 400 muted `tabular-nums` (segments, tabs, SubNav); badge: the Badge `count` look, `99+` above max. Uses `formatNumber`. Always `aria-hidden`; the owner puts the number in its accessible name.

### 6.18 SubNav (new)
```ts
type SubNavItem = { id: string; label: string; count?: number; icon?: LucideIcon; avatar?: ReactNode; description?: ReactNode; to?: string; search?: Record<string, unknown>
  testId?: string }
export function SubNav(p: { 'aria-label': string; items: SubNavItem[]; value: string | null; onValueChange?: (id: string) => void;
  mode: 'links' | 'filter'; size?: 'md' | 'sm'; idleTone?: 'muted' | 'foreground'; sticky?: boolean; heading?: string;
  stackBelow?: 800 | 1100; className?: string }): JSX.Element
```
`value: null` presses nothing (SP5 Ask before a conversation is open). `testId` overrides an item's `data-testid` (SP5 keeps `ask-conv-<id>`). `heading` draws a group label above the items (12/16 500 muted, `px-2.5 pb-1`) and names the group through `aria-labelledby`; a page with several groups (SP5 Clauses Jurisdictions and Tags, Ask Today and Earlier) renders one `SubNav` per group. Item labels truncate on one line with the full text in `title`.
Vertical, gap 2; the caller sets the width (Settings 220, Admin 228, Clauses 220, Ask 280, Shared people 300). Item md 36px / sm 34px, px 10, gap 10, radius 8, 14px; `idleTone="muted"` (Settings, Admin): idle muted 500; `foreground` (Clauses, people, Ask): idle foreground 400, selected 500. With `avatar` the item is 40px (28px avatar); with `description` it is two lines (14/20 500 over 12/16 muted, py 8). Count = `CountPill inline` at the end. Hover and selected: `bg-accent text-foreground`. `mode="links"`: `<nav>` of router links with `aria-current="page"`; `mode="filter"`: `role="group"` of buttons with `aria-pressed`. `sticky`: `sticky top-0` above the stacking width. At or below `stackBelow` px (default 800; SP7 Admin passes 1100, the artboard's break) the list wraps into a horizontal row (canvas Settings/Admin) and `sticky` is off.

### 6.19 CardGrid and CreateTile (new)
`CardGrid(p: { min?: 280 | 300; gap?: 12 | 16; children: ReactNode })` (defaults 300, 16) = `grid grid-cols-[repeat(auto-fill,minmax(<min>px,1fr))]`, one column at ≤800px. Two exported classes: `stretchedTarget`, for the card's title control, a link or a `<button>` (SP7 drawer cards), whose `::after` covers the nearest `relative` ancestor (radius inherited) and carries the focus halo; and `interactiveCard`, for the card (`relative`, hover border `foreground/22` + `shadow-md`), used together with `stretchedTarget` on its title. Other controls in the card sit above the cover with `relative z-[1]`. `CreateTile(p: { icon: LucideIcon; title: string; description?: string; minHeight?: number; onClick?: () => void; to?: string })`, `minHeight` default 196 (Workspaces passes 214): 1px dashed `--border`, radius 14, transparent, padding 20, gap 12, centred; 40px icon tile radius 10 with 1px border, `bg-outline-bg`, `shadow-xs`; title 14/20 500; description 12/16 muted; hover `bg-accent`, border `foreground/25`. A real button or link named by `title`.

### 6.20 KebabMenu (new) and dropdown-menu (restyle)
```ts
type KebabItem = { id: string; label: string; icon?: LucideIcon; onSelect?: () => void; to?: string; params?: Record<string, string>;
                   destructive?: boolean; disabled?: boolean; separatorBefore?: boolean; description?: string }
export function KebabMenu(p: { label: string; heading?: string; items: KebabItem[]; size?: 'sm' | 'md';
  triggerVariant?: 'ghost' | 'outline'; align?: 'start' | 'end' }): JSX.Element
```
Trigger: 32px (sm) or 36px (md) icon button, ghost in `text-muted-foreground` (outline in Clauses), `MoreHorizontal` icon (canvas: three of four screens; the viewer's vertical dots align to it), named by `label` ("More actions for Contracts"). Menu, also the new `dropdown-menu.tsx` defaults: width 208, padding 4, radius 10, 1px border, `bg-popover`, `shadow-md`; `heading` 12/16 500 muted, px 8 py 6, truncated, `dir="auto"`; item 32px, px 8, gap 8, radius 6, 14px, 16px icon; separator 1px `-mx-1 my-1`; destructive item `text-destructive` with `bg-destructive/10` on focus and hover. `description` adds a 12/16 muted second line under the label (the item grows to fit) and joins its `aria-describedby`: SP4 states the legal-hold reason on disabled items. Order: drawn actions, kept actions (9.5), separator, destructive. Radix supplies keyboard, `aria-haspopup`, `aria-expanded` and focus return; `align="end"` mirrors in RTL. `ui/shadcn/context-menu.tsx` takes the same content, item, separator and destructive styles, so right-click menus (SP3 rows and tiles) match.

### 6.21 InspectorPane and PropertyList (new)
`InspectorPane(p: { 'aria-label': string; header?: ReactNode; tabs?: { value: string; label: string; content: ReactNode }[]; value?: string; onValueChange?: (v: string) => void; children?: ReactNode; width?: 340 | 380 | 440; columns?: number; stacked?: boolean; footer?: ReactNode; padding?: 16 | 20 })`. An `<aside>` with `border-s` and `bg-background`; header padding 16 (or `padding`); tabs = `TabsList fill` in a band `py-3 px-4` with border-b (`dense` when 4 or more tabs; `columns` passed through to `TabsList`, SP4's two rows of four); the body scrolls; sections padding 16 (or `padding`; SP5 Clauses uses 20), gap 8, separated by border-b; `footer` is pinned under the body with `border-t` (SP5 Clauses actions). At ≤900px it stacks below the main content (`border-s-0 border-t`, full width); `stacked` forces that layout regardless of the viewport, for a pane that measures its own container (SP4 inside the Quick look modal). Files 340 (SP3), viewer 380 (SP4), Clauses 440 without tabs (SP5); the Admin drawer (SP7) is a `Sheet` (6.26), not an `InspectorPane`.
`PropertyList(p: { items: { id: string; label: ReactNode; value: ReactNode; ltr?: boolean }[]; labelWidth?: 96 | 104; heading?: string })`: a `<dl>`; rows `grid grid-cols-[96px_minmax(0,1fr)] gap-3 py-[7px]` with border-b except the last, 14/20; `dt` muted; `dd` `[overflow-wrap:anywhere]`, `dir="ltr"` when `ltr` (hashes, emails) else `dir="auto"`; heading 14/20 500 with 4px below.

### 6.22 CharCountTextarea (new)
`CharCountTextarea(p: { id: string; label: string; value: string; onChange: (v: string) => void; max: number; rows?: number; placeholder?: string; disabled?: boolean; onBlur?: () => void })`, `rows` default 4. Label row: label 14/14 500 at the start, counter "{n} / {max}" 12/16 muted `tabular-nums` at the end (gap 8 to the field). Textarea: `py-2 px-3`, radius 8, 1px `--input`, `bg-outline-bg`, `shadow-xs`, 14/20, `resize-y`, `dir="auto"`. Count = Unicode code points (`Array.from(value).length`). No `maxLength` and no truncation (the canvas slices at 500, but the server accepts 4096 bytes and other clients write descriptions): over the limit the counter turns `text-destructive`, the field gets `aria-invalid`, and the owner disables Save, so nothing is cut silently. The visible counter is `aria-hidden`; an `sr-only` `aria-live="polite"` line speaks at max − 20, at max and when over. Document descriptions use `max={500}` (SP3, SP4).

### 6.23 KpiCard (extend; 1 caller)
Adds `density?: 'default' | 'compact'`, `tone?: DotTone`, a static target (no `href`/`onClick` renders a `<div>`), and makes `icon` optional in both densities (default without an icon drops the icon tile; compact draws the tone dot instead). Default is unchanged; Reports (SP5) reuses it without an icon or sparkline (padding 18/20, gap 10, label 14 500 muted, value 28/32 600 −0.025em tabular, note muted). Compact (Tasks, SP2): padding 14/16, row, gap 12; 36px `bg-muted` tile holding an 8px dot in `tone`; value 22/26 600 tabular over label 12/16 muted, then the `hint` line (12/16 muted) when given (SP2's "first 100 open tasks" note). `value: undefined` stays the loading state and `isError` the failed state in both. Skeleton and `kpi-failed` states apply to both. The Admin overview strip (one card with cells) is page-local to SP7.

### 6.24 ConfirmDialog, TypedConfirmDialog, Dialog (restyle; 28 + 2 callers, plus every `ui/Dialog` caller)
`AlertDialogContent`: width 440 (max `calc(100vw-32px)`), padding 24, radius 14, 1px border, `bg-background`, `shadow-lg`; overlay `bg-black/50`; title 18/24 600; description 14/20 muted, gap 8; footer `mt-5 flex flex-wrap justify-end gap-2`, Cancel (outline) then the action (destructive or primary). `description` widens to `ReactNode`; new `cancelLabel?: string`. Destructive confirms open with focus on Cancel; Esc cancels; focus returns to the opener.
The base dialog (`ui/shadcn/dialog.tsx` `DialogContent`, which the `ui/Dialog.tsx` compat shim wraps) takes the same frame, overlay, title, description and footer metrics, with `width?: 440 | 480 | 560` on `DialogContent` (default 440; the shim maps its `size` to it; SP6 TOTP set-up 480), centred with `inset-x-0 mx-auto` (no `translate-x`, RTL-safe) and a ghost sm close button at the inline end; its props and test ids are unchanged, so SP5's clause dialogs and SP6's TOTP and passkey dialogs inherit it.

### 6.25 Toast with Undo (`lib/notify.ts` + Toaster restyle)
`notify.success(message: string, opts?: NotifyOpts)`, plus `notify.error`, `notify.info` and `notify.warning` (TriangleAlert `text-warning-strong`; SP2 Empty trash's skipped-items report), all taking `NotifyOpts = { description?: string; undo?: { onUndo: () => void | Promise<void>; label?: string }; action?: { label: string; onClick: () => void }; duration?: number }`; a thin wrapper over sonner, so existing `toast.*` calls keep working. `description` is a 13/18 muted second line (SP2: "An administrator can still recover it"). `action` is a plain button in the Undo slot for a forward step that undoes nothing (SP2 Restore's "Open"); a toast carries `undo` or `action`, not both. Toaster in `main.tsx`: `richColors` off; card look (`bg-card`, 1px border, radius 14, `shadow-lg`, `py-3 pe-3 ps-4`, gap 12, max-width 440, offset 24px); 16px leading icon (CircleCheck `text-chart-2`, CircleAlert `text-destructive`, Info muted); Undo = outline sm; close = ghost sm icon "Dismiss". Bottom-end: `bottom-right` in LTR and `bottom-left` in RTL (from `useDirection`, `dir` passed through). Duration 4000ms, 8000ms when Undo or an action is offered; sonner pauses on hover and focus. Undo runs the inverse call and reports its own result.

### 6.26 Sheet (restyle; logical sides)
`ui/shadcn/sheet.tsx` gains `side: 'start' | 'end'` (`start-0` / `end-0`, slide from the inline start or end with an `rtl:` counterpart; the shipped `right` slides from the physical right under RTL), `width?: number` (px; default 400, always `max-w-full`) and `padded?: boolean` (default true; false lets the content own its section padding, SP7 drawer). `left` and `right` stay for current callers. Frame: `bg-background`, the inline-side border (`border-s` for end, `border-e` for start), `shadow-lg`, overlay `bg-black/50`; the close button is ghost sm 32px at the inline end of the header. Radix traps focus, Esc closes, focus returns to the opener. Users: SP3 folder tree at ≤1280px (start), SP4 versions (440) and insights (720) (end), SP5 Ask history below 1101px (start, 320), SP7 admin drawer (end, 460, unpadded).

## 7. Considered and not shared in SP1

| Candidate | Why not here | Built in |
|---|---|---|
| Unsaved-changes bar | one canvas screen (My settings) | SP6 builds it reusable at `shared/UnsavedChangesBar.tsx`; SP7 or later admin forms import it from there (no SP1 change) |
| Filter chips | pill toggles appear only on Integrations; Ask's suggestions are outline Buttons with wrapping text (`h-auto min-h-9 px-3.5 py-2 whitespace-normal text-start font-normal`) | SP7, SP5 |
| Tag chips, AI suggestion callout, activity timeline, version list | domain pane pieces: SP3 restyles `TagEditor`, `TagSuggestionsPanel`, `VersionHistory`; SP4 reuses them | SP3 |
| Explorer command bar and status bar | Files only | SP3 |
| Progress and breakdown bars | restyled in step 1 (`shadcn/progress`, `dashboard/BreakdownBars`); reused as they are (6px track, `chart-1` fill) | none |

## 8. Shell

### 8.1 Header (`layout/app-topbar.tsx`)
Height, padding, start cluster (rail toggle, divider, breadcrumb) and the end-cluster order (search, tasks, notifications, language, theme, divider, account; gap 8) stay as step 1 built them.
- **Search.** The inline input, its recents/saved dropdown and the separate `/search` icon button become one trigger. From 1181px: a 260×36 outline button (10 of the 12 artboards that draw it; Dashboard and Workspaces draw 280), 1px `--input`, `bg-outline-bg`, `shadow-xs`, `ps-3 pe-1.5`, Search 16px muted, "Search documents…" 14px 400 muted at the start, `Kbd` with `shortcutLabel('K')` and `dir="ltr"` at the end. Below 1181px: a 36px ghost icon button with the same name. Both open the palette (8.2). Test id `header-search-trigger`. This supersedes the step-1 ruling that kept an `<input>` for type-to-search (typing now happens in the palette, which focuses its input on open) and keeps the C1 intent: phones reach full search through the palette's first item.
- **Tasks.** The count badge is kept (a working feature; the canvas draws a plain icon). The control becomes a router `Link` styled as a 36px ghost icon button (SquareCheck), same names (`tasks_badge.none`, `tasks_badge.with_count`) and test ids (`my-tasks-badge`, `my-tasks-count`). Badge in the canvas notification style: absolute top 3px and inline-end 3px, 18px pill, 2px `--background` ring, 10/14 600, `99+` cap, `aria-hidden`. The bell's badge gets the same style; the bell is otherwise unchanged.
- **Language.** Languages icon + native label ("English" / "العربية") + chevron from 1181px; icon + chevron at 801–1180px (step-1 I1, the header overflowed with the label); not in the header at ≤800px (it stays in the mobile sheet footer). Options are English and Arabic only, everywhere, from one rule: SP1 exports `visibleLocales(current: string): Locale[]` from `src/i18n` (the gate that lives inside `LanguageSelector` today moves there), and the header, the mobile sheet, SP6's sign-in top bar and SP6's Preferences select all call it; French is not offered. Arabic stays behind `VITE_INCOMPLETE_LOCALES` (shown only when the flag is set or Arabic is the current language) until SP6 lands the last auth copy in ar. Default: SP6's last task removes the gate for ar, so Arabic is visible in the picker by default from then on; every SP ships its ar strings, so no sweep is needed. The user may override at review.
- **Account.** The dropdown is kept: the canvas's plain Settings link would leave every non-admin without sign-out (the canvas puts Sign out only on the Admin page). Trigger: 32px circle `bg-muted`, initial 12px 600, name "Account: {name}" (`a11y.account_menu_named`; the hydrating name is unchanged). Menu: name 14px 500 and email 12px muted (`dir="ltr"`), "My settings" → `/settings`, separator, "Sign out" (destructive). Test id `user-avatar-button` kept.
- **Breadcrumb.** Unchanged, except routes with `homeCrumb: 'icon'` render Home as an icon-only link named "Home".

### 8.2 Command palette (`ui/CommandPalette.tsx`, restyled; mounted once in `AppLayout`, both shell modes)
- **Opening:** the header trigger; Ctrl/⌘+K anywhere (toggles); `/` when focus is not in an input, textarea, contenteditable, combobox, listbox, dialog or `.cm-editor` (the guard moves here from the header). This removes the step-1 bug where the shortcut focused a hidden input at 641–800px.
- **Frame:** Radix Dialog (focus trap, `aria-modal`, Esc closes, focus returns to the opener) around cmdk. Width 560 (max `calc(100vw-32px)`), 15vh from the top, radius 14, 1px border, `bg-popover`, `shadow-lg`, overlay `bg-black/50`; centred with `inset-x-0 mx-auto` (no `translate-x`, RTL-safe); at ≤800px `inset-x-4 top-4`. Input row 48px with Search 16px, 14px text, border-b, `dir="auto"`; list max-height 384, padding 8; group heading 12/16 500 muted, px 8 py 6; item 36px, px 8, gap 8, radius 6, 14px, highlighted `bg-accent`; footer 40px, border-t, 12px muted key hints (↑↓, ↵, Esc as `Kbd`, `dir="ltr"`).
- **Empty query:** Recent searches (local `lib/recentSearches`) with per-item "Save search" and "Remove"; Saved searches (`listSavedSearches`) with "Remove from saved"; Go to (built from the sidebar's `NAV_GROUPS`, exported for this, with the same role filter, so members no longer see Admin); footer link "Manage saved searches" → `/saved-searches`. These are every action of today's `SearchDropdown`.
- **With a query:** first item "Search all documents for “{q}”" (Enter default; records a recent search; → `/search?q=`); from 2 characters the `/search/suggest` groups Recent, Documents, Tags (→ `/search?tag=`), People (→ `/search?author=`) as today, with pluralised counts (replaces "doc(s)"); the no-match row appears only after the fetch settles.
- All strings via `t()` (`palette.*`); test ids `command-palette`, `command-palette-input`, `command-palette-list`, `suggest-group-*`, `suggest-*` kept. `components/search/SearchDropdown.tsx` is deleted once its actions live in the palette, with its tests retargeted.

### 8.3 Sidebar and rail (`layout/app-sidebar.tsx`, `layout/app-layout.tsx`, `store/uiStore.ts`)
- **Brand row:** bottom border removed (canvas); padding 0 16, gap 10. `BrandMark` (`layout/brand-mark.tsx`) draws lucide `Files` instead of `Database`, as every artboard does; SP1 owns the glyph, SP6 adds only its `size` and `tone` props for the sign-in panel.
- **Collapsed rail:** 64px (canvas; was 56) for the global toggle and the per-route default alike; layout offset `shell:ps-16`. Nav items 40×32 centred; labels visually hidden (names stay); group labels hidden; groups separated by `border-t` + 12px top padding; brand shows the tile only; smart folders hidden as today. Radix Tooltip (inline-end side, 300ms) on hover and keyboard focus replaces the native `title` (hand-back 5.7).
- **Per-route default:** a route with `staticData.rail: 'collapsed'` starts collapsed. SP1 sets it, with `homeCrumb: 'icon'`, on `routes/_authenticated/workspaces/$workspaceId/index.tsx`. On such a route the header toggle writes `railOverrides[railRouteId]` (new persisted `Record<string, boolean>` in `uiStore`); elsewhere it flips `sidebarCollapsed` as today. `useRailCollapsed()` returns `railOverrides[railRouteId] ?? (rail === 'collapsed' || sidebarCollapsed)` and feeds the rail, the layout offset and the toggle's name.
- **My settings:** the sidebar item and the account menu point to `/settings` (today's hub, which links to security and notifications, so nothing is lost; today the sidebar goes to `/settings/security`); the item is active on `/settings` and `/settings/*`. SP6 turns the hub into the tabbed page (`?section=profile|preferences|notifications|security`) and keeps `/settings/security`, `/settings/notifications` and the MFA routes reachable as deep links. SP1 adds no route.
- **≤800px:** the Sheet drawer stays (the canvas wraps the nav into a top row; the drawer is better and carries the language control).

### 8.4 Bare shell (full-bleed escape)
`staticData.shell: 'bare'` makes `AppLayout` render only the skip link, the palette and `<main id="main-content">` filling the viewport with no padding; the route owns its header and layout. Its children still include the global `UploadProgress` and `DuplicateUploadDialog` from `_authenticated.tsx`, and the Toaster stays global in `main.tsx`. No rail, no topbar, no bell. SP4 opts the document route in together with its own header (Back, Close, theme toggle). SP1 ships the mechanism with tests only, so no route loses its navigation.

## 9. Conventions for SP2–SP7

### 9.1 Page layout
A rebuilt page is `PageLayout` → `PageHeader` → toolbar → `ResultSummary` → content. Toolbar order, start to end: `SegmentedControl`, `SearchInput`, `flex-1` spacer, sort `Select` (with a "Sort by" label hidden at ≤800px), `ViewModeToggle`. Gap 20px between blocks; padding from `AppLayout` (24px, 16px at ≤800px); no max-width, except form columns capped at 760px. Card lists use `CardGrid`; data lists use `DataTable`; multi-pane pages (Clauses, Files, Ask) put the panes inside one card (radius 14) with 1px dividers and stack them at ≤900px.

### 9.2 Page header
One `h1` per page. The lead is one sentence. At most one primary button, at the inline end; secondary actions are outline; a More menu (`KebabMenu`, outline, md) comes last. Object pages (a workspace) use the rich variant with the object's badges in `titleAddon` and people in `aside`.

### 9.3 Table density
`comfortable` (60px) for rows with a two-line name cell (tile, name, meta): Workspaces list, Shared, Trash, Tasks list. `regular` (52px) for one-line data rows (Reports summary). `compact` (42px) for explorer and dense admin lists. Selection column first, name column next, actions column last; numbers end-aligned and tabular.

### 9.4 Hidden for now (no backend)
One mechanism, `src/lib/capabilities.ts`:
```ts
export const CAPABILITIES = {
  // 'files.zipDownload': { enabled: false, backlog: 'BB-301' },
} as const satisfies Record<string, { enabled: boolean; backlog?: string }>
export type Capability = keyof typeof CAPABILITIES
export function can(cap: Capability): boolean
export function Capable(p: { cap: Capability; children: ReactNode; fallback?: ReactNode }): ReactNode
```
- A control without backend support is not rendered (hidden, not disabled: disabled reads as "not allowed for you"), and copy that would mention it is left out.
- No ad-hoc booleans, env checks or comments for this; every case is a key here, named `<area>.<feature>`.
- Every `enabled: false` key names a backlog id. A unit test checks that each id appears in `docs/superpowers/specs/redesign-backend-backlog.md`, which already exists (written when the seven specs were consolidated) with the columns `id | SP | feature | backend needed | capability key / hidden control` and every row of the seven specs. Ids come in one block per sub-project, `BB-<SP><nn>` with a two-digit serial: SP1 `BB-101…` (none used), SP2 `BB-201…`, SP3 `BB-301…`, SP4 `BB-401…`, SP5 `BB-501…`, SP6 `BB-601…`, SP7 `BB-701…`; an id is never reused or renumbered. Each SP plan only updates its own rows (status, shape changes, a new row at the end of its block); a row that turns out to be a defect points at the file's Defects section (`DEF-nn`).
- Partial support (for example a sort key the API lacks) is a capability too. Shipping the backend flips the key in the same PR that wires the client. Role gating stays separate (`roles` on nav items, route guards).
- Deployment configuration is not a capability: the Terms and Privacy URLs and the default sign-in tenant (SP6) come from the deployment's configuration (`VITE_TERMS_URL`, `VITE_PRIVACY_URL`, `VITE_DEFAULT_TENANT`), are never hard-coded, and when unset the page simply omits the line or leaves the field empty. They need no backlog id.

### 9.5 Kept features without a design
Each SP spec has a "Kept features" table (feature → pattern → place). Patterns, in order of preference:
1. **More menu**: object actions the canvas omits go into the object's `KebabMenu` after the drawn items (viewer: Compare, Declare record, WORM lock, Merkle verify; workspace: Settings).
2. **Extra tab or segment**: whole views the canvas omits are appended after the drawn tabs in the same `Tabs` or `SegmentedControl` (Tasks "Approvals", Reports "Custom report", viewer Entities, Relationships, Workflow, Signatures).
3. **Extra card or section**: panels and settings the canvas omits are appended after the drawn cards, in the same card frame (passkeys, notification snooze and do-not-disturb, smart folders in the rail).
4. **Banner**: page state that must be seen (legal hold, processing or OCR failure, route suggestion) sits full width directly under the page header.
A feature never survives only as a keyboard shortcut or a URL.

### 9.6 Bidi isolation
- Always `dir="ltr"`: emails, tenant slug, URLs, IDs and short IDs, checksums, API keys, IP addresses, keyboard shortcuts (`Kbd`), MIME types, standalone file extensions, code.
- Always `dir="auto"` per value (or `<bdi>` inside a sentence): names of documents, files, folders, workspaces, people and tags; descriptions, comments, search queries; every free-text input and textarea. (The canvas's sample workspace name mixes Latin, CJK and Hebrew; React already escapes it.)
- Numbers, sizes and dates come from `lib/formatters` (sizes are already LRI/PDI-isolated); in mixed runs wrap them in `<bdi>`.
- Where markup cannot go (an `aria-label`, a `title`, a chart label, a sentence built for a toast or highlight), wrap the value with `isolate(s: string): string` from `src/lib/bidi.ts` (U+2068 FIRST STRONG ISOLATE … U+2069 POP DIRECTIONAL ISOLATE). SP1 creates and tests it; SP2–SP7 import it and never define their own.
- Direction-bearing icons mirror (`rtl:-scale-x-100` or `DirectionalIcon`): chevrons, back/forward/up, pagination, panel toggles. Sort and up/down arrows do not. Panes are ordered start to end in the DOM; drawers and toasts open from the inline end; progress fills from the inline start.

### 9.7 Numbers, dates, plurals
Only `formatNumber`, `formatPercent`, `formatFileSize`, `formatDate`, `formatDateTime`, `formatRelativeTime` (all on `intlLocale()`, Latin digits); `tabular-nums` for counts in tables, segments and KPIs. Relative day labels ("Today", "Tomorrow") come from `Intl.RelativeTimeFormat` with `numeric: 'auto'`, not string tables; state words such as "Overdue" are catalogue strings. Plural strings use i18next count keys with all six Arabic forms (`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`).

### 9.8 Strings
New keys live in `common`: `table.*`, `selection.*`, `filters.*`, `segment.*`, `palette.*`, `account.*`, `lifecycle.*`, `actions.view_grid|view_list|clear_search`. en and ar land in the same commit (the catalogue-parity test fails otherwise). The generic list strings every list page uses are SP1's: `filters.showing` "Showing {{shown}} of {{total}}" / "عرض {{shown}} من {{total}}", `filters.n_items` (plural) "{{count}} item" · "{{count}} items" / zero "{{count}} عنصر" · one "عنصر واحد" · two "عنصران" · few "{{count}} عناصر" · many "{{count}} عنصرًا" · other "{{count}} عنصر", and `filters.clear` "Clear filters" / "مسح عوامل التصفية" (the `ResultSummary` button); pages reuse them instead of page-local copies.

### 9.9 Test ids and tests
Test ids are kebab-case; shared components default `data-testid` to their kebab name and accept an override; pages use `<page>-<element>`; every existing id named in this spec stays. Tests query by role and accessible name first and use test ids only for structure without a role. Each component has `src/components/**/__tests__/<Name>.test.tsx`.

## 10. Testing and verification

- **Unit** (vitest, Testing Library, user-event), per component: every state section 6 names (selected, pressed, disabled, loading, empty, error, over limit, indeterminate); accessible names (counts in names, "Select all", "Select {name}", "Account: {name}"); keyboard (Space, Enter, Esc, arrows where stated); RTL (rendered under `dir="rtl"` with `DirectionProvider`: logical classes, DOM order, Switch thumb direction, toast position); `expectNoAxeViolations`, moved from `src/test/a11y.test.tsx` into `src/test/axe.ts`, run in light, dark (`.dark` wrapper) and RTL.
- **Lifecycle:** a table test over the eight states, `LIFECYCLE_STATE_*` inputs, `published`, unknown and empty; ring colours equal badge tones; en and ar labels exist.
- **Shell:** `AppLayout` in app and bare modes; rail default, per-route override and global toggle; tooltip on keyboard focus; palette opening (trigger, Ctrl+K, `/`, the editable-target guard), groups, role-filtered Go to, save/remove/unsave actions, the Search-all item, Esc and focus return; tasks link and badge; account menu items and targets.
- **Capabilities:** every `enabled: false` key has a backlog id present in the backlog document.
- **E2E** (Playwright on the built preview; recipe in the step-1 hand-back §2: Chromium libraries extracted locally and exported through `LD_LIBRARY_PATH`, `VITE_GATEWAY_URL=http://127.0.0.1:1` for both build and run, preview on 4173, locale through the `dms_locale` cookie): un-fixme journey 40 (palette); retarget 41 (saved searches through the palette), 71-keyboard (Ctrl+K opens the palette), 70-a11y (shell with the palette open, light, dark, RTL), 72-rtl-geometry and i18n-rtl-shell (collapsed rail, palette centring, badge corners), 01-login. No journey is deleted.
- **Screenshots** in the SP1 hand-back: header with the palette open, the collapsed rail on a workspace, the account menu; 1440, 1180 and 390 px; light, dark, RTL.
- **Later SPs** verify each rebuilt page with a Playwright journey on mocked APIs and an axe pass in light, dark and RTL at 1440, 1180 and 390 px, attach screenshots to their hand-back, and pass the same gates: `tsc`, lint (with `lint:rtl`), vitest, build, Playwright, catalogue parity.
- **New journey numbers** (existing files stop at 58, then 70–72), fixed so specs written in parallel cannot collide: SP2 `59-list-pages`; SP3 `60-workspace-explorer`; SP4 `61-document-viewer`; SP5 `62-ask-chat`, `63-clauses-library`, `64-reports-overview`; SP6 `65-sign-in-steps`, `66-my-settings`; SP7 `67-admin-hub`, `68-integrations-catalogue`. 69 is free; a later journey takes 73 upward.

## 11. Backend backlog

SP1 adds none (its block `BB-101…` stays empty). Everything the shell uses exists: `/search/suggest`, saved-search CRUD, `listMyTasks`, the notifications unread count, `PATCH /auth/me/locale` (en and ar). The backlog document `docs/superpowers/specs/redesign-backend-backlog.md` already exists with every row of SP2–SP7 and the defects found while writing the specs; SP1 creates the capability map (9.4) and the test that ties its keys to that document, and each later SP plan updates its own rows.

## 12. Migration order (one commit each; en + ar strings inside each)

1. Foundations: the four tokens and their contrast pairs; `DirectionProvider`; `src/test/axe.ts`; `lib/capabilities.ts` and its test against the existing backlog document; `lib/bidi.ts`; `visibleLocales()`; `intlLocale` export, `formatNumber`, `formatPercent`, the Intl lint rule, the `MONTH_LABEL` fix; `filters.showing`, `filters.n_items`, `filters.clear`.
2. Lifecycle map: `lib/lifecycle.ts`, `lifecycleStateLabel` delegation, derived `LIFECYCLE_COLORS`, the `lifecycle.active` relabel; dashboard ring tests updated.
3. Badge restyle, `StatusBadge`, `LifecycleBadge`, `CountPill`.
4. `Checkbox`, `Switch`, `Select` restyle.
5. `SegmentedControl`, Tabs restyle, two-button `ViewModeToggle`.
6. `SearchInput`, `ResultSummary`, `PageLayout`, `PageHeader` rich variant.
7. `EmptyState` restyle, `CardGrid` and `CreateTile`.
8. `DataTable` extension (including `footer`, `getRowTestId`, `frame`, `RowComponent`, `rowFocus`, `virtualize`, `hideBelowContainer`), `SelectionBar`, `BulkActionBar` on `SelectionBar`.
9. `FileTypeTile` (sizes up to 52, `fileKindIcon`, `fileKindColor`) and `FileIcon` colours, Avatar sizes and `initialsOf`, `AvatarStack`.
10. `KebabMenu` and the dropdown-menu and context-menu restyles; `InspectorPane` and `PropertyList`; `CharCountTextarea`; `KpiCard` compact and optional icon.
11. `ConfirmDialog`/`AlertDialog` and `ui/Dialog` restyle; `Sheet` logical sides; `lib/notify.ts` (with `warning`, `description`, `action`); Toaster restyle with the RTL position.
12. Shell A: `route-shell.ts` (with `flush`), bare mode, `useRailCollapsed` and `railOverrides`, the 64px rail with Radix tooltips, brand row and the `Files` glyph; rail default and Home icon on the workspace route.
13. Shell B: palette restyle, Dialog, i18n, role-filtered Go to, recents and saved searches, mounted in `AppLayout`; the header search trigger; inline input and `SearchDropdown` removed; journey 40 un-fixme'd, 41 and 71 retargeted.
14. Shell C: tasks link and badges, account menu and the `/settings` target, sidebar My settings target, language label.
15. E2E retargeting (70, 72, i18n-rtl-shell, 01), screenshots, hand-back.

## 13. Risks

- **Global restyles reach pages not yet redesigned** (Badge 62 callers, Select 29, EmptyState 28, confirm dialogs 30, dropdown menus 9). Tolerated as step 1 tolerated its token change: behaviour does not change, and the hand-back carries a screenshot sweep of the ten most-used routes.
- **"Active" becomes "Approved"** on every badge, filter and legend at once. Wire values and query syntax are unchanged (`approved` already parses); users who learned "Active" see a new word, so the release notes say so.
- **Five ring colours change on the dashboard.** In light, `--chart-1` (retained) and `--chart-5` (in review) are both orange; labels, the legend and the hidden data table carry the meaning, and the two states rarely appear together.
- **No more typing straight into the header.** Mitigated by the 260px trigger, Ctrl+K, `/` and the palette's Search-all item; journey 41 keeps saved searches covered.
- **Rail changes:** collapsed width grows 56 → 64px, and workspace pages open with the rail collapsed before SP3 rebuilds them (accepted: canvas shell behaviour; the user's choice per route is remembered).
- **Radix Checkbox is a `button role="checkbox"`:** forms need `name`, and tests that query `input[type=checkbox]` switch to roles as pages migrate.
- **Sticky table headers need `maxHeight`**; a page that expects a sticky header under page scroll must opt in (6.8).
- **Arabic stays hidden** in production builds until SP6's last task lifts the gate (8.1); pages not yet rebuilt by then show their ar strings as they are today, and SPs keep shipping ar strings so no sweep is needed.

## 14. Open questions (for the user)

None left. Decided by the user on 2026-10-27: Arabic uses the word يُوافِق (agree / approve) for approval everywhere, in its grammatical forms: the status "Approved" is «موافق عليه», the action "Approve" is «موافقة» (as `workflow.approve` already says), "Submit for approval" is «إرسال للموافقة». «معتمد» and «اعتماد» are not used.

## 15. Amendments folded in from SP2–SP7

Each is specified in the section named, not here; the requester is in brackets.
- `SegmentOption.testId` (6.3) [SP2]; `collapseLabels` and `disabledReason` (6.3) [SP4].
- `TabsList` / `InspectorPane` `columns` (6.4, 6.21) [SP4]; `InspectorPane` `stacked` [SP4], `footer` and `padding` [SP5] (6.21).
- `ViewModeToggle` `size: 'sm'` and `order` (6.5) [SP3].
- `ResultSummary` `size: 'sm'` (6.7) [SP5].
- `DataTable` `footer` and `getRowTestId` [SP2]; `frame`, `RowComponent`, `rowFocus`, `virtualize`, `hideBelowContainer` [SP3] (6.8).
- `BulkActionBar` retired by SP3 once its actions live in the explorer (6.9) [SP3].
- `FileTypeTile` size 52 and `fileKindIcon` [SP3]; `fileKindColor` [SP3, SP5] (6.15).
- `SubNav` item `testId`, `heading`, label truncation, nullable `value` [SP5]; `stackBelow` [SP7] (6.18).
- `stretchedTarget` exported apart from `interactiveCard`, usable on `<button>` (6.19) [SP7].
- `KebabItem.description` [SP4]; `context-menu.tsx` restyled like `dropdown-menu` [SP3] (6.20).
- `KpiCard` `icon` optional [SP2, SP5]; compact keeps the `hint` line [SP2] (6.23).
- `ui/Dialog` base restyled to the ConfirmDialog frame with `width` (6.24) [SP6].
- `notify.warning` and `description` [SP2]; `action` for SP2's Restore "Open" (6.25) [SP2].
- `Sheet` `side: 'start' | 'end'`, `width`, `padded` (6.26) [SP7].
- Token `--canvas` (4) [SP4]; route `staticData.flush` (4) [SP5].
- `BrandMark` draws `Files` (8.3) [SP6]; `visibleLocales()` shared export and the Arabic gate lifted in SP6's last task (8.1) [SP6].
- Backlog id blocks `BB-<SP><nn>` and the existing backlog file (9.4, 11) [SP3, SP6]; deployment configuration is not a capability (9.4) [SP6].
- `lib/bidi.ts` `isolate()` owned by SP1 (9.6) [SP5].
- `filters.showing`, `filters.n_items` (and `filters.clear`) in SP1's common catalogue (9.8) [SP2].
- Journey numbers per SP (10) [SP6].
- `UnsavedChangesBar`: SP6 builds it in `shared/`, SP7 imports it; no SP1 component (7) [SP6, SP7].
