// useTrashActions — every write the Trash page can raise, as bulk-capable
// actions over the per-kind client calls.
//
// What these pin:
//  - the route each kind and role takes (a member never reaches an admin
//    route; Review Focus 3),
//  - the toasts: a one-row restore offers "Open" and never "Undo", a partial
//    failure says so, a refused purge (HTTP 409) is "skipped" and any other
//    error is "failed", and no toast ever carries a raw error message,
//  - that every action refreshes trash, documents and folders.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

vi.mock('@/api/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/trash')>()),
  restoreMyTrash: vi.fn(),
  restoreFromTrash: vi.fn(),
  restoreFolderFromTrash: vi.fn(),
  purgeFromTrash: vi.fn(),
  purgeFolderFromTrash: vi.fn(),
  clearFromMyTrash: vi.fn(),
  emptyTrash: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// A stray sonner toast would mean a raw toast.* call slipped past notify.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn() }) }))

import { toast } from 'sonner'
import {
  clearFromMyTrash,
  emptyTrash,
  purgeFolderFromTrash,
  purgeFromTrash,
  restoreFolderFromTrash,
  restoreFromTrash,
  restoreMyTrash,
} from '@/api/trash'
import type { TrashLocation } from '@/hooks/useTrash'
import { readErrorMessage } from '@/api/client'
import { useTrashActions } from '@/components/trash/useTrashActions'
import i18n from '@/i18n'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import type { TrashRow } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'
import arCommon from '../../../../public/locales/ar/common.json'

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const asRole = (role: 'owner' | 'admin' | 'member') =>
  useAuthStore.setState({
    user: { id: 'u-me', email: 'me@example.com', role, tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })

const docRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name: `doc-${id}`,
  workspaceId: 'ws-1',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const folderRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `folder:${id}`,
  kind: 'folder',
  id,
  name: `folder-${id}`,
  workspaceId: 'ws-1',
  cohortDocs: 2,
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

// The shapes axios rejects with: only `isAxiosError` and `response.status`
// matter to the classifier. `message` is deliberately distinctive so a toast
// that leaks it is caught.
const axiosError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`RAW-TRANSPORT-TEXT ${status}`), { isAxiosError: true, response: { status, data } })

// The pkg/errors envelope the document service writes: { type, message }. A legal hold,
// a declared record and a WORM lock are 423 Locked with these types; the licence write
// gate is also 423 but writes { error: { code, message } }.
const heldEnvelope = (type: string) => ({ type, message: 'document is under legal hold' })
const licenceEnvelope = { error: { code: 'license_locked', message: 'License expired — writes are locked.' } }

// Every call raises its own toast, so the client's generic one is switched off.
const SILENT = { suppressErrorToast: true }

const ADMIN_ROUTES = [restoreFromTrash, purgeFromTrash, purgeFolderFromTrash, emptyTrash] as const

const render = (locationOf?: (row: TrashRow) => TrashLocation) =>
  renderHook(() => useTrashActions(locationOf), { wrapper })

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  vi.clearAllMocks()
  for (const fn of [
    restoreMyTrash,
    restoreFromTrash,
    restoreFolderFromTrash,
    purgeFromTrash,
    purgeFolderFromTrash,
    clearFromMyTrash,
  ]) {
    vi.mocked(fn).mockReset().mockResolvedValue(undefined as never)
  }
  vi.mocked(emptyTrash)
    .mockReset()
    .mockResolvedValue({ purged_folders: 0, purged_documents: 0, skipped: [] })
  asRole('admin')
})

describe('the member path', () => {
  it('restores through the per-user route and never reaches an admin route', async () => {
    asRole('member')
    const { result } = render()

    await act(() => result.current.restore([docRow('a', { mine: true }), docRow('b', { mine: true })]))
    await act(() => result.current.clear([docRow('c', { mine: true })]))
    // Not offered to a member, but even if some caller asked, nothing leaves the browser.
    await act(() => result.current.purge([docRow('d'), folderRow('f')]))
    await act(() => result.current.emptyAll())

    expect(restoreMyTrash).toHaveBeenCalledTimes(2)
    expect(restoreMyTrash).toHaveBeenCalledWith('a', SILENT)
    expect(restoreMyTrash).toHaveBeenCalledWith('b', SILENT)
    expect(clearFromMyTrash).toHaveBeenCalledWith('c', SILENT)
    for (const route of ADMIN_ROUTES) expect(route).not.toHaveBeenCalled()
  })
})

