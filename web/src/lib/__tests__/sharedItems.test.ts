// The Shared-with-me model: which grant stands for a document, and how documents
// and folders merge into one newest-first list of SharedItem.
import { describe, expect, it } from 'vitest'

import type { Permission } from '@/api/permissions'
import type { SharedFolder } from '@/api/workspaces'
import type { Document } from '@/types/api'
import {
  ACCESS_RANK,
  SHARED_DOC_CAP,
  filterSharedItems,
  listSharers,
  pickHighestGrants,
  toSharedItems,
  type SharedItem,
} from '@/lib/sharedItems'

function grant(over: Partial<Permission> & { resource_id: string }): Permission {
  return {
    id: `g-${over.resource_id}-${over.capability ?? 'view'}-${over.granted_at ?? '0'}`,
    resource_type: 'document',
    principal_type: 'user',
    principal_id: 'me',
    capability: 'view',
    granted_by: 'u-ada',
    granted_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

function doc(over: Partial<Document> & { id: string }): Document {
  return {
    tenant_id: 't-1',
    workspace_id: 'ws-1',
    title: `Doc ${over.id}`,
    lifecycle_state: 'active',
    mime_type: 'application/pdf',
    total_size_bytes: 2048,
    version_count: 1,
    tags: [],
    created_by: 'u-ada',
    created_by_name: 'Ada',
    created_at: '2026-09-01T00:00:00Z',
    has_thumbnail: false,
    ...over,
  } as Document
}

function folder(id: string, over: Partial<SharedFolder> = {}): SharedFolder {
  return {
    folder: { id, name: `Folder ${id}`, workspace_id: 'ws-1', visibility: 'shared', depth: 1 },
    workspace: { id: 'ws-1', name: 'Legal' },
    granted_via: 'user',
    granted_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

const names = (m: Record<string, string> = {}) => (id: string | undefined) => (id ? m[id] : undefined)

describe('constants', () => {
  it('ranks the five capabilities from weakest to strongest and caps documents at 50', () => {
    expect(ACCESS_RANK).toEqual(['view', 'share', 'edit', 'delete', 'admin'])
    expect(SHARED_DOC_CAP).toBe(50)
  })
})

describe('pickHighestGrants', () => {
  it('highest capability wins (view < share < edit < delete < admin) and its granted_by/granted_at/principal_type are used', () => {
    const picked = pickHighestGrants([
      grant({ resource_id: 'd1', capability: 'edit', granted_by: 'u-edit', granted_at: '2026-10-02T00:00:00Z', principal_type: 'group' }),
      grant({ resource_id: 'd1', capability: 'view', granted_by: 'u-view', granted_at: '2026-10-09T00:00:00Z' }),
      grant({ resource_id: 'd1', capability: 'share', granted_by: 'u-share', granted_at: '2026-10-05T00:00:00Z' }),
    ])
    expect(picked).toHaveLength(1)
    expect(picked[0]).toMatchObject({
      capability: 'edit',
      granted_by: 'u-edit',
      granted_at: '2026-10-02T00:00:00Z',
      principal_type: 'group',
    })
  })

  it.each([
    ['view', 'share'],
    ['share', 'edit'],
    ['edit', 'delete'],
    ['delete', 'admin'],
  ])('%s loses to %s whatever the order they arrive in', (low, high) => {
    const a = grant({ resource_id: 'd1', capability: low, granted_at: '2026-10-09T00:00:00Z' })
    const b = grant({ resource_id: 'd1', capability: high, granted_at: '2026-10-01T00:00:00Z' })
    expect(pickHighestGrants([a, b])[0].capability).toBe(high)
    expect(pickHighestGrants([b, a])[0].capability).toBe(high)
  })

  it('on equal capability the newest granted_at wins', () => {
    const picked = pickHighestGrants([
      grant({ resource_id: 'd1', capability: 'edit', granted_by: 'old', granted_at: '2026-10-01T00:00:00Z' }),
      grant({ resource_id: 'd1', capability: 'edit', granted_by: 'new', granted_at: '2026-10-07T00:00:00Z' }),
    ])
    expect(picked.map((g) => g.granted_by)).toEqual(['new'])
  })

  it('keeps document grants only', () => {
    const picked = pickHighestGrants([
      grant({ resource_id: 'd1' }),
      grant({ resource_id: 'f1', resource_type: 'folder' }),
      grant({ resource_id: 'w1', resource_type: 'workspace' }),
    ])
    expect(picked.map((g) => g.resource_id)).toEqual(['d1'])
  })

  it('60 document grants → one per document, newest first', () => {
    // d0 is the oldest, d59 the newest; 7 is coprime with 60, so this visits each once, scrambled
    const grants = Array.from({ length: 60 }, (_, k) => {
      const i = (k * 7) % 60
      return grant({ resource_id: `d${i}`, granted_at: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() })
    })
    const picked = pickHighestGrants(grants)
    expect(picked).toHaveLength(60)
    expect(picked[0].resource_id).toBe('d59')
    expect(picked[59].resource_id).toBe('d0')
    expect(picked.map((g) => g.resource_id)).toEqual(Array.from({ length: 60 }, (_, i) => `d${59 - i}`))
  })

  it('an unknown capability ranks below every known one', () => {
    const picked = pickHighestGrants([
      grant({ resource_id: 'd1', capability: 'comment', granted_at: '2026-10-09T00:00:00Z' }),
      grant({ resource_id: 'd1', capability: 'view', granted_at: '2026-10-01T00:00:00Z' }),
    ])
    expect(picked[0].capability).toBe('view')
  })

  it('returns nothing for no grants', () => {
    expect(pickHighestGrants([])).toEqual([])
  })
})

describe('toSharedItems', () => {
  const workspaceNames = new Map([['ws-1', 'Legal']])

  it('merges documents and folders, newest sharedAt first', () => {
    const items = toSharedItems({
      docs: [
        { doc: doc({ id: 'd-old' }), grant: grant({ resource_id: 'd-old', granted_at: '2026-10-01T00:00:00Z' }) },
        { doc: doc({ id: 'd-new' }), grant: grant({ resource_id: 'd-new', granted_at: '2026-10-09T00:00:00Z' }) },
      ],
      folders: [
        folder('f-mid', { granted_at: '2026-10-05T00:00:00Z' }),
        folder('f-newest', { granted_at: '2026-10-10T00:00:00Z' }),
      ],
      workspaceNames,
      sharerName: names(),
    })
    expect(items.map((i) => i.key)).toEqual(['folder:f-newest', 'doc:d-new', 'folder:f-mid', 'doc:d-old'])
  })

  it('maps a document and its grant', () => {
    const [item] = toSharedItems({
      docs: [
        {
          doc: doc({ id: 'd1', title: 'Master agreement', mime_type: 'application/pdf', workspace_id: 'ws-1', folder_id: 'fo-9', total_size_bytes: '4096' as unknown as number }),
          grant: grant({ resource_id: 'd1', capability: 'edit', granted_by: 'u-ada', granted_at: '2026-10-03T00:00:00Z' }),
        },
      ],
      folders: [],
      workspaceNames,
      sharerName: names({ 'u-ada': 'Ada Lovelace' }),
    })
    expect(item).toEqual({
      key: 'doc:d1',
      kind: 'document',
      id: 'd1',
      name: 'Master agreement',
      mime: 'application/pdf',
      workspaceId: 'ws-1',
      workspaceName: 'Legal',
      folderId: 'fo-9',
      sharedById: 'u-ada',
      sharedByName: 'Ada Lovelace',
      access: 'edit',
      via: 'user',
      sharedAt: '2026-10-03T00:00:00Z',
      sizeBytes: 4096,
    })
  })

  it('turns a gateway string size into a number and drops one that is not a number', () => {
    const run = (size: unknown) =>
      toSharedItems({
        docs: [{ doc: doc({ id: 'd1', total_size_bytes: size as number }), grant: grant({ resource_id: 'd1' }) }],
        folders: [],
        workspaceNames,
        sharerName: names(),
      })[0].sizeBytes
    expect(run('1536')).toBe(1536)
    expect(run(1536)).toBe(1536)
    expect(run(undefined)).toBeUndefined()
    expect(run('')).toBeUndefined()
    expect(run('lots')).toBeUndefined()
  })

  it('group principal → via "group"', () => {
    const [item] = toSharedItems({
      docs: [{ doc: doc({ id: 'd1' }), grant: grant({ resource_id: 'd1', principal_type: 'group' }) }],
      folders: [],
      workspaceNames,
      sharerName: names(),
    })
    expect(item.via).toBe('group')
  })

  it('a folder granted via a group → via "group"; a direct one → "user"', () => {
    const items = toSharedItems({
      docs: [],
      folders: [folder('f-g', { granted_via: 'group' }), folder('f-u', { granted_via: 'user' })],
      workspaceNames,
      sharerName: names(),
    })
    expect(Object.fromEntries(items.map((i) => [i.id, i.via]))).toEqual({ 'f-g': 'group', 'f-u': 'user' })
  })

  it('folders carry no sharer and no access', () => {
    const [item] = toSharedItems({
      docs: [],
      folders: [folder('f1', { folder: { id: 'f1', name: 'Contracts', workspace_id: 'ws-2', visibility: 'shared', depth: 2, parent_folder_id: 'fo-up' }, workspace: { id: 'ws-2', name: 'Finance' } })],
      workspaceNames,
      sharerName: names({ x: 'Nobody' }),
    })
    expect(item).toMatchObject({
      key: 'folder:f1',
      kind: 'folder',
      id: 'f1',
      name: 'Contracts',
      workspaceId: 'ws-2',
      workspaceName: 'Finance',
      folderId: 'fo-up',
      via: 'user',
    })
    expect(item.sharedById).toBeUndefined()
    expect(item.sharedByName).toBeUndefined()
    expect(item.access).toBeUndefined()
    expect(item.mime).toBeUndefined()
    expect(item.sizeBytes).toBeUndefined()
  })

  it('a document whose workspace is not in the member map has no workspaceName', () => {
    const [item] = toSharedItems({
      docs: [{ doc: doc({ id: 'd1', workspace_id: 'ws-other' }), grant: grant({ resource_id: 'd1' }) }],
      folders: [],
      workspaceNames,
      sharerName: names(),
    })
    expect(item.workspaceId).toBe('ws-other')
    expect(item.workspaceName).toBeUndefined()
  })

  it('an id the directory cannot resolve leaves sharedByName undefined but keeps sharedById', () => {
    const [item] = toSharedItems({
      docs: [{ doc: doc({ id: 'd1' }), grant: grant({ resource_id: 'd1', granted_by: 'u-gone' }) }],
      folders: [],
      workspaceNames,
      sharerName: names({ 'u-ada': 'Ada' }),
    })
    expect(item.sharedById).toBe('u-gone')
    expect(item.sharedByName).toBeUndefined()
  })

  it('a capability outside the five levels leaves access undefined', () => {
    const [item] = toSharedItems({
      docs: [{ doc: doc({ id: 'd1' }), grant: grant({ resource_id: 'd1', capability: 'comment' }) }],
      folders: [],
      workspaceNames,
      sharerName: names(),
    })
    expect(item.access).toBeUndefined()
  })

  it('returns an empty list for no input', () => {
    expect(toSharedItems({ docs: [], folders: [], workspaceNames, sharerName: names() })).toEqual([])
  })
})

// ---- what the page does with the items --------------------------------------------

const item = (id: string, over: Partial<SharedItem> = {}): SharedItem => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name: `Doc ${id}`,
  workspaceId: 'ws-1',
  workspaceName: 'Legal',
  sharedById: 'u-ada',
  sharedByName: 'Ada Lovelace',
  via: 'user',
  sharedAt: '2026-10-01T00:00:00Z',
  ...over,
})
const folderItem = (id: string, over: Partial<SharedItem> = {}): SharedItem =>
  item(id, { key: `folder:${id}`, kind: 'folder', sharedById: undefined, sharedByName: undefined, ...over })

describe('listSharers', () => {
  it('lists each resolved sharer of a document once, with how many items they shared', () => {
    const people = listSharers([
      item('a', { sharedById: 'u-ada', sharedByName: 'Ada Lovelace' }),
      item('b', { sharedById: 'u-ada', sharedByName: 'Ada Lovelace' }),
      item('c', { sharedById: 'u-grace', sharedByName: 'Grace Hopper' }),
    ])
    expect(people).toEqual([
      { id: 'u-ada', name: 'Ada Lovelace', count: 2 },
      { id: 'u-grace', name: 'Grace Hopper', count: 1 },
    ])
  })

  it('sorts by count, most first, then by name in the UI language', () => {
    const people = listSharers([
      item('a', { sharedById: 'u-z', sharedByName: 'Zoe' }),
      item('b', { sharedById: 'u-e', sharedByName: 'Émile' }),
      item('c', { sharedById: 'u-a', sharedByName: 'Ada' }),
      item('d', { sharedById: 'u-m', sharedByName: 'Mia' }),
      item('e', { sharedById: 'u-m', sharedByName: 'Mia' }),
    ])
    expect(people.map((p) => p.name)).toEqual(['Mia', 'Ada', 'Émile', 'Zoe'])
  })

  it('leaves out a sharer the directory could not name, and folders (they carry no sharer)', () => {
    const people = listSharers([
      item('a', { sharedById: 'u-gone', sharedByName: undefined }),
      folderItem('f1'),
      item('b', { sharedById: undefined, sharedByName: undefined }),
    ])
    expect(people).toEqual([])
  })
})

describe('filterSharedItems', () => {
  const all = [
    item('a', { name: 'Vendor checklist.pdf', workspaceName: 'Procurement', sharedById: 'u-pn' }),
    item('b', { name: 'Budget Q4.xlsx', workspaceName: 'Finance 2026', sharedById: 'u-oh' }),
    folderItem('f1', { name: 'Contracts', workspaceName: 'Legal' }),
  ]
  const ids = (list: SharedItem[]) => list.map((i) => i.id)
  const none = { tab: 'all' as const, query: '', person: 'all' }

  it('returns the items as they are when nothing is set', () => {
    expect(filterSharedItems(all, none)).toBe(all)
  })

  it('narrows by type', () => {
    expect(ids(filterSharedItems(all, { ...none, tab: 'documents' }))).toEqual(['a', 'b'])
    expect(ids(filterSharedItems(all, { ...none, tab: 'folders' }))).toEqual(['f1'])
  })

  it('matches the name or the workspace name, trimmed and case-insensitive', () => {
    expect(ids(filterSharedItems(all, { ...none, query: '  BUDGET ' }))).toEqual(['b'])
    expect(ids(filterSharedItems(all, { ...none, query: 'legal' }))).toEqual(['f1'])
    expect(ids(filterSharedItems(all, { ...none, query: 'finance' }))).toEqual(['b'])
  })

  it('treats a blank query as no query', () => {
    expect(ids(filterSharedItems(all, { ...none, query: '   ' }))).toEqual(['a', 'b', 'f1'])
  })

  it('a person keeps only that person\'s documents and hides every folder', () => {
    expect(ids(filterSharedItems(all, { ...none, person: 'u-pn' }))).toEqual(['a'])
    expect(ids(filterSharedItems(all, { ...none, person: 'u-nobody' }))).toEqual([])
  })

  it('combines all three', () => {
    expect(ids(filterSharedItems(all, { tab: 'documents', query: 'q4', person: 'u-oh' }))).toEqual(['b'])
    expect(ids(filterSharedItems(all, { tab: 'folders', query: '', person: 'u-oh' }))).toEqual([])
  })
})
