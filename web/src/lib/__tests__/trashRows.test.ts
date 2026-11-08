// buildTrashRows — the one list the redesigned Trash table renders.
//
// The table is one list: "Deleted by anyone" lists everything once and marks the
// viewer's own uncleared documents (`mine`), "Deleted by me" lists the viewer's own.
// (The page used to subtract the viewer's own deletions from the tenant-wide listing
// so nothing showed twice; with one list there is nothing to subtract, and the four
// cases that pinned that subtraction are view cases here.)
import { describe, expect, it } from 'vitest'

import type { TrashedFolder, TrashEntry } from '@/api/trash'
import { buildTrashRows } from '@/lib/trashRows'

const ME = 'user-me'

const doc = (id: string, extra: Partial<TrashEntry> = {}): TrashEntry => ({
  id,
  title: `doc-${id}`,
  workspace_id: 'ws-1',
  total_size_bytes: 1,
  lifecycle_state: 'active',
  ...extra,
})

const folder = (id: string, extra: Partial<TrashedFolder> = {}): TrashedFolder => ({
  id,
  name: `folder-${id}`,
  workspace_id: 'ws-1',
  workspace_name: 'Legal',
  visibility: 'shared',
  cohort_docs: 0,
  restorable: true,
  ...extra,
})

const build = (over: Partial<Parameters<typeof buildTrashRows>[0]> = {}) =>
  buildTrashRows({
    view: 'anyone',
    canManage: true,
    meId: ME,
    adminDocs: [],
    myDocs: [],
    folders: [],
    ...over,
  })

const keys = (rows: ReturnType<typeof build>) => rows.map((r) => r.key)

describe('buildTrashRows: member', () => {
  it('lists only myDocs, every one of them mine, and never folders', () => {
    const rows = build({
      canManage: false,
      myDocs: [doc('a'), doc('b')],
      // A member never receives these (admin routes), but even if a caller
      // passed them they must not surface.
      adminDocs: [doc('c')],
      folders: [folder('f1')],
    })

    expect(keys(rows).sort()).toEqual(['doc:a', 'doc:b'])
    expect(rows.every((r) => r.kind === 'document' && r.mine)).toBe(true)
  })

  it('ignores the view: a member has no "anyone" list', () => {
    const rows = build({ canManage: false, view: 'anyone', myDocs: [doc('a')], adminDocs: [doc('x')] })
    expect(keys(rows)).toEqual(['doc:a'])
  })
})

describe('buildTrashRows: admin, "anyone"', () => {
  it('lists adminDocs plus the folder cohorts once; mine is true for ids in myDocs', () => {
    const rows = build({
      adminDocs: [doc('a'), doc('b'), doc('c')],
      myDocs: [doc('a'), doc('b')],
      folders: [folder('f1')],
    })

    expect(keys(rows).sort()).toEqual(['doc:a', 'doc:b', 'doc:c', 'folder:f1'])
    const mine = Object.fromEntries(rows.map((r) => [r.key, r.mine]))
    expect(mine).toEqual({ 'doc:a': true, 'doc:b': true, 'doc:c': false, 'folder:f1': false })
  })

  it('lists every row, none of them mine, when the caller has deleted nothing', () => {
    const rows = build({ adminDocs: [doc('a'), doc('b')], myDocs: [] })
    expect(keys(rows).sort()).toEqual(['doc:a', 'doc:b'])
    expect(rows.every((r) => !r.mine)).toBe(true)
  })

  it('keeps a row the caller deleted but has since CLEARED, flagged userCleared', () => {
    // A cleared row leaves GET /trash (user_cleared_at is set) while staying in
    // the admin listing, flagged. It is no longer visible anywhere else and is
    // still recoverable, so "anyone" must keep it.
    const rows = build({ adminDocs: [doc('a', { user_cleared: true })], myDocs: [] })

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: 'doc:a', userCleared: true, mine: false })
  })

  it('keeps other people’s deletions, named for their deleter', () => {
    const rows = build({
      adminDocs: [doc('mine-1'), doc('theirs-1', { deleted_by_name: 'Sam' })],
      myDocs: [doc('mine-1')],
    })

    const theirs = rows.find((r) => r.id === 'theirs-1')
    expect(theirs).toMatchObject({ mine: false, deletedBy: 'Sam' })
    expect(rows.find((r) => r.id === 'mine-1')?.mine).toBe(true)
  })

  it('lists a document once even if two pages of the admin query carry it', () => {
    const rows = build({ adminDocs: [doc('a'), doc('a'), doc('b')] })
    expect(keys(rows).sort()).toEqual(['doc:a', 'doc:b'])
  })
})

