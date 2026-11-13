import type { ReactNode } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useDirection } from '@/hooks/useDirection'
import { LayoutDashboard, CheckSquare, Trash2, Settings, FolderOpen, Boxes, Sparkles, BookOpen, UserCog, Lock, Users, Globe, Inbox, Bell, GitBranch, type LucideIcon , BarChart3 } from 'lucide-react'
import { cn } from '@/lib/cn'
import { ROUTE_META } from '@/lib/routeMeta'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/shadcn/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { useAuthStore } from '@/store/authStore'
import { listSmartFolders, type SavedSearch, type TreeVisibility } from '@/api/savedSearches'
import { LanguageSelector } from '@/components/shared/LanguageSelector'
import { BrandMark } from './brand-mark'
import { useRailCollapsed } from './route-shell'

export interface NavItem {
  to: string
  icon: LucideIcon
  // The route's sidebar name from the route map (lib/routeMeta.ts), a `common` key: the rail,
  // the breadcrumb and the tab title name a page alike (QA 2026-11-04 #9).
  labelKey: string
  // exact = false means "/admin" matches /admin/users too
  exact?: boolean
  // Restrict the link to a set of roles. Omitted = visible to all.
  // The backend already 403s admin endpoints for non-admin roles, so
  // this is purely a UX guard — but without it a Member sees an
  // empty Admin shell that looks broken (BUG-B).
  roles?: string[]
}

export interface NavGroup {
  labelKey: string
  items: NavItem[]
}

/** A route's sidebar name: its `nav` name in the route map, else its label. */
function navLabel(to: string): string {
  const meta = ROUTE_META[to]
  return meta.nav ?? meta.label
}

export const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: 'sidebar.workspace',
    items: [
      { to: '/', icon: LayoutDashboard, labelKey: navLabel('/'), exact: true },
      { to: '/workspaces', icon: FolderOpen, labelKey: navLabel('/workspaces') },
      // Cross-workspace surface for folders shared with the caller via
      // folder_grants (direct or group). Hidden from admins is NOT a
      // goal — admins see all so they'd rarely need this, but it's
      // safe + cheap to show universally.
      { to: '/shared-with-me', icon: Inbox, labelKey: navLabel('/shared-with-me') },
      // /search entry removed 2026-05-29 — search is reached via the
      // header search bar (Cmd+K). Result page still lives at /search.
      { to: '/ask', icon: Sparkles, labelKey: navLabel('/ask') },
      // Saved searches moved into the header search dropdown (recents +
      // saved, star-to-save). The /saved-searches management page still
      // exists for alerts/subscribers/smart folders — linked from the
      // dropdown footer, no longer top-level nav.
      // ADR 0104 — clause library.
      { to: '/clauses',        icon: BookOpen,  labelKey: navLabel('/clauses') },
      // Approval templates. No `roles`: the route has no gate, and the service
      // filters templates per caller.
      { to: '/workflows',      icon: GitBranch, labelKey: navLabel('/workflows') },
      // ADR 0118 workspace-templates gallery dropped from nav
      // 2026-07-28 (user request) — /templates route still resolves
      // for deep links.
      // ADR 0119 — analytics report builder (admin-gated backend-side).
      { to: '/reports',        icon: BarChart3, labelKey: navLabel('/reports'), roles: ['admin', 'owner'] },
      // Deleted files and folders belong with the library they came from, not with the Inbox
      // (QA 2026-11-04 #16): nothing arrives in the Trash.
      { to: '/trash', icon: Trash2, labelKey: navLabel('/trash') },
    ],
  },
  {
    // Native ERP↔SeDoc integration surface — replaces the old embedded
    // customer-files iframe. Its own top-level section so further
    // integrations can slot in beside ERP. Admin/owner only.
    labelKey: 'sidebar.integrations',
    items: [
      { to: '/integrations', icon: Boxes, labelKey: navLabel('/integrations'), roles: ['admin', 'owner'] },
    ],
  },
  {
    labelKey: 'sidebar.inbox',
    items: [
      { to: '/tasks', icon: CheckSquare, labelKey: navLabel('/tasks') },
      // The full notifications page: the bell's menu shows the latest few, and its "See all"
      // leads here too (QA 2026-11-04 #16).
      { to: '/notifications', icon: Bell, labelKey: navLabel('/notifications') },
    ],
  },
  {
    labelKey: 'sidebar.settings',
    items: [
      { to: '/settings', icon: UserCog, labelKey: navLabel('/settings') },
      // compliance_officer gets a filtered hub (intelligence read-only
      // pages the backend authorizes) — see COMPLIANCE_OFFICER_ADMIN_PATHS.
      { to: '/admin', icon: Settings, labelKey: navLabel('/admin'), roles: ['admin', 'owner', 'compliance_officer'] },
    ],
  },
]

