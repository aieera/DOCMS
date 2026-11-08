import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CheckSquare, LogOut, PanelLeft, Search, UserCog } from 'lucide-react'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { useLogout } from '@/hooks/useAuth'
import { listMyTasks, taskKeys } from '@/api/tasks'
import { Breadcrumbs } from './breadcrumbs'
import { CORNER_BADGE } from './cornerBadge'
import { useRailCollapsed, useToggleRail } from './route-shell'
import { ThemeToggle } from './theme-toggle'
import { NotificationsMenu } from '@/components/notifications/NotificationsMenu'
import { LanguageSelector } from '@/components/shared/LanguageSelector'
import { shortcutLabel } from '@/lib/platform'
import { isolate } from '@/lib/bidi'
import { initialsOf } from '@/lib/initials'
import { cn } from '@/lib/cn'
import { Button, buttonVariants } from '@/components/ui/shadcn/button'
import { CountPill } from '@/components/ui/CountPill'
import { Kbd } from '@/components/ui/shadcn/kbd'
import { Separator } from '@/components/ui/shadcn/separator'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'

interface AppTopbarProps {
  onOpenMobileNav: () => void
}

export function AppTopbar({ onOpenMobileNav }: AppTopbarProps) {
  const { t } = useTranslation('common')
  // The rail is the user's one stored choice on every route; the toggle flips it.
  const collapsed = useRailCollapsed()
  const toggleRail = useToggleRail()
  return (
    <header
      role="banner"
      aria-label={t('a11y.app_toolbar')}
      // Flat 56px bar on the page background — a hairline bottom edge
      // separates it from the content. Side padding matches the content
      // column's (16px, 24px from the shell breakpoint).
      className="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background px-4 text-foreground shell:px-6"
    >
      {/* The rail's collapse control lives here, not in the rail: a persistent
          toggle from the shell breakpoint up, the drawer opener below it.
          The rail sits at the inline start, so the glyph mirrors in RTL. */}
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={toggleRail}
        className="hidden shell:inline-flex"
        aria-label={collapsed ? t('a11y.expand_sidebar') : t('a11y.collapse_sidebar')}
      >
        <PanelLeft className="h-4 w-4 rtl:-scale-x-100" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenMobileNav}
        className="shell:hidden"
        aria-label={t('a11y.open_navigation')}
      >
        <PanelLeft className="h-4 w-4 rtl:-scale-x-100" />
      </Button>
      <Separator orientation="vertical" className="hidden h-4 shell:block" />

      <div className="hidden min-w-0 flex-1 shell:block">
        <Breadcrumbs />
      </div>
      <div className="flex-1 shell:hidden" />

      {/* Below the `wide` breakpoint the 260px search trigger gives way to an
          icon button and the language control drops its text label: with the
          240px rail beside it, the full cluster overflowed the header from
          801px up to about 930px. */}
      <div className="flex items-center gap-2">
        <SearchTrigger />
        <MyTasksBadge />
        <NotificationsMenu />
        <div className="hidden shell:block">
          <LanguageSelector labelClassName="hidden wide:inline" />
        </div>
        <ThemeToggle />
        <Separator orientation="vertical" className="h-4" />
        <UserMenu />
      </div>
    </header>
  )
}

// The header's one search control (spec 8.1). It does not take input: typing
// happens in the command palette, which this opens (Ctrl/Cmd+K and `/` open it
// from anywhere; the key handling lives with the palette). Below `wide` it is a
// 36px ghost icon button, which is also how a phone reaches full search through
// the palette's first option; from `wide` it is an outline box carrying the
// shortcut chip at the end, 200px up to 1279px so the breadcrumb keeps its room
// beside the 240px rail, 260px from `xl`. One element, one accessible name.
function SearchTrigger() {
  const { t } = useTranslation('common')
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => setOpen(true)}
      aria-label={t('header.search_documents')}
      aria-haspopup="dialog"
      data-testid="header-search-trigger"
      className={cn(
        'wide:w-[200px] xl:w-[260px] wide:justify-start wide:border wide:border-input wide:bg-outline-bg',
        'wide:shadow-xs wide:ps-3 wide:pe-1.5',
      )}
    >
      <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="hidden min-w-0 flex-1 truncate text-start font-normal text-muted-foreground wide:inline">
        {t('header.search_documents')}
      </span>
      {/* dir=ltr: the chord re-ordered under RTL (QA SD-07); a keyboard
          shortcut is always LTR. Announced by the name above, so hidden from AT. */}
      <Kbd aria-hidden="true" dir="ltr" className="hidden select-none wide:inline-flex">
        {shortcutLabel('K')}
      </Kbd>
    </Button>
  )
}

