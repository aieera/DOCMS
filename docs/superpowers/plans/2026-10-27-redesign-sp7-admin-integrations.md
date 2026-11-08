# SP7 Admin Hub and Integrations Catalogue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/admin` (hub: search, pins, drawer, overview strip) and `/integrations` (status catalogue) to the canvas on today's backend, keeping all 30 admin areas and every integration with a working setup surface, plus the mechanical primitive sweep of the ~80 admin sub-routes.

**Architecture:** Two typed lists (`components/admin/hub/catalogue.ts`, `components/integrations/catalogue.ts`) drive cards, counts, search, drawer, pins and role gating. Route files stay thin (`validateSearch` plus props into page components) so URL state is unit-testable. Integration status is composed client-side from nine silent calls behind one hook shaped like the future BB-702 aggregate. Shared parts come from SP1 by exact name; `FilterChip` is the only new shared component.

**Tech Stack:** React 18, TanStack Router/Query, zustand `persist`, Radix (via SP1 Sheet/Checkbox/Switch), Tailwind 3.4 (logical utilities), i18next (`common`), vitest 4 + Testing Library + `expectNoAxeViolations`, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-10-27-redesign-sp7-admin-integrations-design.md` (binding companion: `…-sp1-foundation-shell-design.md` §6 and §15; backlog `docs/superpowers/specs/redesign-backend-backlog.md`, rows BB-701…709). Plan branch `feat/redesign-sp7-admin-integrations`, worktree `.worktrees/redesign-sp7`. Paths are under `web/` unless they start with `docs/`.

## Global Constraints

- Run commands from `web/`: `npx tsc --noEmit`, `npm run lint` (eslint + `lint:rtl` + utf8 + tenant), `npx vitest run <path>`, `npm run build`. Every task ends with tsc, lint and its vitest paths green and one commit (`feat(web): …` / `test(web): …`).
- No backend changes. Hidden controls are `CAPABILITIES` keys with a backlog id, never disabled buttons. Components call `can('<key>')` directly (not `<Capable>`) so tests stub it with `vi.mock('@/lib/capabilities')`.
- Strings: every SP7 key goes into namespace `common`, i.e. `public/locales/en/common.json` and `public/locales/ar/common.json`, both in the same task (spec §8; today's `admin.*`, `adm.*` and `integrations.*` keys already live there, and `admin.json` is an empty file; `src/locales/*.json` is legacy and unused); `src/i18n/__tests__/catalogue-parity.test.ts` must stay green. Plural keys carry all six Arabic forms (`_zero _one _two _few _many _other`, model: SP1 §9.8 `filters.n_items`); en carries `_one/_other`. Arabic copy follows the catalogue's terms (المستأجر, مساحات العمل); approval wording stays in the وافق family («موافق عليه», «موافقة», «إرسال للموافقة», never «معتمد»/«اعتماد»). Spec §8 is the string source; this plan names the rows each task adds and the few keys §8 omits.
- Logical Tailwind utilities only (`ms-/me-/ps-/pe-/start-/end-`); the artboard's 1101px break is written `min-[1101px]:`; 561px is `min-[561px]:`.
- Bidi: tenant slug, account ids, `host:port`, mark tiles and `Kbd` are `dir="ltr"`; names from data are `<bdi>`/`dir="auto"`; strings that cannot hold markup (aria-labels, toasts, dialog titles) interpolate `isolate(name)` from `@/lib/bidi`. Numbers via `formatNumber`; proto int64 counts arrive as strings, so always `Number(x)`.
- Canvas claims NOT carried over: "Sent as the X-Auth-Tenant-ID header" (the cell says "Used on the sign-in page"); the drawer's "recorded in Audit & SIEM" (the note is exactly "Changes here apply to everyone in your organisation." / "You have read-only access here."); "keep them in sync" for Google Drive/OneDrive; "give each workspace its own address" for email import. No page-level Sign out (avatar menu only).
- Test ids that must exist: `admin-card-<id>`, `admin-pin-<id>`, `admin-drawer`, `admin-drawer-link-<linkId>`; kept: `top-tab-*`, `tab-connections|envelopes|notifications|connectors`, `status-<provider>`, `connections-section` etc. on `/admin/integrations`. New page-local ids: `integration-card-<id>`.
- Tests per component: unit (vitest + Testing Library + user-event) and `expectNoAxeViolations` in light, dark and RTL where a task says so, written as `it.each(AXE_MODES)(…, async (mode) => expectNoAxeViolations(render(inMode(ui, mode)).container))` with `AXE_MODES` and `inMode` from `src/test/axe.ts`. Route-level tests live in `src/routes/__tests__/-<name>.test.ts(x)` (leading dash, as the step-1 tests do).
- SP1 names are consumed exactly; nothing is redefined or renamed here. SP6's `UnsavedChangesBar` is not adopted by any SP7 form.

## Spec deviations

1. **Namespace.** The corrected brief allows any namespace under `public/locales/{en,ar}/`; SP7 uses `common` for all of its keys because spec §8 says so, every existing admin and integrations string is there, the `admin` namespace file is empty, and the parity test and the Vitest setup (`src/test/setup.ts`) load only `common` plus SP4's `documents` and SP6's `auth` (no `admin`).
2. **No `xs` Button size.** SP1 §6 defines none, but SP7 says "ghost xs". Page-local: `size="icon-sm"` + `className="h-7 w-7"` (pin, copy) and `size="sm"` + `className="h-7 px-2"` (Retry); `cn` merges them.
3. **Hidden entries are keys only.** §5.6 says the lists are built "with these entries present". Areas and integrations with no route, copy or status source (Ask & search, Language, Outlook add-in, Slack, Dropbox, Teams, request tile, API docs, Learn more) get a capability key and honoured `capability` fields in `areaVisibleTo`/`visibleIntegrations`, but no list entry; the PR that ships BB-704…709 adds the entry and flips the key. Backlog rows say so (Task 14).
4. **Keys §8 omits** (added in the task that uses them, en + ar): `admin.hub.link_catalogue` ("Integration catalogue" / «فهرس التكاملات»), `admin.hub.nav_label` ("Setting areas" / «أقسام الإعدادات»), `admin.hub.pin` ("Pin" / «تثبيت»), `admin.hub.show_all` ("Show all settings" / «عرض كل الإعدادات»), `admin.overview.region` ("Tenant overview" / «نظرة عامة على المستأجر»), `integrations.filter.status_label` ("Status" / «الحالة»), `integrations.filter.category_label` ("Category" / «الفئة»); `integrations.description` changes to the artboard lead ("Connect SeDoc to the tools your team already uses, so documents arrive and leave without manual uploads."). Target lines for `smtp` ("Sending as {{detail}}") and `events` ("{{count}} active tokens") are plan decisions; §5.2 lists six formats only.
5. **Rules the spec leaves open:** search is token-AND over title, description and drawer-link labels; `?group=pinned` shows one Pinned block in pin order (with a query: its matches); `?group=all` is dropped from the URL; nav selection pushes history, typing and drawer close replace it; an `?open=` that is not a visible drawer area is dropped with `replace`; in "All" the Pinned block's cards use `admin-card-pinned-<id>` / `admin-pin-pinned-<id>` (the group copies keep `admin-card-<id>` / `admin-pin-<id>`) so ids stay unique; focus returns to the first `[data-area-id=<id>]`. ERP status: 200 is connected, any error is `unknown`.
6. **Route-link check by source scan.** "Every `to`+`search` resolves in the route tree" is tested by scanning the route source for `createFileRoute('/_authenticated<to>')` and each search value as a quoted literal; importing ~20 admin pages into one jsdom test is slow and risks import-time side effects. E2E 67 follows a real drawer link.
7. **`/connectors` shape.** The list returns `connector_type` (`google`, `m365`, `salesforce`), which the status model uses. `ConnectorsPage` (`admin/connectors.tsx`) reads a `provider` field the API never sends, so its tiles always say Available; not touched (out of scope), flagged in the hand-back.
8. **Route tests need the router mock.** New `src/test/routerMock.tsx` (Task 5) gives `Link` (anchor with a real href), `useNavigate` and `createFileRoute` (`(opts) => opts`, so a route file's `Route` is its options object: `Route.validateSearch`, `Route.beforeLoad`, `Route.component`) for the hub, drawer, catalogue and tab tests. It is a mock factory, not a second copy of SP5's `renderRouteAt` (a real memory router for page tests, reused by SP6): SP7's pages take their URL state as props, so no SP7 test needs a real router.

## Review Focus

1. A workspace `document_count` that arrives as a string (`"4"`) or as garbage: the Documents cell adds numbers (never "0212") and shows the failed cell for a non-finite term, never `NaN` (Task 6).
2. Browser storage that throws (private window) and stored pins naming areas that no longer exist or that the viewer cannot see: pinning works for the session, nothing throws, stale ids are pruned on the next write (Task 4).
3. `?open=` naming an area the viewer cannot see (compliance officer + `identity`; an operator area in a standard build), a direct-link area, or an unknown id: no drawer, param dropped, no crash (Task 7).
4. One of the nine status calls failing or hanging (ERP BFF 502 is the likely one), or all of them: the page renders; failed ids are `unknown`, never counted Connected, never offered "Connect"; "Couldn't check n" offers Retry (Tasks 8 and 9).
5. A search query that is only spaces, carries Arabic diacritics, or contains regex characters (`(`, `*`, `\`): spaces filter nothing, diacritics match either way, metacharacters are literal and never throw (Task 1).

## File Structure

| Path | Responsibility |
|---|---|
| `src/lib/searchText.ts` | `normalizeForSearch`, `matchesQuery` (shared by hub and catalogue search) |
| `src/components/admin/hub/catalogue.ts` | the 30 `ADMIN_AREAS`, `ADMIN_GROUPS`, `areaVisibleTo`, `visibleAreas`, `opensDrawer` |
| `src/components/admin/hub/hubModel.ts` | pure view builder: nav counts, Pinned block, search, group filter |
| `src/components/admin/hub/{AdminHub,AreaCard,AdminOverviewStrip,AreaDrawer}.tsx` | hub UI |
| `src/store/adminPinsStore.ts` | per-user pins in `localStorage`, `useAdminPins` |
| `src/components/ui/FilterChip.tsx` | `FilterChip`, `FilterChipGroup` |
| `src/components/integrations/{catalogue,statusSources,useIntegrationStatuses,useDisconnectIntegration,statusTone}.ts(x)` | catalogue list and filter, nine status sources, the hook, disconnect mutation, state-to-tone map |
| `src/components/integrations/{IntegrationCard,IntegrationsCatalogue}.tsx` | catalogue UI |
| `src/components/admin/SsoSignInLinks.tsx` | SSO tab "Sign-in link" rows (behind `admin.tenantSlug`) |
| `src/routes/_authenticated/{admin/index,integrations/index}.tsx` | thin routes: `validateSearch`, guards, props |
| `src/test/{routerMock.tsx,noRawCheckbox.test.ts}`, `e2e/{67,68}-*.spec.ts`, `e2e/support/sp7-mocks.ts` | test support and journeys |

---

### Task 0: Worktree, install, baseline, predecessor check

**Files:** none.

**Interfaces:**
- Consumes (must already be on `new-ui`; SP6 merged): from SP1 `components/layout/page-layout.tsx` `PageLayout`; `shared/PageHeader.tsx`; `ui/{SegmentedControl,SearchInput,ResultSummary,EmptyState,StatusBadge,CountPill,SubNav,CardGrid}.tsx` (`SegmentedControl` option `count`/`testId`; `SubNav` `mode="filter"`, `idleTone`, `sticky`, `stackBelow`; `CardGrid` + `interactiveCard` + `stretchedTarget`); `ui/shadcn/{sheet,checkbox,switch,confirm-dialog}.tsx` (`SheetContent side="end" width padded`); `lib/{tones,notify,capabilities,lifecycle,bidi}.ts` (`DotTone`, `notify.success`, `CAPABILITIES`/`can`/`Capability`, `lifecycleLabel`/`normalizeLifecycleState`/`LifecycleState`, `isolate`); `formatNumber` in `lib/formatters.ts`; `test/axe.ts` `expectNoAxeViolations(el: Element)`, `AXE_MODES`, `inMode(ui, mode)`; `DataTable` props `density`/`aria-label`; strings `filters.showing`, `filters.clear`, `actions.clear_search`, `segment.with_count`.
- Produces: the worktree and a green baseline.

- [ ] **Step 1: Create the worktree** — `cd /home/sedoc/DOCMS && git worktree add .worktrees/redesign-sp7 -b feat/redesign-sp7-admin-integrations new-ui`; confirm `git log --oneline -5 new-ui` shows SP6 merged. Then `cd .worktrees/redesign-sp7/web && npm ci` (a real install; no symlinked `node_modules`).
- [ ] **Step 2: Baseline** — `npx tsc --noEmit && npm run lint && npx vitest run` all green; note the vitest file/test counts for the hand-back.
- [ ] **Step 3: Verify the Consumes list exists** — run `for f in components/layout/page-layout.tsx components/ui/SegmentedControl.tsx components/ui/SearchInput.tsx components/ui/ResultSummary.tsx components/ui/StatusBadge.tsx components/ui/CountPill.tsx components/ui/SubNav.tsx components/ui/CardGrid.tsx components/ui/shadcn/checkbox.tsx components/ui/shadcn/switch.tsx lib/tones.ts lib/notify.ts lib/capabilities.ts lib/lifecycle.ts lib/bidi.ts test/axe.ts; do test -f src/$f || echo "MISSING $f"; done`, then `grep -n "stretchedTarget\|interactiveCard" src/components/ui/CardGrid.tsx`, `grep -n "stackBelow" src/components/ui/SubNav.tsx`, `grep -n "'end'" src/components/ui/shadcn/sheet.tsx`, `grep -n "formatNumber" src/lib/formatters.ts`, `grep -n '"showing"' public/locales/en/common.json`. Expected: no `MISSING` line and every grep prints a hit. A gap blocks the plan: stop and report it; do not stub SP1 pieces.

### Task 1: Hub data layer (search text, catalogue, visibility, view model)

**Files:**
- Create: `src/lib/searchText.ts`, `src/components/admin/hub/catalogue.ts`, `src/components/admin/hub/hubModel.ts`
- Modify: `public/locales/{en,ar}/common.json` (`admin.group.{people,security,compliance,config,intel}_desc` per spec §8, replacing today's `intel_desc`; `admin.hub.link_catalogue`)
- Test: `src/lib/__tests__/searchText.test.ts`, `src/components/admin/hub/__tests__/{catalogue,hubModel}.test.ts`

**Interfaces:**
- Consumes: `Capability`, `can` (`@/lib/capabilities`); `isPlatformBuild` (`@/lib/platformBuild`); `adminPathAllowsComplianceOfficer` (`@/routes/_authenticated`, as today's hub imports it); `User` (`@/types/api`).
- Produces:
```ts
// lib/searchText.ts
export function normalizeForSearch(s: string, lng: string): string   // NFKD, strip \p{M}, toLocaleLowerCase(lng), collapse whitespace, trim
export function matchesQuery(haystack: readonly string[], query: string, lng: string): boolean // every whitespace token of the normalised query occurs in the normalised, joined haystack; blank query = true; no RegExp
// catalogue.ts
export type AdminGroupId = 'people' | 'security' | 'compliance' | 'config' | 'intel' | 'platform'
export interface AdminAreaLink { id: string; labelKey: string; to: string; search?: Record<string, string> }
export interface AdminArea { id: string; group: AdminGroupId; icon: LucideIcon; to: string; search?: Record<string, string>; titleKey: string; descKey: string; links: AdminAreaLink[]; audience: 'tenant' | 'operator'; capability?: Capability }
export const ADMIN_GROUPS: readonly { id: AdminGroupId; titleKey: string; descKey: string }[]   // admin.group.<id>, admin.group.<id>_desc; order people, security, compliance, config, intel, platform
export const ADMIN_AREAS: readonly AdminArea[]
export const opensDrawer: (a: AdminArea) => boolean                  // links.length >= 2
export type Viewer = Pick<User, 'role' | 'is_platform_admin'>
export function areaVisibleTo(area: AdminArea, user: Viewer | null | undefined): boolean
export function visibleAreas(user: Viewer | null | undefined): AdminArea[]
// hubModel.ts
export type HubGroup = 'all' | 'pinned' | AdminGroupId
export interface HubBlock { id: 'pinned' | AdminGroupId; areas: AdminArea[] }
export interface HubView { navCounts: Record<HubGroup, number>; blocks: HubBlock[]; matchCount: number }
export function buildHubView(p: { areas: AdminArea[]; group: HubGroup; query: string; pins: string[]; lng: string; t: (key: string) => string }): HubView
```

- [ ] **Step 1: Write the failing tests.**
  - `searchText.test.ts`: `matchesQuery(['الاحتفاظ بالسجلات'], 'الاِحْتِفَاظ', 'ar')` is true and the reverse (diacritics on the haystack) is true; `'SSO'` matches `['sso']`; `'audit log'` matches `['Audit & SIEM','Log']` but `'audit zebra'` does not; `'   '` and `''` match anything; `matchesQuery(['a'], '(*\\', 'en')` is `false` and does not throw (Review Focus 5).
  - `catalogue.test.ts`: `ADMIN_AREAS` has 30 unique ids and `ADMIN_AREAS.filter(opensDrawer).length === 14`; every `titleKey`, `descKey`, link `labelKey` and group key exists in `enCommon` and `arCommon` (import both catalogues; walk dotted paths); for every area and link, the route source (`import.meta.glob('/src/routes/_authenticated/**/*.tsx', { query: '?raw', import: 'default', eager: true })`, looked up at `<to>.tsx` or `<to>/index.tsx`) contains `createFileRoute('/_authenticated<to>` and each `search` value as a quoted literal; viewer matrix: `owner`/`admin` see 27, platform admin sees 27 in a standard build and 30 after `vi.stubEnv('VITE_PLATFORM_ADMIN', 'true')`, `compliance_officer` sees exactly `['anomalies','ocr','pii-scanning','tagging']`, `member`, `guest` and `null` see `[]`; a spread copy of `ADMIN_AREAS[0]` with `capability: 'admin.askSearchSettings'` is hidden while the key is off and visible when `can` is stubbed true.
  - `hubModel.test.ts` (with `t` = `i18n.t` from the test setup): `navCounts` never change with the query and `pinned` equals `pins.length`; `group:'all'`, no query, pins `['audit','identity']` gives the `pinned` block first in that order and the same areas again inside their groups; a query drops the Pinned block and lists only matching areas per group, `matchCount` = distinct matches; query `ldap` matches `identity` through the drawer label `LDAP / AD`; `group:'pinned'` with no pins gives `blocks: []`; `group:'security'` + query restricts to that group; groups with no areas produce no block.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/lib/__tests__/searchText.test.ts src/components/admin/hub/__tests__` → FAIL (modules missing).