/**
 * The groups a caller may see: items gated by `roles` are dropped unless the
 * role matches or the caller is a platform admin, and a group left with no
 * items disappears. Shared by the rail and the search dropdown's Go to list
 * (spec 8.2).
 */
export function visibleNavGroups(role: string, isPlatformAdmin: boolean): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => !i.roles || i.roles.includes(role) || isPlatformAdmin),
    }))
    .filter((g) => g.items.length > 0)
}

function isActive(pathname: string, item: NavItem) {
  if (item.exact) return pathname === item.to
  if (item.to === '/') return pathname === '/'
  return pathname === item.to || pathname.startsWith(item.to + '/')
}

// Shared item geometry for every row in the rail (nav links and smart
// folders): 32px tall, 8px radius, 14px text, 8px icon gap. Active and
// hover share one surface (`sidebar-accent`); focus is the 1px ring plus
// the shared 4px halo token, exactly as the Button paints it.
const NAV_ITEM_BASE = cn(
  'flex h-8 items-center gap-2 rounded-md px-2 text-sm transition-colors duration-150',
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0',
  'focus-visible:shadow-focus-halo',
)
const NAV_ITEM_IDLE = 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
const NAV_ITEM_ACTIVE = 'bg-sidebar-accent text-sidebar-accent-foreground'

// 32px group-label row (12px medium, muted). Shared by the nav groups and
// the smart-folders block so both headings line up.
const NAV_LABEL = 'flex h-8 items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground'

function NavLink({ item, collapsed, pathname }: { item: NavItem; collapsed: boolean; pathname: string }) {
  const { t } = useTranslation('common')
  const dir = useDirection()
  const active = isActive(pathname, item)
  const Icon = item.icon
  const label = t(item.labelKey)
  const link = (
    <Link
      to={item.to}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cn(
        NAV_ITEM_BASE,
        active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE,
        // Collapsed: a 40x32 icon button centred in the rail.
        collapsed && 'mx-auto w-10 justify-center px-0',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className={cn('truncate', collapsed && 'sr-only')}>{label}</span>
    </Link>
  )
  if (!collapsed) return link
  // The label is hidden, so a tooltip carries it on hover and on keyboard
  // focus (the native `title` it replaces never showed on focus). The sides
  // are physical, so they flip with the reading direction to stay beside the
  // rail, which sits at the inline start.
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side={dir === 'rtl' ? 'left' : 'right'}>{label}</TooltipContent>
    </Tooltip>
  )
}

// The collapse/expand control is not here: it lives in the header
// (app-topbar.tsx), as does the mobile drawer's opener; the sheet closes
// through its own control. Collapsed, the row keeps just the brand tile.
function BrandRow({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex h-14 shrink-0 items-center px-4">
      <Link
        to="/"
        aria-label={collapsed ? 'SeDoc' : undefined}
        className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
      >
        <BrandMark />
        {!collapsed && (
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold leading-[18px] text-sidebar-foreground">SeDoc</span>
            <span className="truncate text-xs leading-4 text-muted-foreground">{t('sidebar.tagline')}</span>
          </span>
        )}
      </Link>
    </div>
  )
}

function NavGroupBlock({
  group,
  collapsed,
  pathname,
  isFirst,
  pinToBottom,
  children,
}: {
  group: NavGroup
  collapsed: boolean
  pathname: string
  isFirst: boolean
  // Pushes the group to the bottom of the rail (margin-top: auto). The
  // rail is a flex column, so this only has an effect when the nav has
  // spare height; on short viewports the nav scrolls instead.
  pinToBottom: boolean
  children?: ReactNode
}) {
  const { t } = useTranslation('common')
  const label = t(group.labelKey)
  return (
    // role=group + aria-label keeps the grouping available to assistive
    // tech in collapsed mode too, where the visible label row is gone.
    <div
      role="group"
      aria-label={label}
      className={cn(
        'space-y-0.5',
        // Collapsed: no label rows, so a hairline separates the groups.
        collapsed && !isFirst && 'border-t border-sidebar-border pt-3',
        pinToBottom && 'mt-auto',
      )}
    >
      {!collapsed && (
        <div aria-hidden="true" className={NAV_LABEL}>
          {label}
        </div>
      )}
      {group.items.map((item) => (
        <NavLink key={item.to} item={item} collapsed={collapsed} pathname={pathname} />
      ))}
      {children}
    </div>
  )
}

