import { CalendarDays, FilePen, PieChart, type LucideIcon } from 'lucide-react'

import type { Point } from '@/components/dashboard/metrics'
import { isolate } from '@/lib/bidi'
import { formatNumber, formatPercent, intlLocale } from '@/lib/formatters'
import { normalizeLifecycleState } from '@/lib/lifecycle'
import type { ReportRange } from './reportsRange'

export type HighlightInput = {
  range: ReportRange
  /** The 12-month series already cut to the range (`sliceRange`). */
  activity: Point[]
  /** Documents per lifecycle state, by wire value (`draft` or `LIFECYCLE_STATE_DRAFT`). */
  lifecycle: Array<{ state: string; count: number }>
  /** Documents per workspace, a number (`Number(document_count)`). */
  workspaces: Array<{ name: string; documents: number }>
}

/**
 * One line of the Highlights card: a title and an optional note, both catalogue keys read with the
 * same `values` (a key ignores what it does not mention). `count` is a number, because it picks the
 * plural form; the other figures are already formatted for the UI language, so a card recomputes
 * the highlights when the language changes. A workspace name is isolated for the sentence it sits in.
 */
export type Highlight = {
  id: 'timing' | 'lifecycle' | 'concentration'
  icon: LucideIcon
  titleKey: string
  noteKey?: string
  values: Record<string, string | number>
}

/** "{{count}} of {{total}} documents.": the note four of the rows end in, one catalogue key. */
const OF_TOTAL_NOTE = 'reports.hl.of_total_note'

/** A count that can be summed: a finite, positive number. Anything else is no documents. */
const docs = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)

const monthFmts = new Map<string, Intl.DateTimeFormat>()
/** "August" or "August 2026", in the UI language with Latin digits, from a point's UTC month. */
function monthName(iso: string, withYear: boolean): string {
  const locale = intlLocale()
  const key = `${locale}|${withYear}`
  let f = monthFmts.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, withYear
      ? { month: 'long', year: 'numeric', timeZone: 'UTC' }
      : { month: 'long', timeZone: 'UTC' })
    monthFmts.set(key, f)
  }
  return f.format(new Date(iso))
}

const sameMonth = (iso: string, now: Date) => {
  const d = new Date(iso)
  return d.getUTCFullYear() === now.getUTCFullYear() && d.getUTCMonth() === now.getUTCMonth()
}

/**
 * When the documents arrived. An empty series is "nothing in this period" when documents exist (the
 * lifecycle or workspace counts show some): `monthSeries` returns `[]` when all 12 months are empty,
 * so a library older than a year looks exactly like that, on every range. A library with no
 * documents at all (a tenant with nothing yet) has nothing to say about timing, so no row. Points
 * that add up to 0 are the same "nothing in this period". A single document is the busiest month,
 * not "all" of them, and "most" needs 4 documents so that 2 of 3 does not read as a pattern.
 *
 * Call it only once the facets answered: with them failed or stripped (above a million documents)
 * the series and the lifecycle are empty for want of data, and the workspace counts alone would
 * then read as "nothing was added".
 */
function timing({ range, activity, lifecycle, workspaces }: HighlightInput, now: Date): Highlight | null {
  const counts = activity.map((p) => docs(p.value))
  const total = counts.reduce((a, b) => a + b, 0)
  if (!activity.length && !lifecycle.some((s) => docs(s.count) > 0) && !workspaces.some((w) => docs(w.documents) > 0)) {
    return null
  }
  const base = { id: 'timing', icon: CalendarDays } as const
  if (total === 0) {
    return {
      ...base,
      titleKey: 'reports.hl.timing_none',
      // A longer range helps only if one has months to show: no points means none has.
      noteKey: range === '12m' || !activity.length ? undefined : 'reports.hl.timing_none_note',
      values: {},
    }
  }
  // A range inside one calendar year needs no year on its month names.
  const spansYears = new Date(activity[0].iso).getUTCFullYear() !== new Date(activity[activity.length - 1].iso).getUTCFullYear()
  const monthOf = (i: number) => monthName(activity[i].iso, spansYears)
  const busiest = counts.reduce((best, c, i) => (c > counts[best] ? i : best), 0)
  const withDocs = counts.filter((c) => c > 0).length

  if (withDocs === 1 && total >= 2) {
    return {
      ...base,
      titleKey: 'reports.hl.timing_all',
      noteKey: sameMonth(activity[busiest].iso, now) ? undefined : 'reports.hl.timing_all_note',
      values: { count: total, month: monthOf(busiest) },
    }
  }
  // Exact share, not rounded: half of the documents or more.
  if (total >= 4 && counts[busiest] * 2 >= total) {
    return {
      ...base,
      titleKey: 'reports.hl.timing_most',
      noteKey: OF_TOTAL_NOTE,
      values: { month: monthOf(busiest), count: counts[busiest], total: formatNumber(total) },
    }
  }
  return {
    ...base,
    titleKey: 'reports.hl.timing_busiest',
    noteKey: 'reports.hl.timing_busiest_note',
    values: { month: monthOf(busiest), count: counts[busiest] },
  }
}

