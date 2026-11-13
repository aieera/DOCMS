import { useId, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Folder } from 'lucide-react'

import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { Textarea } from '@/components/ui/shadcn/textarea'
import { Label } from '@/components/ui/label'
import { MAX_QUESTION_LEN } from '@/lib/askLimits'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { ComposerHint } from './ComposerHint'
import { focusBoxFromFrame, isSendEnter } from './composer'

/** The counter shows from this many characters. */
const COUNTER_FROM = 3000
/** A screen reader hears the count from this many, and again at the limit. */
const SPEAK_FROM = 3800

interface AskComposerProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  /** An answer is streaming or a conversation is loading: nothing can be sent until it ends. */
  busy: boolean
  /** Where the question will search, as the card's badge. */
  scopeLabel: string
  /** The question box, for the page to focus. */
  inputRef: RefObject<HTMLTextAreaElement>
  /** A line under the card, pinned with it (the page's AI data notice). */
  footer?: ReactNode
}

/**
 * The Ask page's composer, pinned under the conversation. Same keys and hint as the dashboard's
 * Ask card (composer.ts); the whole card focuses the box. On a short screen it scrolls with the
 * page: stuck there, it would cover most of the answer.
 */
export function AskComposer({ value, onChange, onSend, busy, scopeLabel, inputRef, footer }: AskComposerProps) {
  const { t } = useTranslation('common')
  const inputId = useId()
  const hintId = useId()
  const canSend = value.trim() !== '' && !busy

  const length = value.length
  const counter = t('ask.counter', { current: formatNumber(length), max: formatNumber(MAX_QUESTION_LEN) })
  // A live region speaks when its text changes, so the status line holds the count from the moment
  // it crossed a threshold: every keystroke past 3,800 would be read out otherwise.
  const stage = length >= MAX_QUESTION_LEN ? 2 : length >= SPEAK_FROM ? 1 : 0
  const [spoken, setSpoken] = useState({ stage: 0, text: '' })
  if (stage !== spoken.stage) setSpoken({ stage, text: stage === 0 ? '' : counter })

  return (
    <div className="sticky bottom-0 shrink-0 bg-background px-4 pb-4 shell:px-6 shell:pb-5 [@media(max-height:480px)]:static">
      <div
        className="mx-auto flex w-full max-w-[760px] cursor-text flex-col gap-1.5 rounded-[14px] border border-border bg-card py-2.5 pe-2.5 ps-3.5 text-card-foreground shadow-sm focus-within:shadow-focus-halo focus-within:ring-1 focus-within:ring-ring"
        onMouseDown={(e) => focusBoxFromFrame(e, inputRef.current)}
        data-testid="ask-composer"
      >
        <Label htmlFor={inputId} className="sr-only">{t('ask.input_label')}</Label>
        <Textarea
          ref={inputRef}
          id={inputId}
          value={value}
          dir={value ? 'auto' : undefined}
          onChange={(e) => onChange(e.target.value.slice(0, MAX_QUESTION_LEN))}
          onKeyDown={(e) => {
            if (!isSendEnter(e)) return
            // Enter never adds a newline here, even when there is nothing to send yet.
            e.preventDefault()
            if (canSend) onSend()
          }}
          placeholder={t('ask.placeholder')}
          aria-describedby={hintId}
          rows={2}
          // Grows from 2 rows to 8 (22px each, plus py-1); stays at `rows` where field-sizing is unsupported.
          className="max-h-[184px] min-h-[52px] resize-none overflow-y-auto rounded-none border-0 bg-transparent px-0 py-1 leading-[22px] shadow-none [field-sizing:content] focus-visible:shadow-none focus-visible:ring-0"
          data-testid="ask-input"
        />
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="min-w-0 max-w-[220px]">
            <Folder className="h-3 w-3 shrink-0" aria-hidden />
            <bdi className="min-w-0 truncate">{scopeLabel}</bdi>
          </Badge>
          <ComposerHint id={hintId} className="hidden min-w-0 flex-1 min-[520px]:block" />
          <div className="ms-auto flex shrink-0 items-center gap-2">
            {length >= COUNTER_FROM && (
              <span
                dir="ltr"
                className={cn('text-caption tabular-nums text-muted-foreground', length >= MAX_QUESTION_LEN && 'text-destructive')}
              >
                {counter}
              </span>
            )}
            <Button
              type="button"
              size="icon-sm"
              // A press moved focus to this button, which is about to be disabled.
              onClick={() => { onSend(); inputRef.current?.focus() }}
              disabled={!canSend}
              aria-label={t('ask.send_aria')}
              data-testid="ask-send"
            >
              <ArrowUp aria-hidden />
            </Button>
          </div>
        </div>
      </div>
      {footer && <div className="mx-auto mt-1.5 w-full max-w-[760px] px-1">{footer}</div>}
      <p role="status" className="sr-only">{spoken.text}</p>
    </div>
  )
}
