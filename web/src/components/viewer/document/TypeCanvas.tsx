// What the preview mode draws for every file that is not a PDF (spec §7.2): a picture or a video
// under its annotation layer, an audio card, the live editor of a note or text file, a card for
// the Office and other files that cannot be shown, and the invitation to upload on a document with
// no file yet. `PageCanvas` owns the PDF; this draws nothing for one.
//
// The region is the same scroll surface as the page canvas (`bg-canvas`, `px-6 py-8`), so the
// viewer's section does not care which of the two sits in it.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { Download, FileText, Upload } from 'lucide-react'

import { CollaborativeEditor } from '@/components/documents/CollaborativeEditor'
import { EmptyState } from '@/components/ui/EmptyState'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { CoauthorEditor } from '@/components/viewer/CoauthorEditor'
import { ImageAnnotationLayer } from '@/components/viewer/ImageAnnotationLayer'
import { VideoAnnotationLayer } from '@/components/viewer/VideoAnnotationLayer'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { saveVersionFile } from '@/lib/download'
import { BASE_WIDTH } from './pageCanvasHooks'
import { useSignedUrl } from './pdfHooks'
import { useViewer } from './ViewerContext'

// The same-origin address the image layer fetches a picture's bytes from (through the axios client,
// which follows the `{ url }` the alias answers with). Never an `href`: a link to it saves that
// JSON, not the file (DEF-12), so every Download here goes through `saveVersionFile`.
const downloadAlias = (documentId: string, versionId: string) =>
  `/api/v1/documents/${documentId}/versions/${versionId}/download`

function DownloadButton({ onDownload }: { onDownload: () => void }) {
  const { t } = useTranslation('documents')
  return (
    <Button type="button" variant="outline" onClick={onDownload} data-testid="preview-download">
      <Download aria-hidden /> {t('viewer.preview.download')}
    </Button>
  )
}

const CARD = 'mx-auto flex w-full max-w-[560px] flex-col items-center rounded-[14px] border border-border bg-card px-6 text-center'

/**
 * The card for a file the viewer cannot draw: its type tile, its name, why there is no preview,
 * and the way to get the file. `edit` is the slot for the co-authoring button (Office files).
 * It reads nothing from the viewer, so the translation viewer's original pane draws the same card:
 * the caller says how a download is done (`onDownload`, bound to `saveVersionFile`).
 */
export function FileFallbackCard({
  title,
  mime,
  onDownload,
  edit,
}: {
  title: string
  mime: string
  onDownload: () => void
  edit?: ReactNode
}) {
  const { t } = useTranslation('documents')
  return (
    <div data-testid="preview-fallback" className={cn(CARD, 'gap-3 py-12')}>
      <FileTypeTile mime={mime} size={52} />
      <p dir="auto" className="max-w-full break-words text-base font-semibold text-foreground">
        {title}
      </p>
      <p className="text-sm text-muted-foreground">{t('viewer.canvas.unsupported')}</p>
      <div className="mt-1 flex flex-wrap items-start justify-center gap-2">
        {/* Its own column: the editor's "not reachable" notice stacks under its button. */}
        {edit && <div className="flex flex-col items-center">{edit}</div>}
        <DownloadButton onDownload={onDownload} />
      </div>
    </div>
  )
}

// The player needs the signed URL: a bare `<audio>` cannot send the session cookie to the alias.
function AudioCard({ title, mime, documentId, versionId }: { title: string; mime: string; documentId: string; versionId: string }) {
  const { t } = useTranslation('documents')
  const signed = useSignedUrl(documentId, versionId)
  const url = signed.data?.url
  // The URL the player could not play. A refreshed signed URL is another URL and is tried afresh.
  const [failedUrl, setFailedUrl] = useState<string>()

  let player: ReactNode
  if (url && failedUrl === url) {
    // The URL was minted but the browser cannot play the file (a codec it lacks, an expired URL):
    // the file itself is still the way out.
    player = (
      <>
        <p role="alert" className="text-sm text-muted-foreground">
          {t('viewer.canvas.audio_unavailable')}
        </p>
        <DownloadButton onDownload={() => void saveVersionFile(documentId, versionId, title)} />
      </>
    )
  } else if (url) {
    player = <audio controls src={url} aria-label={isolate(title)} className="w-full" onError={() => setFailedUrl(url)} />
  } else if (signed.isError) {
    player = (
      <p role="alert" className="text-sm text-muted-foreground">
        {t('viewer.canvas.audio_unavailable')}
      </p>
    )
  } else {
    player = (
      <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="h-4 w-4" />
        {t('viewer.preview.preparing')}
      </div>
    )
  }

  return (
    <div data-testid="preview-audio" className={cn(CARD, 'gap-4 py-10')}>
      <FileTypeTile mime={mime} size={40} />
      <p dir="auto" className="max-w-full break-words text-base font-medium text-foreground">
        {title}
      </p>
      {player}
    </div>
  )
}

