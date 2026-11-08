// The text of a stored text file (`text/*`, a note, a wiki page), drawn inline: markdown through
// react-markdown with raw HTML off (so no XSS from document content), everything else as wrapped
// monospaced text. Text mode shows it for those types, and the preview pane outside the viewer
// (Task 11) shows it as the preview. It reads the file itself and needs no viewer context.
import { useQueryClient } from '@tanstack/react-query'
import { Download, ExternalLink, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'

import { Spinner } from '@/components/ui/Spinner'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'
import { saveVersionFile } from '@/lib/download'
import { formatFileSize } from '@/lib/formatters'
import { openVersionInNewTab } from '@/lib/openVersion'
import type { FindMatch } from './findText'
import { MarkedText } from './MarkedText'
import { useSignedUrl } from './pdfHooks'
import { TEXT_PREVIEW_CAP, useStoredText } from './storedText'

interface StoredTextViewProps {
  documentId: string
  versionId: string
  mime: string
  title: string
  /** The find matches in the text (a stored file is page 1): the text is shown with them marked. */
  findMatches?: FindMatch[]
  /** The match the find bar is on (`FindResult.current`, as it is): scrolled into view and drawn apart. */
  findCurrent?: FindMatch | null
}

export function StoredTextView({ documentId, versionId, mime, title, findMatches, findCurrent }: StoredTextViewProps) {
  const { t } = useTranslation('documents')
  const q = useStoredText(documentId, versionId)

  if (q.isLoading) {
    return (
      <Card className="flex h-[40vh] items-center justify-center gap-2" data-testid="preview-text-loading" aria-busy>
        <Spinner className="h-5 w-5" />
        <span className="text-xs text-muted-foreground">{t('viewer.stored.loading')}</span>
      </Card>
    )
  }
  if (q.isError || q.data == null) {
    return (
      <Card
        className="flex flex-col items-center justify-center gap-3 p-12 text-center text-sm"
        data-testid="preview-unavailable"
      >
        <FileText aria-hidden className="h-10 w-10 text-muted-foreground" />
        <p dir="auto" className="text-base font-medium text-foreground">{title}</p>
        <p className="text-muted-foreground">{t('viewer.stored.unavailable')}</p>
        <UnavailableActions documentId={documentId} versionId={versionId} title={title} />
      </Card>
    )
  }

  const isMarkdown =
    mime === 'text/markdown' || mime === 'text/x-markdown' || title.toLowerCase().endsWith('.md')
  // Matches index the source text. Rendered markdown has other text (no `#`, no `**`), so while find
  // has matches a markdown file is shown as its source, marked; the rendered file returns with none.
  const found = findMatches?.filter((m) => m.page === 1) ?? []
  const current = findCurrent?.page === 1 ? findCurrent : null
  const plainClass = 'whitespace-pre-wrap break-words font-mono text-sm text-foreground'

  return (
    // Scrolls, so it is a focusable region a keyboard can reach and scroll.
    <Card
      role="region"
      aria-label={isolate(title)}
      tabIndex={0}
      className="max-h-[80vh] overflow-auto p-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="preview-text"
    >
      {found.length > 0 ? (
        <MarkedText dir="auto" className={plainClass} text={q.data.text} matches={found} current={current} />
      ) : isMarkdown ? (
        <div dir="auto" className="prose prose-sm max-w-none dark:prose-invert">
          <ReactMarkdown>{q.data.text}</ReactMarkdown>
        </div>
      ) : (
        <pre dir="auto" className={plainClass}>{q.data.text}</pre>
      )}
      {q.data.truncated && (
        <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
          {t('viewer.stored.truncated', { size: formatFileSize(TEXT_PREVIEW_CAP) })}
          <FullFileButton documentId={documentId} versionId={versionId} title={title} />
        </p>
      )}
    </Card>
  )
}

type FileRef = { documentId: string; versionId: string; title: string }

// The two ways out of a view that could not show the file, the viewer's own (final review A-I5):
// the tab opens inside the click on a signed URL that has not expired, and the file is saved
// through saveVersionFile, named by its title. They are offered once the signed URL is here (it is
// asked for only then, so a file that shows fine costs no request for it): the tab opens on it at
// once, and without it neither way would work.
function UnavailableActions({ documentId, versionId, title }: FileRef) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const url = useSignedUrl(documentId, versionId).data?.url
  if (!url) return null
  return (
    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
      <Button type="button" variant="outline" onClick={() => openVersionInNewTab(qc, documentId, versionId)}>
        <ExternalLink aria-hidden /> {t('viewer.preview.open_new_tab')}
      </Button>
      <Button type="button" onClick={() => void saveVersionFile(documentId, versionId, title)}>
        <Download aria-hidden /> {t('viewer.preview.download')}
      </Button>
    </div>
  )
}

// The whole of a file that was cut short, saved through saveVersionFile.
function FullFileButton({ documentId, versionId, title }: FileRef) {
  const { t } = useTranslation('documents')
  return (
    <>
      {' '}
      <button
        type="button"
        onClick={() => void saveVersionFile(documentId, versionId, title)}
        className="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t('viewer.stored.download_full')}
      </button>
    </>
  )
}
