// The dashboard's "Awaiting approval" KPI deep-links to /tasks?tab=approvals.
// The tasks page keeps its segment in local state; the route's search param
// only seeds it, so the Approvals segment is pressed on arrival.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '@/test/renderWithProviders'

let search: Record<string, unknown> = {}
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, ...r }: { children: React.ReactNode } & Record<string, unknown>) => <a {...r}>{children}</a>,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    ...opts,
    useSearch: () => search,
  }),
}))

vi.mock('@/api/tasks', () => ({
  createTask: vi.fn(),
  taskKeys: {
    all: ['tasks'],
    mine: () => ['tasks', 'mine'],
    created: () => ['tasks', 'created'],
    list: (p: unknown) => ['tasks', 'list', p],
    detail: (id: string) => ['tasks', 'detail', id],
  },
  listTasks: vi.fn(() => new Promise(() => {})),
  invalidateTasks: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  cancelTask: vi.fn(),
  deleteTask: vi.fn(),
  startTask: vi.fn(),
  getTask: vi.fn(),
}))

vi.mock('@/api/workflows', () => ({
  getMyTasks: vi.fn(() => new Promise(() => {})),
  signalStep: vi.fn(),
}))

// The page names creators and assignees through the user directory.
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  listUserDirectory: vi.fn(() => new Promise(() => {})),
}))

// Only `can` is swapped: the default is the real map (tasks.allFilter on), a
// test turns it off for one case.
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: vi.fn(actual.can) }
})

import { can } from '@/lib/capabilities'
import { Route } from '../_authenticated/tasks'

const route = Route as unknown as {
  component: () => React.ReactNode
  validateSearch: (s: Record<string, unknown>) => { tab?: string }
}
const Page = route.component
const canMock = vi.mocked(can)
const actualCan = canMock.getMockImplementation()!

describe('tasks ?tab= deep link', () => {
  beforeEach(() => {
    search = {}
    canMock.mockImplementation(actualCan)
  })

  it('validateSearch keeps a known tab and drops anything else', () => {
    expect(route.validateSearch({ tab: 'approvals' })).toEqual({ tab: 'approvals' })
    expect(route.validateSearch({ tab: 'created' })).toEqual({ tab: 'created' })
    expect(route.validateSearch({ tab: 'my' })).toEqual({ tab: 'my' })
    expect(route.validateSearch({ tab: 'bogus' }).tab).toBeUndefined()
    expect(route.validateSearch({ tab: 42 }).tab).toBeUndefined()
    expect(route.validateSearch({}).tab).toBeUndefined()
  })

  // The positive case first (PF-4): with the capability on, all is kept. The
  // negative case below would also pass if validateSearch never knew `all`.
  it('validateSearch keeps tab=all while the capability is on', () => {
    expect(can('tasks.allFilter')).toBe(true)
    expect(route.validateSearch({ tab: 'all' })).toEqual({ tab: 'all' })
  })

  it('validateSearch drops tab=all while the capability is off', () => {
    canMock.mockImplementation(() => false)
    expect(route.validateSearch({ tab: 'all' }).tab).toBeUndefined()
    // The other known tabs are untouched.
    expect(route.validateSearch({ tab: 'approvals' })).toEqual({ tab: 'approvals' })
  })

  it('presses the Approvals segment when the page is opened with ?tab=approvals', () => {
    search = { tab: 'approvals' }
    renderWithProviders(<Page />)
    expect(screen.getByTestId('tab-approvals')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('tab-my-tasks')).toHaveAttribute('aria-pressed', 'false')
  })

  it('presses Assigned to me when no tab is given', () => {
    renderWithProviders(<Page />)
    expect(screen.getByTestId('tab-my-tasks')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('tab-approvals')).toHaveAttribute('aria-pressed', 'false')
  })
})
