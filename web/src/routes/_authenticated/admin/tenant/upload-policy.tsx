// Admin page: per-tenant upload policy (migrations 000060, 000116).
// Owner|admin only. Empty lists = no allowlist enforced (executable
// blocklist still applies); empty size = no tenant limit. The storage
// service reads the same table on every upload, so what's saved here
// gates uploads org-wide.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'

import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Card } from '@/components/ui/card'
import { getUploadPolicy, setUploadPolicy } from '@/api/uploadPolicy'

// Suggestion presets — admin clicks a preset to seed the chips, then
// can prune. These mirror common DMS scopes; not enforced, just a
// shortcut so the most common cases don't require typing every entry.
const PRESETS: { labelKey: string; mimes: string[]; exts: string[] }[] = [
  {
    labelKey: 'preset_documents',
    mimes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
    exts: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'],
  },
  {
    labelKey: 'preset_images',
    mimes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff'],
    exts: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.tif', '.tiff'],
  },
  {
    labelKey: 'preset_web',
    mimes: ['text/html', 'text/plain', 'text/markdown'],
    exts: ['.html', '.htm', '.txt', '.md'],
  },
]

const BYTES_PER_MB = 1024 * 1024

export function UploadPolicyPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'upload-policy'],
    queryFn: getUploadPolicy,
  })

  // Local edit buffer; only persists on Save. Re-sync when the server
  // payload arrives. We keep both lists as arrays to preserve admin
  // ordering — Set would lose it.
  const [mimes, setMimes] = useState<string[]>([])
  const [exts, setExts] = useState<string[]>([])
  const [mimeDraft, setMimeDraft] = useState('')
  const [extDraft, setExtDraft] = useState('')
  // In MB as typed; '' is no limit. The server holds bytes.
  const [maxSizeMb, setMaxSizeMb] = useState('')
  const [maxSizeInvalid, setMaxSizeInvalid] = useState(false)

  useEffect(() => {
    if (data) {
      setMimes(data.allowed_mime_types)
      setExts(data.allowed_extensions)
      setMaxSizeMb(data.max_file_size_bytes ? String(data.max_file_size_bytes / BYTES_PER_MB) : '')
    }
  }, [data])

  const maxSizeBytes = maxSizeMb === '' ? null : Math.round(Number(maxSizeMb) * BYTES_PER_MB)

  const save = useAppMutation({
    mutationFn: () =>
      setUploadPolicy({ allowed_mime_types: mimes, allowed_extensions: exts, max_file_size_bytes: maxSizeBytes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'upload-policy'] })
      toast.success(t('adm.up.saved'))
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message
        ?? (e as Error).message
      toast.error(t('adm.up.err_save', { error: msg }))
    },
  })

  const addMime = () => {
    const v = mimeDraft.trim()
    if (!v || mimes.includes(v)) return
    setMimes([...mimes, v])
    setMimeDraft('')
  }
  const addExt = () => {
    let v = extDraft.trim().toLowerCase()
    if (!v) return
    if (!v.startsWith('.')) v = '.' + v
    if (exts.includes(v)) return
    setExts([...exts, v])
    setExtDraft('')
  }
  const applyPreset = (i: number) => {
    const p = PRESETS[i]
    const mimeMerged = Array.from(new Set([...mimes, ...p.mimes]))
    const extMerged = Array.from(new Set([...exts, ...p.exts]))
    setMimes(mimeMerged)
    setExts(extMerged)
  }
  const clearAll = () => {
    setMimes([])
    setExts([])
    setMaxSizeMb('')
    setMaxSizeInvalid(false)
  }
  const saveIfValid = () => {
    const invalid = maxSizeBytes !== null && !(maxSizeBytes > 0)
    setMaxSizeInvalid(invalid)
    if (!invalid) save.mutate()
  }

  const allowlistEmpty = mimes.length === 0 && exts.length === 0

  return (
    <div className="space-y-6">
      <PageHeader
        variant="section"
        title={t('adm.up.title')}
        description={t('adm.up.description')}
        actions={
          <>
            <Button
              variant="outline"
              onClick={clearAll}
              disabled={isLoading || save.isPending}
              className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              {t('adm.up.clear_all')}
            </Button>
            <Button
              onClick={saveIfValid}
              disabled={isLoading || save.isPending}
              loading={save.isPending}
              className="gap-2"
            >
              {t('adm.up.save')}
            </Button>
          </>
        }
      />

      {allowlistEmpty && !isLoading && (
        <Card className="flex items-start gap-3 border-dashed bg-muted/30 p-4 text-sm">
          <div>
            <p className="font-medium">{t('adm.up.none_title')}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('adm.up.none_body')}
            </p>
          </div>
        </Card>
      )}

      <Card className="p-4">
        <h2 className="text-sm font-semibold">{t('adm.up.max_size')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t('adm.up.max_size_hint')}</p>
        <div className="mt-3 flex items-start gap-2">
          <Input
            aria-label={t('adm.up.max_size')}
            type="number"
            min={0}
            step="any"
            dir="ltr"
            value={maxSizeMb}
            onChange={(e) => { setMaxSizeMb(e.target.value); setMaxSizeInvalid(false) }}
            error={maxSizeInvalid ? t('adm.up.max_size_invalid') : undefined}
            className="w-32"
          />
          <span className="pt-2 text-sm text-muted-foreground">{t('adm.up.max_size_unit')}</span>
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold">{t('adm.up.presets')}</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          {t('adm.up.presets_hint')}
        </p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p, i) => (
            <Button key={p.labelKey} variant="outline" size="sm" onClick={() => applyPreset(i)}>
              {t(`adm.up.${p.labelKey}`)}
            </Button>
          ))}
        </div>
      </Card>

      <ListSection
        title={t('adm.up.mimes')}
        hint={t('adm.up.mimes_hint')}
        items={mimes}
        onRemove={(i) => setMimes(mimes.filter((_, idx) => idx !== i))}
        draft={mimeDraft}
        onDraftChange={setMimeDraft}
        onAdd={addMime}
        placeholder="application/pdf"
      />
      <ListSection
        title={t('adm.up.exts')}
        hint={t('adm.up.exts_hint')}
        items={exts}
        onRemove={(i) => setExts(exts.filter((_, idx) => idx !== i))}
        draft={extDraft}
        onDraftChange={setExtDraft}
        onAdd={addExt}
        placeholder=".pdf"
      />
    </div>
  )
}