// ADR 0100 — smart folders block in the main sidebar. Shows a small
// section under the Workspace group with each smart folder linking to
// /search with the saved query prefilled. Hidden entirely when the
// caller has no smart folders or the sidebar is collapsed.
function SmartFoldersBlock({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation('common')
  const { data } = useQuery({
    queryKey: ['smart-folders'],
    queryFn: listSmartFolders,
    staleTime: 30_000,
    // Don't surface fetch errors here — empty list is the safe default,
    // and a transient 4xx during the post-login race shouldn't crash
    // the sidebar.
    retry: false,
  })
  if (collapsed) return null
  if (!data || data.length === 0) return null
  return (
    <div className="space-y-0.5">
      <div className={NAV_LABEL}>
        <Sparkles className="h-3 w-3" />
        {t('sidebar.smart_folders')}
      </div>
      {data.map((sf) => <SmartFolderLink key={sf.id} sf={sf} />)}
    </div>
  )
}

function SmartFolderLink({ sf }: { sf: SavedSearch }) {
  const Vis = visibilityIcon(sf.tree_visibility)
  return (
    <Link
      to="/search"
      search={{ q: sf.query, saved: sf.id } as any}
      className={cn(NAV_ITEM_BASE, NAV_ITEM_IDLE)}
      // The rail truncates a long name: the whole of it on hover.
      title={sf.name}
      data-testid={`smart-folder-${sf.id}`}
    >
      <Sparkles className="h-4 w-4 shrink-0" />
      {/* A user's name for the folder: its own direction, whatever the UI's. */}
      <span dir="auto" className="truncate">{sf.name}</span>
      <Vis className="ms-auto h-3 w-3 shrink-0 opacity-60" aria-label={sf.tree_visibility ?? 'private'} />
    </Link>
  )
}

function visibilityIcon(v?: TreeVisibility) {
  if (v === 'workspace') return Users
  if (v === 'public') return Globe
  return Lock
}

export function SidebarContent({ collapsed, footer }: {
  collapsed: boolean
  /** A row pinned under the nav (the mobile sheet's language control). */
  footer?: ReactNode
}) {
  const { t } = useTranslation('common')
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const role = useAuthStore((s) => s.user?.role ?? '')
  const isPlatformAdmin = useAuthStore((s) => s.user?.is_platform_admin === true)
  const visibleGroups = visibleNavGroups(role, isPlatformAdmin)
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <BrandRow collapsed={collapsed} />
      {/* Scrolls when nav items overflow short viewports, but without a
          visible scrollbar — the track/thumb read as clutter on the
          rail (same hidden-scrollbar pattern as the document tab bar).
          A flex column so the Settings group can sit at the bottom. */}
      <nav
        aria-label={t('a11y.primary_nav')}
        className="flex flex-1 flex-col gap-2 overflow-y-auto px-2 pb-4 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {visibleGroups.map((group, i) => (
          <NavGroupBlock
            key={group.labelKey}
            group={group}
            collapsed={collapsed}
            pathname={pathname}
            isFirst={i === 0}
            pinToBottom={group.labelKey === 'sidebar.settings'}
          >
            {group.labelKey === 'sidebar.workspace' && <SmartFoldersBlock collapsed={collapsed} />}
          </NavGroupBlock>
        ))}
      </nav>
      {footer && (
        <div data-testid="sidebar-footer" className="shrink-0 border-t border-sidebar-border px-2 py-2">
          {footer}
        </div>
      )}
    </div>
  )
}

// Desktop sidebar: fixed-position, persistent, collapsible (the header
// toggles it). 240px expanded / 64px collapsed; shown from the `shell`
// breakpoint (801px) up — below it the MobileSidebar sheet takes over.
// app-layout.tsx reserves the matching start padding. Collapsed comes from
// useRailCollapsed(): the user's one stored choice, the same on every route.
export function AppSidebar() {
  const collapsed = useRailCollapsed()
  return (
    <aside
      data-testid="app-sidebar"
      className={cn(
        'fixed inset-y-0 start-0 z-30 hidden border-e border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out motion-reduce:transition-none shell:block',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}

// Mobile drawer: triggered by the topbar's open-navigation button. Uses the
// canonical Sheet which gets focus-trap, swipe-dismiss, and slide-in
// animations from the canonical Radix surface. `side="start"` is the logical
// side: the drawer slides in from the reading direction's start edge, so in
// RTL it comes from the right with no direction check here. The Sheet's own
// defaults (400px wide, p-6) are for form panels; the drawer is the rail, so
// it sets 280px and no padding. Below the shell breakpoint the header has no
// room for the language control, so the sheet carries it in a footer row: on
// a phone this is the only place to switch language.
export function MobileSidebar({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation('common')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="start"
        width={280}
        padded={false}
        className="border-sidebar-border bg-sidebar shell:hidden"
      >
        <SheetTitle className="sr-only">{t('a11y.navigation')}</SheetTitle>
        <SidebarContent collapsed={false} footer={<LanguageSelector />} />
      </SheetContent>
    </Sheet>
  )
}
