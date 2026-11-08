// The Tasks page, composed: header, stats, segments, quick add, toolbar, then the
// grouped list (or its empty, error and loading states) and the pager. The route
// renders through its own `component` with the data layer mocked at the module
// boundary; the router `Link` is a plain anchor.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { ListTasksParams, Task, TaskPage, TaskStatus } from '@/api/tasks'
import type { WorkflowTask } from '@/api/workflows'
import { isolate } from '@/lib/bidi'
import { can } from '@/lib/capabilities'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User } from '@/types/api'

let routeSearch: Record<string, unknown> = {}
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a
      href={(to ?? '')
        .replace('$workspaceId', params?.workspaceId ?? '')
        .replace('$documentId', params?.documentId ?? '')}
      {...rest}
    >
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  // The route file registers itself on import; hand back its options so the
  // test can render `component` without the generated route tree.
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => routeSearch }),
}))

vi.mock('@/api/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/tasks')>()),
  listTasks: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
  startTask: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  cancelTask: vi.fn(),
  deleteTask: vi.fn(),
}))
vi.mock('@/api/workflows', () => ({
  getMyTasks: vi.fn(),
  signalStep: vi.fn(),
}))
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  listUserDirectory: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: vi.fn(actual.can) }
})
// Both have their own tests; here they only have to be opened.
vi.mock('@/components/tasks/TaskCreateDialog', () => ({
  TaskCreateDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="create-dialog" /> : null),
}))
vi.mock('@/components/tasks/TaskDetailDrawer', () => ({
  TaskDetailDrawer: ({ taskId }: { taskId: string | null }) =>
    taskId ? <div data-testid="detail-drawer" data-task={taskId} /> : null,
}))

import { listUserDirectory } from '@/api/auth'
import { completeTask, createTask, deleteTask, listTasks, reopenTask, startTask } from '@/api/tasks'
import { getMyTasks } from '@/api/workflows'
import { notify } from '@/lib/notify'
import { Route } from '../_authenticated/tasks'

const route = Route as unknown as {
  component: () => React.ReactNode
  validateSearch: (s: Record<string, unknown>) => { tab?: string }
}
const Page = route.component

const listMock = vi.mocked(listTasks)
const createMock = vi.mocked(createTask)
const completeMock = vi.mocked(completeTask)
const deleteMock = vi.mocked(deleteTask)
const startMock = vi.mocked(startTask)
const reopenMock = vi.mocked(reopenTask)
const approvalsMock = vi.mocked(getMyTasks)
const directoryMock = vi.mocked(listUserDirectory)
const canMock = vi.mocked(can)
const actualCan = canMock.getMockImplementation()!

const NOW = '2026-10-27T09:00:00Z'
const task = (id: string, status: TaskStatus = 'open', over: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  description: '',
  status,
  priority: 'normal',
  source: 'user',
  due_at: null,
  created_by: 'u-2',
  created_at: NOW,
  updated_at: NOW,
  assignees: [{ user_id: 'u-1', added_by: 'u-2', added_at: NOW }],
  documents: [],
  ...over,
})

// What the server holds for the test: the list page, the open total behind the
// stats and counts, how many are done, and how many each other scope holds.
interface World {
  items: Task[]
  total: number
  done: number
  inProgress: number
  other: Partial<Record<'mine' | 'created' | 'all', number>>
}
let world: World
const page = (items: Task[], total: number, p: ListTasksParams): TaskPage => ({
  items,
  total,
  limit: p.limit ?? 50,
  offset: p.offset ?? 0,
})
const answer = async (p: ListTasksParams = {}): Promise<TaskPage> => {
  if (p.status === 'done') return page([], world.done, p)
  if (p.status === 'in_progress') return page([], world.inProgress, p)
  if (p.limit === 1) return page([], world.other[p.filter ?? 'mine'] ?? world.total, p)
  if (p.limit === 100) return page(world.items, world.total, p)
  return page(world.items, world.total, p)
}

const approval = (over: Partial<WorkflowTask> = {}): WorkflowTask => ({
  id: 'wt-1',
  tenant_id: 'tn-1',
  instance_id: 'inst-1',
  document_id: 'doc-1',
  document_title: 'Supplier agreement.pdf',
  step_name: 'Legal review',
  assignee_id: 'u-1',
  status: 'pending',
  created_at: new Date().toISOString(),
  ...over,
})

const listRequests = () => listMock.mock.calls.map(([p]) => p ?? {}).filter((p) => p.limit === 50)
const lastListRequest = () => {
  const all = listRequests()
  return all[all.length - 1]
}

const asUser = (id: string) =>
  useAuthStore.setState({
    user: { id, role: 'member', email: `${id}@x.test`, display_name: id, mfa_enabled: false } as User,
  })

async function renderPage() {
  const utils = renderWithProviders(<Page />)
  await screen.findByRole('heading', { level: 1, name: 'Tasks' })
  return utils
}
async function renderLoaded() {
  const utils = await renderPage()
  await screen.findByTestId('task-table')
  return utils
}

beforeEach(() => {
  vi.clearAllMocks()
  canMock.mockImplementation(actualCan)
  routeSearch = {}
  useUIStore.setState({ tasksView: 'list' })
  asUser('u-1')
  world = { items: [task('a'), task('b', 'in_progress')], total: 2, done: 0, inProgress: 1, other: {} }
  listMock.mockImplementation(answer)
  approvalsMock.mockResolvedValue([])
  createMock.mockResolvedValue(task('new'))
  directoryMock.mockResolvedValue([
    { id: 'u-1', display_name: 'Me', email: 'me@x.test' },
    { id: 'u-2', display_name: 'Ada Lovelace', email: 'ada@x.test' },
  ] as Awaited<ReturnType<typeof listUserDirectory>>)
})

