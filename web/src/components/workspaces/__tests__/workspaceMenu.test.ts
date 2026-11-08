import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'

import { workspaceMenu } from '@/components/workspaces/workspaceMenu'
import type { Workspace } from '@/types/api'

// The labels are the catalogue keys here: the builder is pure, so the test
// does not need i18next, only to see which key each item asks for.
const t = ((key: string) => key) as unknown as TFunction<'common'>

const ws = { id: 'w1', name: 'Contracts', created_by: 'creator-1' } as unknown as Workspace

const handlers = () => ({ onShare: vi.fn(), onRename: vi.fn(), onSettings: vi.fn(), onDelete: vi.fn() })

const ids = (user: { id?: string; role?: string } | null, w: Workspace = ws) =>
  workspaceMenu({ ws: w, user, t, handlers: handlers() }).map((i) => i.id)

describe('workspaceMenu role matrix', () => {
  it('a member who is not the creator gets Open and Settings only', () => {
    expect(ids({ id: 'someone-else', role: 'member' })).toEqual(['open', 'settings'])
  })

  it('the creator gets all five, whatever the tenant role', () => {
    expect(ids({ id: 'creator-1', role: 'member' })).toEqual(['open', 'share', 'rename', 'settings', 'delete'])
  })

  it('a tenant admin who is not the creator can share and rename but not delete', () => {
    expect(ids({ id: 'admin-1', role: 'admin' })).toEqual(['open', 'share', 'rename', 'settings'])
  })

  it('a tenant owner gets all five', () => {
    expect(ids({ id: 'owner-1', role: 'owner' })).toEqual(['open', 'share', 'rename', 'settings', 'delete'])
  })

  it('no signed-in user still gets Open and Settings (the server decides what Settings may change)', () => {
    expect(ids(null)).toEqual(['open', 'settings'])
  })

  it('a user without an id is never taken for the creator, even when created_by is missing', () => {
    const orphan = { id: 'w2', name: 'Orphan' } as unknown as Workspace
    expect(ids({ role: 'member' }, orphan)).toEqual(['open', 'settings'])
    expect(ids({ id: '', role: 'member' }, { ...orphan, created_by: '' } as Workspace)).toEqual(['open', 'settings'])
  })

  it('other tenant roles (guest, compliance officer) are plain members', () => {
    expect(ids({ id: 'g', role: 'guest' })).toEqual(['open', 'settings'])
    expect(ids({ id: 'c', role: 'compliance_officer' })).toEqual(['open', 'settings'])
  })
})

describe('workspaceMenu items', () => {
  const items = workspaceMenu({ ws, user: { id: 'owner-1', role: 'owner' }, t, handlers: handlers() })
  const byId = (id: string) => items.find((i) => i.id === id)!

  it('Open is a link to the workspace, with its params', () => {
    expect(byId('open')).toMatchObject({
      label: 'workspaces.menu_open',
      to: '/workspaces/$workspaceId',
      params: { workspaceId: 'w1' },
    })
    expect(byId('open').onSelect).toBeUndefined()
  })

  it('labels come from the catalogue and each item has an icon', () => {
    expect(items.map((i) => i.label)).toEqual([
      'workspaces.menu_open',
      'workspaces.menu_share',
      'workspaces.menu_rename',
      'workspaces.menu_settings',
      'workspaces.menu_delete',
    ])
    for (const item of items) expect(item.icon).toBeTruthy()
  })

  it('Delete is the only destructive item and sits behind a separator', () => {
    expect(byId('delete')).toMatchObject({ destructive: true, separatorBefore: true })
    for (const item of items.filter((i) => i.id !== 'delete')) {
      expect(item.destructive).toBeFalsy()
      expect(item.separatorBefore).toBeFalsy()
    }
  })

  it('an item is not drawn disabled: unusable items are left out instead', () => {
    for (const item of items) expect(item.disabled).toBeFalsy()
  })

  it('each action calls its handler with the workspace', () => {
    const h = handlers()
    const menu = workspaceMenu({ ws, user: { id: 'owner-1', role: 'owner' }, t, handlers: h })
    const run = (id: string) => menu.find((i) => i.id === id)!.onSelect!()
    run('share')
    run('rename')
    run('settings')
    run('delete')
    expect(h.onShare).toHaveBeenCalledWith(ws)
    expect(h.onRename).toHaveBeenCalledWith(ws)
    expect(h.onSettings).toHaveBeenCalledWith(ws)
    expect(h.onDelete).toHaveBeenCalledWith(ws)
  })
})
