// Who else has the document open (spec §6). `usePresence` is the one Yjs connection per viewer
// (PF-12): it publishes the signed-in user and lists the others, one entry per user id. The strip
// (`ViewerPresence`) only reads what the viewer's context carries.
import { act, renderHook, screen } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { useAuthStore } from '@/store/authStore'
import { fixtures } from '@/test/mocks/handlers'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { YDocHandle, YDocStatus } from '@/lib/useYDoc'

import { ViewerPresence } from '../ViewerPresence'
import { usePresence } from '../usePresence'
import { renderInViewer } from './viewerTestUtils'

const yjs = vi.hoisted(() => ({ handle: null as unknown, docIds: [] as (string | undefined)[] }))
vi.mock('@/lib/useYDoc', () => ({
  useYDoc: (docId: string | undefined) => {
    yjs.docIds.push(docId)
    return yjs.handle
  },
}))

type State = Record<string, unknown>

/** An awareness with the parts the hook uses: its own client id, the states, change events. */
function fakeAwareness(clientID = 1) {
  const states = new Map<number, State>()
  const listeners = new Set<() => void>()
  return {
    clientID,
    states,
    setLocalStateField: vi.fn((field: string, value: unknown) => {
      states.set(clientID, { ...(states.get(clientID) ?? {}), [field]: value })
    }),
    getStates: () => states,
    on: vi.fn((_event: string, fn: () => void) => listeners.add(fn)),
    off: vi.fn((_event: string, fn: () => void) => listeners.delete(fn)),
    /** A remote change: set (or with `null`, drop) another client's state and tell the listeners. */
    remote(id: number, state: State | null) {
      if (state) states.set(id, state)
      else states.delete(id)
      listeners.forEach((fn) => fn())
    },
    listeners,
  }
}

function handleWith(awareness: ReturnType<typeof fakeAwareness>, status: YDocStatus = 'connected') {
  return { awareness, status } as unknown as YDocHandle
}

const ME = fixtures.user
const peer = (id: string, name: string) => ({ user: { id, name, email: `${id}@acme.test` } })

beforeEach(() => {
  yjs.handle = null
  yjs.docIds = []
  useAuthStore.setState({ user: ME, tenantId: fixtures.tenantId })
})

afterEach(() => {
  useAuthStore.setState({ user: null, tenantId: null })
})

describe('usePresence', () => {
  it('has no status and no peers before there is a connection', () => {
    const { result } = renderHook(() => usePresence('d1'))
    expect(result.current).toEqual({ status: null, peers: [] })
    expect(yjs.docIds).toContain('d1')
  })

  it('publishes the signed-in user on connect and withdraws them on unmount', () => {
    const aw = fakeAwareness()
    yjs.handle = handleWith(aw)
    const { unmount } = renderHook(() => usePresence('d1'))
    expect(aw.setLocalStateField).toHaveBeenCalledWith('user', { id: ME.id, name: ME.display_name, email: ME.email })
    unmount()
    expect(aw.setLocalStateField).toHaveBeenLastCalledWith('user', null)
    expect(aw.listeners.size).toBe(0)
  })

  it('lists the others, one entry per user id, leaving out the signed-in user and states without a user', () => {
    const aw = fakeAwareness()
    yjs.handle = handleWith(aw)
    const { result } = renderHook(() => usePresence('d1'))
    expect(result.current).toEqual({ status: 'connected', peers: [] })

    act(() => {
      aw.remote(2, peer('u-ana', 'Ana Ruiz'))
      aw.remote(3, peer('u-ana', 'Ana Ruiz')) // Ana's second tab
      aw.remote(4, peer(ME.id, ME.display_name)) // my own editor, on its own connection
      aw.remote(5, { cursor: { index: 3 } }) // no user yet
      aw.remote(6, peer('u-ben', 'Ben Ode'))
    })
    expect(result.current.peers).toEqual([
      { id: 'u-ana', name: 'Ana Ruiz' },
      { id: 'u-ben', name: 'Ben Ode' },
    ])

    act(() => aw.remote(6, null))
    expect(result.current.peers).toEqual([{ id: 'u-ana', name: 'Ana Ruiz' }])
  })

  it('follows the new room when the document changes: the old listener goes, the peers are the new room\'s', () => {
    const first = fakeAwareness(1)
    yjs.handle = handleWith(first)
    const { result, rerender } = renderHook(({ id }) => usePresence(id), { initialProps: { id: 'd1' } })
    act(() => first.remote(2, peer('u-ana', 'Ana Ruiz')))
    expect(result.current.peers).toEqual([{ id: 'u-ana', name: 'Ana Ruiz' }])
    expect(first.listeners.size).toBe(1)

    // useYDoc hands back a new handle for the new room.
    const second = fakeAwareness(7)
    second.states.set(8, peer('u-ben', 'Ben Ode'))
    yjs.handle = handleWith(second)
    rerender({ id: 'd2' })

    expect(yjs.docIds).toContain('d2')
    expect(first.listeners.size).toBe(0)
    expect(first.setLocalStateField).toHaveBeenLastCalledWith('user', null)
    expect(second.listeners.size).toBe(1)
    expect(second.setLocalStateField).toHaveBeenCalledWith('user', { id: ME.id, name: ME.display_name, email: ME.email })
    expect(result.current.peers).toEqual([{ id: 'u-ben', name: 'Ben Ode' }])

    // A change in the old room no longer reaches the hook.
    act(() => first.remote(3, peer('u-cy', 'Cy')))
    expect(result.current.peers).toEqual([{ id: 'u-ben', name: 'Ben Ode' }])
  })

  it('reports the connection status', () => {
    const aw = fakeAwareness()
    yjs.handle = handleWith(aw, 'auth_failed')
    const { result } = renderHook(() => usePresence('d1'))
    expect(result.current.status).toBe('auth_failed')
  })
})