- [ ] **Step 3: Implement.** `catalogue.ts` is spec §4.1's table in order (drawn areas first within a group, kept ones after): ids `identity, api-keys, share-links | protection, encryption, sync | records-retention, legal, privacy, audit, data-governance | subscription, tenant-settings, metadata-schema, workflows, templates, bulk, permission-lag, integrations | tagging, ai, ocr, ingestion, pii-scanning, routing-rules, filing-analytics, anomalies | support-search, db-info, load-tests` (the last three `audience: 'operator'`). Keep each area's lucide icon from the pre-change `routes/_authenticated/admin/index.tsx` (`git show HEAD:web/src/routes/_authenticated/admin/index.tsx`). `titleKey`/`descKey` are `admin.card.<k>.label|desc` with `k` = `admin_` + id (hyphens to underscores), except `encryption` → `admin_tenant_encryption`, `sync` → `admin_tenant_sync`, `templates` → `templates`, `routing-rules|filing-analytics|anomalies` → `admin_intelligence_<id>`, `support-search|db-info|load-tests` → `admin_platform_<id>`. Drawer links (labelKey → search): identity `identity.tabs.users|groups|permissions` (`group:'people', sub`) and `identity.tabs.sso|ldap|scim` (`group:'auth', sub`); protection `protection.tab_classification|watermark|exports` (`tab`); records-retention `adm.recret.tab_records|retention`; legal `adm.legal.tab_holds|ediscovery`; audit `adm.aud.tab_log|forwarding`; data-governance `adm.dg.tab_compliance|residency|certification`; subscription `adm.sub.tab_plan|license`; tenant-settings `adm.tset.tab_flags|upload`; tagging `adm.tagging.tab_catalog|thresholds|review`; ai `adm.aim.tab_provider|ner|models|usage`; ocr `adm.ocr.tab_config|review`; ingestion `adm.ing.tab_review|items`; pii-scanning `adm.pii.tab_findings|config`; integrations: first `admin.hub.link_catalogue` → `/integrations`, then `adm.intg.tab_esign|connectors|webhooks|email|events|mcp|ipaas` (`tab`, `to: '/admin/integrations'`). `tab` values are the lower-case words after `tab_`; link ids are those words (`catalogue` for the first). Other areas have `links: []`. `areaVisibleTo`: false if `area.capability && !can(area.capability)`; operator areas need `user.is_platform_admin === true && isPlatformBuild()`; `compliance_officer` (without platform admin) needs `adminPathAllowsComplianceOfficer(area.to)`; `admin`/`owner`/platform admin see tenant areas; everything else false. `hubModel.buildHubView` follows spec §4.4 plus deviation 5 (nav counts are over `areas`; blocks hold matches only).
- [ ] **Step 4: Run to verify they pass** — same command → PASS; `npx tsc --noEmit && npm run lint`.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): admin hub data layer (catalogue, visibility, search model)"`.

