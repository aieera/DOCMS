// Text with the find matches marked (spec 7.6), for Text mode and stored text files. Built as React
// nodes from offsets, never as HTML, so the text of a document cannot become markup. The mark's
// classes are the same ones the PDF text layer uses (`markItemHtml`); the match the find bar is on
// is drawn apart and scrolled into view.
import { Fragment, useEffect, useRef, type ReactNode } from 'react'

import { cn } from '@/lib/cn'
import type { FindMatch } from './findText'

const MARK = 'bg-chart-5/35 text-inherit'
const CURRENT_MARK = 'rounded-[2px] ring-2 ring-chart-5'

interface MarkedTextProps {
  text: string
  /** The matches in `text`, in reading order: offsets are into `text`. Their page is not read. */
  matches: readonly FindMatch[]
  /**
   * The match the find bar is on (`FindResult.current`, passed on as it is). When it is not among
   * `matches`, the first one is scrolled to. Scrolls again whenever this is a new object: the bar
   * hands over a new one each time it goes to a match, even the one it is already on.
   */
  current?: FindMatch | null
  /** Text direction of the block; `auto` lets Arabic text run right to left whatever the page does. */
  dir?: 'auto' | 'ltr' | 'rtl'
  className?: string
}

export function MarkedText({
  text,
  matches,
  current,
  dir,
  className = 'whitespace-pre-wrap break-words font-mono text-xs leading-relaxed',
}: MarkedTextProps) {
  const target = useRef<HTMLElement>(null)
  const found = current ? matches.findIndex((m) => m.start === current.start && m.end === current.end) : -1
  const scrollTo = found >= 0 ? found : 0
  const scrollStart = matches[scrollTo]?.start
  const scrollEnd = matches[scrollTo]?.end
  useEffect(() => {
    // Also when the text changes (another page starts at the top), and when the bar goes to a match
    // again (`current` is a new object): the user may have scrolled away.
    target.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current, scrollStart, scrollEnd, text])

  const parts: ReactNode[] = []
  let cursor = 0
  matches.forEach((m, i) => {
    // A match that overlaps the one before it, or lies outside the text, is not drawn.
    const end = Math.min(m.end, text.length)
    if (m.start < cursor || m.start >= end) return
    if (m.start > cursor) parts.push(<Fragment key={`t${i}`}>{text.slice(cursor, m.start)}</Fragment>)
    const isCurrent = i === found
    parts.push(
      <mark
        key={`m${i}`}
        ref={i === scrollTo ? target : undefined}
        data-current={isCurrent ? 'true' : undefined}
        className={cn(MARK, isCurrent && CURRENT_MARK)}
      >
        {text.slice(m.start, end)}
      </mark>,
    )
    cursor = end
  })
  if (cursor < text.length) parts.push(<Fragment key="rest">{text.slice(cursor)}</Fragment>)

  return (
    <pre dir={dir} className={className}>
      {parts}
    </pre>
  )
}
