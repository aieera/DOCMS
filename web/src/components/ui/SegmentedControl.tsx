import { Fragment, useId } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CountPill } from '@/components/ui/CountPill'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

export type SegmentOption<T extends string> = {
  value: T
  label: string
  count?: number
  icon?: LucideIcon
  iconOnly?: boolean
  disabled?: boolean
  disabledReason?: string
  testId?: string
}

type SegmentedControlProps<T extends string> = {
  'aria-label': string
  value: T
  onValueChange: (v: T) => void
  options: SegmentOption<T>[]
  size?: 'md' | 'sm'
  fill?: boolean
  /** Options that have an icon drop their text (sr-only label + tooltip); the rest keep it. */
  collapseLabels?: boolean
  className?: string
  'data-testid'?: string
}

const TRACK: Record<'md' | 'sm', string> = {
  md: 'h-9 rounded-[10px] p-[3px]',
  sm: 'h-8 rounded-[9px] p-0.5',
}

const BUTTON: Record<'md' | 'sm', string> = {
  md: 'h-[30px] text-sm',
  sm: 'h-7 text-[13px]',
}

const ICON_ONLY_WIDTH: Record<'md' | 'sm', string> = {
  md: 'w-[30px] px-0',
  sm: 'w-7 px-0',
}

/**
 * A pressed-state filter / mode switch (a row of toggle buttons, one pressed).
 * It filters state; anything that swaps a panel uses Tabs.
 */
export function SegmentedControl<T extends string>({
  'aria-label': ariaLabel,
  value,
  onValueChange,
  options,
  size = 'md',
  fill = false,
  collapseLabels = false,
  className,
  'data-testid': testId = 'segmented-control',
}: SegmentedControlProps<T>) {
  const { t } = useTranslation('common')
  const baseId = useId()

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        'gap-0.5 bg-muted',
        TRACK[size],
        fill ? 'grid w-full grid-flow-col auto-cols-fr' : 'inline-flex',
        className,
      )}
    >
      {options.map((o, i) => {
        const pressed = o.value === value
        const iconOnly = Boolean(o.icon) && (o.iconOnly === true || collapseLabels)
        const Icon = o.icon
        const { count } = o
        // The count is formatted once for both the visible pill and the name,
        // so they read the same ("1,234"). A string `count` also keeps i18next
        // from treating it as a plural selector.
        const name =
          count !== undefined
            ? t('segment.with_count', { label: o.label, count: formatNumber(count) })
            : o.label
        const reason = o.disabled ? o.disabledReason : undefined
        const reasonId = reason ? `${baseId}-reason-${i}` : undefined

        const button = (
          <button
            key={o.value}
            type="button"
            aria-pressed={pressed}
            aria-label={count !== undefined ? name : undefined}
            aria-disabled={o.disabled ? true : undefined}
            aria-describedby={reasonId}
            data-testid={o.testId}
            onClick={() => {
              if (o.disabled || pressed) return
              onValueChange(o.value)
            }}
            className={cn(
              'inline-flex min-w-0 items-center justify-center whitespace-nowrap font-medium',
              'gap-1.5 rounded-[7px] px-2.5',
              BUTTON[size],
              iconOnly && ICON_ONLY_WIDTH[size],
              pressed
                ? 'bg-tab-active text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground aria-disabled:hover:text-muted-foreground',
              'transition-colors duration-150 motion-reduce:transition-none',
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
              // aria-disabled keeps the button focusable (for its tooltip), so
              // it dims through the attribute and never loses pointer events.
              'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
            )}
          >
            {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
            <span className={cn(iconOnly ? 'sr-only' : 'truncate')}>{o.label}</span>
            {count !== undefined && !iconOnly && <CountPill count={count} />}
          </button>
        )

        if (!iconOnly && !reason) return button

        return (
          <Fragment key={o.value}>
            <Tooltip>
              <TooltipTrigger asChild>{button}</TooltipTrigger>
              <TooltipContent>
                {iconOnly && <span className="block">{name}</span>}
                {reason && <span className="block">{reason}</span>}
              </TooltipContent>
            </Tooltip>
            {reason && (
              <span id={reasonId} className="sr-only">
                {reason}
              </span>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
