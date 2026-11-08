import { useEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { VisuallyHidden } from '@radix-ui/react-visually-hidden'

import { getDocument } from '@/api/documents'
import { Dialog as DialogRoot, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/shadcn/dialog'
import { DocumentViewer } from '@/components/viewer/document/DocumentViewer'
import type { ViewerEmbedding } from '@/components/viewer/document/ViewerContext'
import { retryDocument } from '@/components/viewer/document/viewerErrors'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Document id to display. When null/undefined, the dialog renders no body. */
  documentId: string | null
  /** The workspace the explorer shows: the viewer's links (Open as full page, the workspace name) use it. */
  workspaceId: string
}

/**
 * Where the focus goes as Quick look opens: the viewer's title, which is inside the viewer root, so
 * the viewer's keys (PageUp and PageDown, + and −) answer at once; the dialog frame is outside it and
 * they would not (C-N-1). The title is no control, so a stray Enter or Space does nothing (C-M-4).
 * While the document loads there is no title: the frame holds the focus.
 */
function focusTitle(frame: HTMLElement | null) {
  const title = frame?.querySelector<HTMLElement>('[data-viewer-title]')
  ;(title ?? frame)?.focus()
}

/**
 * Quick look: the document viewer embedded in a dialog over the workspace explorer (spec §5). The
 * viewer draws its own header (title, Open as full page, Close) and keeps its state in memory, so
 * the explorer's address bar is untouched. Its breakpoints follow the dialog's width, not the
 * window's. The full page (`/workspaces/…/documents/<id>`) is the same viewer, not embedded.
 */
export function DocumentViewerModal({ open, onOpenChange, documentId, workspaceId }: Props) {
  const { t } = useTranslation('documents')
  // The viewer's own query (same key and options): the dialog's hidden title names the document.
  const { data: doc } = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => getDocument(documentId!, { suppressErrorToast: true }),
    enabled: open && !!documentId,
    retry: retryDocument,
  })
  // The viewer fills this while it shows a document: with redaction regions pending, Escape and a
  // click outside ask before closing, as the viewer's own Close does (C-I-2).
  const leaveGuard = useRef<Parameters<NonNullable<ViewerEmbedding['setLeaveGuard']>>[0]>(null)
  const embedded = useMemo<ViewerEmbedding>(
    () => ({
      onClose: () => onOpenChange(false),
      setLeaveGuard: (guard) => {
        leaveGuard.current = guard
      },
    }),
    [onOpenChange],
  )
  const askFirst = (event: Event) => {
    if (leaveGuard.current?.(() => onOpenChange(false))) event.preventDefault()
  }
  const contentRef = useRef<HTMLDivElement>(null)
  // The document arrived while the frame still holds the focus (it opened on the skeleton): the title
  // takes it now. A reader who has moved on is left alone.
  useEffect(() => {
    if (open && doc && document.activeElement === contentRef.current) focusTitle(contentRef.current)
  }, [open, doc])

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        hideCloseButton
        onEscapeKeyDown={askFirst}
        onInteractOutside={askFirst}
        // Not the first focusable control (C-M-4): with the document cached that was a badge or Share
        // (Enter opened the Share dialog); while it loads, the skeleton's Close, which then went away.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusTitle(contentRef.current)
        }}
        // 94vw × 92vh. Wide, the viewer fills it and scrolls inside; at 900px and below it stacks and
        // the dialog scrolls.
        className="flex h-[92vh] max-w-[94vw] flex-col gap-0 overflow-y-auto overflow-x-hidden rounded-xl p-0 sm:max-w-[94vw]"
        data-testid="document-viewer-modal"
      >
        {/* Radix needs a title and a description; the viewer's header is what the eye reads. The
            title is not a heading: the header's h1 is, and the outline should name the document once. */}
        <VisuallyHidden>
          <DialogTitle asChild>
            <span>{doc?.title || t('viewer.section')}</span>
          </DialogTitle>
          <DialogDescription>{t('viewer.modal.description')}</DialogDescription>
        </VisuallyHidden>
        {documentId && <DocumentViewer documentId={documentId} workspaceId={workspaceId} embedded={embedded} />}
      </DialogContent>
    </DialogRoot>
  )
}
