import { Link } from '@tanstack/react-router'
import { AlertTriangle, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useCountUp } from '@/hooks/useCountUp'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { toneVar, type DotTone } from '@/lib/tones'
import type { Point } from './metrics'

/** Months drawn by the sparkline. */
const SPARK_BARS = 12

interface KpiCardBaseProps {
  /**
   * Optional. The default density without one drops the icon (Reports); the
   * compact density never draws it — the tone dot stands in.
   */
  icon?: LucideIcon
  /** `compact` is the one-row card (tile + value over label); see below. */
  density?: 'default' | 'compact'
  /** Colour of the compact density's dot. Decorative: the accessible name
   * never carries it. Drawn muted when `isError`. Unused by the default
   * density. */
  tone?: DotTone
  label: string
  /** `undefined` means "still loading" — it must not render as 0. Also
   * `undefined` when `isError` is true; the failed state below takes
   * over rendering in that case. */
  value: number | undefined
  hint?: string
  hintTone?: 'muted' | 'alert'
  /** Only supplied where a real series exists; no decorative fakes. The
   * compact density has no room for it and does not draw it. */
  sparkline?: Point[]
  /**
   * True when the query behind this card failed. A failed fetch must be
   * visually and programmatically distinct from both "still loading" and a
   * genuine 0 — never a confident, lying "0".
   */
  isError?: boolean
}

/**
 * A card either navigates (`href`, optional `search`), acts (`onClick`) or,
 * with neither, is a static figure — a named group that is not interactive.
 */
type KpiCardTarget =
  | { href: string; search?: Record<string, string>; onClick?: undefined }
  | { onClick: () => void; href?: undefined; search?: undefined }
  | { href?: undefined; onClick?: undefined; search?: undefined }

export type KpiCardProps = KpiCardBaseProps & KpiCardTarget

/** The compact numeral: 22/26 semibold, aligned digits. */
const COMPACT_NUMERAL = 'text-[22px] leading-[26px] font-semibold tabular-nums'