function MyTasksBadge() {
  const { t } = useTranslation('common')
  // Shares the taskKeys.mine() cache with the dashboard KPI/Open-tasks
  // cards (same listMyTasks(false) query) so navigating to the
  // dashboard doesn't fire a second identical request.
  const { data } = useQuery({
    queryKey: taskKeys.mine(),
    queryFn: () => listMyTasks(false),
    refetchInterval: 30_000,
    staleTime: 15_000,
  })
  const count = (data ?? []).filter((t) => t.status === 'open' || t.status === 'in_progress').length
  // One phrasing for every count rather than an English "s" suffix:
  // Arabic pluralisation has six categories and does not follow the
  // singular/plural split this ternary assumed.
  const label = count > 0 ? t('tasks_badge.with_count', { count }) : t('tasks_badge.none')
  return (
    // A link, not a button that navigates: it opens in a new tab and the
    // browser announces it as a link. It is styled as the 36px ghost icon
    // button the rest of the cluster uses.
    <Link
      to="/tasks"
      className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative')}
      aria-label={label}
      title={label}
      data-testid="my-tasks-badge"
    >
      <CheckSquare className="h-4 w-4" />
      {count > 0 && (
        <CountPill count={count} variant="badge" className={CORNER_BADGE} data-testid="my-tasks-count" />
      )}
    </Link>
  )
}

function UserMenu() {
  const user = useAuthStore((s) => s.user)
  // L-2: during the hard-reload window between mount and /auth/me
  // resolving, `user` is null and the avatar previously rendered a
  // "?" initial — a flash of "looks logged out" before the real
  // initial appears. Gate on isHydrating so the initial slot stays
  // blank until auth state is definitively known. The dropdown
  // contents still gate on `user`, so opening the menu mid-hydration
  // shows nothing rather than empty rows.
  const isHydrating = useAuthStore((s) => s.isHydrating)
  const navigate = useNavigate()
  const logout = useLogout()
  const { t } = useTranslation('common')
  // One grapheme: initialsOf gives up to two (first letter of each of the
  // first two words), and only the first word's is wanted in a 32px circle.
  const displayName = user?.display_name?.trim() ?? ''
  const initial = initialsOf(displayName.split(/\s+/)[0]) || '?'
  // The name is a user value placed in an aria-label, so it is bidi-isolated;
  // a user with no display name keeps the plain "Account menu".
  const label = isHydrating
    ? t('a11y.loading_account')
    : displayName
      ? t('a11y.account_menu_named', { name: isolate(displayName) })
      : t('a11y.account_menu')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          data-testid="user-avatar-button"
          className="rounded-full bg-muted text-xs font-semibold text-foreground"
          disabled={isHydrating}
        >
          {isHydrating ? (
            <span aria-hidden className="inline-block h-3 w-3 animate-pulse rounded-full bg-foreground/20" />
          ) : (
            initial
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px]">
        {user && (
          <>
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col gap-0.5">
                {/* dir=auto: a name in the other script lines up by its own
                    first strong character. An email always reads LTR, but
                    self-start keeps it at the menu's inline start. Both
                    truncate in the 220px menu: the whole text on hover. */}
                <p dir="auto" title={user.display_name} className="truncate text-sm font-medium leading-none text-foreground">
                  {user.display_name}
                </p>
                <p dir="ltr" title={user.email} className="max-w-full self-start truncate text-xs leading-none text-muted-foreground">
                  {user.email}
                </p>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => navigate({ to: '/settings' })}>
          <UserCog className="h-4 w-4" />
          {t('account.my_settings')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => logout()}>
          <LogOut className="h-4 w-4" />
          {t('account.sign_out')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