### Task 2: Capability keys, tenant fields, lifecycle counts

**Files:**
- Modify: `src/lib/capabilities.ts` (ten keys), `src/types/api.ts` (`User.tenant_slug?: string; tenant_name?: string`, BB-701), `src/components/dashboard/useDashboardMetrics.ts`
- Test: `src/lib/__tests__/capabilities.sp7.test.ts`, `src/components/dashboard/__tests__/useLifecycleCounts.test.tsx`

**Interfaces:**
- Consumes: `normalizeLifecycleState`, `LifecycleState` (`@/lib/lifecycle`); the existing `useDashboardMetrics()` (`lifecycle: Slice[]` = all lifecycle buckets, `key` is the raw facet value, `value` the count).
- Produces (all `enabled: false`): `'admin.tenantSlug'` BB-701, `'admin.askSearchSettings'` BB-704, `'admin.languageSettings'` BB-705, `'integrations.slack'` BB-706, `'integrations.outlookAddin'` BB-707, `'integrations.apiDocs'` BB-708, `'integrations.learnMore'` BB-708, `'integrations.requestTile'` BB-709, `'integrations.dropbox'` BB-709, `'integrations.teams'` BB-709. BB-702/703 hide nothing and get no key.
```ts
export interface LifecycleCounts {
  byState: Partial<Record<LifecycleState | 'unknown', number>>        // normalised, summed ('published' folds into 'active')
  ranked: { key: string; state: LifecycleState | 'unknown'; count: number }[]   // largest first; key = raw bucket value for lifecycleLabel(key)
  isLoading: boolean; isError: boolean; isUnavailable: boolean; refetch: () => void
}
export function useLifecycleCounts(): LifecycleCounts
```

- [ ] **Step 1: Write the failing tests.** `capabilities.sp7.test.ts`: each of the ten keys equals `{ enabled: false, backlog: '<id>' }` (table above), `can('admin.tenantSlug') === false`, and every `backlog` id occurs in `docs/superpowers/specs/redesign-backend-backlog.md` (`readFileSync`). `useLifecycleCounts.test.tsx` (mock `@/api/search`, render the hook with `renderWithProviders`): buckets `LIFECYCLE_STATE_DRAFT 6, in_review 2, published 1, active 3, weird 1` give `byState` `{ draft: 6, in_review: 2, active: 4, unknown: 1 }` and `ranked[0].state === 'draft'`, `ranked[1].state === 'active'`; an `UNSPECIFIED` bucket is skipped; a response with `total_count: 5` and no `facets` gives `isUnavailable: true` and an empty `byState`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/lib/__tests__/capabilities.sp7.test.ts src/components/dashboard/__tests__/useLifecycleCounts.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the keys, the two optional `User` fields and `useLifecycleCounts()` (a `useMemo` over `useDashboardMetrics()`; no new request).
- [ ] **Step 4: Run to verify they pass**, then `npx tsc --noEmit && npm run lint`.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): SP7 capability keys, tenant fields, lifecycle counts selector"`.

### Task 3: FilterChip and FilterChipGroup

**Files:**
- Create: `src/components/ui/FilterChip.tsx`
- Modify: `src/styles/__tests__/theme-contrast.test.ts`
- Test: `src/components/ui/__tests__/FilterChip.test.tsx`

**Interfaces:**
- Consumes: `CountPill` (`ui/CountPill`), `cn`.
- Produces (spec §5.4, verbatim):
```ts
export function FilterChip(p: { pressed: boolean; onPressedChange: (next: boolean) => void; children: ReactNode; count?: number; disabled?: boolean; className?: string }): JSX.Element
export function FilterChipGroup<T extends string>(p: { 'aria-label': string; value: T; onValueChange: (v: T) => void; options: { value: T; label: string }[]; allValue: T }): JSX.Element
```

- [ ] **Step 1: Write the failing tests.** Chip: renders `<button type="button" aria-pressed>`; click calls `onPressedChange(!pressed)`; `disabled` blocks it; pressed has classes `bg-primary border-primary text-primary-foreground`, idle has `bg-outline-bg` and `hover:bg-accent`; with `count={3}` the accessible name is "Label, 3" (visible pill `aria-hidden`, an `sr-only` ", 3"). Group: `role="group"` named by `aria-label`; the `value` chip has `aria-pressed="true"`; clicking another chip calls `onValueChange(thatValue)`; clicking the active non-`allValue` chip calls `onValueChange(allValue)`; clicking the active `allValue` chip changes nothing; Tab moves chip to chip (not a tablist) and Space toggles; the row wraps (`flex-wrap gap-2`). `expectNoAxeViolations` in light, `.dark` wrapper and `dir="rtl"`. In `theme-contrast.test.ts` add a `describe('filter chip')`: `foreground` on `outline-bg` at AA in light (`contrastOnTint(light, 'foreground', 'outline-bg', 100)`) and in dark over `background` and over `card` (`contrastOnTint(dark, 'foreground', 'outline-bg', 4.5, 'background' | 'card')`, since dark `--outline-bg` is white at 4.5%), `foreground` on `accent` (hover), and `primary-foreground` on `primary`, each at least 4.5.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/ui/__tests__/FilterChip.test.tsx src/styles/__tests__/theme-contrast.test.ts` → FAIL (module missing; the new contrast cases fail only if a pair is below AA, so they may already pass: that is fine).
- [ ] **Step 3: Implement.** Chip: `inline-flex h-[30px] items-center gap-1.5 rounded-full border border-border bg-outline-bg px-3 text-[13px] font-medium leading-[18px] whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none hover:bg-accent` plus the SP1 focus-halo rule (`focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo`); `data-testid` defaults to `filter-chip` / `filter-chip-group`. The group maps `options` to chips (`pressed={o.value === value}`), single-select, `flex flex-wrap gap-2`.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): FilterChip and FilterChipGroup"`.

### Task 4: Admin pins store

**Files:**
- Create: `src/store/adminPinsStore.ts`
- Test: `src/store/__tests__/adminPinsStore.test.ts`

**Interfaces:**
- Produces:
```ts
export const useAdminPinsStore: UseBoundStore<StoreApi<{ byUser: Record<string, string[]>; toggle: (userId: string, areaId: string, visibleIds: ReadonlySet<string>) => void }>>  // zustand persist, key 'sedoc.admin-pins.v1'
export function useAdminPins(userId: string | undefined, visibleIds: ReadonlySet<string>): { pins: string[]; isPinned: (id: string) => boolean; toggle: (id: string) => void }
```
`pins` = the stored list for `userId` filtered to `visibleIds`, order kept. `toggle` rewrites the list from the filtered one (so ids the viewer cannot see are pruned on write), appends or removes `areaId`; no seeded pins; with no `userId` it returns `[]` and `toggle` is a no-op.

- [ ] **Step 1: Write the failing tests.** Toggle appends in order and toggling again removes; two users keep separate lists; `JSON.parse(localStorage.getItem('sedoc.admin-pins.v1')!).state.byUser.u1` equals `['identity','audit']`; stored `['gone','identity']` with visible `{identity, audit}` reads `['identity']` and, after `toggle('audit')`, is stored as `['identity','audit']`; with `vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })` toggling does not throw and `pins` still update in memory; (Review Focus 2) with `getItem` throwing (use `vi.resetModules()` and a dynamic import, since the store hydrates on import) the store starts empty; `useAdminPins(undefined, …)` returns `pins: []` and `toggle` changes nothing.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/store/__tests__/adminPinsStore.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `persist(..., { name: 'sedoc.admin-pins.v1', storage: createJSONStorage(() => safeStorage) })`, where `safeStorage` wraps `localStorage` `getItem/setItem/removeItem` in try/catch (null / no-op on failure: pins become session-only).
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): per-user admin pins store (session-safe)"`.

