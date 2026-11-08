import { Fragment, useId, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { MoreHorizontal, type LucideIcon } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { cn } from '@/lib/cn'

export type KebabItem = {
  id: string
  label: string
  icon?: LucideIcon
  onSelect?: () => void
  /** A router path: the item renders as a link (`params` fills its `$segments`). */
  to?: string
  params?: Record<string, string>
  destructive?: boolean
  disabled?: boolean
  separatorBefore?: boolean
  /** A second, muted line under the label; it is the item's accessible description. */
  description?: string
  /**
   * Drawn in the item's place instead of a plain entry: a submenu, say (the document viewer's narrow
   * More menu carries the theme as one). Only `id` and `separatorBefore` apply beside it.
   */
  node?: ReactNode
}

export interface KebabMenuProps {
  /** Names the trigger, e.g. "More actions for Contracts". */
  label: string
  /** A truncated, direction-aware title for the menu, e.g. the row's name. */
  heading?: string
  items: KebabItem[]
  size?: 'sm' | 'md'
  triggerVariant?: 'ghost' | 'outline'
  align?: 'start' | 'end'
  /** Extra classes for the trigger button. */
  className?: string
  /** Goes on the trigger; each item is `kebab-item-<id>`. */
  'data-testid'?: string
}

function KebabEntry({ item }: { item: KebabItem }) {
  const labelId = useId()
  const descriptionId = useId()
  const { id, label, icon: Icon, onSelect, to, params, destructive, disabled, description } = item
  // The name is the label alone; the description is announced after it.
  const described = description
    ? { 'aria-labelledby': labelId, 'aria-describedby': descriptionId }
    : {}
  // A disabled item is dimmed, but the reason it is disabled has to stay legible.
  const dim = disabled && description ? 'opacity-50' : undefined

  const body = (
    <>
      {Icon && <Icon aria-hidden="true" className={cn(description && 'mt-0.5', dim)} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={labelId} className={cn('truncate', dim)}>
          {label}
        </span>
        {description && (
          <span id={descriptionId} className="text-xs text-muted-foreground">
            {description}
          </span>
        )}
      </span>
    </>
  )
  const shared = {
    destructive,
    onSelect,
    'data-testid': `kebab-item-${id}`,
    className: cn(description && 'items-start', dim && 'data-[disabled]:opacity-100'),
    ...described,
  }

  // A disabled link would still be an anchor; render it as the plain disabled
  // item it is.
  if (to && !disabled) {
    return (
      <DropdownMenuItem asChild {...shared}>
        <Link to={to} params={params}>
          {body}
        </Link>
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenuItem disabled={disabled} {...shared}>
      {body}
    </DropdownMenuItem>
  )
}

/**
 * The "…" row-actions menu: a 32/36px icon button that opens the restyled
 * dropdown (208px, radius 10). Radix supplies the keyboard, `aria-haspopup`,
 * `aria-expanded`, Esc and focus return; `align="end"` mirrors in RTL.
 * Order the items as the design draws them, with the destructive one last
 * behind a `separatorBefore`.
 */
export function KebabMenu({
  label,
  heading,
  items,
  size = 'md',
  triggerVariant = 'ghost',
  align = 'end',
  className,
  'data-testid': testId = 'kebab-menu',
}: KebabMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant={triggerVariant}
          size={size === 'sm' ? 'icon-sm' : 'icon'}
          aria-label={label}
          data-testid={testId}
          className={cn(triggerVariant === 'ghost' && 'text-muted-foreground', className)}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-52">
        {heading && (
          <DropdownMenuLabel className="truncate" dir="auto">
            {heading}
          </DropdownMenuLabel>
        )}
        {items.map((item) => (
          <Fragment key={item.id}>
            {item.separatorBefore && <DropdownMenuSeparator />}
            {item.node ?? <KebabEntry item={item} />}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
