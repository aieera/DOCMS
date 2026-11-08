import { createContext, type ReactNode } from 'react'

import { cn } from '@/lib/cn'

/**
 * True inside a PageLayout's header slot. PageHeader reads it and drops its own
 * bottom margin: the layout's gap already spaces the blocks.
 */
export const PageLayoutContext = createContext(false)

// A slot row exists when its node renders something. Not a truthiness test: a
// numeric 0 is content (`&&` would print it as a stray "0"), while null,
// undefined, booleans and '' (e.g. `cond && <Toolbar />`) leave no empty row.
const hasContent = (node: ReactNode) => node != null && typeof node !== 'boolean' && node !== ''

type PageLayoutProps = {
  header: ReactNode
  toolbar?: ReactNode
  summary?: ReactNode
  children: ReactNode
  /** Content takes the remaining height (pane pages). */
  fill?: boolean
  className?: string
  'data-testid'?: string
}

/**
 * The frame of a rebuilt page: header, toolbar, result summary, content, as a
 * 20px-gap column. Padding stays in AppLayout; there is no max-width.
 */
export function PageLayout({
  header,
  toolbar,
  summary,
  children,
  fill = false,
  className,
  'data-testid': testId = 'page-layout',
}: PageLayoutProps) {
  return (
    <div
      data-testid={testId}
      className={cn('flex flex-col gap-5', fill && 'min-h-0 flex-1 gap-4', className)}
    >
      {/* Only the header slot is "inside" the layout: a section header further
          down the page keeps its own margin. */}
      <PageLayoutContext.Provider value>{header}</PageLayoutContext.Provider>
      {hasContent(toolbar) && <div className="flex min-h-10 flex-wrap items-center gap-3">{toolbar}</div>}
      {hasContent(summary) && <div className="-mt-2">{summary}</div>}
      {fill ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : children}
    </div>
  )
}
