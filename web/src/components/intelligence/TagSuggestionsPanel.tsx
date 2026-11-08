import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { invalidateTagSuggestions } from '@/hooks/queryInvalidation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { Check, ChevronRight, Sparkles, X } from 'lucide-react'

import {
  listTagSuggestions,
  reviewTagSuggestions,
  type ReviewAction,
  type TagSuggestion,
} from '@/api/intelligence'
import { BdiSentence } from '@/components/shared/BdiSentence'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'
import { formatNumber, formatPercent } from '@/lib/formatters'
import { notify } from '@/lib/notify'

interface Props {
  documentId: string
  /**
   * `panel` (default) is the full review list. `callout` is the details pane's one-suggestion card
   * (the best pending tag with Accept and Dismiss); it renders only while something is pending, and
   * a link opens the full panel under it for the rest.
   */
  variant?: 'panel' | 'callout'
  /**
   * A frozen document (legal hold): the suggestions are neither shown nor fetched, so there is no
   * Accept to offer. The server's review has no hold check of its own, so the UI is the guard.
   */
  readOnly?: boolean
}

const HIGH_CONFIDENCE = 0.9
const MEDIUM_CONFIDENCE = 0.7
// Above this many pending suggestions the flat list becomes a wall (NER
// can emit 20+ per document) — switch to per-category collapsed groups.
const GROUP_THRESHOLD = 5

// Tags follow a `category:value` convention (party_name:acme). The
// prefix is the natural grouping key; uncategorised tags pool under
// "other".
function categoryOf(tag: string): string {
  const i = tag.indexOf(':')
  return i > 0 ? tag.slice(0, i) : 'other'
}

function bandColor(confidence: number): string {
  if (confidence >= HIGH_CONFIDENCE) return 'bg-success'
  if (confidence >= MEDIUM_CONFIDENCE) return 'bg-warning/60'
  return 'bg-warning'
}

function sourceLabel(source: TagSuggestion['source'], t: TFunction): string {
  switch (source) {
    case 'ner':
      return t('explorer.pane.source_ner')
    case 'classification':
      return t('explorer.pane.source_classification')
    case 'llm':
      return t('explorer.pane.source_llm')
    case 'pattern':
      return t('explorer.pane.source_pattern')
  }
}

