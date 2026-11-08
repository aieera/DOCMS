# Redesign SP7: admin hub and integrations

Date: 2026-10-27 · Status: draft for review · Base: `main` @ 01f5d546 · Sub-project 7 of 7 (after SP1 foundation and shell, SP2 lists, SP3 files, SP4 viewer, SP5 Ask/Clauses/Reports, SP6 sign-in and settings)

Binding companion: `2026-10-27-redesign-sp1-foundation-shell-design.md` (components §6, conventions §9). Visual source: artboards `Admin.dc.html` and `Integrations.dc.html` of canvas `canvas-1793083648-e6f9`; gap analysis `redesign-inventory.md` §9, §13. Paths are under `web/` unless they start with `docs/` or `services/`. Shared components are not redefined here; the SP1 parts this spec relies on are listed in section 13.

## 1. Goal

Rebuild `/admin` (the hub) and `/integrations` (the catalogue) to the canvas, on today's backend, without losing one working feature. The hub keeps all 30 areas it links today (the canvas draws 17, two of which have no backend), and the catalogue keeps every integration that has a working setup surface (the canvas draws 11, four of which have none). About 80 admin sub-routes get SP1's primitives only.

Success: both pages match the artboards at 1440, 1180 and 390 px in light, dark and RTL; every route and `?tab=` target that resolves today still resolves; E2E 38, 44, 53, 56, 57, 58 pass unchanged; `tsc`, lint (incl. `lint:rtl`), vitest, build, Playwright and catalogue parity are green.

## 2. Scope

**In:** `routes/_authenticated/admin/index.tsx` and a new `components/admin/hub/*`; `routes/_authenticated/integrations/index.tsx` and `components/integrations/*`; `ui/FilterChip.tsx`; `store/adminPinsStore.ts`; the `sub` search param and inner tabs of `admin/integrations/index.tsx`; the primitive sweep of section 6; capability keys; en + ar strings; tests; backlog rows.

**Out:** content redesign of any admin sub-page; the ERP explorer (`integrations/erp.tsx`) beyond SP1's restyles; backend changes (section 12); Dropbox, Box, Microsoft Teams and "Request an integration" (no connector or flow exists; the user ruled them out); the Admin frame branch `admin-frame` (stays unmerged).

## 3. Rulings applied

- **Kept features** (user decision 2) and **no backend, no control** (decision 3, SP1 §9.4): hidden controls are capability keys with backlog ids (section 12), never disabled buttons.
- **Canvas claims not carried over** because they are untrue or unsafe here: (a) the Tenant cell's "Sent as the X-Auth-Tenant-ID header". That header is an internal identity header honoured only with the gateway key and stripped at the edge (DEC-3, `devProxyStripsIdentity.test.ts`); advertising it invites integrators to forge it. The cell says "Used on the sign-in page" (the slug is what login takes). (b) The drawer's "recorded in Audit & SIEM": not verified for each of 30 areas; default: no audit note until it is verified, so the note says only "Changes here apply to everyone in your organisation." (c) Google Drive and OneDrive "keep them in sync": today both import on demand; card copy says "Import files from …". (d) Email import "give each workspace its own address": today an admin configures Microsoft 365, Gmail or IMAP polling into one target workspace.
- **Outliers named:** admin cards are radius 12 with `shadow-xs` on the artboard; every other card is 14, so the hub uses SP1's `interactiveCard` frame (14). The pinned star is `chart-5` on the artboard; on a white card that is 2.1:1, below the 3:1 non-text minimum (WCAG 1.4.11), so a pinned star is a filled `foreground` star and an unpinned one an outlined `muted-foreground` star (shape differs, not only colour).
- **Sign out stays in the avatar menu** (SP1 §8.1). The canvas puts it in the Admin page header because its avatar is a plain link. Adding a second button would give two test paths and no gain; the Administration header carries no action. Default: no page-level Sign out (avatar menu only); the user may override at review.
- Admin and catalogue pages use `PageLayout` (SP1 §6.1): gap 20, padding from `AppLayout`, no max-width.

## 4. Admin hub

### 4.1 Catalogue and kept areas

One typed list, `components/admin/hub/catalogue.ts`, drives cards, nav counts, search, drawer, pins and role gating:

```ts
type AdminGroupId = 'people' | 'security' | 'compliance' | 'config' | 'intel' | 'platform'
interface AdminAreaLink { id: string; labelKey: string; to: string; search?: Record<string, string> }
interface AdminArea { id: string; group: AdminGroupId; icon: LucideIcon; to: string; search?: Record<string, string>
  titleKey: string; descKey: string; links: AdminAreaLink[]; audience: 'tenant' | 'operator'; capability?: Capability }
```
Titles and descriptions reuse today's `admin.card.*` keys; drawer link labels reuse each page's own tab keys (`identity.tabs.users`, `adm.recret.tab_records`, …), so the drawer and the page cannot drift. `links.length >= 2` makes the card open the drawer; otherwise the card is a router link to `to`. `*` = drawn in the canvas; `+` = kept, appended after the drawn cards (SP1 §9.5 pattern 3).