describe('restore', () => {
  it('routes by kind: admin documents, folder cohorts; never the per-user route for an admin', async () => {
    const { result } = render()

    await act(() => result.current.restore([docRow('a'), folderRow('f1'), docRow('b')]))

    expect(restoreFromTrash).toHaveBeenCalledTimes(2)
    expect(restoreFromTrash).toHaveBeenCalledWith('a', SILENT)
    expect(restoreFromTrash).toHaveBeenCalledWith('b', SILENT)
    expect(restoreFolderFromTrash).toHaveBeenCalledWith('f1', SILENT)
    expect(restoreMyTrash).not.toHaveBeenCalled()
  })

  it('an owner takes the admin route too', async () => {
    asRole('owner')
    const { result } = render()
    await act(() => result.current.restore([docRow('a')]))
    expect(restoreFromTrash).toHaveBeenCalledWith('a', SILENT)
  })

  it('never attempts a legacy folder without a cohort', async () => {
    const { result } = render()

    await act(() => result.current.restore([folderRow('legacy', { restorable: false }), docRow('a')]))

    expect(restoreFolderFromTrash).not.toHaveBeenCalled()
    expect(restoreFromTrash).toHaveBeenCalledWith('a', SILENT)
    // One restorable row: a one-row toast, not "2 items".
    expect(notify.success).toHaveBeenCalledTimes(1)
  })

  it('does nothing, and says nothing, when no row is restorable', async () => {
    const { result } = render()
    await act(() => result.current.restore([folderRow('legacy', { restorable: false })]))
    await act(() => result.current.restore([]))

    expect(restoreFolderFromTrash).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.warning).not.toHaveBeenCalled()
  })

  describe('one restored row', () => {
    it('toasts where it went and offers Open, never Undo', async () => {
      const { result } = render(() => ({ workspaceName: 'Legal', folderName: 'Contracts' }))

      await act(() => result.current.restore([docRow('a', { name: 'Q3.xlsx' })]))

      expect(notify.success).toHaveBeenCalledTimes(1)
      const [message, opts] = vi.mocked(notify.success).mock.calls[0]
      expect(message).toBe(`Restored “${isolate('Q3.xlsx')}” to ${isolate('Legal')} › ${isolate('Contracts')}`)
      expect(opts).toEqual({ action: { label: 'Open', onClick: expect.any(Function) } })
      expect(opts).not.toHaveProperty('undo')
    })

    it('Open goes to the restored document in its workspace', async () => {
      const { result } = render(() => ({ workspaceName: 'Legal' }))
      await act(() => result.current.restore([docRow('doc-7', { workspaceId: 'ws-9' })]))

      vi.mocked(notify.success).mock.calls[0][1]!.action!.onClick()

      expect(navigate).toHaveBeenCalledWith({
        to: '/workspaces/$workspaceId/documents/$documentId',
        params: { workspaceId: 'ws-9', documentId: 'doc-7' },
      })
    })

    it('Open goes to the restored folder in its workspace', async () => {
      const { result } = render(() => ({ workspaceName: 'Legal' }))
      await act(() => result.current.restore([folderRow('fo-3', { workspaceId: 'ws-9' })]))

      vi.mocked(notify.success).mock.calls[0][1]!.action!.onClick()

      expect(navigate).toHaveBeenCalledWith({
        to: '/workspaces/$workspaceId',
        params: { workspaceId: 'ws-9' },
        search: { folder: 'fo-3' },
      })
    })

    it('names the workspace alone when the folder cannot be resolved', async () => {
      const { result } = render(() => ({ workspaceName: 'Legal' }))
      await act(() => result.current.restore([docRow('a', { name: 'Q3.xlsx' })]))

      expect(vi.mocked(notify.success).mock.calls[0][0]).toBe(`Restored “${isolate('Q3.xlsx')}” to ${isolate('Legal')}`)
    })

    it.each([
      ['no resolver', undefined],
      ['an empty location', () => ({})],
    ])('says only what came back when the location is unresolved (%s)', async (_label, resolver) => {
      const { result } = render(resolver)
      await act(() => result.current.restore([docRow('a', { name: 'Q3.xlsx' })]))

      const [message, opts] = vi.mocked(notify.success).mock.calls[0]
      expect(message).toBe(`Restored “${isolate('Q3.xlsx')}”`)
      // Still something to open.
      expect(opts?.action?.label).toBe('Open')
    })

    it('the member route offers Open as well', async () => {
      asRole('member')
      const { result } = render(() => ({ workspaceName: 'Legal' }))
      await act(() => result.current.restore([docRow('a', { mine: true })]))
      expect(vi.mocked(notify.success).mock.calls[0][1]?.action?.label).toBe('Open')
    })
  })

  describe('several restored rows', () => {
    it('toasts the count with no action', async () => {
      const { result } = render(() => ({ workspaceName: 'Legal' }))

      await act(() => result.current.restore([docRow('a'), docRow('b'), docRow('c')]))

      expect(notify.success).toHaveBeenCalledTimes(1)
      expect(notify.success).toHaveBeenCalledWith('Restored items: 3')
    })

    it('prints the count through the number formatter (a numeric count, grouped)', async () => {
      const { result } = render()
      const rows = Array.from({ length: 1001 }, (_, i) => docRow(`d${i}`))

      await act(() => result.current.restore(rows))

      expect(notify.success).toHaveBeenCalledWith('Restored items: 1,001')
    })
  })

  describe('failures', () => {
    it('toasts a partial failure as a warning and offers no Open', async () => {
      vi.mocked(restoreFromTrash).mockImplementation(async (id) => {
        if (id === 'bad') throw axiosError(500)
      })
      const { result } = render()

      await act(() => result.current.restore([docRow('good'), docRow('bad')]))

      expect(notify.warning).toHaveBeenCalledTimes(1)
      expect(notify.warning).toHaveBeenCalledWith('Restored 1 of 2; 1 failed.')
      expect(notify.success).not.toHaveBeenCalled()
    })

    it('a lone failing row reports 0 of 1, never the transport text', async () => {
      vi.mocked(restoreFromTrash).mockRejectedValue(axiosError(500))
      const { result } = render()

      await act(() => result.current.restore([docRow('bad')]))

      expect(notify.warning).toHaveBeenCalledWith('Restored 0 of 1; 1 failed.')
      expect(notify.success).not.toHaveBeenCalled()
      expect(JSON.stringify(vi.mocked(notify.warning).mock.calls)).not.toContain('RAW-TRANSPORT-TEXT')
    })

    // The batch keeps only a transport message per row, so the summary has to carry the
    // server's own reason or "Restored 0 of 1; 1 failed." hides why (a held document, a
    // read-only licence, a permission refusal).
    it.each([
      ['a held document (423 LEGAL_HOLD)', 423, heldEnvelope('LEGAL_HOLD'), 'legal hold'],
      ['the licence write gate (423)', 423, licenceEnvelope, 'writes are locked'],
      ['a refusal (403)', 403, { type: 'FORBIDDEN', message: 'not allowed' }, 'permission'],
    ])('a one-row restore refused for %s carries the server’s reason as the description', async (_l, status, data, text) => {
      vi.mocked(restoreFromTrash).mockRejectedValue(axiosError(status, data))
      const { result } = render()

      await act(() => result.current.restore([docRow('held')]))

      const reason = readErrorMessage(axiosError(status, data))
      expect(reason).toContain(text)
      expect(notify.warning).toHaveBeenCalledTimes(1)
      expect(notify.warning).toHaveBeenCalledWith('Restored 0 of 1; 1 failed.', { description: reason })
      expect(JSON.stringify(vi.mocked(notify.warning).mock.calls)).not.toContain('RAW-TRANSPORT-TEXT')
    })

    it('a batch names the reason of the first failure that has one, for the whole batch', async () => {
      vi.mocked(restoreFromTrash).mockImplementation(async (id) => {
        if (id === 'a') throw axiosError(500)
        if (id === 'b') throw axiosError(423, heldEnvelope('LEGAL_HOLD'))
      })
      const { result } = render()

      await act(() => result.current.restore([docRow('a'), docRow('b'), docRow('ok')]))

      expect(notify.warning).toHaveBeenCalledWith('Restored 1 of 3; 2 failed.', {
        description: readErrorMessage(axiosError(423, heldEnvelope('LEGAL_HOLD'))),
      })
    })

    it('formats the figures in the sentence', async () => {
      vi.mocked(restoreFromTrash).mockImplementation(async (id) => {
        if (id.startsWith('bad')) throw axiosError(500)
      })
      const rows = [
        ...Array.from({ length: 1200 }, (_, i) => docRow(`ok${i}`)),
        ...Array.from({ length: 3 }, (_, i) => docRow(`bad${i}`)),
      ]
      const { result } = render()

      await act(() => result.current.restore(rows))

      expect(notify.warning).toHaveBeenCalledWith('Restored 1,200 of 1,203; 3 failed.')
    })
  })
})

