import { useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AlertCircle, CheckCircle2, Download, Loader2, RotateCw } from 'lucide-react'

import {
  getDocumentLanguage,
  getTranslationText,
  listTranslations,
  requestTranslation,
  type Translation,
} from '@/api/translation'
import { readErrorMessage } from '@/api/client'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/shadcn/select'
import { AIDataNotice } from '@/components/ai/AIDataNotice'
import { useAIDisclosure } from '@/hooks/useAIDisclosure'
import { useAppMutation } from '@/hooks/useAppMutation'
import { downloadTranslationText, translationFilename } from '@/lib/download'
import { formatPercent, formatRelativeTime } from '@/lib/formatters'
import { languageName } from './languageName'
import { TranslationViewer } from './TranslationViewer'

interface Props {
  documentId: string
  versionId: string
  /** Passed through to the viewer so its left pane can render the original. */
  mimeType?: string
  title?: string
  /** Languages this tenant has enabled. Falls back to a default
   * set when the prop is omitted (matches server's DEFAULT_AVAILABLE). */
  availableLanguages?: string[]
}

const FALLBACK_LANGS = ['en', 'ar', 'fr', 'es', 'de', 'zh', 'ja', 'ko', 'hi', 'pt']

// The panel reports its failures itself, once (PF-14): the client's own toast is switched off.
const QUIET = { suppressErrorToast: true }

// Every status word is spelled out, so a reader can grep for it.
const STATUS_LABEL: Record<Translation['status'], string> = {
  completed: 'viewer.translation.status.completed',
  failed: 'viewer.translation.status.failed',
  processing: 'viewer.translation.status.processing',
  pending: 'viewer.translation.status.pending',
}

/**
 * The language and translations of a version. Renders as bare content under a heading of the
 * caller's (the inspector's Analysis tab, or the old detail route's rail section): a property list
 * (the detected language, the translations as "{language} · {status}" rows) and the "Translate to"
 * picker.
 */