### Task 5: Hub page (layout, nav, search, groups, cards, pins, URL state, empty states)

**Files:**
- Create: `src/components/admin/hub/AdminHub.tsx`, `src/components/admin/hub/AreaCard.tsx`, `src/test/routerMock.tsx`
- Modify: `src/routes/_authenticated/admin/index.tsx` (replaced wholesale), `public/locales/{en,ar}/common.json`
- Test: `src/components/admin/hub/__tests__/{AdminHub,AdminHub.a11y}.test.tsx`, `src/routes/__tests__/-admin-hub-search.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4 (`visibleAreas`, `opensDrawer`, `ADMIN_GROUPS`, `buildHubView`, `useAdminPins`); SP1 `PageLayout`, `PageHeader`, `SubNav`, `SearchInput`, `CardGrid`, `interactiveCard`, `stretchedTarget`, `EmptyState`, `Button`.
- Produces:
```ts
export interface AdminHubSearch { group?: 'pinned' | AdminGroupId; q?: string; open?: string }
export function AdminHub(p: { search: AdminHubSearch; onSearchChange: (patch: Partial<AdminHubSearch>, opts?: { replace?: boolean }) => void }): JSX.Element
export function AreaCard(p: { area: AdminArea; scope: 'group' | 'pinned'; pinned: boolean; onTogglePin: (id: string) => void; onOpen: (id: string) => void }): JSX.Element
// src/test/routerMock.tsx
export const navigateSpy: Mock
export function routerMock(original: typeof import('@tanstack/react-router')): typeof import('@tanstack/react-router') // Link → <a href={to + '?' + new URLSearchParams(search)}>; useNavigate → navigateSpy; createFileRoute → (opts) => opts
```
- Strings added (§8 rows): `admin.hub.{search_label,search_ph,nav_all,nav_pinned,pin_named,unpin_named,pinned_lead,empty_pinned_title,empty_pinned_text,empty_search_title,empty_search_text,results_*}` plus deviation-4 keys `nav_label`, `pin`, `show_all`. Removed (en + ar): `admin.group.tenant`, `tenant_desc`, `integrations`, `integrations_desc`.

- [ ] **Step 1: Write the failing tests.** `AdminHub.test.tsx` (mock `@tanstack/react-router` with `routerMock`; seed `useAuthStore` and `localStorage`; render with a `search` prop and a `vi.fn()` `onSearchChange`):
  - admin sees 27 `[data-testid^="admin-card-"]` cards under h2 groups "People & access", "Security & protection", "Compliance & records", "Configuration & operations", "Intelligence" and no "Platform administration"; nav buttons "All settings", "Pinned" and the five groups carry their counts (`aria-pressed` on All); h1 is "Administration" with lead `admin.description`.
  - `compliance_officer`: 4 cards, nav "All settings" 4 and only "Intelligence", lead is `admin.description_co`; `owner` + `is_platform_admin` in a standard build shows no Platform group, and with `vi.stubEnv('VITE_PLATFORM_ADMIN','true')` shows it with 3 cards.
  - typing `retention` in the "Search settings" field calls `onSearchChange({ q: 'retention' }, { replace: true })`; with `search.q = 'retention'` only matching cards render (`admin-card-records-retention` yes, `admin-card-identity` no), the `aria-live` line reads "N areas match", the Pinned block is absent and nav counts are unchanged.
  - `search.q = 'zzz'` shows the empty state "No settings match “zzz”" (the query inside `<bdi>`); its "Clear search" button (query within the empty state) calls `onSearchChange({ q: undefined }, { replace: true })`.
  - clicking `admin-pin-identity` sets `aria-pressed="true"`, renders a "Pinned" block (lead "The areas you visit most") with `admin-card-pinned-identity` above the groups while `admin-card-identity` stays in its group, and `localStorage['sedoc.admin-pins.v1']` holds it for that user; `search.group='pinned'` with no pins shows "Nothing pinned yet" and "Show all settings" calls `onSearchChange({ group: undefined })`.
  - the `identity` card title is a `<button aria-haspopup="dialog" data-area-id="identity">` whose click calls `onSearchChange({ open: 'identity' })` (no `replace`); `api-keys` is an `<a href="/admin/api-keys">`; clicking a nav group calls `onSearchChange({ group: 'security' })`.
  - `useAuthStore.user = null` renders no cards and does not throw.
  - `AdminHub.a11y.test.tsx`: `expectNoAxeViolations` on the populated hub and on both empty states, light / dark / RTL.
  - `-admin-hub-search.test.ts` (router mocked): `Route.validateSearch({ group: 'all' })` is `{}`, `{ group: 'pinned' }` and `{ group: 'security' }` pass, `{ group: 'bogus' }`, `{ q: '' }`, `{ q: 7 }` give `{}`, `{ q: 'sso', open: 'identity' }` passes.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/admin/hub/__tests__/AdminHub.test.tsx src/components/admin/hub/__tests__/AdminHub.a11y.test.tsx src/routes/__tests__/-admin-hub-search.test.ts` → FAIL.