describe('tasks page header and segments', () => {
  it('has one h1, a New task button, and the grouped list', async () => {
    await renderLoaded()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByTestId('new-task')).toHaveTextContent('New task')
    expect(within(screen.getByTestId('task-table')).getByTestId('task-open-a')).toBeInTheDocument()
  })

  it('New task opens the create dialog', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByTestId('new-task'))
    expect(screen.getByTestId('create-dialog')).toBeInTheDocument()
  })

  it('segments are Assigned to me, Created by me, All, Approvals — All present because tasks.allFilter is on', async () => {
    await renderLoaded()
    const group = screen.getByRole('group', { name: 'Tasks views' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual([
      'tab-my-tasks',
      'tab-created-tasks',
      'tab-all-tasks',
      'tab-approvals',
    ])
    expect(screen.getByTestId('tab-my-tasks')).toHaveTextContent('Assigned to me')
    expect(screen.getByTestId('tab-created-tasks')).toHaveTextContent('Created by me')
    expect(screen.getByTestId('tab-all-tasks')).toHaveTextContent('All')
    expect(screen.getByTestId('tab-approvals')).toHaveTextContent('Approvals')
    expect(screen.getByTestId('tab-my-tasks')).toHaveAttribute('aria-pressed', 'true')
  })

  it('with can("tasks.allFilter") mocked false there is no All segment and validateSearch drops tab=all', async () => {
    // The positive case first: with the capability on, tab=all is kept.
    expect(route.validateSearch({ tab: 'all' })).toEqual({ tab: 'all' })

    canMock.mockImplementation(() => false)
    await renderLoaded()
    expect(screen.queryByTestId('tab-all-tasks')).toBeNull()
    expect(screen.getByTestId('tab-created-tasks')).toBeInTheDocument()
    expect(route.validateSearch({ tab: 'all' }).tab).toBeUndefined()
    // The other tabs are untouched.
    expect(route.validateSearch({ tab: 'created' })).toEqual({ tab: 'created' })
  })

  it('shows counts: the active segment from the open total, the others from limit-1 requests, Approvals from the pending list', async () => {
    world = { ...world, total: 7, other: { created: 3, all: 12 } }
    approvalsMock.mockResolvedValue([approval(), approval({ id: 'wt-2' })])
    await renderLoaded()
    await waitFor(() => expect(screen.getByTestId('tab-created-tasks')).toHaveAccessibleName('Created by me, 3'))
    expect(screen.getByTestId('tab-my-tasks')).toHaveAccessibleName('Assigned to me, 7')
    expect(screen.getByTestId('tab-all-tasks')).toHaveAccessibleName('All, 12')
    expect(screen.getByTestId('tab-approvals')).toHaveAccessibleName('Approvals, 2')
  })

  it('?tab=approvals seeds the pressed segment and shows the approvals', async () => {
    routeSearch = { tab: 'approvals' }
    approvalsMock.mockResolvedValue([approval()])
    await renderPage()
    expect(screen.getByTestId('tab-approvals')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('tab-my-tasks')).toHaveAttribute('aria-pressed', 'false')
    expect(await screen.findByTestId('approve-wt-1')).toBeInTheDocument()
    expect(screen.queryByTestId('task-table')).toBeNull()
  })

  it('?tab=created seeds Created by me and the list asks for that filter', async () => {
    routeSearch = { tab: 'created' }
    await renderLoaded()
    expect(screen.getByTestId('tab-created-tasks')).toHaveAttribute('aria-pressed', 'true')
    expect(lastListRequest()).toMatchObject({ filter: 'created' })
  })

  it('an ?tab=all seed is ignored while the capability is off', async () => {
    canMock.mockImplementation(() => false)
    routeSearch = { tab: 'all' }
    await renderLoaded()
    expect(screen.getByTestId('tab-my-tasks')).toHaveAttribute('aria-pressed', 'true')
    expect(lastListRequest()).toMatchObject({ filter: 'mine' })
  })

  it('picking a segment changes the request filter and resets paging', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ filter: 'mine', offset: 50 }))

    await user.click(screen.getByTestId('tab-created-tasks'))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ filter: 'created', offset: 0 }))
    await user.click(screen.getByTestId('tab-all-tasks'))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ filter: 'all', offset: 0 }))
  })
})

describe('tasks page stats', () => {
  it('shows the four stat cards from the three stats requests', async () => {
    world = {
      ...world,
      items: [task('a', 'open', { due_at: new Date().toISOString() })],
      total: 1,
      done: 9,
      inProgress: 4,
    }
    await renderLoaded()
    const stats = screen.getByTestId('task-stats')
    await waitFor(() => expect(within(stats).queryAllByTestId('kpi-skeleton')).toHaveLength(0))
    expect(stats).toHaveTextContent('Due today')
    expect(stats).toHaveTextContent('Overdue')
    expect(stats).toHaveTextContent('In progress')
    expect(stats).toHaveTextContent('Done')
    expect(listMock).toHaveBeenCalledWith({ filter: 'mine', limit: 100 })
    expect(listMock).toHaveBeenCalledWith({ filter: 'mine', status: 'done', limit: 1 })
    expect(listMock).toHaveBeenCalledWith({ filter: 'mine', status: 'in_progress', limit: 1 })
  })
})

describe('tasks page toolbar', () => {
  it('requests the first page with the defaults: sort by due date, completed hidden, 50 per page', async () => {
    await renderLoaded()
    expect(listRequests()[0]).toEqual({
      filter: 'mine',
      priority: undefined,
      include_completed: false,
      sort: 'due_at',
      limit: 50,
      offset: 0,
    })
  })

  it('Show completed asks for completed tasks and resets paging', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))

    await user.click(screen.getByRole('switch', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ include_completed: true, offset: 0 }))
  })

  it('changing the sort re-requests with it and from offset 0', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await user.click(await screen.findByRole('option', { name: 'Newest first' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ sort: 'created_at', offset: 0 }))
  })

  it('changing priority from offset 50 requests offset 0', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))

    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'High' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: 'high', offset: 0 }))
  })

  it('the priority filter lists Any priority, Urgent, High, Medium, Low', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(names).toEqual(['Any priority', 'Urgent', 'High', 'Medium', 'Low'])
  })
})

