import { createFileRoute, Link } from '@tanstack/react-router'
import { FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DocumentViewerModal } from '@/components/documents/DocumentViewerModal'
import { Explorer } from '@/components/explorer/Explorer'
import { parseExplorerSearch, type ExplorerSearch } from '@/components/explorer/explorerItem'
import { ExplorerProvider, useExplorer } from '@/components/explorer/ExplorerProvider'
import { WorkspaceHeader } from '@/components/explorer/WorkspaceHeader'
import { PageLayout } from '@/components/layout/page-layout'
import { FLUSH_FRAME } from '@/components/layout/route-shell'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/shadcn/button'
import { workspaceFailureKind, type WorkspaceFailureKind } from '@/lib/workspaceFailure'

// The workspace page: the files explorer (SP3). The route only decides what the page is: a
// workspace that cannot be opened, or the header above the explorer card, plus Quick look. Everything
// else (the data, selection, commands, dialogs, drag and drop) is the explorer's, behind its provider.

// The classifiers live in lib/workspaceFailure.ts (the explorer's data hook reads them too);
// re-exported so this module's importers keep working.
export { workspaceFailureKind }
export type { WorkspaceFailureKind }

/**
 * Replaces the whole page when the workspace can't be opened (BUG-07), so there is no New folder /
 * Upload / New note affordance left to click. Reuses EmptyState (the app's standard nothing-here
 * surface), which draws the card's dashed frame itself.
 */
export function WorkspaceUnavailable({ kind }: { kind: WorkspaceFailureKind }) {
  const { t } = useTranslation('common')
  const forbidden = kind === 'forbidden'
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center">
      <EmptyState
        size="lg"
        icon={<FolderOpen aria-hidden="true" />}
        title={forbidden ? t('explorer.unavailable.forbidden_title') : t('explorer.unavailable.not_found_title')}
        description={forbidden ? t('explorer.unavailable.forbidden_desc') : t('explorer.unavailable.not_found_desc')}
        action={
          <Button asChild>
            <Link to="/workspaces">{t('browse.back_to_workspaces')}</Link>
          </Button>
        }
        data-testid={forbidden ? 'workspace-forbidden' : 'workspace-not-found'}
      />
    </div>
  )
}

/**
 * Inside the provider: the failed-workspace state, or the header, the explorer card and Quick look.
 *
 * The route is `flush` (see `staticData` below), so the shell hands this page the whole of `main`
 * with neither padding nor scroll, and the page is its own frame: the padding the shell gives every
 * other page, and the one box that scrolls. A page inside the shell's own padded wrapper is as tall
 * as its content (that wrapper has no `min-h-0`), so the list would never scroll in its card: the
 * card would grow to hold every row and `main` would scroll with the status bar far below the fold.
 */
function WorkspaceBody() {
  const { workspaceId, search, data, closeQuickLook } = useExplorer()
  if (data.workspaceFailure !== null) {
    return (
      <div className={FLUSH_FRAME}>
        <WorkspaceUnavailable kind={data.workspaceFailure} />
      </div>
    )
  }
  return (
    <>
      <div className={FLUSH_FRAME}>
        {/* From 901px the card takes the frame's height and keeps 640px (the shell's height can be short, and the frame then scrolls); below, the card is as tall as its contents and the frame scrolls. */}
        <PageLayout fill header={<WorkspaceHeader />} className="min-[901px]:min-h-[640px] max-[900px]:flex-none">
          <Explorer />
        </PageLayout>
      </div>
      <DocumentViewerModal
        open={!!search.doc}
        onOpenChange={(open) => {
          if (!open) closeQuickLook()
        }}
        documentId={search.doc ?? null}
        workspaceId={workspaceId}
      />
    </>
  )
}

function WorkspaceExplorerPage() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  return (
    <ExplorerProvider workspaceId={workspaceId} search={search}>
      <WorkspaceBody />
    </ExplorerProvider>
  )
}

export const Route = createFileRoute('/_authenticated/workspaces/$workspaceId/')({
  // The file browser has Home as an icon, and owns its padding and its scroll (`flush`): see
  // WorkspaceBody (layout/route-shell.ts). The rail follows the user's one stored preference, as on
  // every route (QA #19): no `rail` default here.
  staticData: { homeCrumb: 'icon', flush: true },
  component: WorkspaceExplorerPage,
  // Explicit `undefined` for a dropped key: the router merges the parent's raw search under what
  // this returns, so a key that is merely absent (`?sort=bogus`) would still arrive.
  validateSearch: (raw: Record<string, unknown>): ExplorerSearch => {
    const { folder, doc, q, sort, dir } = parseExplorerSearch(raw)
    return { folder, doc, q, sort, dir }
  },
})
