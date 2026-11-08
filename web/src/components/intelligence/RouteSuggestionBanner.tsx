import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, FolderTree, X } from 'lucide-react'

import { readErrorMessage } from '@/api/client'
import {
  acceptRouteSuggestion,
  dismissRouteSuggestion,
  listRouteSuggestions,
  type RouteSuggestion,
} from '@/api/smart-routing'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { formatNumber, formatPercent } from '@/lib/formatters'
import { notify } from '@/lib/notify'

interface Props {
  documentId: string
}

// Each key a literal, for the unused-key guard.
const SOURCE_LABEL: Record<RouteSuggestion['match_source'], string> = {
  rule: 'viewer.route.source.rule',
  history: 'viewer.route.source.history',
  similarity: 'viewer.route.source.similarity',
}

// The banner reports a failed Move or Dismiss itself, so the client's toast would be a second one.
const QUIET = { suppressErrorToast: true }

export function RouteSuggestionBanner({ documentId }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [expanded, setExpanded] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['route-suggestions', documentId],
    queryFn: () => listRouteSuggestions(documentId),
    // Stop polling once suggestions arrive (same shape as
    // TagSuggestionsPanel — accept/dismiss mutations invalidate on
    // user action so the banner stays fresh without the 15s tick).
    refetchInterval: (q) => {
      const arr = q.state.data as unknown[] | undefined
      return arr === undefined || arr.length === 0 ? 20_000 : false
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })

  const accept = useAppMutation({
    mutationFn: (sid: string) => acceptRouteSuggestion(documentId, sid, QUIET),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['route-suggestions', documentId] })
      void qc.invalidateQueries({ queryKey: ['document', documentId] })
      notify.success(t('viewer.route.moved'))
    },
    onError: (e) => notify.error(readErrorMessage(e) ?? t('viewer.route.move_failed')),
  })

  const dismiss = useAppMutation({
    mutationFn: (sid: string) => dismissRouteSuggestion(documentId, sid, QUIET),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['route-suggestions', documentId] }),
    onError: (e) => notify.error(readErrorMessage(e) ?? t('viewer.route.dismiss_failed')),
  })

  if (isLoading) return null
  const pending = (data?.suggestions ?? []).filter((s) => s.status === 'pending')
  if (pending.length === 0) return null

  const top = pending[0]
  const rest = pending.slice(1)

  return (
    <div className="rounded border border-violet-200 bg-violet-50 p-4 text-sm dark:border-violet-900 dark:bg-violet-950/40">
      <div className="flex items-center gap-3">
        <FolderTree aria-hidden="true" className="h-5 w-5 text-violet-600" />
        <div className="flex-1">
          <span className="font-medium">{t('viewer.route.suggested')}</span>{' '}
          <bdi>{top.folder_path}</bdi>
          <span className="ms-2 text-violet-600 tabular-nums">{formatPercent(top.confidence)}</span>
          <span className="ms-2 text-xs text-zinc-600">
            {t('viewer.route.via', { source: t(SOURCE_LABEL[top.match_source]) })}
          </span>
        </div>
        <Button
          size="sm"
          disabled={accept.isPending}
          onClick={() => accept.mutate(top.id)}
        >
          {t('viewer.route.move_here')}
        </Button>
        {rest.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={t('viewer.route.more', { count: rest.length })}
          >
            {expanded ? <ChevronUp aria-hidden="true" className="h-4 w-4" /> : <ChevronDown aria-hidden="true" className="h-4 w-4" />}
            <span className="ms-1">+{formatNumber(rest.length)}</span>
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('viewer.route.dismiss')}
          disabled={dismiss.isPending}
          onClick={() => dismiss.mutate(top.id)}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>

      {expanded && rest.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-violet-200 pt-3 dark:border-violet-900">
          {rest.map((s) => (
            <li key={s.id} className="flex items-center gap-3">
              <span className="flex-1 truncate" title={s.folder_path} dir="auto">
                {s.folder_path}
              </span>
              <span className="tabular-nums text-zinc-600">{formatPercent(s.confidence)}</span>
              <Badge variant="outline" className="text-[10px]">
                {t(SOURCE_LABEL[s.match_source])}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={accept.isPending}
                onClick={() => accept.mutate(s.id)}
              >
                {t('viewer.route.move_here')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('viewer.route.dismiss_path', { path: isolate(s.folder_path) })}
                disabled={dismiss.isPending}
                onClick={() => dismiss.mutate(s.id)}
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
