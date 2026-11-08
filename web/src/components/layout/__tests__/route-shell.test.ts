import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

const router = vi.hoisted(() => ({ matches: [] as unknown[] }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  // Honours `select` like the real hook, so useRouteShell's own selector runs.
  useMatches: (opts?: { select?: (matches: unknown[]) => unknown }) =>
    opts?.select ? opts.select(router.matches) : router.matches,
}))

import {
  resolveRouteShell,
  useRailCollapsed,
  useRouteShell,
  useToggleRail,
} from '../route-shell'
import { useUIStore } from '@/store/uiStore'

const WORKSPACE = '/_authenticated/workspaces/$workspaceId/'

describe('resolveRouteShell', () => {
  it('defaults to the app shell with no rail, no icon crumb and padded content', () => {
    expect(resolveRouteShell([])).toEqual({ shell: 'app', flush: false })
  })

  it('reads homeCrumb from the match that sets it', () => {
    const shell = resolveRouteShell([
      { routeId: '__root__' },
      { routeId: '/_authenticated', staticData: { shell: 'app' } },
      { routeId: WORKSPACE, staticData: { homeCrumb: 'icon' } },
    ])
    expect(shell).toEqual({ shell: 'app', homeCrumb: 'icon', flush: false })
  })

  it('lets a deeper match win over a shallower one for the same key', () => {
    expect(
      resolveRouteShell([
        { routeId: '/_authenticated', staticData: { shell: 'app' } },
        { routeId: '/_authenticated/doc', staticData: { shell: 'bare' } },
      ]).shell,
    ).toBe('bare')
    expect(
      resolveRouteShell([
        { routeId: '/_authenticated', staticData: { shell: 'bare' } },
        { routeId: '/_authenticated/x', staticData: { shell: 'app' } },
      ]).shell,
    ).toBe('app')
  })

  it('resolves each key independently, so a deeper match that sets another key does not hide a shallower one', () => {
    const shell = resolveRouteShell([
      { routeId: '/a', staticData: { homeCrumb: 'icon' } },
      { routeId: '/a/b', staticData: { flush: true } },
    ])
    expect(shell).toEqual({ shell: 'app', homeCrumb: 'icon', flush: true })
  })

  it('reports flush when a match sets it', () => {
    expect(resolveRouteShell([{ routeId: '/ask', staticData: { flush: true } }]).flush).toBe(true)
  })
})

describe('route-shell hooks', () => {
  beforeEach(() => {
    router.matches = []
    window.localStorage.clear()
    useUIStore.setState({ sidebarCollapsed: false })
  })

  it('useRouteShell resolves the router matches', () => {
    router.matches = [{ routeId: WORKSPACE, staticData: { homeCrumb: 'icon' } }]
    const { result } = renderHook(() => useRouteShell())
    expect(result.current).toEqual({ shell: 'app', homeCrumb: 'icon', flush: false })
  })

  // QA 2026-11-04 #19: the rail collapsed by itself on the workspace page only.
  it('useRailCollapsed is the stored preference on every route, the workspace page included', () => {
    router.matches = [{ routeId: WORKSPACE, staticData: { homeCrumb: 'icon' } }]
    const { result } = renderHook(() => useRailCollapsed())
    expect(result.current).toBe(false)
    act(() => useUIStore.getState().toggleSidebar())
    expect(result.current).toBe(true)
  })

  it('useToggleRail flips the one stored preference, wherever it is used', () => {
    for (const routeId of [WORKSPACE, '/_authenticated/tasks']) {
      router.matches = [{ routeId, staticData: routeId === WORKSPACE ? { homeCrumb: 'icon' } : undefined }]
      const { result, unmount } = renderHook(() => useToggleRail())
      act(() => result.current())
      expect(useUIStore.getState().sidebarCollapsed, routeId).toBe(true)
      act(() => result.current())
      expect(useUIStore.getState().sidebarCollapsed, routeId).toBe(false)
      unmount()
    }
  })
})