describe('tasks page paging', () => {
  it('shows "51–100 of 120" on the second page and Next/Previous move by 50', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()

    const nav = screen.getByRole('navigation', { name: 'Task pages' })
    expect(nav).toHaveTextContent('1–50 of 120')
    // aria-disabled, never the disabled attribute: a focused Next that disables
    // itself on the last page would drop keyboard focus to <body>.
    expect(within(nav).getByRole('button', { name: 'Previous' })).toHaveAttribute('aria-disabled', 'true')
    expect(within(nav).getByRole('button', { name: 'Previous' })).not.toBeDisabled()

    await user.click(within(nav).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(nav).toHaveTextContent('51–100 of 120'))
    expect(lastListRequest()).toMatchObject({ offset: 50 })

    await user.click(within(nav).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(nav).toHaveTextContent('101–120 of 120'))
    expect(within(nav).getByRole('button', { name: 'Next' })).toHaveAttribute('aria-disabled', 'true')
    expect(within(nav).getByRole('button', { name: 'Next' })).not.toBeDisabled()

    await user.click(within(nav).getByRole('button', { name: 'Previous' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))
    await waitFor(() => expect(nav).toHaveTextContent('51–100 of 120'))
  })

  it('draws the pager inside the card, and none when everything fits on one page', async () => {
    world = { ...world, total: 120 }
    const { unmount } = await renderLoaded()
    expect(within(screen.getByTestId('task-table')).getByRole('navigation', { name: 'Task pages' })).toBeInTheDocument()
    unmount()

    world = { ...world, total: 50 }
    await renderLoaded()
    expect(screen.queryByRole('navigation', { name: 'Task pages' })).toBeNull()
  })

  it('formats the range numbers (1,200 tasks)', async () => {
    world = { ...world, total: 1200 }
    await renderLoaded()
    expect(screen.getByRole('navigation', { name: 'Task pages' })).toHaveTextContent('1–50 of 1,200')
  })

  it('steps back to the last page when the current one has come back empty', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 60 }
    await renderLoaded()

    // Tasks were removed elsewhere: page 2 is now past the end of a 40-task list.
    listMock.mockImplementation(async (p = {}) => {
      if (p.limit === 50 && p.offset === 50) {
        world = { ...world, total: 40 }
        return page([], 40, p)
      }
      return answer(p)
    })
    await user.click(screen.getByRole('button', { name: 'Next' }))

    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 0 }))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(screen.queryByTestId('tasks-empty')).toBeNull()
    expect(screen.queryByTestId('tasks-no-match')).toBeNull()
  })
})

describe('tasks page paging, races', () => {
  // The service counts and fetches the page in separate statements, so a delete
  // in between can leave a count of 101 with nothing at offset 100.
  it('steps back one page, without looping, when the server reports a count but an empty last page', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 101 }
    listMock.mockImplementation(async (p = {}) =>
      p.limit === 50 && p.offset === 100 ? page([], 101, p) : answer(p),
    )
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderLoaded()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))
    await user.click(screen.getByRole('button', { name: 'Next' }))

    // Offset 100 came back empty: one page back, where the rows are.
    await waitFor(() => expect(listRequests().some((p) => p.offset === 100)).toBe(true))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Task pages' })).toHaveTextContent('51–100 of 101')
    expect(errors.mock.calls.flat().join(' ')).not.toContain('Too many re-renders')
    errors.mockRestore()
  })
})

describe('tasks page quick add', () => {
  it('posts the title with assignee_ids [u-1], clears the field and says "Task added"', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    const field = screen.getByRole('textbox', { name: 'New task title' })
    await user.type(field, 'Call Ada{Enter}')

    await waitFor(() => expect(createMock).toHaveBeenCalledWith({ title: 'Call Ada', assignee_ids: ['u-1'] }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Task added'))
    await waitFor(() => expect(field).toHaveValue(''))
    expect(field).toHaveFocus()
  })

  it('refreshes the lists after adding', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    const before = listRequests().length
    await user.type(screen.getByRole('textbox', { name: 'New task title' }), 'Call Ada{Enter}')
    await waitFor(() => expect(listRequests().length).toBeGreaterThan(before))
  })

  it('on failure the text stays, the server reason is toasted and no success is shown', async () => {
    const user = userEvent.setup()
    createMock.mockRejectedValue(
      Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        response: { status: 400, data: { message: 'Title is too long' } },
      }),
    )
    await renderLoaded()
    const field = screen.getByRole('textbox', { name: 'New task title' })
    await user.type(field, 'Call Ada{Enter}')

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(vi.mocked(notify.error).mock.calls[0][0]).toContain('Title is too long')
    expect(notify.success).not.toHaveBeenCalled()
    expect(field).toHaveValue('Call Ada')
  })

  it('a failure with no server reason falls back to the catalogue message, never raw error text', async () => {
    const user = userEvent.setup()
    createMock.mockRejectedValue(new Error('socket hang up'))
    await renderLoaded()
    await user.type(screen.getByRole('textbox', { name: 'New task title' }), 'Call Ada{Enter}')

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not update the task'))
  })
})

