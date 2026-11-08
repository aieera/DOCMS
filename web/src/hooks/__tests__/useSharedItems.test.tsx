// useSharedItems is the one place that knows where Shared-with-me comes from today:
// /permissions/mine + getDocument per document, and /folders/shared-with-me.
// The tests pin its contract with the API layer mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import type { ReactNode } from 'react'

vi.mock('@/api/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/permissions')>()),
  getMyGrants: vi.fn(),
}))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getDocument: vi.fn(),
}))
vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getSharedWithMe: vi.fn(),
  getWorkspaces: vi.fn(),
}))
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  listUserDirectory: vi.fn(),
}))

import { getDocument } from '@/api/documents'
import { listUserDirectory } from '@/api/auth'
import { getMyGrants, type Permission } from '@/api/permissions'
import { getSharedWithMe, getWorkspaces, type SharedFolder } from '@/api/workspaces'
import { useSharedItems } from '@/hooks/useSharedItems'
import { useAuthStore } from '@/store/authStore'
import type { Document } from '@/types/api'

const mockedGrants = vi.mocked(getMyGrants)
const mockedDocument = vi.mocked(getDocument)
const mockedFolders = vi.mocked(getSharedWithMe)
const mockedWorkspaces = vi.mocked(getWorkspaces)
const mockedDirectory = vi.mocked(listUserDirectory)

function grant(resourceId: string, over: Partial<Permission> = {}): Permission {
  return {
    id: `g-${resourceId}-${over.capability ?? 'view'}`,
    resource_type: 'document',
    resource_id: resourceId,
    principal_type: 'user',
    principal_id: 'u-me',
    capability: 'view',
    granted_by: 'u-ada',
    granted_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

function doc(id: string, over: Partial<Document> = {}): Document {
  return {
    id,
    tenant_id: 't-1',
    workspace_id: 'ws-1',
    title: `Doc ${id}`,
    lifecycle_state: 'active',
    mime_type: 'application/pdf',
    total_size_bytes: '2048' as unknown as number, // the gateway sends int64 as a string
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

/** `n` document grants named d0..d(n-1); d0 is the oldest and d(n-1) the newest,
 *  handed over in a scrambled order so only the timestamps say which is newest
 *  (7 is coprime with 23, 50 and 60, so the stride visits every grant once). */
function manyGrants(n: number): Permission[] {
  const all = Array.from({ length: n }, (_, i) =>
    grant(`d${i}`, { granted_at: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() }),
  )
  return all.map((_, k) => all[(k * 7) % n])
}

/** A failed gateway call: an AxiosError that carries the response status. */
function httpError(status: number): AxiosError {
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    statusText: '',
    data: {},
    headers: {},
    config: {} as never,
  })
}

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const DIRECTORY = [
  { id: 'u-ada', display_name: 'Ada Lovelace', email: 'ada@example.com' },
  { id: 'u-grace', display_name: '', email: 'grace@example.com' },
]

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mockedGrants.mockReset().mockResolvedValue([])
  mockedDocument.mockReset().mockImplementation(async (id: string) => doc(id))
  mockedFolders.mockReset().mockResolvedValue([])
  mockedWorkspaces.mockReset().mockResolvedValue([{ id: 'ws-1', name: 'Legal' }] as never)
  mockedDirectory.mockReset().mockResolvedValue(DIRECTORY)
  useAuthStore.setState({
    user: { id: 'u-me', email: 'me@example.com', role: 'member', tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })
})
afterEach(() => {
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false })
})

describe('useSharedItems: the 50-document cap', () => {
  it('slices to the 50 NEWEST grants before fetching: getDocument is called with exactly those ids and capped is true', async () => {
    mockedGrants.mockResolvedValue(manyGrants(60))
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const fetched = mockedDocument.mock.calls.map((c) => c[0]).sort()
    const newest50 = Array.from({ length: 50 }, (_, i) => `d${10 + i}`).sort()
    expect(fetched).toEqual(newest50) // d10..d59: none of the ten oldest, each once
    expect(result.current.capped).toBe(true)
    expect(result.current.items).toHaveLength(50)
    // newest first, all the way down
    expect(result.current.items[0].id).toBe('d59')
    expect(result.current.items[49].id).toBe('d10')
    expect(result.current.counts.documents).toBe(50)
  })

  it('is not capped at exactly 50 unique documents, even with extra grants on the same ones', async () => {
    const grants = manyGrants(50)
    mockedGrants.mockResolvedValue([...grants, ...grants.map((g) => ({ ...g, id: `${g.id}-2`, capability: 'edit' }))])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockedDocument).toHaveBeenCalledTimes(50)
    expect(result.current.capped).toBe(false)
    expect(result.current.items).toHaveLength(50)
    expect(result.current.items.every((i) => i.access === 'edit')).toBe(true)
  })

  it('asks for each document without the client toast', async () => {
    mockedGrants.mockResolvedValue([grant('d1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockedDocument).toHaveBeenCalledWith('d1', { suppressErrorToast: true })
  })

  it('never more than 5 getDocument calls in flight', async () => {
    mockedGrants.mockResolvedValue(manyGrants(23))
    let inFlight = 0
    let peak = 0
    mockedDocument.mockImplementation(async (id: string) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 4))
      inFlight--
      return doc(id)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockedDocument).toHaveBeenCalledTimes(23)
    expect(peak).toBe(5)
    expect(result.current.items).toHaveLength(23)
  })
})