describe('purge (admin)', () => {
  it('routes by kind', async () => {
    const { result } = render()

    await act(() => result.current.purge([docRow('a'), folderRow('f1')]))

    expect(purgeFromTrash).toHaveBeenCalledWith('a', SILENT)
    expect(purgeFolderFromTrash).toHaveBeenCalledWith('f1', SILENT)
  })

  it('a clean run is a success toast with no description', async () => {
    const { result } = render()

    await act(() => result.current.purge([docRow('a'), docRow('b')]))

    expect(notify.success).toHaveBeenCalledWith('Permanently deleted 2 of 2')
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it('counts a 409 as skipped and a 500 as failed; the description says how many of each', async () => {
    vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
      if (id === 'held') throw axiosError(409)
      if (id === 'broken') throw axiosError(500)
    })
    const { result } = render()

    await act(() => result.current.purge([docRow('held'), docRow('broken'), docRow('ok')]))

    expect(notify.warning).toHaveBeenCalledTimes(1)
    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 1 of 3', {
      description: 'Skipped (legal hold or retention): 1 · Failed: 1',
    })
    expect(notify.success).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(notify.warning).mock.calls)).not.toContain('RAW-TRANSPORT-TEXT')
  })

  it.each(['LEGAL_HOLD', 'RECORD_DECLARED', 'WORM_LOCKED'])(
    'counts a document refused as %s (423 Locked) as skipped',
    async (type) => {
      vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
        if (id === 'held') throw axiosError(423, heldEnvelope(type))
      })
      const { result } = render()

      await act(() => result.current.purge([docRow('held'), docRow('ok')]))

      expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 1 of 2', {
        description: 'Skipped (legal hold or retention): 1',
      })
    },
  )

  // B-M8: the Trash page and the viewer share one "refused because held" rule (lib/refusals), so a
  // refusal that says so in its message (the gateway's FailedPrecondition shape) is a skip too.
  it.each([
    ['a held document', 'document is under legal hold'],
    ['a declared record', 'document is a declared record; immutable until disposition'],
    ['a WORM lock', 'document is WORM-locked until its retention date'],
  ])('counts %s refused in the gateway shape (400, by its message) as skipped', async (_label, message) => {
    vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
      if (id === 'held') throw axiosError(400, { code: 9, message })
    })
    const { result } = render()

    await act(() => result.current.purge([docRow('held'), docRow('ok')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 1 of 2', {
      description: 'Skipped (legal hold or retention): 1',
    })
  })

  it('a 423 from the licence write gate is a failure, not a skip (and says why)', async () => {
    vi.mocked(purgeFromTrash).mockRejectedValue(axiosError(423, licenceEnvelope))
    const { result } = render()

    await act(() => result.current.purge([docRow('a')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 1', {
      description: 'License expired — writes are locked.',
    })
  })

  it.each([
    ['no body', undefined],
    ['an unknown type', { type: 'SOMETHING_ELSE' }],
    ['a non-string type', { type: 423 }],
  ])('a 423 with %s is a failure', async (_label, data) => {
    vi.mocked(purgeFromTrash).mockRejectedValue(axiosError(423, data))
    const { result } = render()

    await act(() => result.current.purge([docRow('a')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 1')
  })

  it('a refused folder purge is skipped the same way', async () => {
    vi.mocked(purgeFolderFromTrash).mockRejectedValue(axiosError(409))
    const { result } = render()

    await act(() => result.current.purge([folderRow('f1'), folderRow('f2')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 2', {
      description: 'Skipped (legal hold or retention): 2',
    })
  })

  it('a failure alone has no skipped description', async () => {
    vi.mocked(purgeFromTrash).mockRejectedValue(axiosError(500))
    const { result } = render()

    await act(() => result.current.purge([docRow('a')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 1')
  })

  it('a failure alone carries the server’s reason, without a count line', async () => {
    vi.mocked(purgeFromTrash).mockRejectedValue(axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' }))
    const { result } = render()

    await act(() => result.current.purge([docRow('a'), docRow('b')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 2', {
      description: readErrorMessage(axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' })),
    })
  })

  it('states both counts when some rows were skipped AND some failed', async () => {
    vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
      if (id.startsWith('held')) throw axiosError(409)
      if (id.startsWith('broken')) throw axiosError(500)
    })
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => docRow(`ok${i}`)),
      docRow('held1'),
      docRow('held2'),
      docRow('broken1'),
      docRow('broken2'),
    ]
    const { result } = render()

    await act(() => result.current.purge(rows))

    expect(notify.warning).toHaveBeenCalledTimes(1)
    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 6 of 10', {
      description: 'Skipped (legal hold or retention): 2 · Failed: 2',
    })
  })

  it('adds the server’s reason after the counts when rows were skipped and failed', async () => {
    vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
      if (id === 'held') throw axiosError(409)
      if (id === 'broken') throw axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' })
    })
    const { result } = render()

    await act(() => result.current.purge([docRow('held'), docRow('broken'), docRow('ok')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 1 of 3', {
      description: `Skipped (legal hold or retention): 1 · Failed: 1 · ${readErrorMessage(axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' }))}`,
    })
  })

  it('does not read a status out of a message: a plain Error that says 409 is a failure', async () => {
    vi.mocked(purgeFromTrash).mockRejectedValue(new Error('Request failed with status code 409'))
    const { result } = render()

    await act(() => result.current.purge([docRow('a')]))

    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 0 of 1')
  })
})

// A folder's cascade (restore or purge) acts on the documents deleted with it. A document of that
// cohort handled AFTER its folder can answer 404 and be counted as a failure that never happened,
// so documents go first, and folders only once every document call has finished.
describe('mixed folder and document batches', () => {
  const trace = () => {
    const log: string[] = []
    const note = (kind: string) => async (id: string) => {
      log.push(`start ${kind} ${id}`)
      await new Promise((r) => setTimeout(r, 5))
      log.push(`end ${kind} ${id}`)
    }
    return { log, note }
  }

  it('restores every document before the first folder', async () => {
    const { log, note } = trace()
    vi.mocked(restoreFromTrash).mockImplementation(note('doc') as never)
    vi.mocked(restoreFolderFromTrash).mockImplementation(note('folder') as never)
    const { result } = render()

    await act(() =>
      result.current.restore([folderRow('f1'), docRow('a'), folderRow('f2'), docRow('b'), docRow('c')]),
    )

    const firstFolder = log.findIndex((l) => l.startsWith('start folder'))
    const lastDocEnd = log.map((l, i) => (l.startsWith('end doc') ? i : -1)).reduce((a, b) => Math.max(a, b))
    expect(firstFolder).toBeGreaterThan(lastDocEnd)
    expect(log.filter((l) => l.startsWith('start folder')).map((l) => l.split(' ')[2])).toEqual(['f1', 'f2'])
    expect(notify.success).toHaveBeenCalledWith('Restored items: 5')
  })

  it('purges every document before the first folder', async () => {
    const { log, note } = trace()
    vi.mocked(purgeFromTrash).mockImplementation(note('doc') as never)
    vi.mocked(purgeFolderFromTrash).mockImplementation(note('folder') as never)
    const { result } = render()

    await act(() => result.current.purge([folderRow('f1'), docRow('a'), docRow('b'), folderRow('f2')]))

    const firstFolder = log.findIndex((l) => l.startsWith('start folder'))
    const lastDocEnd = log.map((l, i) => (l.startsWith('end doc') ? i : -1)).reduce((a, b) => Math.max(a, b))
    expect(firstFolder).toBeGreaterThan(lastDocEnd)
    expect(notify.success).toHaveBeenCalledWith('Permanently deleted 4 of 4')
  })

  it('purges a folder only after the document deleted with it has been purged', async () => {
    const deleted = new Set<string>()
    vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
      deleted.add(id)
    })
    vi.mocked(purgeFolderFromTrash).mockImplementation(async () => {
      expect(deleted.has('cohort-doc')).toBe(true)
      return { folders_deleted: 1, documents_deleted: 0 }
    })
    const { result } = render()

    await act(() => result.current.purge([folderRow('f1'), docRow('cohort-doc')]))

    expect(notify.success).toHaveBeenCalledWith('Permanently deleted 2 of 2')
  })
})