describe('tasks page states', () => {
  it('loading: four skeleton cards, aria-busy on the card, no list yet', async () => {
    listMock.mockImplementation(() => new Promise(() => {}))
    await renderPage()
    expect(screen.getAllByTestId('kpi-skeleton')).toHaveLength(4)
    const card = screen.getByTestId('task-loading')
    expect(card).toHaveAttribute('aria-busy', 'true')
    expect(card.querySelectorAll('[data-testid="task-skeleton-row"]')).toHaveLength(6)
    expect(screen.queryByTestId('task-table')).toBeNull()
  })

  it('error: one Retry replaces the groups, and Retry fetches again', async () => {
    const user = userEvent.setup()
    let failing = true
    listMock.mockImplementation(async (p = {}) => {
      if (p.limit === 50 && failing) throw new Error('boom')
      return answer(p)
    })
    await renderPage()
    await screen.findByText("Couldn't load tasks")
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1)
    expect(screen.queryByTestId('task-table')).toBeNull()

    failing = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('true empty: "No open tasks" and a primary "Create a task" that opens the dialog', async () => {
    const user = userEvent.setup()
    world = { ...world, items: [], total: 0, done: 0, inProgress: 0 }
    await renderPage()
    const empty = await screen.findByTestId('tasks-empty')
    expect(within(empty).getByRole('heading', { name: 'No open tasks' })).toBeInTheDocument()
    expect(empty).toHaveTextContent('When someone asks you to review, approve or follow up on a document')
    expect(screen.queryByTestId('task-table')).toBeNull()

    await user.click(within(empty).getByRole('button', { name: 'Create a task' }))
    expect(screen.getByTestId('create-dialog')).toBeInTheDocument()
  })

  it("caught up: nothing open, done total 4 → \"You're all caught up.\" and Show completed", async () => {
    const user = userEvent.setup()
    world = { ...world, items: [], total: 0, done: 4, inProgress: 0 }
    await renderPage()
    const empty = await screen.findByTestId('tasks-empty')
    expect(within(empty).getByRole('heading', { name: "You're all caught up." })).toBeInTheDocument()
    expect(within(empty).queryByRole('button', { name: 'Create a task' })).toBeNull()

    await user.click(within(empty).getByRole('button', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ include_completed: true, offset: 0 }))
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeChecked()
  })

  it('does not flash "No open tasks" before the done count is known', async () => {
    world = { ...world, items: [], total: 0, done: 4, inProgress: 0 }
    // The done count is slow; the (empty) list is not.
    listMock.mockImplementation(async (p = {}) => {
      if (p.status === 'done') return new Promise<TaskPage>(() => {})
      return answer(p)
    })
    await renderPage()
    await waitFor(() => expect(listRequests().length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('tasks-empty')).toBeNull()
    expect(screen.getByTestId('task-loading')).toBeInTheDocument()
  })

  it('Created by me, nothing open but some finished: "No tasks created" is not repeated by the text, and Show completed is offered', async () => {
    const user = userEvent.setup()
    routeSearch = { tab: 'created' }
    world = { ...world, items: [], total: 0, done: 4, inProgress: 0 }
    await renderPage()
    const empty = await screen.findByTestId('tasks-empty')
    expect(within(empty).getByRole('heading', { name: 'No tasks created' })).toBeInTheDocument()
    expect(empty).toHaveTextContent("No open tasks you created.")
    // The title is not "No open tasks" followed by a text that starts the same way.
    expect(within(empty).queryByRole('heading', { name: 'No open tasks' })).toBeNull()
    expect(within(empty).queryByRole('button', { name: 'Create a task' })).toBeNull()

    await user.click(within(empty).getByRole('button', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ filter: 'created', include_completed: true }))
  })

  it('Created by me keeps its own empty copy', async () => {
    routeSearch = { tab: 'created' }
    world = { ...world, items: [], total: 0, done: 0, inProgress: 0 }
    await renderPage()
    const empty = await screen.findByTestId('tasks-empty')
    expect(within(empty).getByRole('heading', { name: 'No tasks created' })).toBeInTheDocument()
    expect(empty).toHaveTextContent("You haven't created any tasks yet.")
  })

  it('a priority filter with no result → "No tasks match these filters"; Clear filters resets priority and show-completed', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByRole('switch', { name: 'Show completed' }))
    // Nothing urgent exists.
    world = { ...world, items: [], total: 0 }
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'Urgent' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: 'urgent', include_completed: true }))

    const empty = await screen.findByTestId('tasks-no-match')
    expect(within(empty).getByRole('heading', { name: 'No tasks match these filters' })).toBeInTheDocument()
    expect(screen.queryByText('No open tasks')).toBeNull()

    world = { ...world, items: [task('a')], total: 1 }
    await user.click(within(empty).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: undefined, include_completed: false, offset: 0 }))
    expect(screen.getByRole('switch', { name: 'Show completed' })).not.toBeChecked()
    expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('Any priority')
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
  })

  it('opening a task row mounts the detail drawer for it', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByTestId('task-open-a'))
    expect(screen.getByTestId('detail-drawer')).toHaveAttribute('data-task', 'a')
  })

  it('names creators and assignees through the directory ("From Ada Lovelace")', async () => {
    await renderLoaded()
    await waitFor(() => expect(screen.getAllByTestId('task-meta')[0]).toHaveTextContent('Ada Lovelace'))
  })
})

describe('tasks page axe', () => {
  it.each(AXE_MODES)('has no axe violations (list, %s)', async (mode) => {
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('task-table')
    await waitFor(() => expect(screen.getAllByTestId('task-meta')[0]).toHaveTextContent('Ada Lovelace'))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations (board, %s)', async (mode) => {
    useUIStore.setState({ tasksView: 'board' })
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('task-kanban')
    await waitFor(() => expect(screen.getAllByTestId('task-meta')[0]).toHaveTextContent('Ada Lovelace'))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations (Approvals segment, %s)', async (mode) => {
    routeSearch = { tab: 'approvals' }
    approvalsMock.mockResolvedValue([approval(), approval({ id: 'wt-2', status: 'completed' })])
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('approve-wt-1')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations (true-empty state, %s)', async (mode) => {
    world = { ...world, items: [], total: 0, done: 0, inProgress: 0 }
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('tasks-empty')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations (no-match state, %s)', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('task-table')
    world = { ...world, items: [], total: 0 }
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'Urgent' }))
    await screen.findByTestId('tasks-no-match')
    await expectNoAxeViolations(container)
  })
})

// ---- Layout: list and board -------------------------------------------------

