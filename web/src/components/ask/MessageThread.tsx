import type { RefObject, UIEventHandler } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/Skeleton'
import { AskEmptyState } from './AskEmptyState'
import { AssistantMessage } from './AssistantMessage'
import { SkeletonLines } from './PendingAnswer'
import type { UIMessage } from './types'
import { UserMessage } from './UserMessage'

/**
 * The one failed turn that offers Try again: the newest turn that has settled, if it failed. A later
 * answer settled the question, so an older failure would only ask it twice.
 */
function retryableTurn(messages: UIMessage[]) {
  const settled = messages.filter((m) => m.role === 'assistant' && !m.pending)
  const newest = settled[settled.length - 1]
  return newest?.error ? newest.id : undefined
}

export interface MessageThreadProps {
  messages: UIMessage[]
  /** A conversation is being opened. */
  loading: boolean
  onPick: (question: string) => void
  pickDisabled: boolean
  /** The workspace the conversation searches, or null for all of them (PF-12). */
  scopeName: string | null
  onRetry: (question: string) => void
  threadRef: RefObject<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
}

/**
 * The conversation: the page's one scroll box. A log, so new turns are announced. An answer is
 * `aria-busy` while its text grows, which lets a screen reader wait; whether one does is up to it.
 * Focusable, so a keyboard can scroll it. Below the shell breakpoint it keeps a reading height: at
 * browser zoom or on a short window `main` scrolls instead of the thread collapsing to a line.
 */
export function MessageThread({
  messages, loading, onPick, pickDisabled, scopeName, onRetry, threadRef, onScroll,
}: MessageThreadProps) {
  const { t } = useTranslation('common')
  const retryable = retryableTurn(messages)
  return (
    <div
      ref={threadRef}
      onScroll={onScroll}
      role="log"
      aria-label={t('ask.thread_label')}
      aria-busy={loading || undefined}
      tabIndex={0}
      className="min-h-[max(40dvh,11rem)] flex-1 overflow-y-auto px-4 py-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring shell:min-h-0 shell:px-6"
      data-testid="ask-thread"
    >
      <div className="mx-auto flex max-w-[760px] flex-col gap-7">
        {loading ? (
          <ThreadSkeleton />
        ) : messages.length === 0 ? (
          <AskEmptyState onPick={onPick} disabled={pickDisabled} />
        ) : (
          messages.map((m) => (m.role === 'user'
            ? <UserMessage key={m.id} text={m.content} />
            : (
              <AssistantMessage
                key={m.id}
                message={m}
                scopeName={scopeName}
                onRetry={m.id === retryable ? onRetry : undefined}
              />
            )))
        )}
      </div>
    </div>
  )
}

function ThreadSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-7" data-testid="ask-skeleton-turn">
          <div className="flex justify-end">
            <Skeleton className="h-10 w-2/5 rounded-[14px] motion-reduce:animate-none" />
          </div>
          <div className="flex gap-3">
            <Skeleton className="h-7 w-7 shrink-0 rounded-full motion-reduce:animate-none" />
            <div className="min-w-0 flex-1 pt-1.5"><SkeletonLines /></div>
          </div>
        </div>
      ))}
    </>
  )
}
