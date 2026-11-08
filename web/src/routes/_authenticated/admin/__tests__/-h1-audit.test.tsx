// QA 2026-11-04 #18 -- every admin page exposes exactly one h1, in every tab
// state, in its loading and its error branch. Renders each admin route
// component (the redirect-only routes have no component and are skipped) as an
// admin and clicks through every tab it offers. Radix keeps an empty shell for
// an inactive panel, so "mounted" means "the shell holds content".
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, act, fireEvent } from '@testing-library/react'
import { renderWithProviders } from '@/test/renderWithProviders'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'

const mode = vi.hoisted(() => ({ current: 'pending' as 'pending' | 'error' }))
const nav = vi.hoisted(() => {
  let search: Record<string, unknown> = {}
  const listeners = new Set<() => void>()
  return {
    get: () => search,
    set: (s: Record<string, unknown>) => {
      search = s
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
})

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const React = await import('react')
  return {
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    Link: ({ children, to, ...r }: { children: React.ReactNode; to?: string } & Record<string, unknown>) => (
      <a href={to} {...r}>
        {children}
      </a>
    ),
    useNavigate: () => (opts: { search?: Record<string, unknown> }) => {
      if (opts?.search) nav.set(opts.search)
      return Promise.resolve()
    },
    useParams: () => ({}),
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => React.useSyncExternalStore(nav.subscribe, nav.get),
    }),
  }
})

// Every request stays pending (the loading branch) or fails (the error branch).
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  const call = () => (mode.current === 'pending' ? new Promise(() => {}) : Promise.reject(new Error('boom')))
  return { ...actual, api: { get: call, post: call, put: call, patch: call, delete: call } }
})

type Loader = () => Promise<{ Route?: { component?: () => React.ReactNode } }>
const modules = import.meta.glob(['../**/*.tsx', '!../__tests__/**']) as Record<string, Loader>
// integrations.tsx is a bare <Outlet /> layout: it needs a real router.
const files = Object.keys(modules)
  .filter((f) => !f.endsWith('/integrations.tsx'))
  .sort()

const h1Count = () => screen.queryAllByRole('heading', { level: 1 }).length
const inactiveContent = () =>
  Array.from(document.querySelectorAll('[role="tabpanel"]')).filter(
    (p) => p.getAttribute('data-state') !== 'active' && p.childElementCount > 0,
  ).length
const settle = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

beforeEach(() => {
  nav.set({})
  useAuthStore.setState({ user: { id: 'u1', email: 'a@x.test', display_name: 'Admin', role: 'admin' } as User })
})

describe.each(['pending', 'error'] as const)('admin pages: one h1 (%s)', (m) => {
  beforeEach(() => { mode.current = m })

  it.for(files)('%s', async (file, ctx) => {
    const Page = (await modules[file]()).Route?.component
    if (!Page) return ctx.skip()
    renderWithProviders(<Page />)
    await settle()
    const states: string[] = []
    const check = (label: string) => {
      if (h1Count() !== 1) states.push(`${label}: ${h1Count()} h1`)
      if (inactiveContent() !== 0) states.push(`${label}: inactive panel holds content`)
    }
    check('initial')
    // Two passes: the first opens every tab of the first list, the second
    // reaches the tabs that only exist inside a now-active panel.
    for (let pass = 0; pass < 2; pass++) {
      const count = screen.queryAllByRole('tab').length
      for (let i = 0; i < count; i++) {
        const tab = screen.queryAllByRole('tab')[i]
        if (!tab) continue
        await act(async () => {
          fireEvent.mouseDown(tab, { button: 0 })
          fireEvent.focus(tab)
        })
        await settle(15)
        check(`tab "${tab.textContent}"`)
      }
    }
    expect(states).toEqual([])
  })
})

describe('h1 audit is not vacuous', () => {
  it('reaches the tabbed hubs', async () => {
    const withComponent: string[] = []
    for (const f of files) if ((await modules[f]()).Route?.component) withComponent.push(f)
    expect(withComponent.length).toBeGreaterThan(30)
    for (const hub of ['identity', 'integrations/index', 'data-governance', 'ai', 'audit', 'protection']) {
      expect(withComponent).toContain(`../${hub}.tsx`)
    }
  }, 60_000)
})