describe('buildTrashRows: admin, "me"', () => {
  it('lists myDocs plus the folders deleted_by meId', () => {
    const rows = build({
      view: 'me',
      adminDocs: [doc('x')],
      myDocs: [doc('a'), doc('b')],
      folders: [folder('f-mine', { deleted_by: ME }), folder('f-theirs', { deleted_by: 'someone-else' }), folder('f-unknown')],
    })

    expect(keys(rows).sort()).toEqual(['doc:a', 'doc:b', 'folder:f-mine'])
    expect(rows.filter((r) => r.kind === 'document').every((r) => r.mine)).toBe(true)
  })
})

describe('buildTrashRows: workspace scope', () => {
  it('filters documents and folders by workspaceId', () => {
    const rows = build({
      workspaceScope: 'ws-2',
      adminDocs: [doc('a'), doc('b', { workspace_id: 'ws-2' })],
      myDocs: [],
      folders: [folder('f1'), folder('f2', { workspace_id: 'ws-2' })],
    })
    expect(keys(rows).sort()).toEqual(['doc:b', 'folder:f2'])
  })

  it('scopes the member list and the "me" list too', () => {
    const myDocs = [doc('a'), doc('b', { workspace_id: 'ws-2' })]
    expect(keys(build({ canManage: false, workspaceScope: 'ws-2', myDocs }))).toEqual(['doc:b'])
    expect(keys(build({ view: 'me', workspaceScope: 'ws-2', myDocs }))).toEqual(['doc:b'])
  })
})

describe('buildTrashRows: order', () => {
  it('puts the newest deletion first, folders and documents interleaved', () => {
    const rows = build({
      adminDocs: [
        doc('old', { deleted_at: '2026-08-01T10:00:00Z' }),
        doc('new', { deleted_at: '2026-10-01T10:00:00Z' }),
      ],
      folders: [folder('mid', { deleted_at: '2026-09-01T10:00:00Z' })],
    })
    expect(keys(rows)).toEqual(['doc:new', 'folder:mid', 'doc:old'])
  })

  it('puts rows without a date last, keeping their input order', () => {
    const rows = build({
      adminDocs: [
        doc('undated-1'),
        doc('dated', { deleted_at: '2026-08-01T10:00:00Z' }),
        doc('undated-2'),
      ],
      folders: [folder('f-undated')],
    })
    expect(keys(rows)).toEqual(['doc:dated', 'doc:undated-1', 'doc:undated-2', 'folder:f-undated'])
  })

  it('treats an unparseable date as undated', () => {
    const rows = build({
      adminDocs: [doc('junk', { deleted_at: 'not-a-date' }), doc('dated', { deleted_at: '2026-08-01T10:00:00Z' })],
    })
    expect(keys(rows)).toEqual(['doc:dated', 'doc:junk'])
  })
})

