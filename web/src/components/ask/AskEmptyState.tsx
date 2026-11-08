import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAskSuggestions } from './useAskSuggestions'

/** The empty conversation: what Ask does, and questions to start from (built from the reader's documents). */
export function AskEmptyState({ onPick, disabled }: { onPick: (question: string) => void; disabled: boolean }) {
  const { t } = useTranslation('common')
  const questions = useAskSuggestions()
  return (
    <div className="flex flex-col items-center gap-5 pb-3 pt-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-muted" aria-hidden>
        <Sparkles className="h-6 w-6" />
      </span>
      <div>
        <h2 className="page-title">{t('ask.hero_title')}</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">{t('ask.hero_desc')}</p>
      </div>
      <ul
        aria-label={t('ask.suggestions_label')}
        aria-busy={questions === undefined || undefined}
        className="grid w-full grid-cols-1 gap-2 min-[520px]:grid-cols-2"
      >
        {questions
          ? questions.map((q) => (
            // A flex item, so two questions of different lengths in a row keep the same height.
            <li key={q} className="flex">
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => onPick(q)}
                className="h-auto min-h-9 w-full justify-start whitespace-normal px-3.5 py-2 text-start font-normal"
              >
                {q}
              </Button>
            </li>
          ))
          : [0, 1, 2, 3].map((i) => (
            <li key={i}><Skeleton className="h-9 w-full motion-reduce:animate-none" /></li>
          ))}
      </ul>
    </div>
  )
}
