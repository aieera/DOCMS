// The viewer's header (spec §6): Back, the file-type tile, the title block (name, lifecycle, the
// workflow and compliance badges, the meta line), then the actions. Everything that depends on
// width reads the viewer's own width (`rootWidth`), so the full page and Quick look follow the
// same breakpoints.
import { useState, type MouseEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useCanGoBack, useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Download, Maximize2, Send, Users, X } from 'lucide-react'

import { getDocumentCompliance } from '@/api/compliance-pii'
import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { ShareDialog } from '@/components/documents/ShareDialog'
import { fileKindLabel } from '@/components/explorer/pane/paneFormat'
import { ComplianceBadge } from '@/components/intelligence/ComplianceBadge'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { useWormUntil } from '@/components/records/useIntegrity'
import { WormBadge } from '@/components/records/WormBadge'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { Button } from '@/components/ui/shadcn/button'
import { WorkflowStatusBadge } from '@/components/workflows/WorkflowStatusBadge'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { saveVersionFile } from '@/lib/download'
import { formatDate, formatFileSize } from '@/lib/formatters'

import { SubmitForApprovalDialog } from './SubmitForApprovalDialog'
import { useViewer } from './ViewerContext'
import { BP } from './ViewerLayout'
import { ViewerMoreMenu } from './ViewerMoreMenu'
import { ViewerPresence } from './ViewerPresence'
import { submitButtonState } from './submitState'
import { linkSearchOf } from './useViewerState'
import { uploaderKind, uploaderLabel, uploaderTooltip } from './uploader'

export function ViewerHeader() {
  const { t } = useTranslation('documents')
  const { doc, documentId, workspaceId, versionId, canEdit, canShare, onHold, presence, rootWidth, embedded, state } = useViewer()
  const [shareOpen, setShareOpen] = useState(false)
  const [submitOpen, setSubmitOpen] = useState(false)

  const compact = rootWidth <= BP.compact
  const iconOnly = rootWidth <= BP.stack
  // The strip and its divider go together, and only when the strip has something to show.
  const showPresence =
    rootWidth > BP.presence && presence.status !== null && presence.status !== 'connecting' && presence.status !== 'disconnected'
  const submit = submitButtonState({ lifecycle: doc.lifecycle_state, hasVersion: !!versionId, canEdit, onHold })
  const folderSearch = doc.folder_id ? { folder: doc.folder_id } : undefined

  return (
    <header className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-2.5" data-testid="viewer-header">
      {!embedded && <BackLink folderSearch={folderSearch} />}
      {!compact && <FileTypeTile mime={doc.mime_type} docType={doc.doc_type} size={40} />}
      <TitleBlock />

      <div className="flex flex-wrap items-center gap-2">
        {showPresence && (
          <>
            <ViewerPresence variant="header" />
            <span aria-hidden="true" className="h-5 w-px bg-border" />
          </>
        )}
        {canShare && (
          <>
            <Button
              variant="outline"
              className={iconOnly ? 'w-9 px-0' : 'px-3.5'}
              // Icon-only, the name is still there for assistive tech; the tooltip is for the eye.
              title={iconOnly ? t('common:explorer.header.share') : undefined}
              onClick={() => setShareOpen(true)}
            >
              <Users aria-hidden="true" />
              <span className={cn(iconOnly && 'sr-only')}>{t('common:explorer.header.share')}</span>
            </Button>
            <ShareDialog open={shareOpen} onOpenChange={setShareOpen} documentId={documentId} documentTitle={doc.title} />
          </>
        )}
        {versionId && (
          <Button
            variant="outline"
            className={iconOnly ? 'w-9 px-0' : 'px-3.5'}
            data-testid="action-download"
            title={iconOnly ? t('common:explorer.menu.download') : undefined}
            // DEF-12: the signed URL, minted on click (the /versions/{vid}/download alias answers with
            // JSON, not the file). saveVersionFile reports a failure itself, in one toast, and never
            // rejects.
            onClick={() => { void saveVersionFile(documentId, versionId, doc.title ?? undefined) }}
          >
            <Download aria-hidden="true" />
            <span className={cn(iconOnly && 'sr-only')}>{t('common:explorer.menu.download')}</span>
          </Button>
        )}
        {submit !== 'hidden' && (
          // One element for both states, so focus stays on it when the submit lands and it turns
          // into "Submitted". Submitted is aria-disabled, not disabled (PF-13): it keeps focus.
          <Button
            className="px-4 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-primary"
            aria-disabled={submit === 'submitted' || undefined}
            onClick={() => { if (submit === 'submit') setSubmitOpen(true) }}
          >
            {submit === 'submit' ? <Send aria-hidden="true" /> : <Check aria-hidden="true" />}
            {submit === 'submit' ? t('viewer.actions.submit') : t('viewer.actions.submitted')}
          </Button>
        )}
        {/* Mounted whatever the state, so it is not torn down mid-close when the submit lands and
            the document comes back In review. */}
        <SubmitForApprovalDialog open={submitOpen} onOpenChange={setSubmitOpen} />
        <ViewerMoreMenu />
        {!embedded && !compact && <ThemeToggle />}
        {embedded ? (
          <>
            <Button variant="ghost" size="icon" asChild>
              {/* The route change unmounts Quick look; closing it here as well queued a history Back
                  that ran after this push and landed on the explorer (C-I-4). `replace` takes the
                  Quick look entry's place, so Back from the full page is the folder without it, and
                  the reader's place comes along (C-M-1). */}
              <Link
                to="/workspaces/$workspaceId/documents/$documentId"
                params={{ workspaceId, documentId }}
                search={linkSearchOf(state)}
                replace
                aria-label={t('viewer.open_full')}
                title={t('viewer.open_full')}
                data-testid="document-viewer-modal-expand"
              >
                <Maximize2 aria-hidden="true" />
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('viewer.close')}
              title={t('viewer.close')}
              data-testid="document-viewer-modal-close"
              onClick={() => embedded.onClose()}
            >
              <X aria-hidden="true" />
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="icon" asChild>
            <Link to="/workspaces/$workspaceId" params={{ workspaceId }} search={folderSearch} aria-label={t('viewer.close')} title={t('viewer.close')}>
              <X aria-hidden="true" />
            </Link>
          </Button>
        )}
      </div>
    </header>
  )
}