// Everything inside the card is a <span>: the onClick variant is a <button>,
// whose content model is phrasing content only.
export function KpiCard({
  icon: Icon, density = 'default', tone, label, value, hint, hintTone = 'muted', sparkline,
  isError = false, href, search, onClick,
}: KpiCardProps) {
  const { t } = useTranslation('common')
  const shown = useCountUp(value ?? 0)
  // Precedence: failed > loading > ready. A card is only "loading" once we
  // know it isn't failed — otherwise a rejected query (value undefined,
  // isError true) would render the loading skeleton.
  const loading = value === undefined && !isError
  // The hint must never describe data that hasn't arrived yet ("across 0
  // workspaces" while the workspaces query is in flight). On failure the hint
  // IS shown — it's the "unable to load" copy — forced to the alert tone.
  const showHint = Boolean(hint) && !loading
  const hintAlert = isError || hintTone === 'alert'
  const compact = density === 'compact'
  // The Reports metric (28/32 600 -0.025em): `text-metric` has no tracking, so
  // only the icon-less default card adds it. The icon card is unchanged.
  const numeralClass = compact ? COMPACT_NUMERAL : Icon ? 'text-metric' : 'text-metric tracking-tight'
  // The sparkline belongs to the numeral: beside a skeleton or a failed "—"
  // it would be a real trend under a number we don't have.
  const numeralShown = !loading && !isError

  // aria-label replaces the name computed from content, so it carries the
  // failure ("unavailable") and the hint ("2 overdue") explicitly.
  const valueText = value === undefined ? '' : formatNumber(value)
  const accessibleName = loading
    ? label
    : isError
      ? t('dashboard.kpi.unavailable_aria', { label })
      : showHint
        ? `${label}: ${valueText}, ${hint}`
        : `${label}: ${valueText}`

  const bars = sparkline?.slice(-SPARK_BARS) ?? []
  const barMax = Math.max(0, ...bars.map((p) => p.value))

  const interactive = onClick !== undefined || href !== undefined
  const className = cn(
    'flex min-w-0 rounded-xl border border-border bg-card text-start text-card-foreground shadow-sm',
    compact
      ? 'flex-row items-center gap-3 px-4 py-3.5'
      // Without an icon the default card takes the Reports metrics; with one
      // it is the dashboard card exactly as before.
      // Two across a phone (QA #10): the icon card's inset tightens to 16 there.
      : Icon ? 'flex-col gap-2 p-5 max-[640px]:p-4' : 'flex-col gap-2.5 px-5 py-[18px]',
    // A static card is not a control: no hover cue, no focus ring.
    interactive && [
      'transition-[border-color,box-shadow] duration-150 hover:border-foreground/20',
      'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
    ],
  )

  // The numeral, or its skeleton / failed mark, sized for the density.
  const numeral = isError ? (
    <span
      className={cn('flex items-center gap-1.5 text-destructive', compact ? 'h-[26px]' : 'h-8')}
      data-testid="kpi-failed"
    >
      <AlertTriangle className={compact ? 'h-4 w-4' : 'h-5 w-5'} aria-hidden />
      <span className={numeralClass}>—</span>
    </span>
  ) : loading ? (
    <span className={cn('flex items-center', compact ? 'h-[26px]' : 'h-8')} data-testid="kpi-skeleton">
      <span className={cn('block animate-pulse rounded-md bg-muted', compact ? 'h-5 w-14' : 'h-7 w-20')} />
    </span>
  ) : (
    // Count up numerically, group digits only at render.
    <span className={cn(numeralClass, 'text-foreground')}>
      {formatNumber(shown)}
    </span>
  )

  const body = compact ? (
    <>
      {/* The tone dot stands in for the icon. Decorative: the accessible
          name above never mentions it. A failed card draws it muted: a
          positive colour beside a number we do not have would mislead. */}
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
        <span
          className="block h-2 w-2 rounded-full"
          style={{ backgroundColor: toneVar(isError ? 'muted' : (tone ?? 'muted')) }}
          data-testid="kpi-dot"
          aria-hidden
        />
      </span>

      <span className="flex min-w-0 flex-col">
        {numeral}
        <span title={label} className="truncate text-xs text-muted-foreground">{label}</span>
        {/* Like the default card: real data or nothing, and the line is
            reserved once a hint is supplied so the card keeps its height. */}
        {hint && (
          <span
            title={showHint ? hint : undefined}
            className={cn('block min-h-4 truncate text-xs', hintAlert ? 'text-destructive' : 'text-muted-foreground')}
            data-testid="kpi-hint"
          >
            {showHint ? hint : null}
          </span>
        )}
      </span>
    </>
  ) : (
    <>
      <span className="flex items-center justify-between gap-2">
        {/* Cut off two across a phone: the label and the hint read whole in a tooltip (QA #17.6). */}
        <span title={label} className="truncate text-sm font-medium text-muted-foreground">{label}</span>
        {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
      </span>

      {/* One 32px row: the numeral (or its skeleton / failed mark) at the
          start, the sparkline slot at the end. */}
      <span className="flex min-h-8 items-end justify-between gap-3">
        {numeral}

        {/* Whenever a series is supplied its slot is reserved from the first
            render, so the card does not change shape when the data lands. */}
        {sparkline && (
          // A phone has no room for it beside the figure (QA #10); it is decoration.
          <span className="flex h-6 w-24 shrink-0 items-end gap-0.5 max-[640px]:hidden" data-testid="kpi-sparkline" aria-hidden>
            {numeralShown && bars.length > 1 && bars.map((p) => (
              <span
                key={p.iso}
                data-testid="kpi-sparkline-bar"
                className={cn('block min-h-0.5 flex-1 rounded-[2px]', p.value > 0 ? 'bg-chart-1' : 'bg-border')}
                style={{ height: `${barMax > 0 ? (p.value * 100) / barMax : 0}%` }}
              />
            ))}
          </span>
        )}
      </span>

      {/* The hint is real data or nothing — never a placeholder while the
          query is still loading. The line always renders (min-h-4 = one
          caption line) so the card does not grow when the data lands. */}
      <span
        title={showHint ? hint : undefined}
        className={cn(
          // The icon-less card (Reports) wraps a long note to a second line (QA #11, PF-20): in
          // Arabic it runs longer. The icon card (the dashboard) stays on one truncated line.
          'block min-h-4 text-caption',
          Icon ? 'truncate' : 'line-clamp-2',
          hintAlert ? 'text-destructive' : 'text-muted-foreground',
        )}
        data-testid="kpi-hint"
      >
        {showHint ? hint : null}
      </span>
    </>
  )

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={accessibleName} className={className}>
        {body}
      </button>
    )
  }
  if (href !== undefined) {
    return (
      <Link to={href} search={search} aria-label={accessibleName} className={className}>
        {body}
      </Link>
    )
  }
  return (
    <div role="group" aria-label={accessibleName} className={className}>
      {body}
    </div>
  )
}