describe('buildTrashRows: row fields', () => {
  it('maps a document', () => {
    const [row] = build({
      adminDocs: [
        doc('d1', {
          title: 'Q3.xlsx',
          mime_type: 'application/vnd.ms-excel',
          workspace_id: 'ws-9',
          folder_id: 'fo-9',
          total_size_bytes: 2048,
          deleted_at: '2026-08-01T10:00:00Z',
          deleted_by_name: 'Amanda',
          created_by_name: 'Creator',
        }),
      ],
    })

    expect(row).toEqual({
      key: 'doc:d1',
      kind: 'document',
      id: 'd1',
      name: 'Q3.xlsx',
      mime: 'application/vnd.ms-excel',
      workspaceId: 'ws-9',
      folderId: 'fo-9',
      sizeBytes: 2048,
      deletedBy: 'Amanda',
      deletedAt: '2026-08-01T10:00:00Z',
      legalHold: false,
      userCleared: false,
      restorable: true,
      isPrivate: false,
      mine: false,
    })
  })

  it('names the deleter, falling back to the creator, never to an empty string', () => {
    const rows = build({
      adminDocs: [
        doc('a', { deleted_by_name: 'Deleter', created_by_name: 'Creator' }),
        doc('b', { created_by_name: 'Creator' }),
        doc('c', { deleted_by_name: '', created_by_name: 'Creator' }),
        doc('d', { deleted_by_name: '' }),
      ],
    })
    const by = Object.fromEntries(rows.map((r) => [r.id, r.deletedBy]))
    expect(by).toEqual({ a: 'Deleter', b: 'Creator', c: 'Creator', d: undefined })
  })

  it('reads a size that arrives as a string, and drops one that is not a number', () => {
    const rows = build({
      adminDocs: [
        doc('a', { total_size_bytes: '15907' as unknown as number }),
        doc('b', { total_size_bytes: undefined as unknown as number }),
      ],
    })
    expect(Object.fromEntries(rows.map((r) => [r.id, r.sizeBytes]))).toEqual({ a: 15907, b: undefined })
  })

  it.each([
    ['LIFECYCLE_STATE_LEGAL_HOLD', true],
    ['legal_hold', true],
    ['active', false],
    ['', false],
  ])('lifecycle state %j → legalHold %s', (state, expected) => {
    const [row] = build({ adminDocs: [doc('a', { lifecycle_state: state })] })
    expect(row.legalHold).toBe(expected)
  })

  it('maps a folder cohort: key, cohortDocs, restorable, isPrivate, deletedById, the workspace name it carries', () => {
    const [row] = build({
      folders: [
        folder('f1', {
          name: 'Contracts',
          workspace_id: 'ws-3',
          workspace_name: 'Legal',
          visibility: 'private',
          cohort_docs: 7,
          restorable: false,
          deleted_by: 'u-9',
          deleted_at: '2026-08-02T10:00:00Z',
        }),
      ],
    })

    expect(row).toEqual({
      key: 'folder:f1',
      kind: 'folder',
      id: 'f1',
      name: 'Contracts',
      workspaceId: 'ws-3',
      // The folder listing names its workspace, which stands in for the workspaces
      // cache when that cannot (yet) resolve the id.
      workspaceName: 'Legal',
      cohortDocs: 7,
      deletedById: 'u-9',
      deletedAt: '2026-08-02T10:00:00Z',
      legalHold: false,
      userCleared: false,
      restorable: false,
      isPrivate: true,
      mine: false,
    })
    // Folders carry an id only (BB-209): no name, no size, no parent folder.
    expect(row.deletedBy).toBeUndefined()
    expect(row.sizeBytes).toBeUndefined()
    expect(row.folderId).toBeUndefined()
  })

  it('a document row carries no workspace name: the workspaces cache names it', () => {
    const [row] = build({ adminDocs: [doc('a')] })
    expect(row.workspaceName).toBeUndefined()
  })

  it('a folder without a workspace name has none', () => {
    const [row] = build({ folders: [folder('f1', { workspace_name: '' })] })
    expect(row.workspaceName).toBeUndefined()
  })

  it('a folder never counts as mine, even when the viewer deleted it (Remove from my trash is for documents)', () => {
    const rows = build({ folders: [folder('f1', { deleted_by: ME })] })
    expect(rows[0].mine).toBe(false)
  })
})