export function TranslationPanel({ documentId, versionId, mimeType, title, availableLanguages }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const langs = availableLanguages ?? FALLBACK_LANGS
  const selectId = useId()
  const [picked, setPicked] = useState<string | null>(null)
  const [target, setTarget] = useState<string | undefined>(undefined)
  // The organisation can turn translation off (Admin -> AI & Models); the server refuses requests
  // then, so the picker says so instead of offering a Translate that fails.
  const translationOff = useAIDisclosure().data?.translation.enabled === false

  const { data: lang } = useQuery({
    queryKey: ['document-language', documentId],
    queryFn: () => getDocumentLanguage(documentId),
  })

  const { data: translations } = useQuery({
    queryKey: ['translations', documentId],
    queryFn: () => listTranslations(documentId),
    refetchInterval: (q) => {
      const list = (q.state.data as Translation[] | undefined) ?? []
      return list.some((t) => t.status === 'pending' || t.status === 'processing') ? 5_000 : false
    },
  })

  const ask = useAppMutation({
    mutationFn: (targetLanguage: string) =>
      requestTranslation({ document_id: documentId, version_id: versionId, target_language: targetLanguage }, QUIET),
    onSuccess: (resp) => {
      qc.invalidateQueries({ queryKey: ['translations', documentId] })
      setTarget(undefined)
      const language = languageName(resp.target_language)
      toast.success(resp.deduplicated ? t('viewer.translation.exists', { language }) : t('viewer.translation.queued', { language }))
    },
    // The server's reason when it gave one (the hook toasts it, or this fallback, once).
    defaultErrorMessage: t('viewer.translation.request_failed'),
  })

  const existing = (translations ?? []).reduce<Record<string, Translation>>((acc, tr) => {
    if (tr.version_id === versionId) acc[tr.target_language] = tr
    return acc
  }, {})

  const remaining = langs.filter((l) => !(l in existing) && l !== lang?.detected_language)
  const rows = Object.values(existing)

  const items: PropertyItem[] = [
    {
      id: 'language',
      label: t('viewer.translation.language'),
      value: lang?.detected_language ? (
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{languageName(lang.detected_language)}</span>
          {lang.confidence != null && (
            <span className="text-xs text-muted-foreground">
              {/* QA SD-18: name a coin-flip for what it is. */}
              {lang.confidence < 0.75
                ? t('viewer.translation.uncertain', { percent: formatPercent(lang.confidence) })
                : t('viewer.translation.confident', { percent: formatPercent(lang.confidence) })}
            </span>
          )}
        </span>
      ) : (
        <Badge variant="secondary" className="font-normal text-muted-foreground">
          {t('viewer.translation.pending')}
        </Badge>
      ),
    },
    {
      id: 'translations',
      label: t('viewer.translation.translations'),
      value:
        rows.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((tr) => (
              <TranslationRow
                key={tr.id}
                tr={tr}
                docTitle={title}
                onOpen={() => setPicked(tr.id)}
                onRetry={() => ask.mutate(tr.target_language)}
                retrying={ask.isPending}
              />
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">{t('viewer.translation.none')}</span>
        ),
    },
  ]

  return (
    <div className="flex flex-col gap-3" data-testid="translation-panel">
      <PropertyList labelWidth={96} items={items} data-testid="translation-list" />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={selectId} className="text-xs text-muted-foreground">
          {t('viewer.translation.translate_to')}
        </Label>
        <div className="flex items-center gap-2">
          <Select value={target ?? ''} onValueChange={setTarget} disabled={translationOff || ask.isPending || remaining.length === 0}>
            <SelectTrigger id={selectId} className="min-w-0 flex-1">
              <SelectValue placeholder={remaining.length === 0 ? t('viewer.translation.all_done') : t('viewer.translation.choose')} />
            </SelectTrigger>
            <SelectContent>
              {remaining.map((l) => (
                <SelectItem key={l} value={l}>
                  {languageName(l)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button onClick={() => target && ask.mutate(target)} disabled={translationOff || !target} loading={ask.isPending}>
            {t('viewer.translation.translate')}
          </Button>
        </div>
        {translationOff ? (
          <p className="text-caption text-muted-foreground">{t('viewer.translation.turned_off')}</p>
        ) : (
          <AIDataNotice feature="translate" />
        )}
      </div>

      {picked && (
        <TranslationViewer
          translationId={picked}
          documentId={documentId}
          versionId={versionId}
          mimeType={mimeType}
          title={title}
          onClose={() => setPicked(null)}
        />
      )}
    </div>
  )
}

function TranslationRow({
  tr,
  docTitle,
  onOpen,
  onRetry,
  retrying,
}: {
  tr: Translation
  docTitle?: string
  onOpen: () => void
  onRetry: () => void
  retrying: boolean
}) {
  const { t } = useTranslation('documents')
  const [downloading, setDownloading] = useState(false)
  const language = languageName(tr.target_language)

  // The list endpoint carries metadata only, so the text is fetched on demand
  // rather than eagerly for every row.
  const download = async () => {
    setDownloading(true)
    try {
      const full = await getTranslationText(tr.id, QUIET)
      downloadTranslationText(full.translated_text, translationFilename(docTitle, tr.target_language))
    } catch (e) {
      toast.error(readErrorMessage(e) ?? t('viewer.translation.download_failed'))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <li className="flex flex-col gap-0.5 py-1.5 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <StatusIcon status={tr.status} />
          <span className="truncate">
            <span className="font-medium">{language}</span>
            <span aria-hidden> · </span>
            <span className="text-muted-foreground">{t(STATUS_LABEL[tr.status])}</span>
          </span>
        </span>
        {tr.status === 'completed' && (
          <>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={download}
              disabled={downloading}
              aria-label={t('viewer.translation.download', { language })}
            >
              {downloading ? <Loader2 className="animate-spin" /> : <Download />}
            </Button>
            <Button size="sm" variant="outline" onClick={onOpen}>
              {t('viewer.translation.open')}
            </Button>
          </>
        )}
        {tr.status === 'failed' && (
          <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
            <RotateCw aria-hidden /> {t('common:actions.retry')}
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {tr.status === 'completed' && <span>{t('viewer.translation.words', { count: Number(tr.word_count) })}</span>}
        {tr.status === 'failed' && tr.error_message && (
          <span className="min-w-0 truncate" title={tr.error_message}>
            {tr.error_message}
          </span>
        )}
        <span className="whitespace-nowrap">{formatRelativeTime(tr.completed_at ?? tr.created_at)}</span>
      </div>
    </li>
  )
}

// The colour is decoration: the status word beside it carries the meaning.
function StatusIcon({ status }: { status: Translation['status'] }) {
  if (status === 'completed') return <CheckCircle2 aria-hidden className="h-3.5 w-3.5 shrink-0 text-success" />
  if (status === 'failed') return <AlertCircle aria-hidden className="h-3.5 w-3.5 shrink-0 text-destructive" />
  return <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
}
