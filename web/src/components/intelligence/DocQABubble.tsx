// One message of the question box: the user's bubble, or the assistant's answer (markdown, its
// citations, and what it cost). Pure display; `DocQAChat` owns the conversation.
import { useTranslation } from 'react-i18next'
import { Info } from 'lucide-react'

import type { Citation } from '@/api/doc-qa'
import { AnswerMarkdown } from '@/components/ai/AnswerMarkdown'
import { formatNumber, formatUsd } from '@/lib/formatters'
import { CitationList } from './CitationHighlight'
import type { UIMessage } from './docQAMessages'

export function Bubble({
  message,
  onJumpToCitation,
}: {
  message: UIMessage
  onJumpToCitation?: (c: Citation) => void
}) {
  const isUser = message.role === 'user'
  return (
    <div className={['flex', isUser ? 'justify-end' : 'justify-start'].join(' ')}>
      <div
        dir="auto"
        className={[
          'max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-xs',
          isUser
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted text-foreground',
        ].join(' ')}
      >
        {!isUser && message.content ? (
          // Assistant answers arrive as Markdown — render it instead of
          // showing raw `**bold**` / `-` syntax. User bubbles stay plain.
          <AnswerMarkdown
            text={message.content}
            className="prose prose-sm max-w-none dark:prose-invert"
          />
        ) : (
          <div className="whitespace-pre-wrap">
            {message.content || (message.pending ? <TypingDots /> : '')}
          </div>
        )}
        {!isUser && message.citations && message.citations.length > 0 && (
          <CitationList
            citations={message.citations}
            onJumpTo={onJumpToCitation}
          />
        )}
        {!isUser && message.notSearched && <NotSearchedNote />}
        {!isUser && message.usage && !message.pending && (
          <UsageChip usage={message.usage} />
        )}
      </div>
    </div>
  )
}

function NotSearchedNote() {
  const { t } = useTranslation('documents')
  return (
    <p role="note" className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{t('viewer.qa.not_searched')}</span>
    </p>
  )
}

function UsageChip({ usage }: { usage: NonNullable<UIMessage['usage']> }) {
  const { t } = useTranslation('documents')
  const tokens = { input: formatNumber(usage.input_tokens), output: formatNumber(usage.output_tokens) }
  const seconds = formatNumber(usage.elapsed_ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-border/60 pt-1.5 text-[10px] text-muted-foreground">
      <span dir="ltr" className="font-mono">{usage.model}</span>
      <span>·</span>
      <span title={t('viewer.qa.usage_title', tokens)}>{t('viewer.qa.usage_tokens', tokens)}</span>
      <span>·</span>
      <span>{formatUsd(usage.cost_usd)}</span>
      <span>·</span>
      <span>{t('viewer.qa.usage_seconds', { value: seconds })}</span>
    </div>
  )
}

function TypingDots() {
  return (
    <span className="inline-flex gap-1">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:120ms]" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:240ms]" />
    </span>
  )
}
