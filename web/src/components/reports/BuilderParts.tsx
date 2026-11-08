import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'

// BuilderStep — one numbered section of the query builder. The number
// badge + hairline dividers are what make the rail read as a guided
// sequence instead of a pile of controls.
export function BuilderStep({ n, title, hint, action, children }: {
  n: number
  title: string
  hint?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-2 text-xs font-medium">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-foreground">
            {n}
          </span>
          {title}
          {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}
        </p>
        {action}
      </div>
      {children}
    </section>
  )
}

export function Chip({ selected, onClick, children, testid, title }: {
  selected: boolean
  onClick: () => void
  children: ReactNode
  testid?: string
  /** What the field is, where its name alone is ambiguous (QA #11). */
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={title}
      className={cn(
        'rounded-full border px-2.5 py-0.5 text-xs transition-colors',
        selected
          ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
          : 'border-border text-muted-foreground hover:border-primary/30 hover:text-foreground',
      )}
      data-testid={testid}
    >
      {children}
    </button>
  )
}