describe('tasks page layout control', () => {
  it('has a Layout group with List and Board (ids view-table, view-kanban); List is pressed by default', async () => {
    await renderLoaded()
    const group = screen.getByRole('group', { name: 'Layout' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['view-table', 'view-kanban'])
    expect(screen.getByTestId('view-table')).toHaveAccessibleName('List')
    expect(screen.getByTestId('view-kanban')).toHaveAccessibleName('Board')
    expect(screen.getByTestId('view-table')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('view-kanban')).toHaveAttribute('aria-pressed', 'false')
    // The layout control lives in the header with New task, not in the toolbar.
    expect(within(group.parentElement!).getByTestId('new-task')).toBeInTheDocument()
  })

  it('Board shows task-kanban and hides task-table; the choice is kept in the store; List brings the list back', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    await user.click(screen.getByTestId('view-kanban'))

    expect(await screen.findByTestId('task-kanban')).toBeInTheDocument()
    expect(screen.queryByTestId('task-table')).toBeNull()
    expect(screen.getByTestId('view-kanban')).toHaveAttribute('aria-pressed', 'true')
    expect(useUIStore.getState().tasksView).toBe('board')
    expect(JSON.parse(window.localStorage.getItem('vaultdms-ui') ?? '{}').state.tasksView).toBe('board')
    expect(within(screen.getByTestId('col-open')).getByTestId('kanban-open-a')).toBeInTheDocument()
    expect(within(screen.getByTestId('col-in-progress')).getByTestId('kanban-open-b')).toBeInTheDocument()

    await user.click(screen.getByTestId('view-table'))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(screen.queryByTestId('task-kanban')).toBeNull()
    expect(useUIStore.getState().tasksView).toBe('list')
  })

  it('opens on the board when the stored layout is the board', async () => {
    useUIStore.setState({ tasksView: 'board' })
    await renderPage()
    expect(await screen.findByTestId('task-kanban')).toBeInTheDocument()
    expect(screen.queryByTestId('task-table')).toBeNull()
    expect(screen.getByTestId('view-kanban')).toHaveAttribute('aria-pressed', 'true')
  })

  it('switching layout does not refetch the list (same query, other drawing)', async () => {
    const user = userEvent.setup()
    await renderLoaded()
    const before = listRequests().length
    await user.click(screen.getByTestId('view-kanban'))
    await screen.findByTestId('task-kanban')
    expect(listRequests().length).toBe(before)
  })

  it('opening a card mounts the detail drawer for it', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    await renderPage()
    await user.click(await screen.findByTestId('kanban-open-a'))
    expect(screen.getByTestId('detail-drawer')).toHaveAttribute('data-task', 'a')
  })

  it('the board has the pager under it too, and it pages the same way', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    world = { ...world, total: 120 }
    await renderPage()
    const board = await screen.findByTestId('task-kanban')
    const nav = within(board).getByRole('navigation', { name: 'Task pages' })
    expect(nav).toHaveTextContent('1–50 of 120')

    await user.click(within(nav).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))
    await waitFor(() => expect(nav).toHaveTextContent('51–100 of 120'))
  })

  it('no pager under the board when everything fits on one page', async () => {
    useUIStore.setState({ tasksView: 'board' })
    await renderPage()
    await screen.findByTestId('task-kanban')
    expect(screen.queryByRole('navigation', { name: 'Task pages' })).toBeNull()
  })

  it('Done lane: names the hidden completed tasks, and Show completed flips the same switch', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    // The server holds 3 finished tasks: the lane says so (the Done stat card's number).
    world = { ...world, done: 3 }
    await renderPage()
    const done = await screen.findByTestId('col-done')
    await waitFor(() => expect(done).toHaveTextContent('3 completed tasks are hidden.'))
    await user.click(within(done).getByRole('button', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ include_completed: true }))
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeChecked()
  })

  it('loading draws three skeleton lanes, aria-busy, no board yet', async () => {
    listMock.mockImplementation(() => new Promise(() => {}))
    useUIStore.setState({ tasksView: 'board' })
    await renderPage()
    const card = screen.getByTestId('task-loading')
    expect(card).toHaveAttribute('aria-busy', 'true')
    expect(card.querySelectorAll('[data-testid="task-skeleton-lane"]')).toHaveLength(3)
    expect(card.querySelectorAll('[data-testid="task-skeleton-row"]')).toHaveLength(0)
    expect(screen.queryByTestId('task-kanban')).toBeNull()
  })

  it('error: one Retry replaces the board, never beside stale cards', async () => {
    useUIStore.setState({ tasksView: 'board' })
    listMock.mockImplementation(async (p = {}) => {
      if (p.limit === 50) throw new Error('boom')
      return answer(p)
    })
    await renderPage()
    await screen.findByText("Couldn't load tasks")
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1)
    expect(screen.queryByTestId('task-kanban')).toBeNull()
  })

  // QA #12: with nothing open the board used to give way to the page's empty state and showed no
  // columns at all. The three lanes are always there; each says what it lacks.
  it('with nothing at all the board still draws To do, In progress and Done, each with its own line', async () => {
    useUIStore.setState({ tasksView: 'board' })
    world = { ...world, items: [], total: 0, done: 0, inProgress: 0 }
    await renderPage()
    const board = await screen.findByTestId('task-kanban')
    expect(screen.queryByTestId('tasks-empty')).toBeNull()
    expect(within(board).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'To do',
      'In progress',
      'Done',
    ])
    expect(within(screen.getByTestId('col-open')).getByText('Nothing to do.')).toBeInTheDocument()
    expect(within(screen.getByTestId('col-in-progress')).getByText('Nothing in progress.')).toBeInTheDocument()
    expect(within(screen.getByTestId('col-done')).getByText('No completed tasks yet.')).toBeInTheDocument()
  })

  it('nothing open but 4 finished: the Done lane counts and names the 4 hidden ones, like the Done stat card', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    world = { ...world, items: [], total: 0, done: 4, inProgress: 0 }
    await renderPage()
    const done = await screen.findByTestId('col-done')
    expect(screen.queryByTestId('tasks-empty')).toBeNull()
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('4')
    expect(within(done).getByText('4 completed tasks are hidden.')).toBeInTheDocument()
    // The same number the Done stat card shows.
    const stats = screen.getByTestId('task-stats')
    await waitFor(() => expect(within(stats).queryAllByTestId('kpi-skeleton')).toHaveLength(0))
    await waitFor(() => expect(within(stats).getByText('4')).toBeInTheDocument())

    await user.click(within(done).getByRole('button', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ include_completed: true }))
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeChecked()
  })

  it('does not flash an empty board before the done count is known', async () => {
    useUIStore.setState({ tasksView: 'board' })
    world = { ...world, items: [], total: 0, done: 4, inProgress: 0 }
    listMock.mockImplementation(async (p = {}) => {
      if (p.status === 'done') return new Promise<TaskPage>(() => {})
      return answer(p)
    })
    await renderPage()
    await waitFor(() => expect(listRequests().length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('task-kanban')).toBeNull()
    expect(screen.getByTestId('task-loading')).toBeInTheDocument()
  })

  // Review M6: the board said "Nothing to do." in every lane when the filter matched nothing, with
  // no way back but the select. It now says what the list says, with the same Clear filters.
  it('a priority filter with no result: the no-match card with Clear filters, as in the list', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    await renderPage()
    await screen.findByTestId('task-kanban')
    world = { ...world, items: [], total: 0 }
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'Urgent' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: 'urgent' }))

    const empty = await screen.findByTestId('tasks-no-match')
    expect(within(empty).getByRole('heading', { name: 'No tasks match these filters' })).toBeInTheDocument()
    expect(screen.queryByText('Nothing to do.')).toBeNull()

    world = { ...world, items: [task('a')], total: 1 }
    await user.click(within(empty).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: undefined, offset: 0 }))
    expect(await screen.findByTestId('task-kanban')).toBeInTheDocument()
  })

  // Review M6: under a priority filter the hidden Done lane counted every finished task (the Done
  // stat card's number), not the finished tasks of that priority.
  it.each(['board', 'list'] as const)(
    'under a priority filter the hidden Done count is the finished tasks of that priority (%s)',
    async (view) => {
      const user = userEvent.setup()
      useUIStore.setState({ tasksView: view })
      world = { ...world, done: 3 }
      listMock.mockImplementation(async (p = {}) =>
        (p.status === 'done' && p.priority === 'urgent' ? page([], 1, p) : answer(p)))
      await renderPage()
      const done = () => (view === 'board' ? screen.getByTestId('col-done') : screen.getByRole('region', { name: 'Done' }))
      await waitFor(() => expect(done()).toHaveTextContent('3 completed tasks are hidden.'))

      world = { ...world, items: [task('u', 'open', { priority: 'urgent' })], total: 1 }
      await user.click(screen.getByRole('combobox', { name: 'Priority' }))
      await user.click(await screen.findByRole('option', { name: 'Urgent' }))
      await waitFor(() => expect(done()).toHaveTextContent('1 completed task is hidden.'))
      expect(within(done()).getByTestId('count-pill')).toHaveTextContent('1')
      expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'done', priority: 'urgent', limit: 1 }))
    },
  )

  // Re-review N5: while the filtered Done count loads, the hidden Done lane/group shows no number
  // and no line (it used to flash "Completed tasks are hidden." beside a 0), then the real count.
  it.each(['board', 'list'] as const)(
    'under a priority filter the hidden Done count shows nothing until it is known (%s)',
    async (view) => {
      const user = userEvent.setup()
      useUIStore.setState({ tasksView: view })
      let finish: (p: TaskPage) => void = () => {}
      listMock.mockImplementation(async (p = {}) =>
        (p.status === 'done' && p.priority === 'urgent'
          ? new Promise<TaskPage>((resolve) => (finish = resolve))
          : answer(p)))
      await renderPage()
      const done = () => (view === 'board' ? screen.getByTestId('col-done') : screen.getByRole('region', { name: 'Done' }))
      await waitFor(() => expect(done()).toHaveTextContent('No completed tasks yet.'))

      world = { ...world, items: [task('u', 'open', { priority: 'urgent' })], total: 1 }
      await user.click(screen.getByRole('combobox', { name: 'Priority' }))
      await user.click(await screen.findByRole('option', { name: 'Urgent' }))
      await waitFor(() => expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'done', priority: 'urgent' })))
      await waitFor(() => expect(lastListRequest()).toMatchObject({ priority: 'urgent' }))
      await screen.findByText('Task u')

      expect(within(done()).queryByTestId('count-pill')).toBeNull()
      expect(done()).not.toHaveTextContent(/completed/i)
      expect(within(done()).queryByRole('button', { name: 'Show completed' })).toBeNull()

      await act(async () => finish(page([], 2, { limit: 1 })))
      await waitFor(() => expect(done()).toHaveTextContent('2 completed tasks are hidden.'))
      expect(within(done()).getByTestId('count-pill')).toHaveTextContent('2')
    },
  )

  it('the list layout keeps its empty states (only the board always draws its lanes)', async () => {
    world = { ...world, items: [], total: 0, done: 0, inProgress: 0 }
    await renderPage()
    expect(await screen.findByTestId('tasks-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('task-kanban')).toBeNull()
  })

  it('the list too: the hidden Done group names the finished tasks', async () => {
    world = { ...world, done: 3 }
    await renderLoaded()
    const done = screen.getByRole('region', { name: 'Done' })
    expect(within(done).getByText('3 completed tasks are hidden.')).toBeInTheDocument()
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('3')
  })
})