export function TagSuggestionsPanel({ documentId, variant = 'panel', readOnly = false }: Props) {
  const { t } = useTranslation('common')
  const titleId = useId()
  const qc = useQueryClient()
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState(false)
  const callout = variant === 'callout'

  const { data, isLoading } = useQuery({
    queryKey: ['tag-suggestions', documentId],
    // The callout shows nothing for a list it cannot fetch (a nudge, with no error state), so no toast
    // either; the full panel has no such silence and keeps the client's own.
    queryFn: () => listTagSuggestions(documentId, callout ? { suppressErrorToast: true } : undefined),
    // Poll only while suggestions are still being generated — once the
    // pipeline has produced any rows, stop polling. The mutation that
    // accepts/rejects already invalidates on success, so the panel
    // refreshes on user action without needing the background tick.
    // The callout sits in a pane that is open all day: it never polls.
    refetchInterval: (q) => {
      if (callout) return false
      const arr = q.state.data as unknown[] | undefined
      return arr === undefined || arr.length === 0 ? 15_000 : false
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    enabled: !readOnly,
  })

  const review = useAppMutation({
    // The panel reports a failed review itself (onError below), so the client's generic toast stays off.
    mutationFn: (actions: ReviewAction[]) => reviewTagSuggestions(documentId, actions, { suppressErrorToast: true }),
    onSuccess: (res) => {
      void invalidateTagSuggestions(qc)
      qc.invalidateQueries({ queryKey: ['document', documentId] })
      // Counts arrive as numbers today, but the gateway sends int64 fields as strings.
      const acc = Number(res.accepted_count) || 0
      const rej = Number(res.rejected_count) || 0
      const parts = [
        acc > 0 ? t('explorer.pane.review_accepted', { count: acc }) : '',
        rej > 0 ? t('explorer.pane.review_rejected', { count: rej }) : '',
      ].filter(Boolean)
      notify.success(parts.length > 0 ? parts.join(' · ') : t('explorer.pane.review_done'))
    },
    onError: () => notify.error(t('explorer.pane.review_failed')),
    onSettled: () => setBusyIds(new Set()),
  })

  const pending = useMemo(
    () => (data?.suggestions ?? []).filter((s) => s.status === 'pending'),
    [data],
  )
  // Category groups, biggest first — stable presentation for long lists.
  const groups = useMemo(() => {
    const m = new Map<string, TagSuggestion[]>()
    for (const s of pending) {
      const cat = categoryOf(s.tag_name)
      const arr = m.get(cat)
      if (arr) arr.push(s)
      else m.set(cat, [s])
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [pending])
  const grouped = pending.length > GROUP_THRESHOLD
  const autoApplied = useMemo(
    () => (data?.suggestions ?? []).filter((s) => s.status === 'auto_applied'),
    [data],
  )

  // A held document gets no review controls at all (and the query above never ran).
  if (readOnly) return null

  // The callout is a nudge, not a status: nothing to show while loading or with nothing pending.
  if (callout && (isLoading || pending.length === 0)) return null

  if (isLoading) {
    return (
      <div className="rounded-lg bg-card p-4 text-sm text-muted-foreground shadow-xs">
        {t('explorer.pane.panel_loading')}
      </div>
    )
  }

  if (pending.length === 0 && autoApplied.length === 0) {
    return null
  }

  const submit = (actions: ReviewAction[]) => {
    if (actions.length === 0) return
    setBusyIds(new Set(actions.map((a) => a.suggestion_id)))
    review.mutate(actions)
  }

  const acceptHighConfidence = () => {
    const high = pending.filter((s) => s.confidence >= HIGH_CONFIDENCE)
    submit(high.map((s) => ({ suggestion_id: s.id, action: 'accept' })))
  }

  const dismissAll = () => {
    submit(pending.map((s) => ({ suggestion_id: s.id, action: 'reject' })))
  }

  const panel = (
    <div className="rounded-lg bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm font-medium">
        <Sparkles className="h-4 w-4 text-violet-500" />
        {t('explorer.pane.panel_title')}
        {pending.length > 0 && (
          <span className="ms-1 text-xs text-muted-foreground">
            {t('explorer.pane.panel_pending', { count: pending.length })}
          </span>
        )}
      </div>

      {autoApplied.length > 0 && (
        <div className="border-b border-border px-4 py-3">
          <div className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">
            {t('explorer.pane.auto_applied')}
          </div>
          <div className="flex flex-wrap gap-2">
            {autoApplied.map((s) => (
              <Badge key={s.id} variant="default" className="gap-1">
                <Check className="h-3 w-3" />
                <bdi>{s.tag_name}</bdi>
                <span className="ms-1 text-[10px] opacity-70">
                  {formatPercent(s.confidence)} · {sourceLabel(s.source, t)}
                </span>
              </Badge>
            ))}
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <>
          {/* Bulk actions live at the TOP: with 20+ rows the old
              bottom placement scrolled out of sight, which is exactly
              when you need them. */}
          <div className="flex items-center gap-2 border-b border-border px-4 py-2">
            {/* A disabled control with no reason reads as broken. Say
                why: usually "nothing here clears the 90% bar". */}
            <Button
              size="sm"
              variant="outline"
              disabled={review.isPending || pending.every((s) => s.confidence < HIGH_CONFIDENCE)}
              onClick={acceptHighConfidence}
              title={
                pending.every((s) => s.confidence < HIGH_CONFIDENCE)
                  ? t('explorer.pane.accept_high_none', { pct: formatPercent(HIGH_CONFIDENCE) })
                  : t('explorer.pane.accept_high_some', { pct: formatPercent(HIGH_CONFIDENCE) })
              }
            >
              {t('explorer.pane.accept_high')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={review.isPending}
              onClick={dismissAll}
            >
              {t('explorer.pane.dismiss_all')}
            </Button>
          </div>

          {grouped ? (
            <div className="divide-y divide-border">
              {groups.map(([cat, items]) => {
                const open = openGroups.has(cat)
                return (
                  <div key={cat}>
                    <div className="flex items-center gap-1 px-2 py-1">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenGroups((prev) => {
                            const next = new Set(prev)
                            if (next.has(cat)) next.delete(cat)
                            else next.add(cat)
                            return next
                          })
                        }
                        aria-expanded={open}
                        aria-label={`${isolate(cat)} (${formatNumber(items.length)})`}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChevronRight
                          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`}
                        />
                        <span dir="auto" className="truncate font-medium">{cat}</span>
                        <span className="text-xs text-muted-foreground">({formatNumber(items.length)})</span>
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={review.isPending}
                        onClick={() => submit(items.map((s) => ({ suggestion_id: s.id, action: 'accept' as const })))}
                        aria-label={t('explorer.pane.group_accept_aria', { cat: isolate(cat) })}
                        title={t('explorer.pane.group_accept_title', { cat: isolate(cat) })}
                      >
                        <Check className="h-4 w-4 text-success" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={review.isPending}
                        onClick={() => submit(items.map((s) => ({ suggestion_id: s.id, action: 'reject' as const })))}
                        aria-label={t('explorer.pane.group_dismiss_aria', { cat: isolate(cat) })}
                        title={t('explorer.pane.group_dismiss_title', { cat: isolate(cat) })}
                      >
                        <X className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                    {open && (
                      <ul className="divide-y divide-border border-t border-border">
                        {items.map((s) => (
                          <SuggestionRow
                            key={s.id}
                            s={s}
                            busy={busyIds.has(s.id)}
                            onAccept={() => submit([{ suggestion_id: s.id, action: 'accept' }])}
                            onReject={() => submit([{ suggestion_id: s.id, action: 'reject' }])}
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {pending.map((s) => (
                <SuggestionRow
                  key={s.id}
                  s={s}
                  busy={busyIds.has(s.id)}
                  onAccept={() => submit([{ suggestion_id: s.id, action: 'accept' }])}
                  onReject={() => submit([{ suggestion_id: s.id, action: 'reject' }])}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )

  if (!callout) return panel

  // The best pending suggestion by confidence; the rest wait behind the "more" link.
  const top = pending.reduce((best, s) => (s.confidence > best.confidence ? s : best))
  const more = pending.length - 1
  const busy = busyIds.has(top.id)
  return (
    <div className="flex flex-col gap-2.5">
      <div
        data-testid="tag-suggestion-callout"
        className="flex gap-2.5 rounded-[10px] border border-border bg-muted/55 p-3"
      >
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-sm leading-5 font-medium [overflow-wrap:anywhere]">
            <BdiSentence i18nKey="explorer.pane.suggested" name="tag" value={top.tag_name} />
          </p>
          <p className="mt-0.5 mb-2.5 text-xs leading-4 text-muted-foreground">{t('explorer.pane.suggested_basis')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-7 rounded-md px-2.5 text-xs [&_svg]:size-3.5"
              disabled={busy}
              aria-describedby={titleId}
              onClick={() => submit([{ suggestion_id: top.id, action: 'accept' }])}
            >
              <Check aria-hidden />
              {t('explorer.pane.accept')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 rounded-md px-2.5 text-xs"
              disabled={busy}
              aria-describedby={titleId}
              onClick={() => submit([{ suggestion_id: top.id, action: 'reject' }])}
            >
              {t('explorer.pane.dismiss')}
            </Button>
            {more > 0 && (
              <Button
                variant="link"
                className="h-7 px-1 text-xs"
                aria-expanded={expanded}
                onClick={() => setExpanded((open) => !open)}
              >
                {t('explorer.pane.more_suggestions', { count: more })}
              </Button>
            )}
          </div>
        </div>
      </div>
      {expanded && panel}
    </div>
  )
}

function SuggestionRow({
  s,
  busy,
  onAccept,
  onReject,
}: {
  s: TagSuggestion
  busy: boolean
  onAccept: () => void
  onReject: () => void
}) {
  const { t } = useTranslation('common')
  const pct = formatPercent(s.confidence)
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <div
        aria-hidden
        className={`h-2 w-2 shrink-0 rounded-full ${bandColor(s.confidence)}`}
        title={t('explorer.pane.row_confidence', { pct })}
      />
      <span dir="auto" className="min-w-0 flex-1 truncate text-sm" title={isolate(s.tag_name)}>
        {s.tag_name}
      </span>
      <span className="w-10 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{pct}</span>
      <Badge variant="outline" className="shrink-0 text-[10px]">
        {sourceLabel(s.source, t)}
      </Badge>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={onAccept}
        aria-label={t('explorer.pane.row_accept', { tag: isolate(s.tag_name) })}
      >
        <Check className="h-4 w-4 text-success" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={onReject}
        aria-label={t('explorer.pane.row_reject', { tag: isolate(s.tag_name) })}
      >
        <X className="h-4 w-4 text-muted-foreground" />
      </Button>
    </li>
  )
}
