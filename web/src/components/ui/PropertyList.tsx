import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'

export type PropertyItem = {
  id: string
  label: ReactNode
  value: ReactNode
  /** Hashes, e-mail addresses and other values that must read left to right in any UI language. */
  ltr?: boolean
}

type PropertyListProps = {
  items: PropertyItem[]
  /** Width of the label column in px. */
  labelWidth?: 96 | 104
  heading?: string
  className?: string
  'data-testid'?: string
}

// Static, so Tailwind sees both classes.
const ROW_COLUMNS: Record<96 | 104, string> = {
  96: 'grid-cols-[96px_minmax(0,1fr)]',
  104: 'grid-cols-[104px_minmax(0,1fr)]',
}

/**
 * A label/value list for an inspector: a `<dl>` of two-column rows with a
 * divider between them. Values break anywhere so a long name or hash cannot
 * widen the pane.
 */
export function PropertyList({
  items,
  labelWidth = 96,
  heading,
  className,
  'data-testid': testId = 'property-list',
}: PropertyListProps) {
  return (
    <div data-testid={testId} className={className}>
      {heading && <h3 className="mb-1 text-sm font-medium">{heading}</h3>}
      <dl>
        {items.map((item) => (
          <div
            key={item.id}
            className={cn('grid gap-3 border-b py-[7px] text-sm last:border-b-0', ROW_COLUMNS[labelWidth])}
          >
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd dir={item.ltr ? 'ltr' : 'auto'} className="[overflow-wrap:anywhere]">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
