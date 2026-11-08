import { createContext, useContext, type ReactNode } from 'react'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import { cn } from '@/lib/cn'

export type InspectorTab = { value: string; label: string; content: ReactNode }

type InspectorPaneProps = {
  'aria-label': string
  header?: ReactNode
  tabs?: InspectorTab[]
  /** Selected tab. Leave it out and the pane keeps the selection itself, starting on the first tab. */
  value?: string
  onValueChange?: (v: string) => void
  children?: ReactNode
  /** Pane width in px from 901px up. */
  width?: 340 | 380 | 440
  /** Lay the tabs out as a wrapping grid of this many columns (see `TabsList`). */
  columns?: number
  /** Stack under the content at every viewport width, for a pane that sits in a container of its own. */
  stacked?: boolean
  /** Pinned under the scrolling body. */
  footer?: ReactNode
  /** Side padding, in px, of the header, the sections and the footer. */
  padding?: 16 | 20
  /**
   * What scrolls. `body` (the default): the header and the tab band stay put and the body scrolls
   * under them. `pane`: the header, the tab band and the body scroll as one, the tab band sticky at
   * the top, so a short pane still has its whole height for the tab's content (QA #3).
   */
  scroll?: 'body' | 'pane'
  className?: string
  'data-testid'?: string
}

// Static maps, so Tailwind sees every class.
const WIDTH: Record<NonNullable<InspectorPaneProps['width']>, string> = {
  340: 'min-[901px]:w-[340px]',
  380: 'min-[901px]:w-[380px]',
  440: 'min-[901px]:w-[440px]',
}
const BLOCK_PADDING: Record<NonNullable<InspectorPaneProps['padding']>, string> = {
  16: 'p-4',
  20: 'p-5',
}
const FOOTER_PADDING: Record<NonNullable<InspectorPaneProps['padding']>, string> = {
  16: 'p-4',
  20: 'px-5 py-4',
}

// The padding the enclosing InspectorPane was given, so an InspectorSection
// inside it follows without being told.
const PaddingContext = createContext<NonNullable<InspectorPaneProps['padding']>>(16)

/**
 * The details column beside (or, below 901px, under) a page's main content:
 * an optional header, optional tabs, a scrolling body and an optional pinned
 * footer. The body renders `children` (or the active tab's `content`) as given;
 * wrap each block in an `InspectorSection` for the pane's rhythm.
 */
export function InspectorPane({
  'aria-label': ariaLabel,
  header,
  tabs,
  value,
  onValueChange,
  children,
  width = 340,
  columns,
  stacked = false,
  footer,
  padding = 16,
  scroll = 'body',
  className,
  'data-testid': testId = 'inspector-pane',
}: InspectorPaneProps) {
  const bodyClass = 'min-h-0 flex-1 overflow-y-auto'
  const whole = scroll === 'pane'

  const headerBlock = header && <div className={cn('border-b', BLOCK_PADDING[padding])}>{header}</div>
  const tabBand = (extra?: string) =>
    tabs && (
      <div className={cn('border-b px-4 py-3', extra)}>
        <TabsList fill dense={tabs.length >= 4} columns={columns}>
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    )
  const panels = tabs?.map((tab) => (
    // The body already scrolls, so the 1px focus ring sits inside the
    // panel (ring-inset), where the scroller cannot clip it.
    <TabsContent key={tab.value} value={tab.value} className="mt-0 focus-visible:ring-inset">
      {tab.content}
    </TabsContent>
  ))

  return (
    <PaddingContext.Provider value={padding}>
      <aside
        aria-label={ariaLabel}
        data-testid={testId}
        className={cn(
          'flex flex-col bg-background',
          // Under the content by default; beside it from 901px.
          'w-full border-t',
          !stacked && [WIDTH[width], 'min-[901px]:shrink-0 min-[901px]:border-s min-[901px]:border-t-0'],
          className,
        )}
      >
        {whole ? (
          // One scroller for all of it; the tab band sticks to its top (opaque, over the content).
          <div className={bodyClass}>
            {headerBlock}
            {tabs && tabs.length > 0 ? (
              <Tabs value={value} defaultValue={tabs[0].value} onValueChange={onValueChange}>
                {tabBand('sticky top-0 z-10 bg-background')}
                {panels}
                {children}
              </Tabs>
            ) : (
              children
            )}
          </div>
        ) : (
          <>
            {headerBlock}
            {tabs && tabs.length > 0 ? (
              <Tabs
                value={value}
                defaultValue={tabs[0].value}
                onValueChange={onValueChange}
                className="flex min-h-0 flex-1 flex-col"
              >
                {tabBand()}
                <div className={bodyClass}>
                  {panels}
                  {children}
                </div>
              </Tabs>
            ) : (
              <div className={bodyClass}>{children}</div>
            )}
          </>
        )}
        {footer && <div className={cn('border-t', FOOTER_PADDING[padding])}>{footer}</div>}
      </aside>
    </PaddingContext.Provider>
  )
}

type InspectorSectionProps = {
  children: ReactNode
  className?: string
  'data-testid'?: string
}

/**
 * One block of an inspector's body (spec 6.21: padding 16, or the pane's
 * `padding`; gap 8; a bottom border except on the last). Consumers wrap each
 * block in one; `className` is merged last, so a block can ask for `gap-3`.
 */
export function InspectorSection({
  children,
  className,
  'data-testid': testId = 'inspector-section',
}: InspectorSectionProps) {
  const padding = useContext(PaddingContext)
  return (
    <section
      data-testid={testId}
      className={cn('flex flex-col gap-2 border-b last:border-b-0', BLOCK_PADDING[padding], className)}
    >
      {children}
    </section>
  )
}
