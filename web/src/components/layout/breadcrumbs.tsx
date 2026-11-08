import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Home, MoreHorizontal } from 'lucide-react'

import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { Button } from '@/components/ui/shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/shadcn/dropdown-menu'
import { cn } from '@/lib/cn'
import { crumbTrail, routePattern } from '@/lib/routeMeta'
import { useRouteShell } from './route-shell'
import { useRouteEntityNames, useTitleRoute } from './useRouteEntityNames'

interface Crumb {
  href: string
  label: string
  /** A record's name (user text): isolated with dir="auto". A catalogue label is not. */
  user: boolean
}

// Trails longer than this show the first crumb, "…" and the last two (QA 2026-11-04 #8).
const MAX_CRUMBS = 3

// Each crumb shrinks between its bounds, truncating with its full name as a tooltip: the first
// (the section) and the last (the page) keep enough to read; the ones between give way first.
const FIRST = 'min-w-[6ch] max-w-[24ch]'
const MIDDLE = 'min-w-[4ch] max-w-[18ch]'
const LAST = 'min-w-[8ch] max-w-[40ch]'

// 24px tall: the WCAG 2.5.8 minimum target, for the crumb links and the Home link alike.
const CRUMB_TEXT = 'block min-w-0 truncate leading-6'
const FOCUS = 'rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo'

/**
 * The header's breadcrumb: Home, then the route's trail from the route map (lib/routeMeta.ts).
 * Names come from the map in the UI's language; a record page's crumb carries the record's name
 * once a page has cached it (never its id).
 */
export function Breadcrumbs() {
  const { t } = useTranslation('common')
  const { homeCrumb } = useRouteShell()
  const route = useTitleRoute()
  const names = useRouteEntityNames(route.params)

  const trail: Crumb[] = (route.routeId ? crumbTrail(routePattern(route.routeId), route.params) : []).map((c) => {
    const name = c.meta.entity ? names[c.meta.entity]?.trim() : undefined
    return { href: c.href, label: name || t(c.meta.label), user: !!name }
  })
  const collapsed = trail.length > MAX_CRUMBS
  const hidden = collapsed ? trail.slice(1, -2) : []
  const shown = collapsed ? [trail[0], ...trail.slice(-2)] : trail

  return (
    <nav aria-label={t('a11y.breadcrumb')} className="min-w-0 text-sm">
      <ol className="flex min-w-0 items-center">
        <li className="flex shrink-0 items-center">
          <Link
            to="/"
            // A route with `homeCrumb: 'icon'` (the workspace page) shows the house alone; the
            // label then lives on the link as its name.
            aria-label={homeCrumb === 'icon' ? t('header.home') : undefined}
            className={cn(
              'flex min-h-6 min-w-6 items-center justify-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground',
              FOCUS,
            )}
          >
            <Home className="h-4 w-4" aria-hidden />
            {homeCrumb !== 'icon' && <span>{t('header.home')}</span>}
          </Link>
        </li>
        {shown.flatMap((crumb, i) => {
          const isLast = i === shown.length - 1
          return [
            ...(collapsed && i === 1 ? [<EllipsisCrumb key="…" hidden={hidden} />] : []),
            <li
              key={crumb.href}
              className={cn('flex shrink items-center', isLast ? LAST : i === 0 ? FIRST : MIDDLE)}
            >
              <Separator />
              <CrumbText crumb={crumb} current={isLast} />
            </li>,
          ]
        })}
      </ol>
    </nav>
  )
}

function Separator() {
  return <DirectionalIcon name="ChevronRight" className="mx-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
}

function CrumbText({ crumb, current }: { crumb: Crumb; current: boolean }) {
  const dir = crumb.user ? 'auto' : undefined
  if (current) {
    return (
      <span aria-current="page" dir={dir} title={crumb.label} className={cn(CRUMB_TEXT, 'font-semibold text-foreground')}>
        {crumb.label}
      </span>
    )
  }
  return (
    <Link
      to={crumb.href}
      dir={dir}
      title={crumb.label}
      className={cn(CRUMB_TEXT, FOCUS, 'text-muted-foreground transition-colors hover:text-foreground')}
    >
      {crumb.label}
    </Link>
  )
}

// The collapsed middle of a long trail: a 24px "…" button whose menu links each hidden crumb.
function EllipsisCrumb({ hidden }: { hidden: Crumb[] }) {
  const { t } = useTranslation('common')
  return (
    <li className="flex shrink-0 items-center">
      <Separator />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-6 w-6 p-0 text-muted-foreground" aria-label={t('route.breadcrumb_more')}>
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-[min(20rem,90vw)]">
          {hidden.map((crumb) => (
            <DropdownMenuItem key={crumb.href} asChild>
              <Link to={crumb.href} dir={crumb.user ? 'auto' : undefined} title={crumb.label}>
                <span className="min-w-0 truncate">{crumb.label}</span>
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}
