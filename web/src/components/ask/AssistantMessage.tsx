import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Info, Sparkles } from 'lucide-react'

import { AnswerMarkdown } from '@/components/ai/AnswerMarkdown'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { isolate } from '@/lib/bidi'
import { AnswerActions } from './AnswerActions'
import { AnswerTable } from './AnswerTable'
import { AskErrorRow } from './AskErrorRow'
import { CitationChips } from './CitationChips'
import { citedCitations, groupSources } from './citations'
import { PendingAnswer } from './PendingAnswer'
import type { UIMessage } from './types'

// How long a chip stays highlighted after its [n] was clicked.
const HIGHLIGHT_MS = 1600

// The Markdown look of the app's other answers (lists, quotes, tables; logical properties, so RTL
// follows), at the thread's 14/22 in its text colour. Code reads left to right inside an Arabic answer
// (`AnswerMarkdown` sets no `dir`, so these are its CSS) and shows no backticks; a long URL, id or
// line of code wraps rather than scroll sideways (a scrolling code block is a region a keyboard
// cannot reach, and a phone's column is narrower than one line of a clause). A table is the
// exception: `anywhere` would let it squeeze its columns to single letters, so its cells keep their
// words, and columns wide enough for a date, and a wide table scrolls in `AnswerTable`.
const ANSWER_CLASS = [
  'prose prose-sm max-w-none leading-[22px] text-foreground [overflow-wrap:anywhere] dark:prose-invert',
  'prose-ol:ps-5 prose-ul:ps-5',
  'prose-pre:[direction:ltr] prose-pre:whitespace-pre-wrap prose-code:[direction:ltr] prose-code:[unicode-bidi:isolate]',
  'prose-code:before:content-none prose-code:after:content-none',
  'prose-th:min-w-[6rem] prose-th:[overflow-wrap:normal] prose-td:min-w-[6rem] prose-td:[overflow-wrap:break-word]',
].join(' ')

const renderTable = (table: ReactNode) => <AnswerTable>{table}</AnswerTable>

export interface AssistantMessageProps {
  message: UIMessage
  /** The workspace the question searched, or null for all of them. */
  scopeName: string | null
  /** Left out on a failed turn that is no longer the newest: a later answer settled it. */
  onRetry?: (question: string) => void
}

/** An answer as it goes from searching, through streaming text, to finished or failed. */
export function AssistantMessage({ message, scopeName, onRetry }: AssistantMessageProps) {
  const { t } = useTranslation('common')
  const uid = useId()
  const reducedMotion = usePrefersReducedMotion()
  const untitled = t('ask.untitled')
  const { content, citations, pending, stage, error, waitSeconds, question } = message
  // Only the sources the answer text cites (QA #2), grouped by document. Citations that arrive
  // before the text therefore show nothing yet (PF-11), unless they predate markers.
  const sources = useMemo(
    () => groupSources(citedCitations(citations ?? [], content), untitled),
    [citations, content, untitled],
  )
  const groupOf = useMemo(() => {
    const map = new Map<number, number>()
    sources.forEach((g, i) => g.markers.forEach((n) => map.set(n, i)))
    return map
  }, [sources])
  const [highlighted, setHighlighted] = useState<number | null>(null)
  useEffect(() => {
    if (highlighted === null) return
    const timer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [highlighted])

  const chipId = (i: number) => `${uid}-source-${i}`
  const goToSource = (i: number) => {
    const chip = document.getElementById(chipId(i))
    chip?.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })
    chip?.focus({ preventScroll: true })
    setHighlighted(i)
  }
  const renderMarker = (n: number) => {
    const i = groupOf.get(n)
    if (i === undefined) return null
    return (
      <button
        type="button"
        dir="ltr"
        onClick={() => goToSource(i)}
        aria-label={t('ask.source_marker', { n, title: isolate(sources[i].title) })}
        className="mx-px rounded px-0.5 align-baseline text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        [{n}]
      </button>
    )
  }
  const notSearched = message.notSearched ?? 0

  return (
    // Busy only while the text grows: assistive tech may ignore what changes inside a busy element,
    // so the status row and any alert stay outside it.
    <article
      className="flex gap-3"
      aria-busy={(pending && !!content && !error) || undefined}
      data-testid="ask-msg-assistant"
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted" aria-hidden>
        <Sparkles className="h-3.5 w-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pt-[3px] text-sm leading-[22px]">
        {pending && !content && !error && <PendingAnswer scopeLabel={scopeName} stage={stage} />}
        {content && (
          <div dir="auto">
            <AnswerMarkdown text={content} renderMarker={renderMarker} renderTable={renderTable} className={ANSWER_CLASS} />
          </div>
        )}
        <CitationChips sources={sources} chipId={chipId} highlighted={highlighted} />
        {notSearched > 0 && (
          <p role="note" className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="ask-not-searched">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{t('ask.not_searched', { count: notSearched })}</span>
          </p>
        )}
        {error ? (
          <AskErrorRow
            kind={error}
            waitSeconds={waitSeconds}
            onRetry={question && onRetry ? () => onRetry(question) : undefined}
          />
        ) : !pending && content && (
          <AnswerActions
            text={content}
            citations={citations}
            scopeLabel={scopeName || t('ask.all_workspaces')}
          />
        )}
      </div>
    </article>
  )
}
