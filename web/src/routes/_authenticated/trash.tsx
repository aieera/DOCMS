import { createFileRoute, Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'

import { AdminTrash } from '@/components/trash/AdminTrash'
import { MemberTrash } from '@/components/trash/MemberTrash'
import { getWorkspace } from '@/api/workspaces'
import { useAuthStore } from '@/store/authStore'

// Trash page. Two audiences behind one route, one selectable table each:
//   - members see the documents THEY deleted (MemberTrash: Restore, and Remove from my
//     trash, which erases nothing);
//   - owners and admins see everything the tenant deleted, documents and folder cohorts,
//     and are the only ones who delete for good or empty the trash (AdminTrash).
// The role split mirrors the server: the admin routes role-gate there, and the page
// fails closed for member roles instead of showing a 403 toast.

// The `?workspace=` scope: its id, and the header line that names the workspace and
// offers the way back to the tenant-wide view. Both views use it.
function useTrashScope() {
  const { t } = useTranslation('common')
  const { workspace: workspaceScope } = Route.useSearch()
  const scopeWs = useQuery({
    queryKey: ['workspace', workspaceScope],
    queryFn: () => getWorkspace(workspaceScope!),
    enabled: !!workspaceScope,
    staleTime: 60_000,
  })
  const scopeLine = workspaceScope ? (
    <span>
      {t('trash.scope_prefix')}{' '}
      <strong dir="auto">{scopeWs.data?.name ?? t('trash.scope_this_workspace')}</strong>
      {' · '}
      <Link to="/trash" className="underline underline-offset-2 hover:text-foreground">
        {t('trash.show_all')}
      </Link>
    </span>
  ) : null
  return { workspaceScope, scopeLine }
}

function TrashPage() {
  const role = useAuthStore((s) => s.user?.role)
  const canManage = role === 'owner' || role === 'admin'
  const scope = useTrashScope()
  return canManage ? <AdminTrash {...scope} /> : <MemberTrash {...scope} />
}

export const Route = createFileRoute('/_authenticated/trash')({
  component: TrashPage,
  // ?workspace=<id> scopes the page to one workspace's deletions — the
  // Trash entry in the workspace browser's panel links here with it, while
  // the global sidebar entry arrives without it (tenant-wide view).
  validateSearch: (s: Record<string, unknown>): { workspace?: string } =>
    typeof s.workspace === 'string' && s.workspace ? { workspace: s.workspace } : {},
})
