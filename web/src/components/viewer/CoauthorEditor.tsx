// ADR 0065 — Edit-in-browser button + iframe modal.
//
// Behavior:
//   1. On click we POST /coauth/start to mint an access_token.
//   2. We probe the editor's health URL (no-cors fetch). If
//      unreachable in 2s we fall back to "Open in desktop app"
//      (a download link with the document's native mime type).
//   3. Otherwise we render a fullscreen iframe with the URL the
//      backend returned. The iframe's `sandbox` attr is intentionally
//      permissive — OnlyOffice + Collabora need same-origin scripts
//      and downloads.
//   4. Closing the modal is a hint, not a save. The editor's own
//      autosave + the backend's PutFile lock handshake decide when
//      changes commit.
//
// "Other editors" presence is rendered by the editor itself (both
// OnlyOffice and Collabora draw their own avatars in the header),
// so the host UI doesn't need a separate presence indicator. We
// surface a count badge derived from the WOPI lock state for the
// tasks-list "N people editing" hint that lives outside the modal.

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, ExternalLink, X, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'

import { startCoauthSession, probeEditorReachable, type CoauthSession } from '@/api/coauth'
import { readErrorMessage } from '@/api/client'
import { Button } from '@/components/ui/shadcn/button'
import { Spinner } from '@/components/ui/Spinner'
import { OFFICE_MIMES } from '@/components/viewer/document/typeCaps'
import { isolate } from '@/lib/bidi'
import { saveVersionFile } from '@/lib/download'

interface CoauthorEditorProps {
  documentId: string
  versionId: string
  mimeType: string
  fileName: string
  // Whether the user has edit permission. The button still shows in
  // view-only mode (renders "Open in editor (read-only)").
  canEdit: boolean
}

// The Office types it opens are OFFICE_MIMES (viewer/document/typeCaps.ts), the one list the
// viewer's type matrix shares.
export function CoauthorEditor({
  documentId, versionId, mimeType, fileName, canEdit,
}: CoauthorEditorProps) {
  const { t } = useTranslation('documents')
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState<CoauthSession | null>(null)
  const [loading, setLoading] = useState(false)
  const [unreachable, setUnreachable] = useState(false)

  if (!OFFICE_MIMES.has(mimeType)) {
    return null // not an editable Office format; don't show the button
  }

  const start = async () => {
    setLoading(true)
    setUnreachable(false)
    try {
      const mode = canEdit ? 'edit' : 'view'
      // Quiet: a failure is reported in the catch below, once.
      const s = await startCoauthSession(documentId, versionId, mode, { suppressErrorToast: true })
      if (s.provider === 'disabled') {
        toast(t('viewer.coauthor.disabled'), { icon: 'ℹ️' })
        return
      }
      // Probe before opening so we can fall back cleanly.
      const ok = await probeEditorReachable(s.editor_health_url)
      if (!ok) {
        setUnreachable(true)
        return
      }
      setSession(s)
      setOpen(true)
    } catch (e: unknown) {
      toast.error(readErrorMessage(e) ?? t('viewer.coauthor.start_failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Button onClick={start} disabled={loading} data-testid="edit-in-browser">
        {loading ? <Spinner /> : <Pencil className="h-4 w-4" />}
        {canEdit ? t('viewer.coauthor.edit') : t('viewer.coauthor.open')}
      </Button>

      {/* Fallback: editor unreachable. Show desktop-app option. */}
      {unreachable && (
        <div className="mt-2 flex items-start gap-2 rounded border border-warning/40 bg-warning/10 p-3 text-sm text-warning-strong" data-testid="coauth-fallback">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="flex-1">
            <p>{t('viewer.coauthor.unreachable')}</p>
            {/* A button, not a link to /versions/{vid}/download: that route answers { url } JSON,
                not the file (DEF-12), so the file is fetched through saveVersionFile. */}
            <button
              type="button"
              onClick={() => void saveVersionFile(documentId, versionId, fileName)}
              className="mt-2 inline-flex items-center gap-1 text-xs underline"
            >
              <ExternalLink aria-hidden className="h-3 w-3" /> {t('viewer.coauthor.desktop')}
            </button>
          </div>
          <button type="button" onClick={() => setUnreachable(false)} aria-label={t('viewer.coauthor.dismiss')} className="text-xs">
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Iframe modal */}
      {open && session && (
        <CoauthorIframeModal session={session} fileName={fileName} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

function CoauthorIframeModal({ session, fileName, onClose }: { session: CoauthSession; fileName: string; onClose: () => void }) {
  const { t } = useTranslation('documents')
  const ref = useRef<HTMLIFrameElement>(null)
  // Some editors (Collabora) post a window.message when the user
  // hits Close; bridge that into our onClose so the X works the
  // same regardless of editor.
  //
  // L-12: only trust messages from the editor iframe itself — the
  // origin of the URL the backend handed us AND the iframe's own
  // window. Any other window (another tab, an embedded ad) used to be
  // able to close the editor.
  useEffect(() => {
    let editorOrigin = ''
    try {
      editorOrigin = new URL(session.iframe_url, window.location.href).origin
    } catch {
      editorOrigin = ''
    }
    const handler = (e: MessageEvent) => {
      if (!editorOrigin || e.origin !== editorOrigin) return
      if (!ref.current || e.source !== ref.current.contentWindow) return
      if (typeof e.data === 'string' && e.data.startsWith('{')) {
        try {
          const m = JSON.parse(e.data)
          if (m?.MessageId === 'Close_Session' || m?.MessageId === 'CLOSE') {
            onClose()
          }
        } catch { /* not JSON */ }
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [onClose, session.iframe_url])

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/80" data-testid="coauth-modal">
      <header className="flex items-center justify-between gap-3 bg-[var(--color-bg-secondary)] px-4 py-2 text-sm">
        <div className="truncate">
          <strong dir="auto">{fileName}</strong>
          <span className="ms-2 text-xs text-[var(--color-text-secondary)]">
            {session.mode === 'view'
              ? t('viewer.coauthor.via_read_only', { provider: session.provider })
              : t('viewer.coauthor.via', { provider: session.provider })}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label={t('viewer.coauthor.close')} className="rounded p-1 hover:bg-muted">
          <X aria-hidden className="h-5 w-5" />
        </button>
      </header>
      <iframe
        ref={ref}
        title={t('viewer.coauthor.frame_title', { name: isolate(fileName) })}
        src={session.iframe_url}
        sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"
        className="h-full w-full flex-1 border-0 bg-card"
        data-testid="coauth-iframe"
      />
    </div>
  )
}
