import { useId, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'

import { cn } from '@/lib/cn'

// Static maps, not template strings: Tailwind only emits classes it can read
// whole from the source.
const COLUMNS = {
  280: 'shell:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]',
  300: 'shell:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]',
} as const

const GAP = {
  12: 'gap-3',
  16: 'gap-4',
} as const

type CardGridProps = {
  /** Minimum card width in px; one column at or below the shell breakpoint. */
  min?: 280 | 300
  gap?: 12 | 16
  children: ReactNode
  className?: string
  'data-testid'?: string
}

/** A responsive grid of cards: one column on small screens, then as many `min`-wide tracks as fit. */
export function CardGrid({
  min = 300,
  gap = 16,
  children,
  className,
  'data-testid': testId = 'card-grid',
}: CardGridProps) {
  return (
    <div data-testid={testId} className={cn('grid grid-cols-1', COLUMNS[min], GAP[gap], className)}>
      {children}
    </div>
  )
}

/**
 * For the card of a grid that navigates or opens something. Pair it with
 * `stretchedTarget` on the card's title control, so the whole card is one hit
 * area; other controls in the card sit above the cover with `relative z-[1]`.
 */
export const interactiveCard =
  'relative transition-[border-color,box-shadow] duration-150 hover:border-foreground/[.22] hover:shadow-md motion-reduce:transition-none'

/**
 * For the title control of an `interactiveCard`, a link or a `<button>`: its
 * `::after` covers the nearest `relative` ancestor and carries the focus ring
 * and halo in place of the control's own. A pseudo-element can only inherit
 * from its own element (the link, radius 0), never from the card, so the
 * overlay takes the card's radius from the `--card-radius` custom property,
 * which does inherit (default 14px). A card with another radius sets it, e.g.
 * `[--card-radius:12px]` on the card.
 */
export const stretchedTarget =
  "after:absolute after:inset-0 after:rounded-[var(--card-radius,14px)] after:content-[''] focus-visible:outline-none focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:shadow-focus-halo"

type CreateTileProps = {
  icon: LucideIcon
  /** Names the tile for assistive tech. */
  title: string
  description?: string
  /** px; 214 on the Workspaces grid so it lines up with the cards. */
  minHeight?: number
  /** A button when set; give `to` instead for navigation. */
  onClick?: () => void
  to?: string
  className?: string
  'data-testid'?: string
}

const TILE =
  'flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-border p-5 text-center ' +
  'hover:bg-accent hover:border-foreground/25 ' +
  'transition-colors duration-150 motion-reduce:transition-none ' +
  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo'

/** The dashed "create one" cell at the end of a card grid. */
export function CreateTile({
  icon: Icon,
  title,
  description,
  minHeight = 196,
  onClick,
  to,
  className,
  'data-testid': testId = 'create-tile',
}: CreateTileProps) {
  const baseId = useId()
  const titleId = `${baseId}-title`
  const descriptionId = `${baseId}-description`
  const content = (
    <>
      <span
        aria-hidden="true"
        className="flex h-10 w-10 items-center justify-center rounded-[10px] border bg-outline-bg shadow-xs"
      >
        <Icon className="h-5 w-5" />
      </span>
      <span id={titleId} className="text-sm font-medium">
        {title}
      </span>
      {description && (
        <span id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </span>
      )}
    </>
  )
  const shared = {
    'data-testid': testId,
    // The name is the title alone; the description is announced after it.
    'aria-labelledby': titleId,
    'aria-describedby': description ? descriptionId : undefined,
    style: { minHeight },
    className: cn(TILE, className),
  }

  if (to) {
    return (
      <Link to={to} {...shared}>
        {content}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} {...shared}>
      {content}
    </button>
  )
}