// ---- Approvals segment ------------------------------------------------------

describe('tasks page Approvals segment', () => {
  it('hides stats, quick add, sort, priority, Show completed and the layout control; shows the approvals; switching back restores them', async () => {
    const user = userEvent.setup()
    approvalsMock.mockResolvedValue([approval()])
    await renderLoaded()
    expect(screen.getByTestId('task-stats')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'New task title' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Priority' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Layout' })).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-approvals'))
    expect(await screen.findByTestId('approve-wt-1')).toBeInTheDocument()
    expect(screen.queryByTestId('task-stats')).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'New task title' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Sort by' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Priority' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Show completed' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Layout' })).toBeNull()
    expect(screen.queryByTestId('view-kanban')).toBeNull()
    expect(screen.queryByTestId('task-table')).toBeNull()
    // The segments themselves, and New task, stay.
    expect(screen.getByTestId('tab-my-tasks')).toBeInTheDocument()
    expect(screen.getByTestId('new-task')).toBeInTheDocument()

    await user.click(screen.getByTestId('tab-my-tasks'))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(screen.getByTestId('task-stats')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'New task title' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Priority' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Layout' })).toBeInTheDocument()
  })

  it('on the board layout the Approvals segment shows the approvals, and the board returns afterwards', async () => {
    const user = userEvent.setup()
    useUIStore.setState({ tasksView: 'board' })
    approvalsMock.mockResolvedValue([approval()])
    await renderPage()
    await screen.findByTestId('task-kanban')
    await user.click(screen.getByTestId('tab-approvals'))
    expect(await screen.findByTestId('approve-wt-1')).toBeInTheDocument()
    expect(screen.queryByTestId('task-kanban')).toBeNull()
    await user.click(screen.getByTestId('tab-created-tasks'))
    expect(await screen.findByTestId('task-kanban')).toBeInTheDocument()
    // The layout survives the round trip.
    expect(useUIStore.getState().tasksView).toBe('board')
  })

  it('sort, priority and Show completed survive a round trip through Approvals', async () => {
    const user = userEvent.setup()
    approvalsMock.mockResolvedValue([approval()])
    await renderLoaded()
    await user.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await user.click(await screen.findByRole('option', { name: 'Newest first' }))
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'High' }))
    await user.click(screen.getByRole('switch', { name: 'Show completed' }))
    await waitFor(() =>
      expect(lastListRequest()).toMatchObject({ sort: 'created_at', priority: 'high', include_completed: true }),
    )

    await user.click(screen.getByTestId('tab-approvals'))
    expect(await screen.findByTestId('approve-wt-1')).toBeInTheDocument()
    await user.click(screen.getByTestId('tab-my-tasks'))
    await screen.findByTestId('task-table')

    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Newest first')
    expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('High')
    expect(screen.getByRole('switch', { name: 'Show completed' })).toBeChecked()
    expect(lastListRequest()).toMatchObject({
      filter: 'mine',
      sort: 'created_at',
      priority: 'high',
      include_completed: true,
      offset: 0,
    })
  })

  it('asks for no task lists, stats or page while the segment is Approvals (only the segment counts)', async () => {
    routeSearch = { tab: 'approvals' }
    approvalsMock.mockResolvedValue([approval()])
    await renderPage()
    await screen.findByTestId('approve-wt-1')
    await waitFor(() => expect(screen.getByTestId('tab-created-tasks')).toHaveAccessibleName('Created by me, 2'))
    const requests = listMock.mock.calls.map(([p]) => p ?? {})
    expect(requests.filter((p) => p.limit === 50)).toEqual([])
    expect(requests.filter((p) => p.limit === 100)).toEqual([])
    expect(requests.filter((p) => p.status !== undefined)).toEqual([])
    // Counts for the inactive segments are limit-1 requests, as everywhere.
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every((p) => p.limit === 1)).toBe(true)
  })

  it('returning to a task segment fetches its list and stats', async () => {
    const user = userEvent.setup()
    routeSearch = { tab: 'approvals' }
    approvalsMock.mockResolvedValue([approval()])
    await renderPage()
    await screen.findByTestId('approve-wt-1')
    await user.click(screen.getByTestId('tab-my-tasks'))
    expect(await screen.findByTestId('task-table')).toBeInTheDocument()
    expect(listMock).toHaveBeenCalledWith({ filter: 'mine', limit: 100 })
    await waitFor(() => expect(lastListRequest()).toMatchObject({ filter: 'mine', offset: 0 }))
  })
})

