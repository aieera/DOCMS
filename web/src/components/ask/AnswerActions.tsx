import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, ThumbsDown, ThumbsUp } from 'lucide-react'

import type { Citation } from '@/api/doc-qa'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'
import { Capable } from '@/lib/capabilities'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { citedCitations } from './citations'

export interface AnswerActionsProps {
  /** The answer's Markdown source: what Copy puts on the clipboard. */
  text: string
  citations?: Citation[]
  /** Where the question was asked, named in "From 2 documents in {scope}". */
  scopeLabel: string
  onFeedback?: (feedback: 'up' | 'down') => void
}

/** The row under a finished answer: Copy, the feedback buttons (BB-501) and where it came from. */
export function AnswerActions({ text, citations, scopeLabel, onFeedback }: AnswerActionsProps) {
  const { t } = useTranslation('common')
  // The same "cited" as the chips (QA #2), so the sentence cannot count a source no chip shows.
  const documents = new Set(citedCitations(citations ?? [], text).map((c) => c.document_id)).size

  const copy = async () => {
    try {
      await copyText(text)
      notify.success(t('ask.copied'))
    } catch {
      notify.error(t('ask.copy_failed'))
    }
  }

  return (
    <div className="-ms-1.5 flex flex-wrap items-center gap-0.5">
      <IconAction label={t('ask.copy_answer')} onClick={() => void copy()}>
        <Copy aria-hidden />
      </IconAction>
      <Capable cap="ask.feedback">
        <IconAction label={t('ask.helpful')} onClick={() => onFeedback?.('up')}>
          <ThumbsUp aria-hidden />
        </IconAction>
        <IconAction label={t('ask.not_helpful')} onClick={() => onFeedback?.('down')}>
          <ThumbsDown aria-hidden />
        </IconAction>
      </Capable>
      {documents > 0 && (
        <span className="ms-2 text-xs text-muted-foreground">
          {t('ask.from_documents', { count: documents, scope: isolate(scopeLabel) })}
        </span>
      )}
    </div>
  )
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="h-7 w-7 text-muted-foreground [&_svg]:size-3.5"
    >
      {children}
    </Button>
  )
}