| group (title, desc keys `admin.group.<id>`, `<id>_desc`) | areas: id → route (drawer links) |
|---|---|
| `people` People & access | `identity`* /admin/identity (Users, Groups, Permissions `?group=people&sub=…`; SSO, LDAP / Active Directory, SCIM `?group=auth&sub=…`) · `api-keys`* /admin/api-keys · `share-links`* /admin/share-links |
| `security` Security & protection | `protection`* /admin/protection (`?tab=classification\|watermark\|exports`) · `encryption`* /admin/tenant/encryption · `sync`* Devices & Sync /admin/tenant/sync |
| `compliance` Compliance & records | `records-retention`* (`?tab=records\|retention`) · `legal`* Legal holds & e-discovery (`holds\|ediscovery`) · `privacy`* /admin/privacy · `audit`* Audit & SIEM (`log\|forwarding`) · `data-governance`* (`compliance\|residency\|certification`) |
| `config` Configuration & operations | `subscription`* (`plan\|license`) · `tenant-settings`* (`flags\|upload`) · `metadata-schema`* · **+** `workflows` /admin/workflows · **+** `templates` /templates · **+** `bulk` /admin/bulk · **+** `permission-lag` /admin/permission-lag · **+** `integrations` /admin/integrations (Integration catalogue → /integrations, then the seven tabs `esign\|connectors\|webhooks\|email\|events\|mcp\|ipaas`) |
| `intel` Intelligence | `tagging`* "Tagging" (`catalog\|thresholds\|review`; the canvas's "AI tagging" would hide the tag catalogue) · **+** `ai` AI & Models (`provider\|ner\|models\|usage`) · **+** `ocr` (`config\|review`) · **+** `ingestion` (`review\|items`) · **+** `pii-scanning` (`findings\|config`) · **+** `routing-rules` /admin/intelligence/routing-rules · **+** `filing-analytics` · **+** `anomalies` /admin/intelligence/anomalies |
| `platform` Platform administration | **+** `support-search`, `db-info`, `load-tests` under /admin/platform/ (`audience: 'operator'`) |

Totals: 30 areas = today's 30 cards. Kept beyond the canvas: 12 tenant areas (workflows, templates, bulk, permission-lag, integrations, ai, ocr, ingestion, pii-scanning, routing-rules, filing-analytics, anomalies) plus 3 operator areas. Hidden canvas areas: "Ask & search" (`admin.askSearchSettings`) and "Language & translation" (`admin.languageSettings`): no tenant-level settings API exists for either (translation is per document; `/intelligence/translate`), so no card until the backlog rows BB-704 and BB-705 land. The old group blocks "Tenant administration" and "Integrations" (and keys `admin.group.tenant*`, `admin.group.integrations*`) are retired; "Integrations" moves into `config`. Drawer-opening areas: 14; direct links: 16.

### 4.2 Layout

`PageLayout` → `PageHeader` (h1 "Administration", today's lead; no actions) → overview strip → body. Body: `flex items-start gap-7` (28) from 1101px; below 1101px `flex-col gap-4`, the search field full width, the `SubNav` wrapped as a row (SP1 §6.18, `stackBelow={1100}`). The 1101 break is the artboard's `@media (max-width:1100px)`.

| viewport | content width | body | grid (`CardGrid min=280 gap=12`) |
|---|---|---|---|
| 1440 (rail expanded 256) | 1136 | nav 228 + gap 28 + 880 | 3 columns (864) |
| 1180 | 876 | nav 228 + gap 28 + 620 | 2 columns (572) |
| 801–1100 (rail expanded) | 497–796 | stacked: search, nav row, grid | 1–2 columns |
| 390 | 358 | stacked | 1 column; drawer full width |

Group block: `section` named by its h2; h2 15/20 600 beside the group lead 13/20 muted (baseline, gap 10, wraps); 12px to the grid; 28px between blocks.

### 4.3 Overview strip and data

Page-local `AdminOverviewStrip` (SP1 §6.23 leaves it to SP7): one card (radius 14, 1px border, `shadow-sm`, `overflow-hidden`), `grid gap-px bg-border`, cells `bg-card px-5 py-4 min-w-0`. Columns: 1 below 561px, 2 from 561px, and from 1101px as many as there are cells (4 with the Tenant cell, 3 without); an odd last cell spans both columns in the two-column layout. Cell: label 12/16 500 muted; value 22/26 600 `tabular-nums` (6px below the label); note 12/16 muted (4px below). Admin and owner only (and platform admins); a compliance officer gets no strip (workspace lists are permission-filtered, so the numbers would not be tenant totals).

| cell | value | note | source (no new request) |
|---|---|---|---|
| Tenant (capability `admin.tenantSlug`, hidden until BB-701) | slug in Geist Mono 18/24 500, `dir="ltr"`, beside a 26px tile (radius 7, `bg-primary`, initial 12 700); ghost xs icon button copies it with `copyText`, label "Copy tenant ID" then "Tenant ID copied" (Check icon, `aria-live="polite"`, resets after 2s) | "Used on the sign-in page" | `/auth/me` `tenant_slug` |
| Workspaces | `workspaces.length` | "{{shared}} shared · {{private}} private" (`shared_with_count > 0` = shared) | `['workspaces']` (`getWorkspaces`, shared with the dashboard) |
| Documents | `Σ Number(document_count)`; any non-finite term = failed cell (proto int64 arrives as a string) | two largest lifecycle buckets, "6 Draft · 2 In review" (`lifecycleLabel`, SP1 §5); "No documents yet" at 0 | workspaces sum; buckets from `['dashboard','metrics']` through a new `useLifecycleCounts()` selector in `useDashboardMetrics.ts` |
| Awaiting approval | `in_review` bucket count | "Documents in review" (0: "Nothing in review"): the caption says what is counted | same facet (default: from the facet with this caption until BB-703; the user may override at review). Tenant-wide, unlike the dashboard KPI, which counts the viewer's own tasks; search-index counts can lag ingestion (risk) |

States per cell: loading = skeleton value; failed = "—" with note "Couldn't load" and a ghost xs "Retry"; an unavailable facet (`isUnavailable`) drops the note, never shows 0. Values go through `formatNumber`.

### 4.4 Navigation, search, pins, URL state

- **Left nav** (228px): `SearchInput` (label "Search settings", `debounceMs` 0, 10px below), then `SubNav mode="filter" idleTone="muted" sticky aria-label="Setting areas"`: "All settings" (n), "Pinned" (p), then each non-empty group with its area count. Counts are of areas the viewer may see and do not change with the query.
- **Search** matches title, description and drawer-link labels, normalised with `normalize('NFKD')`, combining marks stripped (Arabic tashkeel too) and `toLocaleLowerCase(lng)`. With a query the Pinned block is dropped and groups list only matches. An `sr-only` `aria-live="polite"` line speaks "{{count}} areas match" (six Arabic forms).
- **Pins:** `store/adminPinsStore.ts`, zustand `persist` key `sedoc.admin-pins.v1`, shape `{ byUser: Record<userId, string[]> }`, storage wrapped in try/catch (unavailable storage means session-only pins). No seeded pins (the artboard's identity/records/audit are sample data). Ids not visible to the viewer are ignored and pruned on the next write. In "All" with no query and at least one pin, a "Pinned" block (lead "The areas you visit most") comes first, in pin order; those areas also stay in their group. Cross-device pins need BB-609 (the `admin.pins` key of SP6's per-user preferences row).
- **URL** (`validateSearch`): `?group=all|pinned|<groupId>` (default omitted), `?q=`, `?open=<areaId>`. Search typing uses `replace`; opening the drawer pushes, so Back closes it; closing uses `replace`. An `open` id the viewer cannot see is dropped.
- **Empty states** (dashed `EmptyState` md): no pins, "Nothing pinned yet / Use the star on any area to keep it at the top." with outline "Show all settings"; no match, "No settings match “{{q}}” / Try another word, like “retention” or “SSO”." (examples are localised; `{{q}}` in `<bdi>`) with outline "Clear search".

### 4.5 Cards

`interactiveCard` frame (SP1 §6.19): radius 14, `bg-card`, 1px border, `shadow-xs`, `ps-4 pe-3.5 py-4`, `flex items-start gap-3.5`; hover border `foreground/22` + `shadow-md`. Tile 40px, radius 10, `bg-muted`, today's lucide icon at 20px, `aria-hidden`. Title 14/20 600; description 13/18 muted, 3px below, no line clamp (descriptions run to three lines at 280px). The title is the stretched target (`stretchedTarget`, SP1 §6.19): a `<button aria-haspopup="dialog">` for drawer areas, a router `<a>` otherwise; its `::after` covers the card and carries the focus halo. Pin: ghost xs icon 28×28, `-mt-1.5 -me-1.5`, `relative z-[1]`, `aria-pressed`, named "Pin {{name}}" / "Unpin {{name}}", Star 16px (filled `foreground` pinned, outlined `muted-foreground` not). Test ids: `admin-card-<id>`, `admin-pin-<id>`.

### 4.6 Drawer

`Sheet` (SP1 §6.26: `side="end"`, `width={460}`, `padded={false}`), width 460, `max-w-full`, `bg-background`, `border-s`, `shadow-lg`, no padding on the content (sections pad themselves). Header `px-5 pt-5 pb-4`, border-b: group name 12/16 500 muted; h2 (`SheetTitle`) 20/28 600 −0.02em, 4px below; description muted (`SheetDescription`); the Sheet's close button (ghost sm 32px) at the end. Body scrolls, `py-4 px-3`: "In this area" 12/16 500 muted `px-3 pb-2`; link list gap 2, each row a router link, min-height 44, `px-3`, gap 10, radius 8, label 500, `DirectionalIcon` ChevronRight 16 muted at the end, hover `bg-accent`; then a callout (`mx-3 mt-4`, `p-3`, radius 10, 1px border, Info 16px, 13/19 muted): "Changes here apply to everyone in your organisation." (compliance officer: "You have read-only access here."). Footer `px-5 py-4`, border-t, gap 8: primary link "Open {{title}}" (`flex-1`, 36px, to the area's default destination) and an outline button "Pin" / "Pinned" with the Star icon, `aria-pressed`. Focus: Radix traps and Esc closes; because open state lives in the URL, `onCloseAutoFocus` focuses the card title `[data-area-id=<id>]`. Test ids `admin-drawer`, `admin-drawer-link-<linkId>`.

### 4.7 Role gating

| viewer | areas | strip | lead |
|---|---|---|---|
| `admin`, `owner` | all `audience: 'tenant'` (27) | yes | `admin.description` |
| platform admin | tenant areas (the `/admin` guard admits them) plus the 3 operator areas, only when `isPlatformBuild()` | yes | `admin.description` |
| `compliance_officer` | exactly the areas whose `to` passes `adminPathAllowsComplianceOfficer`: `tagging`, `ocr`, `pii-scanning`, `anomalies` | no | `admin.description_co` |
| others | the `/admin` route guard redirects to `/` (unchanged) | | |

One predicate, `areaVisibleTo(area, user)`, feeds cards, nav counts, search and the `?open=` check. It fixes a latent defect: today the Platform group shows for any `is_platform_admin` user, but `/admin/platform/*` throws `notFound` in standard builds (`requirePlatformBuild`), so the hub advertised three 404s.

### 4.8 Sign out

Not on the page (section 3). The avatar menu's "Sign out" (SP1 §8.1) is the only path, and `70-a11y`'s admin case asserts it is reachable from `/admin`.

## 5. Integrations

### 5.1 Catalogue and kept features

`components/integrations/catalogue.ts`, order as below: the seven drawn-and-supported cards first, then kept extras (SP1 §9.5 pattern 3). Categories are the artboard's six, so no new chip.

| id | name (category) | status source | connected when | Manage / Open | Disconnect |
|---|---|---|---|---|---|
| `erp` | ERP (RAABYT One) (Business systems) | `GET /integrations/erp/customers` | 200; target "{{count}} customers" | Open → /integrations/erp (primary-outline) | none (revoke its key in API keys) |
| `email` | Email import (Capture) | `GET /admin/email-configs` | ≥1 `active`; attention if an active one has `last_error` | /admin/integrations?tab=email | none |
| `gdrive` | Google Drive (Cloud storage) | `GET /connectors` (`google`) | `is_active && sync_status==='authorized'` | ?tab=esign&sub=connectors | `disconnectGoogle` |
| `onedrive` | OneDrive and SharePoint (Cloud storage) | `GET /connectors` (`m365`) | same | ?tab=connectors | `disconnectM365` |
| `docusign` | DocuSign (E-signature) | `GET /signatures/esign/connections` | row exists; attention on `expiring_soon` / `expired` | ?tab=esign&sub=connections | `disconnectESign('docusign')` |
| `webhooks` | Webhooks (Developer) | `GET /webhooks` | ≥1 `active` | ?tab=webhooks | none |
| `api` | REST API (Developer) | `GET /auth/api-keys` | ≥1 key not revoked or expired | /admin/api-keys | none |
| `salesforce` + | Salesforce (Business systems) | `GET /connectors` (`salesforce`) | as Google | ?tab=connectors | none (no disconnect call) |
| `adobe_sign` + | Adobe Sign (E-signature) | esign connections | as DocuSign | ?tab=esign&sub=connections | `disconnectESign('adobe_sign')` |
| `twilio` + | SMS (Twilio) (Messaging) | `GET /admin/notifications/twilio` (404 = none) | config exists | ?tab=esign&sub=notifications | none (modal has Remove) |
| `smtp` + | Outgoing email (SMTP) (Messaging) | `GET /admin/notifications/smtp` | config exists | same | none |
| `events` + | Event streaming (Developer) | `GET /admin/event-stream/tokens` | ≥1 token | ?tab=events | none |
| `mcp` + | MCP server (Developer) | api keys with a `mcp:` scope | ≥1 | ?tab=mcp | none |
| `ipaas` + | Automation platforms: Zapier, Make, n8n (Developer) | api keys with an `integrations:` scope | ≥1 | ?tab=ipaas | none |

"Manage" paths are under `/admin/integrations`. Hidden (section 5.6): Outlook add-in, Slack, Dropbox, Microsoft Teams, the "Request an integration" tile, "API documentation" and every "Learn more". The old ERP-only card list on `/integrations` is replaced by this page; its ERP card keeps the existing strings `integrations.erp_name`, `integrations.erp_desc`.

### 5.2 Status model and data

`type IntegrationState = 'connected' | 'available' | 'attention' | 'unknown'`; `interface IntegrationStatus { id: string; state: IntegrationState; reason?: 'token_expiring' | 'token_expired' | 'sync_failed'; count?: number; detail?: string }`. This is the shape of the future aggregate (BB-702). Until then `useIntegrationStatuses()` composes it from nine calls (customers, email-configs, connectors, esign connections, webhooks, api-keys, event tokens, twilio, smtp) with `useQueries`, `staleTime` 30s, `suppressErrorToast`; a failed call gives `unknown` for only the ids it feeds, so one outage never blanks the page. Swapping to the aggregate is a one-file change.

Counting: `attention` counts as Connected in the segments; `unknown` counts in neither, and a `role="status"` line above the grid reads "Couldn't check {{count}} integrations" with a "Retry" link button. Loading omits the Connected and Available counts (SP1 §6.3) and shows a skeleton badge and footer; no "Connect" is drawn before the state is known. Target line (12/16 muted, 14px icon) only when connected, from `count`/`detail`: "{{count}} customers", "{{count}} mailboxes", "Last sync {{when}}", "Account {{id}}" (`dir="ltr"`), "{{count}} endpoints", "{{count}} active keys". Badges are SP1 `StatusBadge`: Connected `chart-2`; "Token expiring" `chart-5`; "Reconnect needed" and "Sync failed" `destructive`. Available shows no badge.

### 5.3 Layout

`PageLayout`: `PageHeader` (h1 "Integrations", the artboard lead, no action). Toolbar: `SegmentedControl` All / Connected / Available with counts, then `SearchInput` ("Search integrations…", `flex-[1_1_220px] max-w-[320px]`, `debounceMs` 0). Second row, 12px below: `FilterChipGroup` (5.4). `ResultSummary placement="below"`: "{{shown}} integrations · {{connected}} connected", or "Showing {{shown}} of {{total}}" with "Clear filters" when any filter is on (SP1's `filters.showing` and `filters.clear`, §9.8). Content: `CardGrid min=300 gap=16` (one column at ≤800px). Filters combine with AND; a chip whose category has no visible card is not rendered. URL: `?status=connected|available`, `?category=<id>`, `?q=`.

Card (`ui-card` look, radius 14, `shadow-sm`, `px-5 py-[18px]`, `flex-col gap-3.5`): row of a 40px mark tile (radius 10, 1px border, `bg-outline-bg`, 13px 700 −0.02em Latin letters, `dir="ltr"`, `aria-hidden`), name (h2 15/20 600, a heading, not a link) over category 12/16 muted, and the badge at the end; description 14/21 muted, `flex-1`; target line; footer `border-t pt-3.5 flex gap-2`: available = outline sm "Connect" (`aria-label` "Connect {{name}}"); connected = outline sm "Manage" and, where 5.1 gives one, ghost sm "Disconnect" (`text-destructive` hover, label "Disconnect {{name}}"). Every footer button is a router link except Disconnect. No-match: dashed `EmptyState` md "No integrations match / Try another name or category." with "Clear filters".

### 5.4 FilterChip (ui/FilterChip.tsx; SP1 §7 leaves it to SP7)

```ts
export function FilterChip(p: { pressed: boolean; onPressedChange: (next: boolean) => void; children: ReactNode; count?: number; disabled?: boolean; className?: string }): JSX.Element
export function FilterChipGroup<T extends string>(p: { 'aria-label': string; value: T; onValueChange: (v: T) => void; options: { value: T; label: string }[]; allValue: T }): JSX.Element
```
Chip: 30px, radius full, `px-3`, gap 6, 1px `--border`, `bg-outline-bg`, 13/18 500 nowrap; hover `bg-accent`; pressed `bg-primary border-primary text-primary-foreground`; focus halo (SP1 common rule); transition 150ms. `<button type="button" aria-pressed>`. `FilterChipGroup` is `role="group"` single-select: pressing the active chip returns to `allValue`; Tab moves between chips (a filter, not a tablist). The row wraps (`gap-2`). Built here; promoted to SP1's list if a second screen adopts it. New contrast pairs: foreground on `--outline-bg`, `--primary-foreground` on `--primary`, in light and dark.

### 5.5 Flows (all exist today)

- **Connect / Manage:** navigate to the owning tab (5.1). The credential modals (`ESignCredentialsModal`, `GoogleWorkspaceModal`, `M365ConnectorModal`, Twilio, SMTP) and the OAuth redirects stay where they are; the catalogue does not duplicate their queries. To make that landing exact, the eSignature tab's inner sub-tabs (today local `useState`, buttons `tab-connections|envelopes|notifications|connectors`) become `?sub=connections|envelopes|notifications|connectors` (default `connections`) on `Tabs`, with `data-testid` kept on each `TabsTrigger`; `esign_error` handling is untouched.
- **Disconnect:** `ConfirmDialog` (destructive, focus on Cancel): "Disconnect {{name}}?" / "{{name}} stops working for everyone in your organisation until it is connected again." Confirm runs the call in 5.1, invalidates its query and `['integrations','status']`, then `notify.success("{{name}} disconnected")`; no Undo (OAuth cannot be restored). Failure uses the existing `useAppMutation` toast.
- **ERP:** "Open" only. Its state needs the BFF (`SEDOC_INTEGRATION_BFF_URL`); a 5xx makes it `unknown`, not Connected.
- **Guard:** `/integrations` gains `beforeLoad` admitting `admin`, `owner` and platform admins (the sidebar item already says so; today the URL itself is open and only the ERP API refuses). Others redirect to `/`.

### 5.6 Hidden for now (SP1 §9.4)

Keys in `lib/capabilities.ts`, all `enabled: false`: `integrations.outlookAddin` (BB-707), `integrations.slack` (BB-706), `integrations.apiDocs` and `integrations.learnMore` (BB-708), `integrations.requestTile` (BB-709), `integrations.dropbox`, `integrations.teams` (BB-709, out of scope: no connector exists), `admin.tenantSlug` (BB-701), `admin.askSearchSettings` (BB-704), `admin.languageSettings` (BB-705). The catalogue and hub are built from the same list with these entries present, so flipping a key in the PR that ships its backend shows the card.

## 6. Admin sub-pages (about 80 routes): exactly what changes

**Inherited from SP1, no SP7 code:** `PageHeader` restyle (62 admin files), segmented `Tabs` (about 17 tabbed pages), `Badge`, `Select`, `EmptyState`, `ConfirmDialog`/`TypedConfirmDialog`, Toaster, and the `DataTable` frame on its three admin callers (`api-keys.tsx`, `UserTable.tsx`, `AuditLogTable.tsx`).

**SP7 edits (mechanical, behaviour-preserving):**
1. The 29 raw `<input type="checkbox">` in 18 files (`routes/_authenticated/admin/*`, `components/admin/*`) become SP1 `Checkbox` with the same label association and `onCheckedChange`; the hand-rolled switch in `metadata-schema.tsx` becomes `Switch` (SP1 §6.11). A vitest scan fails if `type="checkbox"` reappears under those folders.
2. `ConnectionPill` in `admin/integrations/index.tsx` becomes `StatusBadge` with the section 5.2 tones; text and `data-testid="status-<provider>"` are unchanged.
3. The eSignature inner tabs read `?sub=` (5.5). The page title `adm.intg.title` becomes "Integration settings" (ar "إعدادات التكاملات") so it differs from the catalogue's h1.
4. The three `DataTable` callers pass `density` (users `comfortable`, api-keys `regular`, audit log `compact`) and an `aria-label`.
5. SSO sign-in link (SP6 §3 depends on it): on the SSO tab (`/admin/identity?group=auth&sub=sso`), each configured protocol gets one read-only row "Sign-in link" showing `{origin}/login?tenant={slug}&sso=saml|oidc` in Geist Mono, `dir="ltr"`, with a ghost xs copy button (`copyText`, "Copy link" then "Link copied", `aria-live="polite"`). It needs the tenant slug, so it sits behind `admin.tenantSlug` (BB-701) and is hidden until that ships. Keys `admin.sso.signin_link` "Sign-in link" / "رابط تسجيل الدخول", `admin.sso.copy_link` "Copy link" / "نسخ الرابط", `admin.sso.link_copied` "Link copied" / "تم نسخ الرابط".

**Not changed:** layouts, copy, routes, queries, test ids, hand-rolled tables on other pages, breadcrumbs (`/admin/identity` already humanises). A later admin redesign owns the rest.

## 7. RTL and bidi

The drawer opens from the inline end: the Sheet's `side="end"` is `end-0` with a logical slide (the shipped `right` variant animates from the physical right, wrong in RTL; SP1 §6.26). Chevrons use `DirectionalIcon`; the star, copy and sort icons do not mirror. Body DOM order is nav then content, so the nav sits at the right in Arabic. Slug, account ids, `host:port`, mark tiles and `Kbd` are `dir="ltr"`; query echoes, workspace-derived target text and any name from data are `<bdi>`/`dir="auto"`. Pin and close buttons use `-me-1.5`/`end-*`. The strip grid is symmetric; chips wrap from the inline start. Counts use `formatNumber` (Latin digits). Search normalisation (4.4) makes Arabic queries match with or without diacritics. `lint:rtl` stays clean.

## 8. i18n

All in `common` (`public/locales/{en,ar}/common.json`), en and ar in the same commit as the UI (parity test). Kept: `admin.card.*`, `admin.title`, `admin.description*`, `admin.group.{people,security,compliance,config,intel,platform,platform_desc}`, `integrations.erp*`. Removed: `admin.group.tenant`, `tenant_desc`, `integrations`, `integrations_desc`. New:

| key | en | ar |
|---|---|---|
| `admin.group.<id>_desc` (5) | "Who can sign in, and how apps and links reach your data" · "Protect content wherever it goes" · "Keep, hold, export and prove what happened" · "Plan, features and how documents are described" · "How SeDoc reads, tags and answers from your documents" | من يمكنه تسجيل الدخول، وكيف تصل التطبيقات والروابط إلى بياناتك · احمِ المحتوى أينما ذهب · احتفظ بالسجلات وجمّدها وصدّرها وأثبت ما حدث · الخطة والميزات وكيفية وصف المستندات · كيف يقرأ SeDoc مستنداتك ويضع الوسوم عليها ويجيب منها |
| `admin.hub.search_label` / `search_ph` | Search settings / Search settings… | ابحث في الإعدادات / ابحث في الإعدادات… |
| `admin.hub.nav_all` / `nav_pinned` | All settings / Pinned | كل الإعدادات / المثبّتة |
| `admin.hub.pin_named` / `unpin_named` | Pin {{name}} / Unpin {{name}} | تثبيت {{name}} / إلغاء تثبيت {{name}} |
| `admin.hub.pinned_lead` | The areas you visit most | الأقسام التي تزورها كثيرًا |
| `admin.hub.empty_pinned_title` / `_text` | Nothing pinned yet / Use the star on any area to keep it at the top. | لا شيء مثبّت بعد / استخدم النجمة على أي قسم لإبقائه في الأعلى. |
| `admin.hub.empty_search_title` / `_text` | No settings match “{{q}}” / Try another word, like “retention” or “SSO”. | لا توجد إعدادات تطابق «{{q}}» / جرّب كلمة أخرى، مثل «الاحتفاظ» أو «الدخول الموحّد». |
| `admin.hub.results_*` (six forms) | {{count}} areas match | six forms |
| `admin.hub.in_area` / `open_named` | In this area / Open {{name}} | في هذا القسم / فتح {{name}} |
| `admin.hub.drawer_note` / `drawer_note_readonly` | Changes here apply to everyone in your organisation. / You have read-only access here. | التغييرات هنا تسري على كل من في مؤسستك. / لديك صلاحية القراءة فقط هنا. |
| `admin.overview.{tenant,workspaces,documents}` | Tenant · Workspaces · Documents | المستأجر · مساحات العمل · المستندات |
| (reused) `dashboard.kpi.awaiting_approval` | Awaiting approval (existing key, shared with the dashboard and Reports) | existing |
| `admin.overview.{tenant_note,shared_private,in_review,nothing_in_review,no_documents,copy,copied,load_failed}` | Used on the sign-in page · {{shared}} shared · {{private}} private · Documents in review · Nothing in review · No documents yet · Copy tenant ID · Tenant ID copied · Couldn't load | تُستخدم في صفحة تسجيل الدخول · {{shared}} مشتركة · {{private}} خاصة · مستندات قيد المراجعة · لا شيء قيد المراجعة · لا توجد مستندات بعد · نسخ معرّف المستأجر · تم نسخ معرّف المستأجر · تعذّر التحميل |
| `integrations.filter.{all,connected,available,all_categories,search,search_label}` | All · Connected · Available · All categories · Search integrations… · Search integrations | الكل · متصل · متاح · كل الفئات · ابحث في التكاملات… · ابحث في التكاملات |
| `integrations.category.<id>` (6) | Cloud storage · E-signature · Messaging · Capture · Business systems · Developer | التخزين السحابي · التوقيع الإلكتروني · المراسلة · الالتقاط · أنظمة الأعمال · المطوّرون |
| `integrations.status.{connected,token_expiring,reconnect,sync_failed,unknown_n}` | Connected · Token expiring · Reconnect needed · Sync failed · Couldn't check {{count}} integrations (six forms) | متصل · الرمز على وشك الانتهاء · يلزم إعادة الربط · فشلت المزامنة · تعذّر فحص {{count}} تكامل (six forms) |
| `integrations.action.{connect_named,manage,disconnect_named,open}` | Connect {{name}} · Manage · Disconnect {{name}} · Open | ربط {{name}} · إدارة · قطع الاتصال بـ{{name}} · فتح |
| `integrations.disconnect.{title,body,done}` | Disconnect {{name}}? · {{name}} stops working for everyone in your organisation until it is connected again. · {{name}} disconnected | قطع الاتصال بـ{{name}}؟ · يتوقف {{name}} عن العمل لكل من في مؤسستك إلى أن يُربط من جديد. · تم قطع الاتصال بـ{{name}} |
| `integrations.summary_*` (six forms) | {{shown}} integrations · {{connected}} connected | {{shown}} تكاملات · {{connected}} متصلة (six forms) |
| `integrations.empty_{title,text}` | No integrations match / Try another name or category. | لا توجد تكاملات مطابقة / جرّب اسمًا أو فئة أخرى. |
| `integrations.catalog.<id>.{name,desc,target}` (14) | see below | names: نظام تخطيط الموارد (RAABYT One) · استيراد البريد · Google Drive · OneDrive وSharePoint · DocuSign · خطافات الويب · واجهة REST البرمجية · Salesforce · Adobe Sign · الرسائل النصية (Twilio) · البريد الصادر (SMTP) · بث الأحداث · خادم MCP · منصات الأتمتة: Zapier وMake وn8n; descriptions and target lines are translated in commit 7 |

Card copy (en): `erp` "Customer documents from your ERP, filed into each customer's folders." · `email` "Poll a Microsoft 365, Gmail or IMAP mailbox and file attachments into a workspace." · `gdrive` "Import files from Google Drive into a workspace." · `onedrive` "Browse OneDrive and SharePoint libraries and import files into a workspace." · `docusign`/`adobe_sign` "Send documents for signature and file the signed copy." · `webhooks` "Send events such as uploads, approvals and deletions to your own systems." · `api` "Create API keys to read and write documents from your own apps." · `salesforce` "Link Salesforce records to documents." · `twilio` "Send SMS notifications through your Twilio account." · `smtp` "Send notification email through your own mail server." · `events` "Mirror tenant events to your own stream consumer." · `mcp` "Let AI assistants search and read documents through MCP." · `ipaas` "Trigger Zapier, Make or n8n flows from SeDoc events." Plural keys carry all six Arabic forms; Arabic copy follows the catalogue's existing terms (المستأجر, مساحات العمل).

## 9. Tests

- **Unit:** `catalogue.test.ts` (30 unique ids; every `to`+`search` resolves in the generated route tree; the compliance-officer set is exactly `tagging`, `ocr`, `pii-scanning`, `anomalies`; operator areas hidden without the platform build; `links>=2` iff drawer; every label key exists in en and ar). Hub: groups and counts per role; pin toggle persists per user and survives unavailable storage; search incl. Arabic with and without diacritics; `?open=` opens the drawer, Esc closes it and focus returns to the card; strip figures with string int64 (`"4"`), a failed cell, hidden Tenant cell, odd-cell span. `FilterChip`/`Group` (pressed, single-select, keyboard, axe light/dark/RTL, contrast pairs). Integrations: `useIntegrationStatuses` composition (one failing call gives `unknown` only for its ids; attention mapping), filters AND-combine and round-trip the URL, counts omitted while loading, disconnect confirm calls the right mutation and invalidates, ERP card has no Disconnect, route guard bounces a member. Sweep scan test (section 6). `capabilities` test finds each backlog id in `docs/superpowers/specs/redesign-backend-backlog.md`.
- **A11y (`expectNoAxeViolations`):** hub, hub with the drawer open, hub empty states, catalogue, catalogue no-match; light, dark, RTL.
- **E2E, new:** `67-admin-hub.spec.ts` (search, pin and reload, drawer open from a deep link, role views with mocked `/auth/me`, tenant cell hidden) and `68-integrations-catalogue.spec.ts` (status mocks, chips, search, Manage deep link lands on the right inner tab, Disconnect with confirm).
- **E2E, retargeted, none deleted:** `70-a11y` admin landing (new h1 assertions, drawer-open scan, add `/integrations` in light, dark, RTL), `72-rtl-geometry` (add `/integrations` and `/admin?open=identity`), `i18n-rtl-shell` (drawer rect touches the left edge under `dir=rtl`), `53-esign-connectors` (selectors unchanged; add the `?sub=envelopes` deep link). `38`, `44`, `56`, `57`, `58` keep their selectors and are re-run after the checkbox sweep.
- **Screenshots** in the hand-back: hub, hub with drawer, catalogue, catalogue no-match at 1440, 1180, 390; light, dark, RTL.

## 10. Migration order (one commit each; en + ar inside each)

1. `catalogue.ts` for the hub, `areaVisibleTo`, tests (hub still old).
2. Capability keys (rows BB-701…BB-709 already in the backlog file), `useLifecycleCounts()` selector.
3. `FilterChip`, `FilterChipGroup`, contrast pairs.
4. Hub page: `PageLayout`, left nav, search, groups, cards, pins store, URL state, empty states; platform gating fix.
5. Overview strip.
6. Drawer on `Sheet side="end"`.
7. Integrations catalogue data, `useIntegrationStatuses`, disconnect mutations.
8. Integrations page: guard, toolbar, chips, cards, summary, empty states.
9. `admin/integrations`: `?sub=`, inner `Tabs`, `StatusBadge`, title.
10. Checkbox and Switch sweep, `DataTable` props, SSO sign-in link row (section 6 item 5, hidden behind `admin.tenantSlug`).
11. E2E: new 67 and 68, retarget 70, 72, i18n-rtl-shell, 53.
12. Screenshots, hand-back, backlog rows updated.

## 11. Risks

- **Two clicks to reach 14 areas.** Direct links for the other 16, `?open=` deep links and pins soften it; the drawer's first action is "Open".
- **Status from nine calls.** Slower and partial until BB-702; per-source `unknown` and a retry line contain failures. The ERP call goes through the BFF and may be slow (it times out as `unknown`).
- **Pins live in one browser.** Cleared storage loses them until BB-609 (SP6's preferences row) carries them.
- **Awaiting approval comes from the search index** and can lag ingestion; it is tenant-wide while the dashboard KPI is per user, so the two can differ.
- **Sheet and SubNav rely on SP1 §6.26 and §6.18** (section 13); without `side="end"` the drawer would slide from the wrong edge in RTL.
- **Radix `Checkbox` swap** touches 18 files; forms that relied on native `input` semantics (`name`, `form` reset) must pass `name`.
- **Platform cards now vanish in standard builds** for platform admins (they 404 today).
- **`/integrations` becomes role-guarded**; a bookmarked URL for a member now redirects.
- **Off-system breakpoint 1101** is the artboard's value; `lint:rtl` is unaffected.

## 12. Backend backlog (SP7's block `BB-701…`, SP1 §9.4; the rows exist in `redesign-backend-backlog.md` and SP7's plan updates them)

| # | feature | backend needed | unlocks |
|---|---|---|---|
| BB-701 | Tenant slug in the admin header | `GET /auth/me` adds `tenant_slug` and `tenant_name` (`PublicView` plus `GetOrganizationByID`, already in the repo); S | `admin.tenantSlug` |
| BB-702 | Integration status in one call | `GET /api/v1/integrations/status`, admin/owner, RLS-scoped → `{ generated_at, items: [{ id, state: 'connected'\|'available'\|'attention'\|'unknown', reason?, count?, detail?, last_sync_at?, error? }] }`, 1s budget per source, a failed source returns `state:'unknown', error:'source_unavailable'`; ids as in 5.1; owner: auth (default; it already fronts `/api/v1/integrations/*`; the user may override at review); M | replaces the nine calls |
| BB-703 | Tenant-wide awaiting-approval count | `GET /workflows/approvals/summary` → `{ pending, oldest_waiting_at }`; S | Postgres-authoritative strip cell |
| BB-704 | Ask & search tenant settings | product definition first (answer sources, indexing); then `GET`/`PUT /admin/search/settings` | `admin.askSearchSettings` |
| BB-705 | Language & translation tenant settings | product definition first (detection, targets); `GET`/`PUT /admin/intelligence/translation-settings` | `admin.languageSettings` |
| BB-706 | Slack | notification Slack adapter exists; add `PUT`/`DELETE`/`GET /admin/notifications/slack` → `{ configured, channel, last_sent_at }` | `integrations.slack` |
| BB-707 | Outlook add-in state | `GET /admin/addins/outlook` → `{ registered, last_seen_at }` | `integrations.outlookAddin` |
| BB-708 | API reference and per-integration docs | serve `docs/api/openapi.yaml` same-origin (static page) plus a docs URL per integration | `integrations.apiDocs`, `integrations.learnMore` |
| BB-709 | Out of scope | Dropbox, Box, Microsoft Teams connectors; a "request an integration" channel (not planned) | `integrations.dropbox`, `integrations.teams`, `integrations.requestTile` |

Pins across devices are not a row here: they are the `admin.pins` key of BB-609, SP6's single per-user preferences row (`GET/PATCH /auth/me/preferences`). BB-701 is the single row for tenant identity (`tenant_slug`, `tenant_name`) on `/auth/me`; any other SP that needs it references BB-701.

## 13. Relies on SP1

- `Sheet` `side="end"`, `width`, `padded={false}` for the drawer (SP1 §6.26).
- `SubNav` `stackBelow={1100}` (SP1 §6.18).
- `stretchedTarget`, exported apart from `interactiveCard` and usable on a `<button>` (SP1 §6.19).
- `lib/tones.ts` as written: SP7 maps integration states to `chart-2`, `chart-5` and `destructive` locally (SP1 §6.14).
- `filters.showing`, `filters.clear` (SP1 §9.8); `UnsavedChangesBar` from SP6's `components/shared/` if an admin form adopts it (SP1 §7).
- Backlog id block `BB-701…` (SP1 §9.4); journey numbers 67 and 68 (SP1 §10).