// The video streams from the signed URL, as the audio does: a `<video>` loads it as it plays,
// where the alias would be fetched whole into memory before the first frame.
function VideoFrame({ documentId, versionId }: { documentId: string; versionId: string }) {
  const { t } = useTranslation('documents')
  const signed = useSignedUrl(documentId, versionId)
  const url = signed.data?.url
  let body: ReactNode
  if (url) {
    // The annotation tools are offered to everyone: see the note in TypeCanvas.
    body = <VideoAnnotationLayer documentId={documentId} versionId={versionId} videoUrl={url} canCreate />
  } else if (signed.isError) {
    body = (
      <p role="alert" className="py-12 text-center text-sm text-muted-foreground">
        {t('viewer.canvas.video_unavailable')}
      </p>
    )
  } else {
    body = (
      <div role="status" className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
        <Spinner className="h-4 w-4" />
        {t('viewer.preview.preparing')}
      </div>
    )
  }
  return <div className="mx-auto w-full max-w-[960px]">{body}</div>
}

function EmptyCanvas({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation('documents')
  return (
    <EmptyState
      size="lg"
      headingLevel={2}
      className="mx-auto max-w-[560px]"
      icon={<FileText aria-hidden />}
      title={t('viewer.canvas.empty.title')}
      description={t('viewer.canvas.empty.text')}
      action={
        <Button asChild>
          <Link to="/workspaces/$workspaceId" params={{ workspaceId }} data-testid="no-content-upload-cta">
            <Upload aria-hidden /> {t('viewer.canvas.empty.cta')}
          </Link>
        </Button>
      }
    />
  )
}

export function TypeCanvas() {
  const { t } = useTranslation('documents')
  const { caps, doc, documentId, workspaceId, versionId, canEdit, state } = useViewer()
  if (caps.canvas === 'pdf') return null

  let body: ReactNode
  if (caps.canvas === 'editor') {
    // The editor is the content of a note, a wiki page or a text file, and exists before the first
    // version does. It is read-only by itself for someone without edit rights.
    body = (
      <div data-testid="editor-card" className="mx-auto w-full max-w-[760px] rounded-[14px] border border-border bg-card p-6">
        <CollaborativeEditor documentId={documentId} docType={doc.doc_type} />
      </div>
    )
  } else if (caps.canvas === 'empty' || !versionId) {
    body = <EmptyCanvas workspaceId={workspaceId} />
  } else {
    // The annotation tools are always offered, as before the switch: the server allows a new
    // annotation with `edit` OR the separate `annotation.create` grant, which `can_edit` does not show
    // (annotations.go). It refuses the rest itself.
    switch (caps.canvas) {
      case 'image':
        body = (
          <div
            data-testid="image-frame"
            dir="ltr"
            style={{ width: Math.round((BASE_WIDTH * state.zoom) / 100) }}
            // At 100 % or less the picture may not overflow a narrow canvas; beyond it the region scrolls.
            className={cn('mx-auto', state.zoom <= 100 && 'max-w-full')}
          >
            {/* `fill`: the picture takes the frame's width, so the zoom scales it like a page. */}
            <ImageAnnotationLayer documentId={documentId} versionId={versionId} imageUrl={downloadAlias(documentId, versionId)} canCreate fill />
          </div>
        )
        break
      case 'video':
        body = <VideoFrame documentId={documentId} versionId={versionId} />
        break
      case 'audio':
        body = <AudioCard title={doc.title} mime={doc.mime_type} documentId={documentId} versionId={versionId} />
        break
      default:
        // Office and other files. BB-406 must land the Office page images here and flip
        // `viewer.officePreview` in the same change: the key also turns on the pager, zoom and
        // thumbnails (typeCapsOf), which would drive nothing until this branch draws pages.
        body = (
          <FileFallbackCard
            title={doc.title}
            mime={doc.mime_type}
            onDownload={() => void saveVersionFile(documentId, versionId, doc.title)}
            edit={
              caps.canvas === 'office' ? (
                <CoauthorEditor
                  documentId={documentId}
                  versionId={versionId}
                  mimeType={doc.mime_type}
                  fileName={doc.title}
                  canEdit={canEdit}
                />
              ) : undefined
            }
          />
        )
    }
  }

  return (
    <div
      role="region"
      aria-label={t('viewer.canvas.region')}
      tabIndex={0}
      // A picture is content, not interface: it never mirrors, and a zoomed one scrolls from its
      // left edge in Arabic too.
      dir={caps.canvas === 'image' ? 'ltr' : undefined}
      className="h-full min-h-0 w-full overflow-auto bg-canvas px-6 py-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {body}
    </div>
  )
}