function ListSection({
  title, hint, items, onRemove, draft, onDraftChange, onAdd, placeholder,
}: {
  title: string
  hint: string
  items: string[]
  onRemove: (i: number) => void
  draft: string
  onDraftChange: (v: string) => void
  onAdd: () => void
  placeholder: string
}) {
  const { t } = useTranslation('common')
  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {items.length === 0 ? (
          <span className="text-xs italic text-muted-foreground">{t('adm.up.no_entries')}</span>
        ) : (
          items.map((v, i) => (
            <span
              key={v}
              className="inline-flex items-center gap-1 rounded-full bg-muted py-1 ps-2.5 pe-1 text-xs shadow-xs"
            >
              <code dir="ltr" className="font-mono">{v}</code>
              <button
                type="button"
                onClick={() => onRemove(i)}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                aria-label={t('adm.up.remove', { value: v })}
                title={t('adm.up.remove', { value: v })}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))
        )}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => { e.preventDefault(); onAdd() }}
      >
        <Input
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          dir="ltr"
          placeholder={placeholder}
          className="flex-1"
        />
        <Button type="submit" variant="outline" size="sm" className="gap-1.5">
          <Plus className="h-3.5 w-3.5" /> {t('adm.up.add')}
        </Button>
      </form>
    </Card>
  )
}

// Merged surface — this standalone URL redirects into the canonical
// tabbed page (/admin/tenant-settings?tab=upload). The page component stays
// exported so the shell can embed it: one rendering, one URL.
export const Route = createFileRoute('/_authenticated/admin/tenant/upload-policy')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/tenant-settings', search: { tab: 'upload' }, replace: true })
  },
})
