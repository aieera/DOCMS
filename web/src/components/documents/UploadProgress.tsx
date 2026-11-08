import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Hourglass, MinusCircle, X } from 'lucide-react'

import { formatFileSize } from '@/lib/formatters'
import { useUploadStore, type UploadItem } from '@/store/uploadStore'

const count = (items: UploadItem[], ...statuses: UploadItem['status'][]) =>
  items.filter((u) => statuses.includes(u.status)).length

/**
 * What the panel's header says: what is going on now, or else how the batch ended. A file waiting
 * for the user's answer is not uploading, and a skipped one is finished.
 */
function useHeader(items: UploadItem[]): { label: string; settled: boolean } {
  const { t } = useTranslation('common')
  const uploading = count(items, 'pending', 'uploading')
  if (uploading > 0) return { label: t('upload.panel_uploading', { count: uploading }), settled: false }
  const waiting = count(items, 'waiting')
  if (waiting > 0) return { label: t('upload.panel_waiting', { count: waiting }), settled: false }

  const done = count(items, 'completed')
  const skipped = count(items, 'skipped')
  const failed = count(items, 'failed')
  if (skipped === 0 && failed === 0) return { label: t('upload.panel_complete'), settled: true }
  const parts = [
    done > 0 && t('upload.panel_done', { count: done }),
    skipped > 0 && t('upload.panel_skipped', { count: skipped }),
    failed > 0 && t('upload.panel_failed', { count: failed }),
  ]
  return { label: parts.filter(Boolean).join(' · '), settled: true }
}

export function UploadProgress() {
  const { t } = useTranslation('common')
  const uploads = useUploadStore((s) => s.uploads)
  const { removeUpload, clearCompleted } = useUploadStore()
  const [collapsed, setCollapsed] = useState(false)
  const items = Array.from(uploads.values())
  const { label, settled } = useHeader(items)

  if (items.length === 0) return null

  return (
    <div className="fixed bottom-4 end-4 z-40 w-80 rounded-lg bg-[var(--color-bg-secondary)] shadow-sm">
      <button onClick={() => setCollapsed(!collapsed)} className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium">
        <span>{label}</span>
        <div className="flex items-center gap-1">
          {settled && <button onClick={(e) => { e.stopPropagation(); clearCompleted() }} className="text-xs text-[var(--color-text-secondary)] hover:underline">{t('upload.panel_clear')}</button>}
          {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </div>
      </button>
      {!collapsed && (
        <div className="max-h-60 overflow-y-auto border-t border-[var(--color-border)]">
          {items.map((u) => <UploadRow key={u.id} item={u} onRemove={() => removeUpload(u.id)} />)}
        </div>
      )}
    </div>
  )
}

function UploadRow({ item, onRemove }: { item: UploadItem; onRemove: () => void }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p dir="auto" className="truncate" title={item.file.name}>{item.file.name}</p>
        <div className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>{formatFileSize(item.file.size)}</span>
          {item.status === 'uploading' && <span>{item.progress}%</span>}
          {item.status === 'waiting' && <span>{t('upload.panel_row_waiting')}</span>}
          {item.status === 'skipped' && <span>{t('upload.panel_row_skipped')}</span>}
        </div>
        {item.status === 'uploading' && (
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-[var(--color-primary)] transition-all" style={{ width: `${item.progress}%` }} />
          </div>
        )}
        {item.status === 'failed' && item.error && (
          <p className="truncate text-xs text-destructive" title={item.error}>{item.error}</p>
        )}
      </div>
      {item.status === 'completed' && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
      {item.status === 'failed' && <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />}
      {item.status === 'waiting' && <Hourglass aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
      {item.status === 'skipped' && <MinusCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
      <button onClick={onRemove} className="shrink-0" aria-label={t('upload.panel_remove')}><X className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" /></button>
    </div>
  )
}