describe('useSharedItems: failures are reported by the page, not by toasts', () => {
  it('asks for the grants and the folder list without the client toast, as it does for each document', async () => {
    mockedGrants.mockResolvedValue([grant('d1')])
    mockedFolders.mockResolvedValue([folder('f1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockedGrants).toHaveBeenCalledWith({ suppressErrorToast: true })
    expect(mockedFolders).toHaveBeenCalledWith({ suppressErrorToast: true })
  })
})

describe('useSharedItems: documents that fail to load', () => {
  it('a grant whose getDocument rejects is dropped, not shown and not an error', async () => {
    mockedGrants.mockResolvedValue([
      grant('d-ok', { granted_at: '2026-10-03T00:00:00Z' }),
      grant('d-gone', { granted_at: '2026-10-02T00:00:00Z' }),
      grant('d-ok2', { granted_at: '2026-10-01T00:00:00Z' }),
    ])
    mockedDocument.mockImplementation(async (id: string) => {
      if (id === 'd-gone') throw new Error('not found')
      return doc(id)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.items.map((i) => i.id)).toEqual(['d-ok', 'd-ok2'])
    expect(result.current.docsFailed).toBe(false)
    expect(result.current.bothFailed).toBe(false)
    expect(result.current.counts.documents).toBe(2)
  })

  // A document that is gone or unreadable (404, 403) is the reader's stale grant, not a
  // fault. A document source that cannot be reached at all is one: with every request
  // failing the same way the page would otherwise read "Nothing shared yet".
  it('every getDocument failing with a 5xx → docsFailed (the page shows its banner and Retry)', async () => {
    mockedGrants.mockResolvedValue([grant('d1'), grant('d2'), grant('d3')])
    mockedFolders.mockResolvedValue([folder('f1')])
    mockedDocument.mockImplementation(async () => {
      throw httpError(503)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(true)
    expect(result.current.foldersFailed).toBe(false)
    expect(result.current.items.map((i) => i.key)).toEqual(['folder:f1']) // the other source still renders
    expect(result.current.counts.documents).toBeUndefined() // unknown, not 0
  })

  it('every getDocument failing without a response (the network is down) → docsFailed', async () => {
    mockedGrants.mockResolvedValue([grant('d1'), grant('d2')])
    mockedDocument.mockImplementation(async () => {
      throw new AxiosError('Network Error', 'ERR_NETWORK')
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(true)
  })

  it('a mix of 5xx and 404 is dropped like any stale grant: no banner', async () => {
    mockedGrants.mockResolvedValue([grant('d1'), grant('d2'), grant('d3')])
    mockedDocument.mockImplementation(async (id: string) => {
      throw httpError(id === 'd1' ? 500 : 404)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(false)
    expect(result.current.items).toEqual([])
    expect(result.current.counts.documents).toBe(0)
  })

  it('every getDocument answered 404 or 403 → dropped, loaded and empty, no banner', async () => {
    mockedGrants.mockResolvedValue([grant('d1'), grant('d2')])
    mockedDocument.mockImplementation(async (id: string) => {
      throw httpError(id === 'd1' ? 404 : 403)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(false)
    expect(result.current.counts.documents).toBe(0)
  })

  it('some documents loading while others 5xx keeps the loaded rows and shows no banner', async () => {
    mockedGrants.mockResolvedValue([grant('d1'), grant('d2')])
    mockedDocument.mockImplementation(async (id: string) => {
      if (id === 'd2') throw httpError(500)
      return doc(id)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(false)
    expect(result.current.items.map((i) => i.id)).toEqual(['d1'])
  })

  it('no grants at all is an empty, loaded source, not a failure', async () => {
    mockedGrants.mockResolvedValue([])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(false)
    expect(result.current.counts.documents).toBe(0)
  })

  it('an error that is not an HTTP one (a bug, not an outage) is dropped, not reported as a failed source', async () => {
    mockedGrants.mockResolvedValue([grant('d1')])
    mockedDocument.mockRejectedValue(new TypeError('x is undefined'))
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(false)
  })

  it('a dropped document still counts toward the cap: 60 grants with one stale shows 49 and says capped', async () => {
    mockedGrants.mockResolvedValue(manyGrants(60))
    mockedDocument.mockImplementation(async (id: string) => {
      if (id === 'd30') throw new Error('not found')
      return doc(id)
    })
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.items).toHaveLength(49)
    expect(result.current.capped).toBe(true)
  })
})

describe('useSharedItems: the two sources', () => {
  it('docs failing while folders succeed → docsFailed true, folder items still returned, bothFailed false', async () => {
    mockedGrants.mockRejectedValue(new Error('policy down'))
    mockedFolders.mockResolvedValue([folder('f1'), folder('f2', { granted_via: 'group' })])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(true)
    expect(result.current.foldersFailed).toBe(false)
    expect(result.current.bothFailed).toBe(false)
    expect(result.current.items.map((i) => i.key).sort()).toEqual(['folder:f1', 'folder:f2'])
    expect(result.current.counts.folders).toBe(2)
    expect(result.current.counts.documents).toBeUndefined() // unknown, not 0
  })

  it('folders failing while docs succeed → foldersFailed true, document items still returned', async () => {
    mockedGrants.mockResolvedValue([grant('d1')])
    mockedFolders.mockRejectedValue(new Error('document service down'))
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.foldersFailed).toBe(true)
    expect(result.current.docsFailed).toBe(false)
    expect(result.current.bothFailed).toBe(false)
    expect(result.current.items.map((i) => i.key)).toEqual(['doc:d1'])
    expect(result.current.counts).toEqual({ documents: 1, folders: undefined })
  })

  it('both failing → bothFailed', async () => {
    mockedGrants.mockRejectedValue(new Error('policy down'))
    mockedFolders.mockRejectedValue(new Error('document service down'))
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.docsFailed).toBe(true)
    expect(result.current.foldersFailed).toBe(true)
    expect(result.current.bothFailed).toBe(true)
    expect(result.current.items).toEqual([])
    expect(result.current.counts).toEqual({ documents: undefined, folders: undefined })
  })

  it('merges documents and folders, newest first, and keeps the cache keys other code may share', async () => {
    mockedGrants.mockResolvedValue([grant('d1', { granted_at: '2026-10-05T00:00:00Z' })])
    mockedFolders.mockResolvedValue([
      folder('f-new', { granted_at: '2026-10-09T00:00:00Z' }),
      folder('f-old', { granted_at: '2026-10-01T00:00:00Z' }),
    ])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.items.map((i) => i.key)).toEqual(['folder:f-new', 'doc:d1', 'folder:f-old'])
    expect(result.current.counts).toEqual({ documents: 1, folders: 2 })
    expect(client.getQueryData(['shared-with-me'])).toHaveLength(2) // useSharedWithMe()'s cache, untouched
    expect(client.getQueryState(['shared-with-me', 'documents'])?.status).toBe('success')
  })
})

describe('useSharedItems: names', () => {
  it('sharer names come from the directory; an id it cannot resolve leaves sharedByName undefined', async () => {
    mockedGrants.mockResolvedValue([
      grant('d1', { granted_by: 'u-ada', granted_at: '2026-10-03T00:00:00Z' }),
      grant('d2', { granted_by: 'u-grace', granted_at: '2026-10-02T00:00:00Z' }),
      grant('d3', { granted_by: 'u-nobody', granted_at: '2026-10-01T00:00:00Z' }),
    ])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() =>
      expect(result.current.items.find((i) => i.id === 'd1')?.sharedByName).toBe('Ada Lovelace'),
    )

    const byId = Object.fromEntries(result.current.items.map((i) => [i.id, i]))
    expect(byId.d2.sharedByName).toBe('grace@example.com') // blank display name falls back to the email
    expect(byId.d3.sharedByName).toBeUndefined()
    expect(byId.d3.sharedById).toBe('u-nobody') // the id is kept for the people filter
  })

  it('names the signed-in user "You"', async () => {
    mockedGrants.mockResolvedValue([grant('d1', { granted_by: 'u-me' })])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.items[0]?.sharedByName).toBe('You'))
  })

  it('workspace name is absent for a workspace the viewer is not a member of', async () => {
    mockedGrants.mockResolvedValue([
      grant('d-in', { granted_at: '2026-10-02T00:00:00Z' }),
      grant('d-out', { granted_at: '2026-10-01T00:00:00Z' }),
    ])
    mockedDocument.mockImplementation(async (id: string) =>
      doc(id, { workspace_id: id === 'd-out' ? 'ws-elsewhere' : 'ws-1' }),
    )
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() =>
      expect(result.current.items.find((i) => i.id === 'd-in')?.workspaceName).toBe('Legal'),
    )

    const out = result.current.items.find((i) => i.id === 'd-out')!
    expect(out.workspaceId).toBe('ws-elsewhere')
    expect(out.workspaceName).toBeUndefined()
  })

  it('uses the workspace name the folder source already carries', async () => {
    mockedWorkspaces.mockResolvedValue([])
    mockedFolders.mockResolvedValue([folder('f1', { workspace: { id: 'ws-9', name: 'Finance' } })])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.items).toHaveLength(1))
    expect(result.current.items[0].workspaceName).toBe('Finance')
  })

  it('converts the gateway string size to a number', async () => {
    mockedGrants.mockResolvedValue([grant('d1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.items).toHaveLength(1))
    expect(result.current.items[0].sizeBytes).toBe(2048)
  })
})

describe('useSharedItems: counts and loading', () => {
  it('counts are undefined while a source is loading (never 0)', async () => {
    mockedGrants.mockReturnValue(new Promise(() => {})) // the document source never settles
    mockedFolders.mockResolvedValue([folder('f1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    expect(result.current.isLoading).toBe(true)
    expect(result.current.counts).toEqual({ documents: undefined, folders: undefined })

    await waitFor(() => expect(result.current.counts.folders).toBe(1))
    expect(result.current.counts.documents).toBeUndefined()
    expect(result.current.isLoading).toBe(true) // documents are still on their way
    expect(result.current.items.map((i) => i.key)).toEqual(['folder:f1']) // rows arrive as sources settle
  })

  it('a source that loaded empty counts 0', async () => {
    const { result } = renderHook(() => useSharedItems(), { wrapper })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.counts).toEqual({ documents: 0, folders: 0 })
    expect(result.current.items).toEqual([])
    expect(result.current.capped).toBe(false)
  })
})

describe('useSharedItems: retry', () => {
  it('refetches only the source that failed', async () => {
    mockedGrants.mockRejectedValueOnce(new Error('policy down')).mockResolvedValue([grant('d1')])
    mockedFolders.mockResolvedValue([folder('f1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })
    await waitFor(() => expect(result.current.docsFailed).toBe(true))

    act(() => result.current.retry())

    await waitFor(() => expect(result.current.docsFailed).toBe(false))
    expect(mockedGrants).toHaveBeenCalledTimes(2)
    expect(mockedFolders).toHaveBeenCalledTimes(1)
    expect(result.current.items.map((i) => i.key).sort()).toEqual(['doc:d1', 'folder:f1'])
  })

  it('refetches the folder source when that is the one that failed', async () => {
    mockedFolders.mockRejectedValueOnce(new Error('down')).mockResolvedValue([folder('f1')])
    const { result } = renderHook(() => useSharedItems(), { wrapper })
    await waitFor(() => expect(result.current.foldersFailed).toBe(true))

    act(() => result.current.retry())

    await waitFor(() => expect(result.current.foldersFailed).toBe(false))
    expect(mockedFolders).toHaveBeenCalledTimes(2)
    expect(mockedGrants).toHaveBeenCalledTimes(1)
  })

  it('refetches both when both failed', async () => {
    mockedGrants.mockRejectedValueOnce(new Error('a')).mockResolvedValue([])
    mockedFolders.mockRejectedValueOnce(new Error('b')).mockResolvedValue([])
    const { result } = renderHook(() => useSharedItems(), { wrapper })
    await waitFor(() => expect(result.current.bothFailed).toBe(true))

    act(() => result.current.retry())

    await waitFor(() => expect(result.current.bothFailed).toBe(false))
    expect(mockedGrants).toHaveBeenCalledTimes(2)
    expect(mockedFolders).toHaveBeenCalledTimes(2)
    expect(result.current.docsFailed).toBe(false)
    expect(result.current.foldersFailed).toBe(false)
  })
})