- [ ] **Step 3: Implement.** First `src/test/routerMock.tsx` (test support, not under test). Route file: `validateSearch` as tested (`group` one of `pinned` or a group id; `all` and empty values dropped); `AdminPage` reads `Route.useSearch()`/`Route.useNavigate()` and passes `onSearchChange = (patch, opts) => navigate({ search: (prev) => compact({ ...prev, ...patch }), replace: opts?.replace })`. `AdminHub`: `PageLayout` with `PageHeader` (`admin.title`; lead by role); body `flex flex-col gap-4 min-[1101px]:flex-row min-[1101px]:items-start min-[1101px]:gap-7`; nav column (first in DOM, so it sits at the inline start in Arabic) `min-[1101px]:w-[228px] min-[1101px]:shrink-0` holding `SearchInput` (label `admin.hub.search_label`, placeholder `admin.hub.search_ph`, `debounceMs={0}`, typing → `replace`) and, 10px below, `SubNav mode="filter" idleTone="muted" sticky stackBelow={1100} aria-label={t('admin.hub.nav_label')}` (items All, Pinned, each non-empty group, from `buildHubView.navCounts`); content column `min-w-0 flex-1 flex flex-col gap-7` of `<section aria-labelledby>` blocks: h2 15/20 600 beside the group lead 13/20 muted (baseline, `gap-x-2.5`, wraps), 12px to `CardGrid min={280} gap={12}`. Strip is Task 6, drawer Task 7. `AreaCard` per spec §4.5 (frame `interactiveCard` + `ps-4 pe-3.5 py-4 flex items-start gap-3.5`; 40px `rounded-[10px] bg-muted` icon tile with the area's icon at 20px, `aria-hidden`; title 14/20 600 as the `stretchedTarget`; description 13/18 muted, 3px below, no clamp; pin button ghost 28×28 (deviation 2) with `-mt-1.5 -me-1.5 relative z-[1]`, `aria-pressed`, name `admin.hub.pin_named`/`unpin_named` with `isolate(title)`, Star 16px: filled `foreground` when pinned, outlined `muted-foreground` when not). The `aria-live="polite"` `sr-only` line speaks `admin.hub.results` only while a query is set. Empty states use `EmptyState` (md, dashed) with outline actions per spec §4.4.
- [ ] **Step 4: Run to verify they pass**, then `npx tsc --noEmit && npm run lint` (the old `Section` types are gone with the file rewrite).
- [ ] **Step 5: Commit** — `git commit -m "feat(web): admin hub page rebuilt to the canvas (nav, search, pins, cards)"`.

### Task 6: Overview strip

**Files:**
- Create: `src/components/admin/hub/AdminOverviewStrip.tsx`
- Modify: `src/components/admin/hub/AdminHub.tsx` (render the strip between header and body for `admin`/`owner`/platform admin; not for `compliance_officer`), `public/locales/{en,ar}/common.json` (`admin.overview.*` per §8 plus `region`)
- Test: `src/components/admin/hub/__tests__/AdminOverviewStrip.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaces` (`@/hooks/useWorkspaces`, key `['workspaces']`), `useLifecycleCounts` (Task 2), `lifecycleLabel`, `formatNumber`, `copyText` (`@/lib/clipboard`), `can`, `useAuthStore`.
- Produces: `export function AdminOverviewStrip(): JSX.Element`.

- [ ] **Step 1: Write the failing tests** (mock `@/api/workspaces` and `useLifecycleCounts`; `expectNoAxeViolations` in light / dark / RTL):
  - (Review Focus 1) workspaces `[{ document_count: '4', shared_with_count: 2 }, { document_count: '3' }]` (string int64) show Workspaces `2` with "1 shared · 1 private" and Documents `7` (not "43"), note "6 Draft · 2 In review" from `ranked`, Awaiting approval `2` captioned "Documents in review".
  - `document_count: 'abc'` makes Documents show "—" with "Couldn't load" and a "Retry" button (calls the workspaces refetch) while Workspaces still shows its count; never "NaN".
  - zero workspaces: Workspaces `0`, Documents `0` with "No documents yet"; in-review `0` reads "Nothing in review"; `isUnavailable` gives "—" for Awaiting approval with no note, and the Documents note is dropped; `isError` gives the failed cell with Retry.
  - loading shows skeleton values (no "0").
  - Tenant cell: absent by default even when `user.tenant_slug = 'acme'` (key off); with `can` stubbed true it shows the slug (`dir="ltr"`, mono), "Used on the sign-in page", and the icon button "Copy tenant ID" calls `copyText('acme')`, flips to "Tenant ID copied" in an `aria-live="polite"` region and back after 2s (fake timers); with the key on but no `tenant_slug` the cell is absent.
  - cell count drives the grid: 3 cells → `min-[1101px]:grid-cols-3`, 4 cells → `min-[1101px]:grid-cols-4`; with an odd count the last cell has `min-[561px]:col-span-2`, with 4 none.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/admin/hub/__tests__/AdminOverviewStrip.test.tsx` → FAIL.
- [ ] **Step 3: Implement** spec §4.3: one `<section aria-label={t('admin.overview.region')}>` card (`rounded-[14px] border shadow-sm overflow-hidden`), `grid gap-px bg-border grid-cols-1 min-[561px]:grid-cols-2` + the 3-or-4 column class at 1101px; cells `bg-card px-5 py-4 min-w-0`, label 12/16 500 muted, value 22/26 600 `tabular-nums` (6px below), note 12/16 muted (4px below). Documents = `workspaces.reduce((s, w) => s + Number(w.document_count), 0)`; any non-finite term fails the cell. Every figure goes through `formatNumber`. Tenant cell: 26px `rounded-[7px] bg-primary` tile with the slug's initial (12 700), slug in `font-mono text-[18px] leading-6 font-medium`.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): admin overview strip"`.

### Task 7: Area drawer

**Files:**
- Create: `src/components/admin/hub/AreaDrawer.tsx`
- Modify: `src/components/admin/hub/AdminHub.tsx` (mount it, `?open=` handling), `public/locales/{en,ar}/common.json` (`admin.hub.{in_area,open_named,drawer_note,drawer_note_readonly}`)
- Test: `src/components/admin/hub/__tests__/AreaDrawer.test.tsx`; extend `AdminHub.test.tsx` and `AdminHub.a11y.test.tsx`

**Interfaces:**
- Consumes: SP1 `Sheet`, `SheetContent` (`side="end" width={460} padded={false}`), `SheetTitle`, `SheetDescription`; `DirectionalIcon`; `defaultDestination` is `{ to: area.to, search: area.search }`.
- Produces: `export function AreaDrawer(p: { area: AdminArea | null; readOnly: boolean; pinned: boolean; onTogglePin: (id: string) => void; onClose: () => void }): JSX.Element` (open iff `area !== null`).

- [ ] **Step 1: Write the failing tests.** `AreaDrawer.test.tsx` (open on the `identity` area): `getByTestId('admin-drawer')` is a dialog named "Identity & Access" with `style.width === '460px'` and the description and the group name above the title; "In this area" lists six links `admin-drawer-link-users|groups|permissions|sso|ldap|scim` with hrefs `/admin/identity?group=people&sub=users` … `?group=auth&sub=sso`; primary link "Open <title>" has href `/admin/identity` and an outline "Pin" toggles `aria-pressed` and calls `onTogglePin('identity')` (label "Pinned" when pinned); the callout reads "Changes here apply to everyone in your organisation." and, with `readOnly`, "You have read-only access here."; Esc calls `onClose`; a harness with a `<button data-area-id="identity">` outside gets focus back after close; `integrations` lists the catalogue link first, href `/integrations`. `AdminHub.test.tsx` additions (Review Focus 3): `search.open = 'identity'` renders the drawer; `open = 'api-keys'` (direct link), `open = 'nope'`, and `open = 'identity'` as a compliance officer each render no drawer and call `onSearchChange({ open: undefined }, { replace: true })` once; closing the drawer calls the same; `expectNoAxeViolations` with the drawer open, light / dark / RTL.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/admin/hub/__tests__` → FAIL on the new cases.
- [ ] **Step 3: Implement** per spec §4.6: `SheetContent data-testid="admin-drawer" side="end" width={460} padded={false}` with classes `max-w-full bg-background border-s shadow-lg`; header `px-5 pt-5 pb-4 border-b pe-14` (room for the Sheet's close button): group name 12/16 500 muted, `SheetTitle` 20/28 600 −0.02em (4px below), `SheetDescription` muted; scrolling body `py-4 px-3`: "In this area" 12/16 500 muted `px-3 pb-2`, link list `gap-0.5`, each row a router link `min-h-11 px-3 gap-2.5 rounded-lg font-medium hover:bg-accent` with a `DirectionalIcon name="ChevronRight"` 16px muted at the end, then the callout (`mx-3 mt-4 rounded-[10px] border p-3`, Info 16px, 13/19 muted); footer `px-5 py-4 border-t flex gap-2`: primary `Button asChild` link `flex-1 h-9` and outline pin button with Star. `onCloseAutoFocus` prevents default and focuses `document.querySelector('[data-area-id="<id>"]')`. `AdminHub` derives `openArea` from `search.open` (visible drawer areas only), opens by `onSearchChange({ open: id })`, closes by `onSearchChange({ open: undefined }, { replace: true })`, and drops a bad `open` in an effect.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): admin area drawer on Sheet side end"`.

### Task 8: Integrations data layer (catalogue, status sources, hook, disconnect)

**Files:**
- Create: `src/components/integrations/{catalogue.ts,statusSources.ts,useIntegrationStatuses.ts,useDisconnectIntegration.ts,statusTone.ts}`
- Modify: `public/locales/{en,ar}/common.json` (`integrations.category.*`, `integrations.status.*`, `integrations.disconnect.*`, `integrations.catalog.<id>.{name,desc,target}` for the 14 ids; the ERP card keeps `integrations.erp_name|erp_desc`)
- Test: `src/components/integrations/__tests__/{catalogue.test.ts,statusSources.test.ts,useIntegrationStatuses.test.tsx,useDisconnectIntegration.test.tsx}`

**Interfaces:**
- Consumes: `api` (`@/api/client`); `disconnectGoogle`, `disconnectM365` (`@/api/connectors`); `disconnectESign` (`@/api/signatures`); `useAppMutation`; `notify`; `isolate`; `DotTone` (`@/lib/tones`); `can`.
- Produces:
```ts
export type IntegrationId = 'erp'|'email'|'gdrive'|'onedrive'|'docusign'|'webhooks'|'api'|'salesforce'|'adobe_sign'|'twilio'|'smtp'|'events'|'mcp'|'ipaas'
export type IntegrationState = 'connected' | 'available' | 'attention' | 'unknown'
export type IntegrationReason = 'token_expiring' | 'token_expired' | 'sync_failed'
export interface IntegrationStatus { id: IntegrationId; state: IntegrationState; reason?: IntegrationReason; count?: number; detail?: string }
export type IntegrationCategoryId = 'cloud' | 'esign' | 'messaging' | 'capture' | 'business' | 'developer'
export type TargetKind = 'customers' | 'mailboxes' | 'last_sync' | 'account' | 'sender' | 'endpoints' | 'keys' | 'tokens'
export interface IntegrationDef { id: IntegrationId; nameKey: string; descKey: string /* integrations.catalog.<id>.name|desc; erp keeps integrations.erp_name|erp_desc */; mark: string; category: IntegrationCategoryId; manage: { to: string; search?: Record<string, string> }
  open?: true /* ERP: "Open" instead of Connect/Manage */; disconnect?: 'google' | 'm365' | 'docusign' | 'adobe_sign'; targetKind: TargetKind; capability?: Capability }
export const INTEGRATIONS: readonly IntegrationDef[]        // 14, §5.1 order
export const CATEGORIES: readonly IntegrationCategoryId[]   // cloud, esign, messaging, capture, business, developer
export function visibleIntegrations(): IntegrationDef[]     // honours capability via can()
export function filterIntegrations(p: { defs: IntegrationDef[]; statuses: Partial<Record<IntegrationId, IntegrationStatus>>; status?: 'connected' | 'available'; category?: IntegrationCategoryId; q?: string; lng: string; t: (k: string) => string }): IntegrationDef[]
// statusSources.ts
export interface StatusSource<T> { key: string; feeds: readonly IntegrationId[]; fetch: () => Promise<T>; map: (data: T, now: Date) => IntegrationStatus[] }
export const STATUS_SOURCES: readonly StatusSource<any>[]   // the nine, in §5.2 order
// useIntegrationStatuses.ts
export function useIntegrationStatuses(): { byId: Partial<Record<IntegrationId, IntegrationStatus>>; isLoading: boolean; unknownCount: number; retryFailed: () => void }
// useDisconnectIntegration.ts
export function useDisconnectIntegration(): UseMutationResult<void, unknown, { id: 'gdrive'|'onedrive'|'docusign'|'adobe_sign'; name: string }>
// statusTone.ts
export function integrationTone(state: IntegrationState, reason?: IntegrationReason): DotTone | null   // connected chart-2; attention+token_expiring chart-5; attention+token_expired|sync_failed destructive; else null
```
Catalogue (id · mark · category · manage `to`+`search` · disconnect · targetKind): erp ERP business `/integrations/erp` (`open`) customers · email `@` capture `/admin/integrations` `{tab:'email'}` mailboxes · gdrive GD cloud `{tab:'esign',sub:'connectors'}` google last_sync · onedrive OD cloud `{tab:'connectors'}` m365 last_sync · docusign DS esign `{tab:'esign',sub:'connections'}` docusign account · webhooks `{ }` developer `{tab:'webhooks'}` endpoints · api API developer `/admin/api-keys` keys · salesforce SF business `{tab:'connectors'}` last_sync · adobe_sign Ad esign `{tab:'esign',sub:'connections'}` adobe_sign account · twilio Tw messaging `{tab:'esign',sub:'notifications'}` account · smtp SM messaging same, sender · events Ev developer `{tab:'events'}` tokens · mcp MCP developer `{tab:'mcp'}` keys · ipaas iP developer `{tab:'ipaas'}` keys.

- [ ] **Step 1: Write the failing tests.**
  - `catalogue.test.ts`: 14 unique ids in §5.1 order; every `integrations.catalog.<id>.{name,desc}`, a `target` (plain or plural base) and category key exists in en and ar; `integrationTone`: `connected` is `chart-2`, `attention` with `token_expiring` is `chart-5`, with `token_expired` or `sync_failed` is `destructive`, `available` and `unknown` are `null`; `visibleIntegrations()` hides an entry whose `capability` is off; `filterIntegrations`: `status:'connected'` keeps `connected` and `attention`, `status:'available'` keeps only `available` (`unknown` and missing status appear only with no status filter), filters AND-combine, `q` matches name, description and translated category through `matchesQuery`.
  - `statusSources.test.ts` (pure `map` calls with `now` fixed): ERP `{items:[3]}` gives connected count 3; email active row with `last_error` gives `attention/sync_failed` count 1, only inactive rows give `available`; connectors `[{connector_type:'google', is_active:true, sync_status:'authorized', last_sync_at}, {connector_type:'m365', is_active:true}]` gives gdrive connected (detail = the timestamp), onedrive and salesforce available; esign `status:'expiring_soon'` gives `attention/token_expiring`, `'expired'` gives `attention/token_expired`, a healthy row connected with `detail` = `account_id`, no row `available`; webhooks counts only `active`; api keys ignore `revoked_at` and past `expires_at`, `mcp` counts only `mcp:` scopes, `ipaas` only `integrations:`; event tokens ignore `revoked`; twilio and smtp configs connected (`detail` = `account_sid` / `from_addr`), `null` available; the fetchers pass `suppressErrorToast: true` and turn a 404 on twilio/smtp into `null`.
  - `useIntegrationStatuses.test.tsx` (mock `api.get` per URL): all nine ok gives the expected `byId`; **Review Focus 4** `/webhooks` rejecting gives `byId.webhooks.state === 'unknown'`, every other id unchanged and `unknownCount === 1`; `/connectors` rejecting gives gdrive, onedrive and salesforce `unknown` (`unknownCount === 3`); ERP rejecting with 502 gives `unknown`, never `connected`; all nine rejecting gives 14 `unknown` and no throw; ids of a pending source are `undefined` and `isLoading` is true; `retryFailed()` re-requests only the failed sources.
  - `useDisconnectIntegration.test.tsx`: `{id:'gdrive'}` calls `disconnectGoogle`, `onedrive` `disconnectM365`, `docusign`/`adobe_sign` call `disconnectESign('docusign'|'adobe_sign')`; success invalidates `['integrations','status']` and the tab's own key (`['google-connector']`, `['admin','connectors']`, `['esign-connections']`) and calls `notify.success` with "Google Drive disconnected"; a rejection leaves queries untouched and shows the default error toast (no success).
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/integrations/__tests__` → FAIL.
- [ ] **Step 3: Implement.** Sources (`feeds`): `erp` `GET /integrations/erp/customers` → `{items?}`; `email` `GET /admin/email-configs`; `connectors` `GET /connectors` feeds gdrive/onedrive/salesforce (`connector_type` `google|m365|salesforce`; connected = `is_active && sync_status === 'authorized'`); `esign` `GET /signatures/esign/connections` → `{connections}` feeds docusign/adobe_sign; `webhooks` `GET /webhooks`; `apiKeys` `GET /auth/api-keys` → `{api_keys}` feeds api/mcp/ipaas; `eventTokens` `GET /admin/event-stream/tokens`; `twilio` `GET /admin/notifications/twilio`; `smtp` `GET /admin/notifications/smtp`. Use `api.get(url, { suppressErrorToast: true } as AxiosRequestConfig)` (the existing wrappers take no options). `useIntegrationStatuses` runs `useQueries` with `queryKey: ['integrations','status', source.key]`, `staleTime: 30_000`, `retry: false`; a source error fills every fed id with `{ state: 'unknown' }`. Swapping to the BB-702 aggregate later replaces only this hook (and deletes `statusSources.ts`). Strings: §8 rows `integrations.category.<id>` (keys `cloud, esign, messaging, capture, business, developer`), `integrations.status.*`, `integrations.disconnect.*`, `integrations.catalog.<id>.*` (en descriptions are spec §8's card copy; the ERP entry sets `nameKey`/`descKey` to the existing `integrations.erp_name|erp_desc` and only adds `integrations.catalog.erp.target`; targets: customers/mailboxes/endpoints/keys/tokens are plural keys with six Arabic forms, `last_sync` "Last sync {{when}}", `account` "Account {{detail}}", `sender` "Sending as {{detail}}"; Arabic descriptions and targets are written here and flagged for native review).
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): integrations catalogue data layer (nine-call status, disconnect)"`.

### Task 9: Integrations page (guard, toolbar, chips, cards, summary, empty states, disconnect)

**Files:**
- Create: `src/components/integrations/{IntegrationCard,IntegrationsCatalogue}.tsx`
- Modify: `src/routes/_authenticated/integrations/index.tsx` (replaced), `public/locales/{en,ar}/common.json` (`integrations.filter.*`, `integrations.action.*`, `integrations.summary_*`, `integrations.empty_*`, `integrations.description`)
- Test: `src/components/integrations/__tests__/{IntegrationsCatalogue,IntegrationsCatalogue.a11y}.test.tsx`, `src/routes/__tests__/-integrations-route.test.ts`

**Interfaces:**
- Consumes: Task 3 `FilterChipGroup`; Task 8 (`INTEGRATIONS`, `visibleIntegrations`, `filterIntegrations`, `useIntegrationStatuses`, `useDisconnectIntegration`, `integrationTone`); SP1 `PageLayout`, `PageHeader`, `SegmentedControl`, `SearchInput`, `ResultSummary`, `CardGrid`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `Skeleton`; `useAuthStore`.
- Produces:
```ts
export interface IntegrationsSearch { status?: 'connected' | 'available'; category?: IntegrationCategoryId; q?: string }
export function IntegrationsCatalogue(p: { search: IntegrationsSearch; onSearchChange: (patch: Partial<IntegrationsSearch>, opts?: { replace?: boolean }) => void }): JSX.Element
export function IntegrationCard(p: { def: IntegrationDef; status: IntegrationStatus | undefined; onDisconnect: (def: IntegrationDef) => void }): JSX.Element  // data-testid integration-card-<id>
```

- [ ] **Step 1: Write the failing tests** (mock `useIntegrationStatuses` and `useDisconnectIntegration`; `routerMock`; `useAuthStore` as owner):
  - cards: ERP connected shows badge "Connected", target "3 customers" and an "Open" link to `/integrations/erp`, no Disconnect; Google Drive connected shows "Last sync …", "Manage" with href `/admin/integrations?tab=esign&sub=connectors` and a "Disconnect Google Drive" button; DocuSign `attention/token_expiring` shows "Token expiring", Adobe Sign `token_expired` shows "Reconnect needed", email `sync_failed` shows "Sync failed"; Salesforce available shows no badge and a "Connect Salesforce" link to `?tab=connectors`; an `unknown` card shows no badge, no target, no "Connect", just "Manage" (and "Open" for ERP); Webhooks connected has Manage and no Disconnect; the mark tile is `aria-hidden`.
  - loading (`isLoading`, empty `byId`): segment counts for Connected/Available are omitted (All shows its total), cards show skeleton badge and footer, no "Connect" is rendered.
  - segments: `attention` counts as Connected, `unknown` in neither; with 2 `unknown` a `role="status"` line "Couldn't check 2 integrations" shows a "Retry" button that calls `retryFailed`; with 1 it reads "Couldn't check 1 integration".
  - filters: `search.status='available'` + `category='esign'` shows only Adobe Sign when DocuSign is connected; `ResultSummary` reads "14 integrations · 3 connected" unfiltered and "Showing 1 of 14" with "Clear filters" (calls `onSearchChange({ status: undefined, category: undefined, q: undefined })` and focuses the search field) when filtered; a category chip press calls `onSearchChange({ category: 'esign' })` and pressing the active chip clears it; typing calls `onSearchChange({ q }, { replace: true })`; seven chips (All categories + six); `q='google'` shows Google Drive; no match shows the dashed `EmptyState` "No integrations match" with "Clear filters".
  - disconnect (**Review Focus 4**): clicking "Disconnect Google Drive" opens a destructive `ConfirmDialog` "Disconnect Google Drive?" with focus on Cancel; Confirm calls `mutate({ id: 'gdrive', name: 'Google Drive' })` once even on a double click (confirm disabled while pending); a rejected mutation leaves the card Connected; Cancel and Esc call nothing.
  - `-integrations-route.test.ts` (with `routerMock`, so `Route` is the options object, as in Task 5's route test): `Route.beforeLoad` as `member`, `guest`, `compliance_officer` or no user throws a redirect to `/`; `admin`, `owner` and `is_platform_admin` pass; `Route.validateSearch({ status: 'bogus', category: 'esign', q: 'x' })` gives `{ category: 'esign', q: 'x' }`.
  - a11y: `expectNoAxeViolations` for the populated catalogue and the no-match state, light / dark / RTL.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/integrations/__tests__ src/routes/__tests__/-integrations-route.test.ts` → FAIL.
- [ ] **Step 3: Implement** spec §5.3: `PageLayout` header `PageHeader` (h1 `integrations.title`, lead `integrations.description`, no actions); `toolbar` = a column of two rows 12px apart: row 1 `SegmentedControl` (aria-label `integrations.filter.status_label`; options All / Connected / Available with `count`, `testId` `integrations-status-<value>`) then `SearchInput` (label `integrations.filter.search_label`, placeholder `integrations.filter.search`, `id="integrations-search"`, `debounceMs={0}`); row 2 `FilterChipGroup` (aria-label `integrations.filter.category_label`, `allValue="all"`, only categories that have a visible def); `summary` = `ResultSummary placement="below"`; children = the unknown `role="status"` line, then `CardGrid min={300} gap={16}` of `IntegrationCard`s, or the `EmptyState`. `IntegrationCard`: `rounded-[14px] border bg-card shadow-sm px-5 py-[18px] flex flex-col gap-3.5`; row of 40px mark tile (`rounded-[10px] border bg-outline-bg text-[13px] font-bold tracking-[-0.02em]`, `dir="ltr"`), name `<h2>` 15/20 600 over category 12/16 muted, badge at the end via `StatusBadge` + `integrationTone`; description 14/21 muted `flex-1`; target line (12/16 muted, 14px icon) only when connected/attention, vars `{ count: formatNumber(count), when: formatRelativeTime(detail), detail: isolate(detail) }`; footer `border-t pt-3.5 flex gap-2` with outline sm links (`Button asChild` + router `Link`; aria-labels `integrations.action.connect_named` / `disconnect_named` with `isolate(name)`; Disconnect ghost sm `text-destructive`). The page owns the pending-disconnect state and the `ConfirmDialog` (`destructive`, `confirmLabel` = `adm.intg.disconnect`, title/body from `integrations.disconnect.*`). Route: `beforeLoad` redirect to `/` unless role `admin`/`owner` or `is_platform_admin === true`; `validateSearch` as tested; thin component wiring `onSearchChange` like Task 5.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): integrations catalogue page with live status and disconnect"`.

### Task 10: `/admin/integrations` page: `?sub=`, inner Tabs, StatusBadge, title

**Files:**
- Modify: `src/routes/_authenticated/admin/integrations/index.tsx`, `public/locales/{en,ar}/common.json` (`adm.intg.title` becomes "Integration settings" / «إعدادات التكاملات»)
- Test: `src/routes/_authenticated/admin/__tests__/integrations.sub.test.tsx`

**Interfaces:**
- Consumes: SP1 `Tabs` (segmented), `StatusBadge`; Task 8 `integrationTone`. Mock sibling pages (`../connectors`, `../webhooks`, `./email`, `./events`, `./mcp`, `./ipaas`), `@/api/signatures`, `@/api/notif-providers`, `@/api/connectors`, and the router with `routerMock` plus a `useSearch`/`useNavigate` on the mocked `Route`.
- Produces: `validateSearch` gains `sub?: 'connections' | 'envelopes' | 'notifications' | 'connectors'` (default `connections`); `ConnectionPill` keeps its text and `data-testid="status-<provider>"`, drawn as `StatusBadge`.

- [ ] **Step 1: Write the failing tests.** `sub: 'envelopes'` selects `tab-envelopes` (`aria-selected="true"`) and shows `envelopes-section` without `connections-section`; no `sub` shows `connections-section`; clicking `tab-notifications` (user-event) calls the mocked navigate with `{ to: '/admin/integrations', search: { tab: 'esign', sub: 'notifications' } }`; the four inner triggers keep `tab-connections|envelopes|notifications|connectors`, the seven top triggers keep `top-tab-*`; the h1 is "Integration settings"; `status-docusign` reads "Connected" (healthy), "Token expiring" (`expiring_soon`), "Token expired" (`expired`) and `status-adobe_sign` "Not connected", each rendered by `StatusBadge` (mock it to a span exposing `data-tone`, then expect `chart-2`, `chart-5`, `destructive` and `muted` respectively); `validateSearch` keeps `{ tab: 'esign', sub: 'envelopes' }`, drops `sub: 'x'`, keeps `esign_error`; an `esign_error` still toasts and navigates `search: { tab: 'esign' }` with `replace`.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/routes/_authenticated/admin/__tests__/integrations.sub.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Replace the hand-rolled button bar and `{tab === … && …}` blocks in `ESignatureSection` with `<Tabs value={sub} onValueChange={(v) => navigate({ to: '/admin/integrations', search: { tab: 'esign', sub: v } })}>`, a `TabsList` of four `TabsTrigger`s (same `data-testid`s) and one `TabsContent className="mt-4"` per existing section (section markup, test ids and queries untouched). `ConnectionPill` maps `conn.status` (`healthy` / `expiring_soon` / `expired` / none) to `StatusBadge` with `integrationTone(...)` (none: tone `muted`, `adm.intg.not_connected`; expiring and expired keep their `AlertTriangle` as the badge `icon`). `esign_error` handling is unchanged. The Twilio / SMTP / Google inline pills in the other sub-tabs are not touched.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): e-sign sub-tabs in the URL, StatusBadge connection pills"`.

### Task 11: Checkbox and Switch sweep across the admin pages

**Files:**
- Modify (29 `<input type="checkbox">` in 18 files): `src/components/admin/{IntelligenceConfigCard,SchemaFieldDialog,SMTPCredentialsModal}.tsx`; `src/routes/_authenticated/admin/{mfa-policy,records,settings}.tsx`, `admin/integrations/{ipaas,mcp}.tsx`, `admin/intelligence/{auto-tag,compliance-config,models,ner-config,ocr-config}.tsx` (ner-config has 2), `admin/tenant/{ai,classification,sync,watermark}.tsx` (3 / 2 / 4 sites) and `admin/tenant/identity/ldap.tsx` (5 sites); the hand-rolled switch in `admin/metadata-schema.tsx`
- Create: `src/test/noRawCheckbox.test.ts`, `src/components/admin/__tests__/sweep.test.tsx`

**Interfaces:**
- Consumes: SP1 `Checkbox` (`onCheckedChange(checked: boolean | 'indeterminate')`, renders a `button role="checkbox"`, needs `aria-label` or a label, `name` inside forms), `Switch` (`role="switch"`).
- Produces: no new exports; behaviour, labels, `data-testid`s (`field-required`, `mfa-method-<id>`, `require-<name>`, …) and copy are unchanged.

- [ ] **Step 1: Write the failing tests.** `noRawCheckbox.test.ts` reads every non-test `.ts/.tsx` under `src/routes/_authenticated/admin` and `src/components/admin` (recursively, `readdirSync`) and expects no `type="checkbox"` / `type='checkbox'`, and `metadata-schema.tsx` to contain no `role="switch"` (Radix draws it). `sweep.test.tsx`: `SchemaFieldDialog` shows a checkbox with `data-testid="field-required"` named by its note whose click flips `aria-checked` and is reflected in the saved draft; `SMTPCredentialsModal` exposes "STARTTLS" (`adm.cred.starttls`) as `role="checkbox"` reachable by its label and toggles; the metadata-schema page (render `Route.component` through the mocked `createFileRoute`, `@/api/metadataSchema` mocked) shows `require-<name>` as `role="switch"` with `aria-checked` equal to `required`, and a click calls `updateMetadataSchema` with that field's `required` flipped.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/test/noRawCheckbox.test.ts src/components/admin/__tests__/sweep.test.tsx` → FAIL (the scan lists the 18 files).
- [ ] **Step 3: Sweep.** Per site: `<input type="checkbox" checked={x} onChange={(e) => set(e.target.checked)} …/>` becomes `<Checkbox checked={x} onCheckedChange={(c) => set(c === true)} …/>`; `onChange={() => toggle(id)}` becomes `onCheckedChange={() => toggle(id)}`; keep the wrapping `<label>` (or its `htmlFor`/`id`) so the name comes from it, keep `data-testid`, drop the old `className` look (`mt-1 rounded border-input`, `accent-primary`; keep layout-only classes such as `mt-0.5 shrink-0`), and add `name` where the checkbox sits in a `<form>`. In `metadata-schema.tsx` replace the `button role="switch"` and its thumb span with `<Switch checked={f.required} onCheckedChange={() => apply(toggleRequired(schema, f.name))} aria-label={…same label…} title={…} data-testid={`require-${f.name}`} />`.
- [ ] **Step 4: Run to verify they pass** — the two new files plus `npx vitest run src/routes/_authenticated/admin src/components/admin` (existing admin tests stay green); `npx tsc --noEmit && npm run lint`.
- [ ] **Step 5: Commit** — `git commit -m "refactor(web): admin pages use Checkbox and Switch primitives"`.

### Task 12: DataTable props on the three admin callers; SSO sign-in link rows

**Files:**
- Create: `src/components/admin/SsoSignInLinks.tsx`
- Modify: `src/routes/_authenticated/admin/api-keys.tsx`, `src/components/admin/UserTable.tsx`, `src/components/admin/AuditLogTable.tsx`, `src/routes/_authenticated/admin/sso.tsx`, `public/locales/{en,ar}/common.json` (`admin.sso.signin_link|copy_link|link_copied` exactly as spec §6 item 5)
- Test: `src/components/admin/__tests__/{adminTables,SsoSignInLinks}.test.tsx`

**Interfaces:**
- Consumes: SP1 `DataTable` (`density`, `aria-label`); `can`, `useAuthStore` (`user.tenant_slug`, Task 2), `copyText`.
- Produces: `export function SsoSignInLinks(p: { providers: ('saml' | 'oidc')[] }): JSX.Element | null`. This is the URL format SP6's SSO step reads: `{origin}/login?tenant=<slug>&sso=saml|oidc`.

- [ ] **Step 1: Write the failing tests.** `adminTables.test.tsx` (mock `@/components/ui/DataTable` to record its props): `UserTable` passes `density: 'comfortable'` and `aria-label` "Users" (`identity.tabs.users`), the API keys page `density: 'regular'` and "API keys" (`api_keys.title`), `AuditLogTable` `density: 'compact'` and "Audit log" (`adm.aud.title`). `SsoSignInLinks.test.tsx`: renders nothing while `admin.tenantSlug` is off; with `can` stubbed true and `tenant_slug: 'acme'` it renders one row per distinct provider labelled "Sign-in link" showing `http://localhost:3000/login?tenant=acme&sso=saml` (the jsdom origin) in `font-mono` with `dir="ltr"`, a ghost copy button named "Copy link" that calls `copyText` with exactly that URL, flips to "Link copied" in an `aria-live="polite"` region and back after 2s; two SAML configs still yield one SAML row; key on but `tenant_slug` undefined renders nothing (no "undefined" in the URL); the slug is `encodeURIComponent`-encoded.
- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/components/admin/__tests__/adminTables.test.tsx src/components/admin/__tests__/SsoSignInLinks.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the three prop additions (`aria-label={t(...)}` with the keys above, no new strings), `SsoSignInLinks` (page-local `h-7 w-7` ghost icon button per deviation 2) and mount it in `SsoPage` below the configs list with `providers = [...new Set(data.map((c) => c.provider))]`, only when `data?.length`.
- [ ] **Step 4: Run to verify they pass**, then tsc and lint.
- [ ] **Step 5: Commit** — `git commit -m "feat(web): admin table density and labels, SSO sign-in link rows (hidden until BB-701)"`.

### Task 13: E2E journeys 67 and 68; retarget 70, 72, i18n-rtl-shell, 53

**Files:**
- Create: `e2e/support/sp7-mocks.ts`, `e2e/67-admin-hub.spec.ts`, `e2e/68-integrations-catalogue.spec.ts`
- Modify: `e2e/70-a11y.spec.ts`, `e2e/72-rtl-geometry.spec.ts`, `e2e/i18n-rtl-shell.spec.ts`, `e2e/53-esign-connectors.spec.ts`

**Interfaces:**
- Consumes: the built preview (recipe: step-1 hand-back §2), `page.route` mocking with a lowest-priority `**/api/v1/**` abort registered first, the `dms_locale` cookie for Arabic, the `forceDark` pattern of `70-a11y`.
- Produces (`sp7-mocks.ts`): `mockShell(page, { role?, isPlatformAdmin?, tenantSlug? })` (`/auth/me`, notifications, tasks), `mockHubData(page, { workspaces?, lifecycle? })` (`/workspaces` with string `document_count`, `/search` facets), `mockIntegrationSources(page, overrides?)` (the nine endpoints; each override `{ status, body }`).

- [ ] **Step 1: Write the specs (they fail until run against the build).**
  - `67-admin-hub.spec.ts`: typing "retention" leaves `admin-card-records-retention` and hides `admin-card-identity`, Esc in the field clears it; pin `admin-pin-identity`, `page.reload()`, the "Pinned" block still lists it (and `localStorage['sedoc.admin-pins.v1']` holds it); `goto('/admin?open=identity')` shows `admin-drawer` 460px wide at 1440, `admin-drawer-link-sso` has `href` ending `/admin/identity?group=auth&sub=sso` and clicking it lands there, Esc removes `open` from the URL and focus is on the `identity` card title; `compliance_officer` sees 4 cards, no strip and the read-only lead, `owner` with `is_platform_admin` sees no Platform group (preview build), `member` is redirected to `/`; the strip shows Workspaces/Documents (`"4"` string counts summed)/Awaiting approval and no Tenant cell although `/auth/me` returns `tenant_slug: 'demo'`.
  - `68-integrations-catalogue.spec.ts`: seeded mocks show ERP, Google Drive, DocuSign and Webhooks Connected, Adobe Sign "Token expiring"; the Connected/Available segments, the E-signature chip and a search round-trip through the URL (`?status=available&category=esign`, reload keeps them); "Manage" on DocuSign lands on `/admin/integrations?tab=esign&sub=connections` with `connections-section` visible and on Google Drive on `sub=connectors` with `connectors-section`; "Disconnect Google Drive" opens the confirm, Confirm sends `POST /api/v1/connectors/google/disconnect` once and the card becomes Available (the second `/connectors` response is empty); the ERP card has no Disconnect; a 500 on `/webhooks` shows "Couldn't check 1 integration" and the Webhooks card has no badge and no Connect; `member` is redirected to `/`.
  - `70-a11y.spec.ts`: the admin landing asserts `getByRole('heading', { level: 1, name: 'Administration' })`, waits for the strip, and checks the avatar menu (`user-avatar-button`) offers "Sign out" (spec §4.8: there is no page-level button); add hub, hub with `?open=identity`, and `/integrations` scans in light, dark (`forceDark`) and Arabic (cookie, `dir="rtl"`), populated through `sp7-mocks`.
  - `72-rtl-geometry.spec.ts`: add `/integrations` and `/admin?open=identity` to `ROUTES`; extend `mockApi` with the seven integration endpoints it does not yet mock (twilio and smtp already are).
  - `i18n-rtl-shell.spec.ts`: new test: with `dms_locale=ar`, `goto('/admin?open=identity')`, `admin-drawer`'s bounding box has `x <= 1` (it touches the left edge).
  - `53-esign-connectors.spec.ts`: selectors unchanged; add `goto('/admin/integrations?tab=esign&sub=envelopes')` showing `envelopes-table` with `tab-envelopes` `aria-selected="true"` and no click.
- [ ] **Step 2: Build and run to see the failures** — export `LD_LIBRARY_PATH` (extracted libs prefix per step-1 hand-back §2), `cd web && VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`, then `VITE_GATEWAY_URL=http://127.0.0.1:1 CI= npx playwright test e2e/67-admin-hub.spec.ts e2e/68-integrations-catalogue.spec.ts e2e/70-a11y.spec.ts e2e/72-rtl-geometry.spec.ts e2e/i18n-rtl-shell.spec.ts e2e/53-esign-connectors.spec.ts`. Expected before fixes: failures only where a selector or mock is wrong; no journey is deleted.
- [ ] **Step 3: Fix selectors and mocks** until the six files pass; any axe violation is fixed in the component, not waived.
- [ ] **Step 4: Re-run the journeys the sweep and tab changes could touch** — `e2e/38-llm-admin.spec.ts e2e/44-ldap-admin.spec.ts e2e/56-customer-webhooks.spec.ts e2e/57-event-streaming.spec.ts e2e/58-email-ingestion.spec.ts` → all pass.
- [ ] **Step 5: Commit** — `git commit -m "test(web): journeys 67 and 68, admin and integrations a11y and RTL coverage"`.

### Task 14: Screenshots, hand-back, backlog rows, full verification

**Files:**
- Create: `docs/superpowers/plans/assets/2026-10-27-redesign-sp7/` (36 PNGs), `docs/superpowers/plans/2026-10-27-redesign-sp7-admin-integrations-handback.md`
- Modify: `docs/superpowers/specs/redesign-backend-backlog.md` (SP7 rows)

- [ ] **Step 1: Capture screenshots** with a throwaway `e2e/zz-sp7-screenshots.spec.ts` (uses `sp7-mocks`; delete it before committing): hub, hub with `?open=identity`, `/integrations`, `/integrations?q=zzz` at 1440×900, 1180×900 and 390×844, each light, dark (`.dark` added after mount) and Arabic (`dms_locale=ar` cookie), into `docs/superpowers/plans/assets/2026-10-27-redesign-sp7/<page>-<width>-<mode>.png`. Open them and check against the artboards: hub 3 columns at 1440 (nav 228 + gap 28 + 880) and 2 at 1180, stacked with a wrapped nav row below 1101px and one column at 390, the drawer full width at 390 and flush with the left edge in Arabic, the strip's column rules, no horizontal page scroll at 390.
- [ ] **Step 2: Update the backlog rows** in `redesign-backend-backlog.md` (no new ids): BB-701 column 5 adds "and the SSO tab's Sign-in link rows (`SsoSignInLinks`)"; BB-702 notes the client swap is `useIntegrationStatuses.ts` (delete `statusSources.ts`); BB-703 notes the strip counts the `in_review` facet captioned "Documents in review"; BB-704/705 and BB-706…709 note that the PR that ships the backend also adds the `ADMIN_AREAS` / `INTEGRATIONS` entry (route, copy, status source, Manage target) and flips the key (deviation 3).
- [ ] **Step 3: Write the hand-back** (`…-sp7-admin-integrations-handback.md`): what shipped and where (file list), the verification table (counts from step 4), the Playwright recipe note, rulings and deviations 1–8 as finally implemented, and leftovers: `ConnectorsPage` reads `provider` where the API sends `connector_type` (tiles always "Available"); `integrations.open|status_active|status_coming_soon` are now unused; pins are per browser until BB-609; flipping `admin.tenantSlug` also needs the 67 "no Tenant cell" assertion inverted; new Arabic card copy and target lines await native review; the ERP explorer route has no client guard (the API refuses); the roughly 80 admin sub-pages got primitives only.
- [ ] **Step 4: Full verification** — `cd web && npx tsc --noEmit && npm run lint && npx vitest run && VITE_GATEWAY_URL=http://127.0.0.1:1 npm run build`, then Playwright (recipe as in Task 13) on `e2e/38 44 53 56 57 58 67 68 70 72 i18n-rtl-shell` plus `71-keyboard` → all green; `grep -rn 'type="checkbox"' src/routes/_authenticated/admin src/components/admin` prints nothing; record counts in the hand-back.
- [ ] **Step 5: Commit** — `git add docs/superpowers && git commit -m "docs: SP7 screenshots, hand-back and backlog rows"`.

## Coverage map (spec section to task)

§4.1 catalogue, §4.7 gating: 1 · §4.4 pins: 4, URL/search/empty: 1, 5 · §4.2 layout, §4.5 cards: 5 · §4.3 strip: 6 · §4.6 drawer: 7 · §4.8 sign out: none by design (Task 13 asserts the avatar menu path in 70) · §5.1–5.2 catalogue and status: 8 · §5.3 page, §5.5 flows and guard: 9 · §5.4 FilterChip: 3 · §5.6 hidden keys: 2 · §6 items 1–5: 10, 11, 12 · §7 RTL: tests in 5–9, 13 · §8 strings: with each UI task · §9 tests: each task, journeys in 13 · §12 backlog: 2, 14 · §13 relies on SP1: Task 0.
