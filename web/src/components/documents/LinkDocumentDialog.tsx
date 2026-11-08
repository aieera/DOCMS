// LinkDocumentDialog — manual linking from the Relationships tab (ADR 0099). Picks a target document
// through /search and asks which kind of relationship it is. The backend UPSERTs on the
// (src, dst, edge_type) triplet, so submitting the same link again is idempotent, not an error.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Search as SearchIcon } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { api } from '@/api/client'
import { createContractEdge, type EdgeType } from '@/api/contractGraph'
import { Dialog } from '@/components/ui/Dialog'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useAppMutation } from '@/hooks/useAppMutation'
import { cn } from '@/lib/cn'
import { getMimeTypeLabel } from '@/lib/formatters'

import { EDGE_TYPE_LABEL, EDGE_TYPES } from './edgeTypes'

interface SearchHit {
  document_id: string
  title?: string
  workspace_name?: string
  mime_type?: string
}

export function LinkDocumentDialog({
  documentId,
  onClose,
  onCreated,
}: {
  documentId: string
  onClose: () => void
  onCreated: () => void
}) {
  const { t } = useTranslation('documents')
  const [pickerQ, setPickerQ] = useState('')
  const [targetId, setTargetId] = useState<string | null>(null)
  const [targetTitle, setTargetTitle] = useState('')
  const [edgeType, setEdgeType] = useState<EdgeType>('references')
  const [note, setNote] = useState('')

  const search = useQuery({
    queryKey: ['edge-picker', pickerQ],
    queryFn: async () => {
      if (pickerQ.trim().length < 2) return [] as SearchHit[]
      const { data } = await api.get<{ results?: SearchHit[]; hits?: SearchHit[] } | SearchHit[]>(
        `/search?q=${encodeURIComponent(pickerQ)}&limit=10`,
      )
      const list = Array.isArray(data) ? data : data?.results ?? data?.hits ?? []
      return list.filter((h) => h.document_id && h.document_id !== documentId)
    },
    enabled: pickerQ.trim().length >= 2,
  })

  const mut = useAppMutation({
    mutationFn: () => createContractEdge({
      documentId,
      targetDocumentId: targetId!,
      edgeType,
      metadata: note ? { note, source: 'manual' } : { source: 'manual' },
    }),
    onSuccess: () => {
      toast.success(t('viewer.relationships.added'))
      onCreated()
    },
    onError: () => toast.error(t('viewer.relationships.add_failed')),
  })

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose() }}
      title={t('viewer.relationships.link')}
      description={t('viewer.relationships.dialog_description')}
      size="lg"
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <label htmlFor="link-target-search" className="text-xs font-semibold text-muted-foreground">
            {t('viewer.relationships.target')}
          </label>
          <div className="flex items-center gap-2 rounded-md border border-border bg-card px-2">
            <SearchIcon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            <Input
              id="link-target-search"
              value={pickerQ}
              onChange={(e) => setPickerQ(e.target.value)}
              placeholder={t('viewer.relationships.search_placeholder')}
              dir={pickerQ ? 'auto' : undefined}
              className="border-0 bg-transparent focus-visible:ring-0"
            />
          </div>
          {pickerQ.trim().length >= 2 && (
            <div className="max-h-48 overflow-y-auto rounded-md border border-border bg-background">
              {search.isLoading && (
                <div className="p-2 text-xs text-muted-foreground">{t('viewer.relationships.searching')}</div>
              )}
              {!search.isLoading && (search.data ?? []).length === 0 && (
                <div className="p-2 text-xs text-muted-foreground">{t('viewer.relationships.no_matches')}</div>
              )}
              {(search.data ?? []).map((h) => {
                const active = targetId === h.document_id
                const where = [h.workspace_name, h.mime_type ? getMimeTypeLabel(h.mime_type) : null].filter(Boolean)
                return (
                  <button
                    key={h.document_id}
                    type="button"
                    onClick={() => {
                      setTargetId(h.document_id)
                      setTargetTitle(h.title || t('viewer.relationships.untitled'))
                    }}
                    className={cn(
                      'flex w-full flex-col gap-0.5 border-b border-border px-2 py-1.5 text-start text-sm last:border-0 hover:bg-accent',
                      active && 'bg-accent',
                    )}
                  >
                    <span dir="auto" className="font-medium">{h.title || t('viewer.relationships.untitled')}</span>
                    {where.length > 0 && (
                      <span dir="auto" className="text-[11px] text-muted-foreground">{where.join(' · ')}</span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
          {targetId && (
            <p className="text-xs text-muted-foreground">
              <Trans
                i18nKey="viewer.relationships.selected"
                ns="documents"
                values={{ title: targetTitle }}
                components={{ 1: <strong dir="auto" className="text-foreground" /> }}
              />
            </p>
          )}
        </div>

        <div className="space-y-1">
          <span id="link-kind-label" className="text-xs font-semibold text-muted-foreground">
            {t('viewer.relationships.kind')}
          </span>
          <div role="group" aria-labelledby="link-kind-label" className="flex gap-2">
            {EDGE_TYPES.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={edgeType === kind}
                onClick={() => setEdgeType(kind)}
                className={cn(
                  'flex-1 rounded-md border px-2 py-1.5 text-sm transition-colors',
                  edgeType === kind
                    ? 'border-violet-500/50 bg-violet-50/40 dark:bg-violet-950/15'
                    : 'border-border bg-card hover:bg-accent',
                )}
              >
                {t(EDGE_TYPE_LABEL[kind])}
              </button>
            ))}
          </div>
        </div>

        <Input
          label={t('viewer.relationships.note_label')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          dir={note ? 'auto' : undefined}
          placeholder={t('viewer.relationships.note_placeholder')}
        />

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>{t('common:actions.cancel')}</Button>
          <Button onClick={() => mut.mutate()} disabled={!targetId || mut.isPending}>
            {mut.isPending ? <Spinner className="me-1 h-4 w-4" /> : <Plus aria-hidden="true" className="me-1 h-4 w-4" />}
            {t('viewer.relationships.link')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