// Back to the folder the document is in. When the previous history entry is in the app (the
// folder, a search, a task), Back is the browser's Back, so that page comes back as it was left.
function BackLink({ folderSearch }: { folderSearch: { folder: string } | undefined }) {
  const { t } = useTranslation('documents')
  const { workspaceId, workspaceName } = useViewer()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const label = workspaceName ? t('viewer.back', { workspace: isolate(workspaceName) }) : t('viewer.back_workspace')
  const onClick = (e: MouseEvent) => {
    if (!canGoBack) return
    e.preventDefault()
    router.history.back()
  }
  return (
    <Button variant="ghost" size="icon" asChild>
      <Link to="/workspaces/$workspaceId" params={{ workspaceId }} search={folderSearch} aria-label={label} title={label} onClick={onClick}>
        <ArrowLeft aria-hidden="true" className="rtl:-scale-x-100" />
      </Link>
    </Button>
  )
}

function TitleBlock() {
  const { t } = useTranslation('documents')
  const { t: tc } = useTranslation('common')
  const { doc, documentId, workspaceId, workspaceName, showTab, embedded } = useViewer()
  // The badge's own query (same key), read here to know whether there is a badge to wrap.
  const compliance = useQuery({
    queryKey: ['compliance', documentId],
    queryFn: () => getDocumentCompliance(documentId),
    refetchInterval: 30_000,
  })
  const wormUntil = useWormUntil(documentId)
  const summary = compliance.data?.summary
  const risk = summary?.overall_risk ?? 'none'
  const workflowStatus = doc.workflow_instance?.status
  const size = Number(doc.total_size_bytes)
  const uploaderHint = uploaderTooltip(doc)

  return (
    <div className="min-w-0 flex-[1_1_320px]">
      <div className="flex min-w-0 items-center gap-2">
        {/* The page's h1, and Quick look's too: the dialog hides the page behind it, so its outline
            is its own, and the inspector's sections (h2) sit under the title (C-M-12). */}
        <h1
          // Quick look puts the focus here as it opens (DocumentViewerModal): inside the viewer, so its
          // keys answer at once, and out of the Tab order, so the title is not a stop of its own.
          tabIndex={-1}
          data-viewer-title=""
          className="min-w-0 truncate text-base font-semibold leading-6 tracking-[-0.01em] focus:outline-none"
          title={doc.title}
          dir="auto"
          data-testid={embedded ? 'document-viewer-modal-title' : undefined}
        >
          {doc.title}
        </h1>
        <LifecycleBadge state={doc.lifecycle_state} className="shrink-0" />
        {wormUntil && <WormBadge until={wormUntil} className="shrink-0" />}
        {workflowStatus && (
          <BadgeLink tab="workflow" title={t('viewer.meta.workflow_link')} onOpen={() => showTab('workflow')}>
            <WorkflowStatusBadge status={workflowStatus} />
          </BadgeLink>
        )}
        {risk !== 'none' && (
          <BadgeLink tab="compliance" title={t('viewer.meta.compliance_link')} onOpen={() => showTab('compliance')}>
            <ComplianceBadge documentId={documentId} inline={{ overall_risk: risk, entity_types_found: summary?.entity_types_found }} />
          </BadgeLink>
        )}
      </div>
      <p className="mt-0.5 truncate text-xs leading-4 text-muted-foreground">
        {workspaceName && (
          <>
            <Link
              to="/workspaces/$workspaceId"
              params={{ workspaceId }}
              dir="auto"
              className="underline underline-offset-[3px] hover:text-foreground"
            >
              {workspaceName}
            </Link>
            <Dot />
          </>
        )}
        <span>{fileKindLabel(doc, tc)}</span>
        {size > 0 && (
          <>
            <Dot />
            <span>{formatFileSize(size)}</span>
          </>
        )}
        <Dot />
        {/* Today's fallbacks: a removed account and missing metadata are named, and say why. */}
        <span
          title={uploaderHint || undefined}
          className={cn(uploaderKind(doc) === 'deleted' && 'underline decoration-dotted underline-offset-2')}
        >
          {t('viewer.meta.uploaded', { name: isolate(uploaderLabel(doc)), date: formatDate(doc.created_at) })}
        </span>
      </p>
    </div>
  )
}

function Dot() {
  return (
    <span aria-hidden="true" className="mx-1.5">
      ·
    </span>
  )
}

// A status badge that opens the inspector tab explaining it.
function BadgeLink({ tab, title, onOpen, children }: { tab: 'workflow' | 'compliance'; title: string; onOpen(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      data-testid={`badge-link-${tab}`}
      className="shrink-0 rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
    >
      {children}
    </button>
  )
}
