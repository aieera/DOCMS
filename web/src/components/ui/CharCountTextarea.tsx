import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/shadcn/textarea'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

type CharCountTextareaProps = {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  /** The soft limit: it is counted and flagged, never enforced. */
  max: number
  rows?: number
  placeholder?: string
  disabled?: boolean
  onBlur?: () => void
  className?: string
  'data-testid'?: string
}

// The screen-reader line starts this many characters before the limit.
const NEAR_LIMIT_MARGIN = 20

/**
 * A labelled textarea with a "{n} / {max}" counter. The limit is advisory
 * (no `maxLength`, no truncation: other clients may already have stored longer
 * text), so past it the counter turns destructive, the field is `aria-invalid`,
 * and the owner decides what to do with Save.
 */
export function CharCountTextarea({
  id,
  label,
  value,
  onChange,
  max,
  rows = 4,
  placeholder,
  disabled,
  onBlur,
  className,
  'data-testid': testId = 'char-count-textarea',
}: CharCountTextareaProps) {
  const { t } = useTranslation('common')
  const counterId = useId()
  // Code points, not UTF-16 units, so an emoji outside the BMP counts 1. It is
  // not grapheme clusters: a skin-toned emoji is two code points (base plus
  // modifier) and counts 2, a ZWJ family or a flag counts more.
  const count = Array.from(value).length
  const over = count > max

  // One constant string per band, so the live region speaks when the count
  // enters a band and stays quiet while it moves inside it.
  const limits = { max: formatNumber(max) }
  let announcement = ''
  if (count > max) announcement = t('charcount.over_limit', limits)
  else if (count === max) announcement = t('charcount.at_limit')
  else if (count >= max - NEAR_LIMIT_MARGIN) announcement = t('charcount.near_limit', limits)

  return (
    <div data-testid={testId} className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        {/* An LTR isolate of its own: with the page's direction the two numbers lay out right to left
            on an Arabic page and read "500 / 54". */}
        <span
          id={counterId}
          dir="ltr"
          aria-hidden="true"
          className={cn('text-xs tabular-nums', over ? 'text-destructive' : 'text-muted-foreground')}
        >
          {formatNumber(count)} / {formatNumber(max)}
        </span>
      </div>
      <Textarea
        id={id}
        // Text takes its own direction (a name or sentence in the other script);
        // an empty field has none, so its placeholder follows the page's direction
        // instead of snapping to the left edge of an Arabic page (SP2 rule).
        dir={value ? 'auto' : undefined}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur ? () => onBlur() : undefined}
        placeholder={placeholder}
        disabled={disabled}
        // The counter is hidden from the tree, so the field is described by it
        // instead: a screen reader gets "3 / 500" when it lands on the field.
        // A description is read on focus and never re-announced as it changes,
        // which is why it points at the counter and not at the live line below.
        aria-describedby={counterId}
        aria-invalid={over ? 'true' : undefined}
        className="resize-y shadow-xs"
      />
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