describe('<ViewerPresence>', () => {
  it('shows the signed-in user alone when connected with no one else', () => {
    renderInViewer(<ViewerPresence variant="header" />, { presence: { status: 'connected', peers: [] } })
    expect(screen.getByText('Only you are viewing')).toBeInTheDocument()
  })

  it('shows the others as a stack named by their count', () => {
    renderInViewer(<ViewerPresence variant="header" />, {
      presence: { status: 'connected', peers: [{ id: 'u-ana', name: 'Ana Ruiz' }, { id: 'u-ben', name: 'Ben Ode' }] },
    })
    expect(screen.getByText('2 others viewing')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /2 others/ })).toBeInTheDocument()
  })

  it('counts one other in the singular', () => {
    renderInViewer(<ViewerPresence variant="inline" />, {
      presence: { status: 'connected', peers: [{ id: 'u-ana', name: 'Ana Ruiz' }] },
    })
    expect(screen.getByText('1 other viewing')).toBeInTheDocument()
  })

  it('shows at most three avatars and counts the rest', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: `User ${id}` }))
    renderInViewer(<ViewerPresence variant="header" />, { presence: { status: 'connected', peers: five } })
    const stack = screen.getByRole('img', { name: '5 others viewing' })
    expect(stack).toHaveTextContent('+2')
  })

  it('says live presence is unavailable when the connection was refused', () => {
    for (const status of ['auth_failed', 'access_revoked', 'invalid_room'] as const) {
      const r = renderInViewer(<ViewerPresence variant="header" />, { presence: { status, peers: [] } })
      expect(screen.getByText('Live presence unavailable')).toBeInTheDocument()
      r.unmount()
    }
  })

  it('shows nothing while connecting, disconnected, or before a connection exists', () => {
    for (const status of ['connecting', 'disconnected', null] as const) {
      const { container, unmount } = renderInViewer(<ViewerPresence variant="header" />, { presence: { status, peers: [] } })
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
  })

  it('counts the others with the Arabic plural forms', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    try {
      const two = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
      const r = renderInViewer(<ViewerPresence variant="header" />, { presence: { status: 'connected', peers: two }, dir: 'rtl' })
      expect(screen.getByText('شخصان آخران يشاهدان')).toBeInTheDocument()
      r.unmount()
      const five = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id.toUpperCase() }))
      renderInViewer(<ViewerPresence variant="header" />, { presence: { status: 'connected', peers: five }, dir: 'rtl' })
      expect(screen.getByText('5 أشخاص آخرون يشاهدون')).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('has no axe violations (light, dark, RTL)', async () => {
    const cases = [
      { status: 'connected' as const, peers: [] },
      { status: 'connected' as const, peers: [{ id: 'a', name: 'Ana Ruiz' }, { id: 'b', name: 'Ben Ode' }, { id: 'c', name: 'Cy' }, { id: 'd', name: 'Di' }] },
      { status: 'auth_failed' as const, peers: [] },
    ]
    for (const presence of cases) {
      for (const mode of AXE_MODES) {
        const r = renderInViewer(inMode(<ViewerPresence variant="header" />, mode), { presence })
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})
