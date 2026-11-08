import { useId, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CountPill } from '@/components/ui/CountPill'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

/**
 * One entry of a SubNav. In `links` mode an item without `to` is plain text, not
 * a link: it keeps the item look and the selected look, but no hover or focus
 * styling, and it takes no accessible name, so a `count` on it is visual only
 * (aria-hidden, not announced). Give it a `to` when its count must be read.
 */
export type SubNavItem = {
  id: string
  label: string
  count?: number
  icon?: LucideIcon
  avatar?: ReactNode
  description?: ReactNode
  /** `mode="links"`: the route the item goes to. Without it the item is plain text, not a link. */
  to?: string
  /** `mode="links"`: search params for `to`. */
  search?: Record<string, unknown>
  /** Overrides the item's `data-testid` (default `subnav-item-<id>`). */
  testId?: string
  /** Sets `dir` on the label. `auto` for a label a person wrote (a title, a tag), so it reads in its own script. */
  dir?: 'auto' | 'ltr' | 'rtl'
}

type SubNavProps = {
  'aria-label': string
  items: SubNavItem[]
  /**
   * The selected item's id; `null` selects nothing. It alone drives the selected
   * look. In links mode it should name the item for the current route: the router
   * also marks a link current when the URL matches its `to` exactly.
   */
  value: string | null
  onValueChange?: (id: string) => void
  /**
   * `mode="filter"` only. A press on the pressed item also calls `onValueChange` with its id, so the
   * owner can clear that filter. Off by default: the pressed item swallows the press. Links ignore it.
   */
  allowReselect?: boolean
  /** `links` is a `<nav>` of router links; `filter` is a group of pressed-state buttons. */
  mode: 'links' | 'filter'
  size?: 'md' | 'sm'
  idleTone?: 'muted' | 'foreground'
  /** Sticks to the top once the list is a column (see `stackBelow`). */
  sticky?: boolean
  /** A group label above the items; it names the list in place of `aria-label`. */
  heading?: string
  /** At or below this width (px) the list wraps into a horizontal row. */
  stackBelow?: 800 | 1100
  className?: string
  'data-testid'?: string
}

// Static class maps, so Tailwind sees every class. `shell:` is min-width 801px;
// the 1100 variant is min-width 1101px.
const STACK: Record<800 | 1100, { root: string; sticky: string }> = {
  800: {
    root: 'flex-row flex-wrap shell:flex-col',
    sticky: 'shell:sticky shell:top-0',
  },
  1100: {
    root: 'flex-row flex-wrap min-[1101px]:flex-col',
    sticky: 'min-[1101px]:sticky min-[1101px]:top-0',
  },
}

const HEIGHT: Record<'md' | 'sm', string> = {
  md: 'h-9',
  sm: 'h-[34px]',
}

const IDLE: Record<'muted' | 'foreground', string> = {
  muted: 'text-muted-foreground font-medium',
  foreground: 'text-foreground font-normal',
}

// What only an interactive item (a link or a filter button) gets. A plain-text
// item, which is a span, would look clickable and focusable with these.
const IDLE_HOVER = 'hover:bg-accent hover:text-foreground'

const SELECTED = 'bg-accent text-foreground font-medium'

const ITEM = 'flex min-w-0 max-w-full items-center gap-2.5 rounded-md px-2.5 text-start text-sm'

const ITEM_INTERACTIVE =
  'transition-colors duration-150 motion-reduce:transition-none ' +
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo'

/**
 * A vertical list of sections (links) or filters (pressed buttons) beside a page's
 * content. Below `stackBelow` it wraps into a horizontal row. The caller sets the width.
 */
export function SubNav({
  'aria-label': ariaLabel,
  items,
  value,
  onValueChange,
  allowReselect = false,
  mode,
  size = 'md',
  idleTone = 'foreground',
  sticky = false,
  heading,
  stackBelow = 800,
  className,
  'data-testid': testId = 'subnav',
}: SubNavProps) {
  const { t } = useTranslation('common')
  const baseId = useId()
  const headingId = `${baseId}-heading`

  const stack = STACK[stackBelow]
  const rootClass = cn('flex gap-0.5', stack.root, sticky && stack.sticky, className)
  // A heading names the list in place of aria-label.
  const naming = heading ? { 'aria-labelledby': headingId } : { 'aria-label': ariaLabel }

  const entries = items.map((item, index) => {
    const selected = value !== null && item.id === value
    const { count, description } = item
    const Icon = item.icon
    const descriptionId = description ? `${baseId}-description-${index}` : undefined
    // The count is formatted once for both the visible pill and the name, so
    // they read the same ("1,234"). A string `count` also keeps i18next from
    // treating it as a plural selector. A description is announced after the
    // name, never as part of it.
    const name =
      count !== undefined
        ? t('segment.with_count', { label: item.label, count: formatNumber(count) })
        : undefined

    const itemClass = cn(
      ITEM,
      // Two lines (14/20 over 12/16) set their own height; an avatar row is 40.
      description ? 'py-2' : item.avatar ? 'h-10' : HEIGHT[size],
      selected ? SELECTED : IDLE[idleTone],
    )
    const shared = {
      'data-testid': item.testId ?? `subnav-item-${item.id}`,
      'aria-label': name ?? (description ? item.label : undefined),
      'aria-describedby': descriptionId,
      className: cn(itemClass, ITEM_INTERACTIVE, !selected && IDLE_HOVER),
      onClick: () => {
        if (!selected || (allowReselect && mode === 'filter')) onValueChange?.(item.id)
      },
    }

    const body = (
      <>
        {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
        {item.avatar && (
          <span aria-hidden="true" className="shrink-0">
            {item.avatar}
          </span>
        )}
        {description ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="min-w-0 truncate text-sm font-medium leading-5" title={item.label} dir={item.dir}>
              {item.label}
            </span>
            <span id={descriptionId} className="break-words text-xs leading-4 text-muted-foreground">
              {description}
            </span>
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate" title={item.label} dir={item.dir}>
            {item.label}
          </span>
        )}
        {count !== undefined && <CountPill count={count} className="shrink-0" />}
      </>
    )

    if (mode === 'links') {
      // No destination: plain text with the item look, so the column still reads
      // as one list. A span takes no accessible name or click handler, and
      // `value` alone decides whether it is the current item. It gets no hover
      // or focus-visible styling (itemClass, not shared.className): it would
      // look clickable, and a span is never focused.
      if (item.to === undefined) {
        return (
          <span
            key={item.id}
            data-testid={shared['data-testid']}
            aria-current={selected ? 'page' : undefined}
            className={itemClass}
          >
            {body}
          </span>
        )
      }
      return (
        <Link
          key={item.id}
          to={item.to}
          search={item.search}
          // The router's default match is fuzzy (a parent path counts as active)
          // and it sets aria-current itself; exact keeps that to the item whose
          // URL is the page's own, so `value` stays the source of truth.
          activeOptions={{ exact: true }}
          aria-current={selected ? 'page' : undefined}
          {...shared}
        >
          {body}
        </Link>
      )
    }
    return (
      <button key={item.id} type="button" aria-pressed={selected} {...shared}>
        {body}
      </button>
    )
  })

  const headingEl = heading && (
    <div id={headingId} className="w-full px-2.5 pb-1 text-xs font-medium text-muted-foreground">
      {heading}
    </div>
  )

  if (mode === 'links') {
    return (
      <nav {...naming} data-testid={testId} className={rootClass}>
        {headingEl}
        {entries}
      </nav>
    )
  }
  return (
    <div role="group" {...naming} data-testid={testId} className={rootClass}>
      {headingEl}
      {entries}
    </div>
  )
}
