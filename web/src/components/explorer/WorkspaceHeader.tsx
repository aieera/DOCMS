import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Settings, Share2, Sparkles, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { num } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { PageHeader } from '@/components/shared/PageHeader'
import { AvatarStack } from '@/components/ui/AvatarStack'
import { fileKindIcon } from '@/components/ui/FileIcon'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { WorkspaceAccessBadge } from '@/components/workspaces/WorkspaceAccessBadge'
import { WorkspaceSettingsDialog } from '@/components/workspaces/WorkspaceSettingsDialog'
import { useWorkspaceMembers } from '@/hooks/useWorkspaces'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'

// The workspace header above the explorer card (spec §3.1): the workspace's glyph, name, access
// badge and description, who is in it, and the page's actions: Ask and the More menu. Share and
// Upload are the toolbar's alone (QA #17.2: the header drew them a second time, a few pixels above
// the toolbar's); sharing the workspace itself is the More menu's "Share workspace". It reads the workspace
// from the explorer's data and owns the workspace settings dialog, which the More menu's Share and
// "Workspace settings" and the member stack open (Share and the stack on the Members card).

const WorkspaceGlyph = fileKindIcon('workspace')

/** The settings dialog is open (`section`: pointed at that card), or not. */
type SettingsState = { section?: 'members' } | null

/**
 * One retry, as the app's default, except for a 403: a folder-grant or default-workspace user is
 * refused here every time while GetWorkspace lets them in, so asking again only doubles the requests.
 */
const retryUnlessForbidden = (failureCount: number, error: unknown) =>
  failureCount < 1 && (error as { response?: { status?: number } } | null)?.response?.status !== 403

export function WorkspaceHeader() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const { workspaceId, data, manage } = useExplorer()
  const ws = data.workspace
  const [settings, setSettings] = useState<SettingsState>(null)

  // The member stack is a convenience: ListWorkspaceMembers answers 403 to a user who reaches the
  // workspace through a folder grant (or the default workspace) while GetWorkspace lets them in. So
  // a failure shows nothing, and no toast (the stack is simply not drawn).
  const members = useWorkspaceMembers(data.workspaceFailure === null ? workspaceId : null, {
    suppressErrorToast: true,
    retry: retryUnlessForbidden,
  })

  if (!ws) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4" data-testid="workspace-header-loading">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="h-11 w-11 shrink-0 rounded-[10px]" />
          <div className="min-w-0">
            <Skeleton className="h-7 w-[200px] max-w-full" />
            <Skeleton className="mt-0.5 h-5 w-[320px] max-w-full" />
          </div>
        </div>
      </div>
    )
  }

  const description = ws.description?.trim()
  const people = (members.data ?? []).map((m) => ({ id: m.user_id, name: m.display_name || m.email }))

  const menu: KebabItem[] = [
    ...(manage
      ? [
          {
            id: 'share-ws',
            // "Share workspace" (review M7): the toolbar's "Share" shares the selected files.
            label: t('explorer.header.share_workspace'),
            icon: Share2,
            // As the settings below: after the menu has handed focus back to its button (PF-9).
            onSelect: () => afterMenuClose(() => setSettings({ section: 'members' })),
          },
          {
            id: 'open-ws-settings',
            label: t('explorer.header.settings'),
            icon: Settings,
            // It opens a dialog: after the menu has handed focus back to its button, so closing the dialog gives it back there (PF-9).
            onSelect: () => afterMenuClose(() => setSettings({})),
          },
        ]
      : []),
    {
      id: 'open-ws-trash',
      label: t('explorer.header.trash'),
      icon: Trash2,
      onSelect: () => void navigate({ to: '/trash', search: { workspace: workspaceId } }),
    },
  ]

  return (
    <>
      <PageHeader
        leading={<WorkspaceGlyph aria-hidden="true" data-testid="workspace-glyph" />}
        title={ws.name}
        titleAddon={<WorkspaceAccessBadge sharedWithCount={ws.shared_with_count} memberCount={ws.member_count} />}
        description={description || undefined}
        aside={
          people.length > 0 && !members.isError ? (
            <AvatarStack
              people={people}
              label={t('explorer.header.members', { count: num(ws.member_count) })}
              size={30}
              max={3}
              onClick={manage ? () => setSettings({ section: 'members' }) : undefined}
              data-testid="workspace-members"
            />
          ) : undefined
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/ask" search={{ workspace: workspaceId }}>
                <Sparkles aria-hidden="true" />
                {t('explorer.header.ask')}
              </Link>
            </Button>
            <KebabMenu
              triggerVariant="outline"
              size="md"
              label={t('explorer.header.more', { name: isolate(ws.name) })}
              items={menu}
              data-testid="workspace-more"
            />
          </>
        }
      />
      {manage && (
        <WorkspaceSettingsDialog
          open={settings !== null}
          onOpenChange={(open) => {
            if (!open) setSettings(null)
          }}
          workspaceId={workspaceId}
          focusSection={settings?.section}
        />
      )}
    </>
  )
}
