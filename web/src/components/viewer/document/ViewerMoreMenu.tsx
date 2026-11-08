// The viewer's More menu (spec §6.2). The document's own actions come from `useDocumentActions`, the
// one list the explorer's menus use too; its Download and Share are left out because the header
// has them as buttons. After them come the viewer's kept actions (SP1 §9.5 pattern 1) and, on a
// narrow viewer, the theme, as a submenu with the header's radio group (QA review X Minor 8, drawn
// through the item's `node`); Delete stays last behind its separator (the hook keeps it there).
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FileLock2, GitCompareArrows, Lock, Printer, Spline } from 'lucide-react'

import { wmDownloadUrl } from '@/api/watermark'
import { CompareDialog } from '@/components/documents/CompareDialog'
import { useDocumentActions, type DocumentActionItem } from '@/components/documents/useDocumentActions'
import { ThemeMenuSub } from '@/components/layout/theme-toggle'
import { DeclareRecordDialog } from '@/components/records/DeclareRecordDialog'
import { WormLockDialog } from '@/components/records/WormLockDialog'
import { useIntegrity } from '@/components/records/useIntegrity'
import { useRecord } from '@/components/records/useRecord'
import { KebabMenu } from '@/components/ui/KebabMenu'
import { openVersionInNewTab } from '@/lib/openVersion'

import { useViewer } from './ViewerContext'
import { BP } from './ViewerLayout'
import { useSignedUrl } from './pdfHooks'

// New tabs get neither a handle back to this page nor its address.
const NEW_TAB = 'noopener,noreferrer'

export function ViewerMoreMenu() {
  const { t } = useTranslation('documents')
  const { doc, documentId, workspaceId, versionId, isManager, canEdit, canShare, canDelete, wm, rootWidth, embedded } =
    useViewer()
  const navigate = useNavigate()
  const [compareOpen, setCompareOpen] = useState(false)
  const [declareOpen, setDeclareOpen] = useState(false)
  const [wormOpen, setWormOpen] = useState(false)
  // The same signed URL the page canvas reads. Open original is offered once it is here, so the
  // new tab opens inside the click (a popup blocker lets that through, not one opened after a fetch).
  const signed = useSignedUrl(documentId, versionId).data
  const qc = useQueryClient()
  const record = useRecord(documentId)
  const { worm, verify } = useIntegrity(documentId)

  const extras: DocumentActionItem[] = [
    { id: 'compare', label: t('common:explorer.menu.compare'), icon: GitCompareArrows, onSelect: () => setCompareOpen(true) },
  ]
  if (signed && versionId) {
    const vid = versionId
    extras.push({
      id: 'open-original',
      label: t('viewer.more.open_original'),
      icon: ExternalLink,
      opensDialog: false,
      // Fresh or refetched, opened inside the click (the shared helper, lib/openVersion.ts).
      onSelect: () => openVersionInNewTab(qc, documentId, vid),
    })
  }
  if (versionId && wm.status === 'ready') {
    extras.push({
      id: 'print-watermarked',
      label: t('viewer.more.print_watermarked'),
      icon: Printer,
      opensDialog: false,
      // The tab's PDF viewer has the Print dialog; same-origin, so the session cookie goes along.
      onSelect: () => { window.open(wmDownloadUrl(documentId, versionId), '_blank', NEW_TAB) },
    })
  }
  // Managers only (today's gate), and only once the record is known not to exist.
  if (isManager && record.data === null) {
    extras.push({ id: 'declare-record', label: t('viewer.more.declare_record'), icon: FileLock2, onSelect: () => setDeclareOpen(true) })
  }
  extras.push({ id: 'verify-audit', label: t('viewer.more.verify_audit'), icon: Spline, opensDialog: false, onSelect: verify })
  if (isManager && !worm?.locked) {
    extras.push({ id: 'worm-lock', label: t('viewer.more.worm_lock'), icon: Lock, onSelect: () => setWormOpen(true) })
  }
  // At 640px and below the header has no room for the theme button, so it moves here. Not in Quick
  // look, where the page behind the dialog has its own.
  if (rootWidth <= BP.compact && !embedded) {
    // The hook places it (before Delete's group); KebabMenu draws its node there.
    extras.push({ id: 'theme', label: '', opensDialog: false, node: <ThemeMenuSub data-testid="kebab-item-theme" /> })
  }

  // Protect & share and Manage access share the document, as the header's Share does: same rule.
  const hideActions = [
    'download',
    'share',
    ...(canEdit ? [] : ['rename', 'move']),
    ...(canShare ? [] : ['protect-share', 'manage-access']),
    ...(canDelete ? [] : ['delete']),
  ]
  // A deleted document is in the Trash: the viewer leaves it. Quick look closes over the page it
  // came from; the full page goes to the document's folder in place, so Back does not return to it.
  const onDeleted = () => {
    if (embedded) {
      embedded.onClose()
      return
    }
    void navigate({
      to: '/workspaces/$workspaceId',
      params: { workspaceId: doc.workspace_id || workspaceId },
      search: doc.folder_id ? { folder: doc.folder_id } : undefined,
      replace: true,
    })
  }
  // The status this menu already reads, once it has arrived: fresher than the document after a lock.
  const wormUntil = worm ? (worm.locked ? worm.worm_retain_until : null) : undefined
  const { items, dialogs } = useDocumentActions(doc, { hideActions, extraActions: extras, onDeleted, wormUntil })

  return (
    <>
      <KebabMenu label={t('viewer.more.label')} items={items} size="md" triggerVariant="ghost" align="end" data-testid="viewer-more-actions" />
      {/* Beside the menu, not in it: a dialog outlives the menu that opened it. */}
      {dialogs}
      <CompareDialog open={compareOpen} onOpenChange={setCompareOpen} baseDocumentId={documentId} baseDocumentTitle={doc.title} />
      <DeclareRecordDialog documentId={documentId} open={declareOpen} onOpenChange={setDeclareOpen} />
      <WormLockDialog documentId={documentId} open={wormOpen} onOpenChange={setWormOpen} />
    </>
  )
}