// ---- Keyboard focus ---------------------------------------------------------

describe('tasks page: in-flight pager buttons keep focus', () => {
  it('Next on the last page is aria-disabled, not disabled, and keeps the focus it had', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()
    const nav = screen.getByRole('navigation', { name: 'Task pages' })
    await user.click(within(nav).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(nav).toHaveTextContent('51–100 of 120'))
    await user.click(within(nav).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(nav).toHaveTextContent('101–120 of 120'))

    const next = within(nav).getByRole('button', { name: 'Next' })
    expect(next).toHaveAttribute('aria-disabled', 'true')
    expect(next).not.toBeDisabled()
    expect(next).toHaveFocus()
    // A focused aria-disabled button still shows its focus halo: no unscoped
    // shadow reset may override it (WCAG 2.4.7).
    expect(next.className).toContain('focus-visible:shadow-focus-halo')
    expect(next.className).not.toMatch(/(^|\s)aria-disabled:shadow-none/)
    expect(next.className).toContain('aria-disabled:opacity-50')

    // Activating it does nothing.
    const before = listRequests().length
    await user.click(next)
    await user.keyboard('{Enter}')
    expect(listRequests().length).toBe(before)
  })

  it('Previous on the first page is aria-disabled and ignores a click', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 120 }
    await renderLoaded()
    const prev = screen.getByRole('button', { name: 'Previous' })
    expect(prev).toHaveAttribute('aria-disabled', 'true')
    const before = listRequests().length
    await user.click(prev)
    expect(listRequests().length).toBe(before)
    expect(lastListRequest()).toMatchObject({ offset: 0 })
  })

  it('both buttons wait while a page is loading, so a double click cannot skip a page', async () => {
    const user = userEvent.setup()
    world = { ...world, total: 200 }
    await renderLoaded()
    let release!: () => void
    listMock.mockImplementation(async (p = {}) => {
      if (p.limit === 50 && p.offset === 50) await new Promise<void>((r) => (release = r))
      return answer(p)
    })
    const nav = screen.getByRole('navigation', { name: 'Task pages' })
    const next = within(nav).getByRole('button', { name: 'Next' })
    await user.click(next)
    await waitFor(() => expect(lastListRequest()).toMatchObject({ offset: 50 }))
    expect(next).toHaveAttribute('aria-disabled', 'true')
    expect(next).toHaveFocus()
    await user.click(next)
    expect(listRequests().some((p) => p.offset === 100)).toBe(false)

    release()
    await waitFor(() => expect(next).not.toHaveAttribute('aria-disabled'))
    expect(nav).toHaveTextContent('51–100 of 200')
    expect(next).toHaveFocus()
  })
})