describe('clear (Remove from my trash)', () => {
  it('calls the per-user route per document and keeps the honest description', async () => {
    asRole('member')
    const { result } = render()

    await act(() => result.current.clear([docRow('a', { mine: true }), docRow('b', { mine: true })]))

    expect(clearFromMyTrash).toHaveBeenCalledTimes(2)
    expect(clearFromMyTrash).toHaveBeenCalledWith('a', SILENT)
    expect(clearFromMyTrash).toHaveBeenCalledWith('b', SILENT)
    expect(notify.success).toHaveBeenCalledWith('Removed from your trash', {
      description: 'An administrator can still recover it if you need it back.',
    })
  })

  it('works for an admin on their own document, through the same per-user route', async () => {
    const { result } = render()
    await act(() => result.current.clear([docRow('a', { mine: true })]))
    expect(clearFromMyTrash).toHaveBeenCalledWith('a', SILENT)
    for (const route of ADMIN_ROUTES) expect(route).not.toHaveBeenCalled()
  })

  it('leaves a document that is not in the viewer’s own trash alone', async () => {
    const { result } = render()

    await act(() => result.current.clear([docRow('theirs'), docRow('mine', { mine: true })]))

    expect(clearFromMyTrash).toHaveBeenCalledTimes(1)
    expect(clearFromMyTrash).toHaveBeenCalledWith('mine', SILENT)

    vi.clearAllMocks()
    await act(() => result.current.clear([docRow('theirs')]))
    expect(clearFromMyTrash).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('leaves folder rows alone (the per-user route takes a document id)', async () => {
    const { result } = render()
    await act(() => result.current.clear([folderRow('f1'), docRow('a', { mine: true })]))
    expect(clearFromMyTrash).toHaveBeenCalledTimes(1)
    expect(clearFromMyTrash).toHaveBeenCalledWith('a', SILENT)
  })

  it('a failure raises the catalogue error and no success toast', async () => {
    vi.mocked(clearFromMyTrash).mockRejectedValue(axiosError(500))
    const { result } = render()

    await act(() => result.current.clear([docRow('a', { mine: true })]))

    expect(notify.error).toHaveBeenCalledWith("Couldn't remove that item")
    expect(notify.success).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(notify.error).mock.calls)).not.toContain('RAW-TRANSPORT-TEXT')
  })

  it('a failure carries the server’s reason as the error’s description', async () => {
    vi.mocked(clearFromMyTrash).mockRejectedValue(axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' }))
    const { result } = render()

    await act(() => result.current.clear([docRow('a', { mine: true })]))

    expect(notify.error).toHaveBeenCalledWith("Couldn't remove that item", {
      description: readErrorMessage(axiosError(403, { type: 'FORBIDDEN', message: 'not allowed' })),
    })
  })

  it('a partial failure reports both what went and what did not', async () => {
    vi.mocked(clearFromMyTrash).mockImplementation(async (id) => {
      if (id === 'bad') throw axiosError(500)
    })
    const { result } = render()

    await act(() => result.current.clear([docRow('ok', { mine: true }), docRow('bad', { mine: true })]))

    expect(notify.success).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledTimes(1)
  })
})

describe('emptyAll (admin)', () => {
  it('a clean run is a success toast', async () => {
    vi.mocked(emptyTrash).mockResolvedValue({ purged_folders: 2, purged_documents: 1200, skipped: [] })
    const { result } = render()

    await act(() => result.current.emptyAll())

    expect(notify.success).toHaveBeenCalledWith('Emptied the trash: 2 folders and 1,200 documents deleted')
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it('with skipped items it warns and says how many were kept', async () => {
    vi.mocked(emptyTrash).mockResolvedValue({
      purged_folders: 1,
      purged_documents: 4,
      skipped: [
        { id: 'x', type: 'document', reason: 'legal_hold' },
        { id: 'y', type: 'folder', reason: 'retention' },
      ],
    })
    const { result } = render()

    await act(() => result.current.emptyAll())

    expect(notify.warning).toHaveBeenCalledWith('Emptied the trash: 1 folders and 4 documents deleted', {
      description: 'Skipped (legal hold or retention): 2',
    })
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('a rejected call raises an error toast from the catalogue, not the transport text', async () => {
    vi.mocked(emptyTrash).mockRejectedValue(axiosError(500))
    const { result } = render()

    await act(() => result.current.emptyAll())

    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(vi.mocked(notify.error).mock.calls[0][0]).toBe("Couldn't empty the trash")
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a rejected call still refreshes the lists (the trash may have changed)', async () => {
    vi.mocked(emptyTrash).mockRejectedValue(axiosError(500))
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = render()

    await act(() => result.current.emptyAll())

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-trash'] })
  })
})

describe('refreshing', () => {
  const calls: [string, (r: ReturnType<typeof render>['result']['current']) => Promise<void>][] = [
    ['restore', (a) => a.restore([docRow('a')])],
    ['purge', (a) => a.purge([docRow('a'), folderRow('f')])],
    ['clear', (a) => a.clear([docRow('a', { mine: true })])],
    ['emptyAll', (a) => a.emptyAll()],
  ]

  it.each(calls)('%s invalidates trash, documents and folders', async (_name, run) => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = render()

    await act(() => run(result.current))

    for (const queryKey of [['my-trash'], ['admin-trash'], ['admin-trash-folders'], ['documents'], ['folders']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
  })

  it('refreshes after a failure too, since some rows may have moved', async () => {
    vi.mocked(restoreFromTrash).mockRejectedValue(axiosError(500))
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = render()

    await act(() => result.current.restore([docRow('a')]))

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-trash'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] })
  })
})

describe('the client’s own error toast', () => {
  it('is switched off for every call, so a failing batch raises one summary, not one toast per row', async () => {
    const { result } = render()
    await act(() => result.current.restore([docRow('d'), folderRow('f')]))
    await act(() => result.current.purge([docRow('d'), folderRow('f')]))
    await act(() => result.current.clear([docRow('d', { mine: true })]))
    await act(() => result.current.emptyAll())

    expect(restoreFromTrash).toHaveBeenCalledWith('d', SILENT)
    expect(restoreFolderFromTrash).toHaveBeenCalledWith('f', SILENT)
    expect(purgeFromTrash).toHaveBeenCalledWith('d', SILENT)
    expect(purgeFolderFromTrash).toHaveBeenCalledWith('f', SILENT)
    expect(clearFromMyTrash).toHaveBeenCalledWith('d', SILENT)
    expect(emptyTrash).toHaveBeenCalledWith(SILENT)
  })

  it('is switched off on the member route too', async () => {
    asRole('member')
    const { result } = render()
    await act(() => result.current.restore([docRow('d', { mine: true })]))
    expect(restoreMyTrash).toHaveBeenCalledWith('d', SILENT)
  })
})

describe('identity', () => {
  it('keeps the action functions, and the object holding them, stable while idle', () => {
    const { result, rerender } = renderHook(({ loc }) => useTrashActions(loc), {
      wrapper,
      initialProps: { loc: (): TrashLocation => ({}) },
    })
    const first = result.current

    // A new resolver every render is what useTrashLocations hands out.
    rerender({ loc: () => ({ workspaceName: 'Legal' }) })
    rerender({ loc: () => ({ workspaceName: 'Legal' }) })

    expect(result.current.restore).toBe(first.restore)
    expect(result.current.purge).toBe(first.purge)
    expect(result.current.clear).toBe(first.clear)
    expect(result.current.emptyAll).toBe(first.emptyAll)
    expect(result.current).toBe(first)
  })

  it('still reads the newest location resolver when it toasts', async () => {
    const { result, rerender } = renderHook(({ loc }) => useTrashActions(loc), {
      wrapper,
      initialProps: { loc: (): TrashLocation => ({}) },
    })
    rerender({ loc: () => ({ workspaceName: 'Legal' }) })

    await act(() => result.current.restore([docRow('a', { name: 'Q3.xlsx' })]))

    expect(vi.mocked(notify.success).mock.calls[0][0]).toBe(`Restored “${isolate('Q3.xlsx')}” to ${isolate('Legal')}`)
  })

  it('changes the object when busy flips, and only then', async () => {
    let finish: () => void = () => {}
    vi.mocked(restoreFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const { result } = render()
    const idle = result.current

    let pending!: Promise<void>
    act(() => {
      pending = result.current.restore([docRow('a')])
    })
    expect(result.current).not.toBe(idle)
    expect(result.current.restore).toBe(idle.restore)

    await act(async () => {
      finish()
      await pending
    })
    expect(result.current.busy).toBe(false)
  })
})

describe('working state', () => {
  it('is busy while a batch runs and idle again afterwards', async () => {
    let finish: () => void = () => {}
    vi.mocked(restoreFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const { result } = render()
    expect(result.current.busy).toBe(false)

    let pending!: Promise<void>
    act(() => {
      pending = result.current.restore([docRow('a')])
    })
    expect(result.current.busy).toBe(true)

    await act(async () => {
      finish()
      await pending
    })
    expect(result.current.busy).toBe(false)
  })

  describe('per-row working state (spec 7.7: only the row whose call runs waits)', () => {
    const gated = (fn: typeof restoreFromTrash) => {
      const gates = new Map<string, () => void>()
      vi.mocked(fn).mockImplementation(
        (id: string) =>
          new Promise<void>((resolve) => {
            gates.set(id, resolve)
          }) as never,
      )
      return gates
    }

    it('starts empty and lists the rows of the running action, then empties again', async () => {
      const gates = gated(restoreFromTrash)
      const { result } = render()
      expect([...result.current.inFlight]).toEqual([])

      let pending!: Promise<void>
      act(() => {
        pending = result.current.restore([docRow('a'), docRow('b')])
      })
      expect([...result.current.inFlight].sort()).toEqual(['doc:a', 'doc:b'])
      expect(result.current.inFlight.has('doc:c')).toBe(false)

      await act(async () => {
        gates.forEach((release) => release())
        await pending
      })
      expect(result.current.inFlight.size).toBe(0)
      expect(result.current.busy).toBe(false)
    })

    it('holds a row until EVERY action that touches it has finished', async () => {
      const gates = gated(restoreFromTrash)
      const { result } = render()

      let first!: Promise<void>
      let second!: Promise<void>
      act(() => {
        first = result.current.restore([docRow('a')])
      })
      await vi.waitFor(() => expect(gates.size).toBe(1))
      const releaseFirst = gates.get('a')!
      act(() => {
        second = result.current.restore([docRow('a'), docRow('b')])
      })
      expect([...result.current.inFlight].sort()).toEqual(['doc:a', 'doc:b'])

      await act(async () => {
        releaseFirst()
        await first
      })
      // The second action still holds both rows.
      expect([...result.current.inFlight].sort()).toEqual(['doc:a', 'doc:b'])

      await act(async () => {
        gates.forEach((release) => release())
        await second
      })
      expect(result.current.inFlight.size).toBe(0)
    })

    it('leaves out the rows an action will not touch (a folder with no cohort is never restored)', async () => {
      const gates = gated(restoreFromTrash)
      const { result } = render()
      let pending!: Promise<void>
      act(() => {
        pending = result.current.restore([docRow('a'), folderRow('legacy', { restorable: false })])
      })
      expect([...result.current.inFlight]).toEqual(['doc:a'])
      await act(async () => {
        gates.forEach((release) => release())
        await pending
      })
    })

    it('names only the member’s own documents for a clear', async () => {
      asRole('member')
      let release: () => void = () => {}
      vi.mocked(clearFromMyTrash).mockImplementation(() => new Promise<void>((resolve) => (release = resolve)))
      const { result } = render()
      let pending!: Promise<void>
      act(() => {
        pending = result.current.clear([docRow('mine', { mine: true }), docRow('theirs', { mine: false })])
      })
      expect([...result.current.inFlight]).toEqual(['doc:mine'])
      await act(async () => {
        release()
        await pending
      })
    })

    it('is busy for Empty trash without naming a row', async () => {
      let release: (v: unknown) => void = () => {}
      vi.mocked(emptyTrash).mockImplementation(() => new Promise((resolve) => (release = resolve)) as never)
      const { result } = render()
      let pending!: Promise<void>
      act(() => {
        pending = result.current.emptyAll()
      })
      expect(result.current.busy).toBe(true)
      expect(result.current.inFlight.size).toBe(0)
      await act(async () => {
        release({ purged_folders: 0, purged_documents: 0, skipped: [] })
        await pending
      })
    })
  })

  it('runs at most five calls at once', async () => {
    let running = 0
    let peak = 0
    const gates: (() => void)[] = []
    vi.mocked(restoreFromTrash).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          running++
          peak = Math.max(peak, running)
          gates.push(() => {
            running--
            resolve()
          })
        }),
    )
    const { result } = render()

    let pending!: Promise<void>
    act(() => {
      pending = result.current.restore(Array.from({ length: 12 }, (_, i) => docRow(`d${i}`)))
    })
    await vi.waitFor(() => expect(gates).toHaveLength(5))
    expect(running).toBe(5)

    // Let the calls finish one at a time; each finished call lets the next start.
    await act(async () => {
      for (let released = 0; released < 12; released++) {
        await vi.waitFor(() => expect(gates.length).toBeGreaterThan(released))
        gates[released]()
      }
      await pending
    })

    expect(peak).toBe(5)
    expect(restoreFromTrash).toHaveBeenCalledTimes(12)
  })
})

describe('Arabic', () => {
  it('speaks the catalogue: plural forms, pre-formatted figures, no stray English', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
        if (id.startsWith('held')) throw axiosError(409)
      })
      const { result } = render()

      await act(() =>
        result.current.purge([docRow('held1'), docRow('held2'), docRow('held3'), docRow('ok')]),
      )

      expect(notify.warning).toHaveBeenCalledWith(
        arCommon.trash.purged_many.replace('{{done}}', '1').replace('{{total}}', '4'),
        { description: arCommon.trash.purged_skipped_few.replace('{{count, number}}', '3') },
      )
      expect(JSON.stringify(vi.mocked(notify.warning).mock.calls)).not.toMatch(/\{\{|trash\./)
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })

  it('says how many failed next to how many were skipped, in the catalogue’s words', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      vi.mocked(purgeFromTrash).mockImplementation(async (id) => {
        if (id.startsWith('held')) throw axiosError(409)
        if (id.startsWith('broken')) throw axiosError(500)
      })
      const { result } = render()

      await act(() => result.current.purge([docRow('held1'), docRow('broken1'), docRow('broken2'), docRow('ok')]))

      expect(notify.warning).toHaveBeenCalledWith(
        arCommon.trash.purged_many.replace('{{done}}', '1').replace('{{total}}', '4'),
        {
          description: `${arCommon.trash.purged_skipped_one.replace('{{count, number}}', '1')} · ${arCommon.trash.purged_failed.replace('{{count, number}}', '2')}`,
        },
      )
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})
