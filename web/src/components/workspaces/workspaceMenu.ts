import { FolderOpen, Pencil, Settings, Trash2, UserPlus } from 'lucide-react'
import type { TFunction } from 'i18next'

import type { KebabItem } from '@/components/ui/KebabMenu'
import type { Workspace } from '@/types/api'

export type WorkspaceMenuHandlers = {
  onShare: (ws: Workspace) => void
  onRename: (ws: Workspace) => void
  onSettings: (ws: Workspace) => void
  onDelete: (ws: Workspace) => void
}

export type WorkspaceMenuParams = {
  ws: Workspace
  /** Who is asking; `null` while nobody is signed in. Only `id` and `role` are read. */
  user: { id?: string; role?: string } | null
  t: TFunction<'common'>
  handlers: WorkspaceMenuHandlers
}

/**
 * The "…" menu of one workspace (card and list row): Open workspace, Share…,
 * Rename, Settings, then Delete workspace behind a separator.
 *
 * Who sees what follows the SP2 spec (5.3). The server's policy differs: tenant
 * admins and workspace admins may also rename and delete, and a creator demoted
 * by an ownership transfer may be refused, so the menu can omit something a user
 * is allowed to do and can offer something the server then refuses (the
 * mutation's error toast says so). Matching it needs the caller's workspace role
 * on the list payload; see the SP2 hand-back.
 *   - Open and Settings: everyone (Settings is read-only for a plain member).
 *   - Share… and Rename: a tenant owner or admin, or the workspace's creator.
 *   - Delete: a tenant owner, or the creator.
 * An item the user may not use is left out, not drawn disabled, so a plain
 * member's menu is two items long.
 */
export function workspaceMenu({ ws, user, t, handlers }: WorkspaceMenuParams): KebabItem[] {
  const isTenantOwner = user?.role === 'owner'
  const isTenantAdmin = isTenantOwner || user?.role === 'admin'
  // `created_by` is optional on older responses; two missing ids are not a match.
  const isCreator = !!user?.id && !!ws.created_by && user.id === ws.created_by
  const canShareOrRename = isTenantAdmin || isCreator
  const canDelete = isTenantOwner || isCreator

  const items: KebabItem[] = [
    {
      id: 'open',
      label: t('workspaces.menu_open'),
      icon: FolderOpen,
      to: '/workspaces/$workspaceId',
      params: { workspaceId: ws.id },
    },
  ]
  if (canShareOrRename) {
    items.push(
      { id: 'share', label: t('workspaces.menu_share'), icon: UserPlus, onSelect: () => handlers.onShare(ws) },
      { id: 'rename', label: t('workspaces.menu_rename'), icon: Pencil, onSelect: () => handlers.onRename(ws) },
    )
  }
  items.push({
    id: 'settings',
    label: t('workspaces.menu_settings'),
    icon: Settings,
    onSelect: () => handlers.onSettings(ws),
  })
  if (canDelete) {
    items.push({
      id: 'delete',
      label: t('workspaces.menu_delete'),
      icon: Trash2,
      destructive: true,
      separatorBefore: true,
      onSelect: () => handlers.onDelete(ws),
    })
  }
  return items
}