/**
 * Where the documents stand: all drafts, mostly drafts, some waiting for approval, mostly approved
 * (`active`). A state this build does not know, and a document with no state, count toward the total
 * (they are documents) but toward no rule. Both wire spellings of a state are one state.
 */
function lifecycle({ lifecycle: states }: HighlightInput): Highlight | null {
  const tally = { total: 0, draft: 0, in_review: 0, active: 0 }
  for (const { state, count } of states) {
    const n = docs(count)
    tally.total += n
    const key = normalizeLifecycleState(state)
    if (key === 'draft' || key === 'in_review' || key === 'active') tally[key] += n
  }
  const { total, draft, in_review: review, active } = tally
  if (total === 0) return null
  const base = { id: 'lifecycle', icon: FilePen } as const
  if (draft === total) {
    return { ...base, titleKey: 'reports.hl.lifecycle_all_draft', noteKey: 'reports.hl.lifecycle_all_draft_note', values: {} }
  }
  if (draft * 2 >= total) {
    return {
      ...base,
      titleKey: 'reports.hl.lifecycle_drafts',
      noteKey: OF_TOTAL_NOTE,
      values: { percent: formatPercent(draft / total), count: draft, total: formatNumber(total) },
    }
  }
  if (review > 0) {
    return { ...base, titleKey: 'reports.hl.lifecycle_review', noteKey: 'reports.hl.lifecycle_review_note', values: { count: review } }
  }
  if (active * 2 >= total) {
    return {
      ...base,
      titleKey: 'reports.hl.lifecycle_approved',
      noteKey: OF_TOTAL_NOTE,
      values: { count: active, total: formatNumber(total) },
    }
  }
  return null
}

/**
 * One workspace holding half the library or more, when there are at least two to hold it. A count
 * that is not a number makes the share unknowable (and a workspace "empty" a guess), so no row.
 */
function concentration({ workspaces }: HighlightInput): Highlight | null {
  if (workspaces.length < 2 || workspaces.some((w) => !Number.isFinite(w.documents))) return null
  const counts = workspaces.map((w) => docs(w.documents))
  const total = counts.reduce((a, b) => a + b, 0)
  if (total === 0) return null
  const top = counts.reduce((best, c, i) => (c > counts[best] ? i : best), 0)
  if (counts[top] * 2 < total) return null

  const base = { id: 'concentration', icon: PieChart, titleKey: 'reports.hl.concentration' } as const
  const lead = { percent: formatPercent(counts[top] / total), name: isolate(workspaces[top].name) }
  const empty = workspaces.filter((_, i) => counts[i] === 0)
  if (!empty.length) {
    return { ...base, noteKey: OF_TOTAL_NOTE, values: { ...lead, count: counts[top], total: formatNumber(total) } }
  }
  return {
    ...base,
    noteKey: 'reports.hl.concentration_note_empty',
    values: {
      ...lead,
      docs: formatNumber(counts[top]),
      total: formatNumber(total),
      count: empty.length,
      // One empty workspace is named; several are counted.
      ...(empty.length === 1 ? { empty: isolate(empty[0].name) } : {}),
    },
  }
}

/** The Highlights card's rows, in order: timing, lifecycle, concentration. Each is the first rule of its row that matches; a row that matches none is left out. */
export function computeHighlights(input: HighlightInput, now: Date): Highlight[] {
  return [timing(input, now), lifecycle(input), concentration(input)].filter((h): h is Highlight => h !== null)
}