describe.each([
  { view: 'list' as const, container: 'task-table', title: (id: string) => `task-open-${id}` },
  { view: 'board' as const, container: 'task-kanban', title: (id: string) => `kanban-open-${id}` },
])('tasks page focus after a row moves or goes ($view)', ({ view, container, title }) => {
  beforeEach(() => {
    useUIStore.setState({ tasksView: view })
    world = {
      items: [task('a'), task('b'), task('c')],
      total: 3,
      done: 0,
      inProgress: 0,
      other: {},
    }
    completeMock.mockImplementation(async (id) => {
      world.items = world.items.map((t) => (t.id === id ? { ...t, status: 'done', completed_at: NOW } : t))
      return task(id, 'done')
    })
    startMock.mockImplementation(async (id) => {
      world.items = world.items.map((t) => (t.id === id ? { ...t, status: 'in_progress' } : t))
      return task(id, 'in_progress')
    })
    deleteMock.mockImplementation(async (id) => {
      world.items = world.items.filter((t) => t.id !== id)
      world.total = world.items.length
    })
  })

  const mark = (id: string, name: 'done' | 'undone' = 'done') =>
    screen.getByRole('checkbox', {
      name: (name === 'done' ? 'Mark as done: ' : 'Mark as not done: ') + isolate(`Task ${id}`),
    })

  async function load() {
    const user = userEvent.setup()
    await renderPage()
    await screen.findByTestId(container)
    // Completed tasks are listed, as with Show completed on.
    await user.click(screen.getByRole('switch', { name: 'Show completed' }))
    await waitFor(() => expect(lastListRequest()).toMatchObject({ include_completed: true }))
    await screen.findByTestId(container)
    return user
  }

  it('checking a box moves the row to Done and the focus follows to the moved row\'s checkbox', async () => {
    const user = await load()
    const before = mark('b')
    before.focus()
    await user.keyboard(' ')

    await waitFor(() => expect(completeMock).toHaveBeenCalledWith('b'))
    const after = await waitFor(() => {
      const box = mark('b', 'undone')
      expect(box).toBeChecked()
      return box
    })
    // The row is a new element (it moved groups), and the keyboard user did not lose their place.
    expect(after).not.toBe(before)
    expect(before.isConnected).toBe(false)
    expect(within(screen.getByRole('region', { name: 'Done' })).getByTestId(title('b'))).toBeInTheDocument()
    await waitFor(() => expect(after).toHaveFocus())
    expect(document.activeElement).not.toBe(document.body)
  })

  it('unchecking a done row moves it back and the focus follows', async () => {
    world.items = [task('a'), task('b', 'done', { completed_at: NOW }), task('c')]
    reopenMock.mockImplementation(async (id) => {
      world.items = world.items.map((t) => (t.id === id ? { ...t, status: 'open' } : t))
      return task(id, 'open')
    })
    const user = await load()
    const before = mark('b', 'undone')
    before.focus()
    await user.keyboard(' ')

    const after = await waitFor(() => {
      const box = mark('b')
      expect(box).not.toBeChecked()
      return box
    })
    expect(after).not.toBe(before)
    await waitFor(() => expect(after).toHaveFocus())
  })

  it('a mouse click on the box does the same', async () => {
    const user = await load()
    await user.click(mark('a'))
    const after = await waitFor(() => {
      const box = mark('a', 'undone')
      expect(box).toBeChecked()
      return box
    })
    await waitFor(() => expect(after).toHaveFocus())
  })

  it('an action from the row menu (Start) moves the row and the focus returns to that row\'s menu button', async () => {
    const user = await load()
    const trigger = screen.getByRole('button', { name: 'More actions for ' + isolate('Task b') })
    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Start' }))

    await waitFor(() => expect(startMock).toHaveBeenCalledWith('b'))
    await waitFor(() =>
      expect(within(screen.getByRole('region', { name: 'In progress' })).getByTestId(title('b'))).toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'More actions for ' + isolate('Task b') })).toHaveFocus(),
    )
  })

  it('does not take focus from a control the user moved to meanwhile', async () => {
    const user = await load()
    let release!: () => void
    completeMock.mockImplementation(async (id) => {
      await new Promise<void>((r) => (release = r))
      world.items = world.items.map((t) => (t.id === id ? { ...t, status: 'done', completed_at: NOW } : t))
      return task(id, 'done')
    })
    const before = mark('b')
    before.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(completeMock).toHaveBeenCalled())
    // While the call runs the user tabs to the sort control.
    const sort = screen.getByRole('combobox', { name: 'Sort by' })
    sort.focus()
    release()
    await waitFor(() => expect(before.isConnected).toBe(false))
    expect(sort).toHaveFocus()
  })

  it('with completed tasks hidden, checking a box removes the row and the focus goes to the next row\'s title', async () => {
    const user = userEvent.setup()
    // The server leaves a completed task out of the page.
    completeMock.mockImplementation(async (id) => {
      world.items = world.items.filter((t) => t.id !== id)
      world.total = world.items.length
      return task(id, 'done')
    })
    await renderPage()
    await screen.findByTestId(container)
    mark('b').focus()
    await user.keyboard(' ')

    await waitFor(() => expect(screen.queryByTestId(title('b'))).toBeNull())
    await waitFor(() => expect(screen.getByTestId(title('c'))).toHaveFocus())
  })

  it('Delete (menu, confirm): focus lands on the next row\'s title', async () => {
    const user = userEvent.setup()
    await renderPage()
    await screen.findByTestId(container)
    await user.click(screen.getByRole('button', { name: 'More actions for ' + isolate('Task b') }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith('b'))
    await waitFor(() => expect(screen.queryByTestId(title('b'))).toBeNull())
    await waitFor(() => expect(screen.getByTestId(title('c'))).toHaveFocus())
  })

  it('deleting the last row focuses the previous row\'s title', async () => {
    const user = userEvent.setup()
    await renderPage()
    await screen.findByTestId(container)
    await user.click(screen.getByRole('button', { name: 'More actions for ' + isolate('Task c') }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByTestId(title('c'))).toBeNull())
    await waitFor(() => expect(screen.getByTestId(title('b'))).toHaveFocus())
  })

  it('deleting the only row leaves the list empty and focuses New task', async () => {
    const user = userEvent.setup()
    world.items = [task('a')]
    world.total = 1
    await renderPage()
    await screen.findByTestId(container)
    await user.click(screen.getByRole('button', { name: 'More actions for ' + isolate('Task a') }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    // The list gives way to its empty state; the board keeps its lanes (each says it is empty).
    if (view === 'board') {
      await waitFor(() => expect(within(screen.getByTestId('col-open')).getByText('Nothing to do.')).toBeInTheDocument())
    } else {
      await screen.findByTestId('tasks-empty')
    }
    await waitFor(() => expect(screen.getByTestId('new-task')).toHaveFocus())
  })

  it('a failed call moves nothing and leaves focus where it was', async () => {
    const user = userEvent.setup()
    completeMock.mockRejectedValue(new Error('boom'))
    await renderPage()
    await screen.findByTestId(container)
    const box = mark('b')
    box.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(notify.error).toHaveBeenCalled())
    await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'))
    expect(box).toHaveFocus()
    expect(box.isConnected).toBe(true)
  })
})
