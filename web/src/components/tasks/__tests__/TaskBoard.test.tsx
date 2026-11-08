import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import userEvent from '@testing-library/user-event'

import type { Task, TaskStatus } from '@/api/tasks'
import arCommon from '../../../../public/locales/ar/common.json'
import { isolate } from '@/lib/bidi'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User } from '@/types/api'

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
}))
vi.mock('@/api/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/tasks')>()),
  startTask: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  cancelTask: vi.fn(),
  deleteTask: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { completeTask } from '@/api/tasks'
import { TaskBoard } from '../TaskBoard'

const completeMock = vi.mocked(completeTask)

const NOW = '2026-10-27T09:00:00Z'
const task = (id: string, status: TaskStatus, over: Partial<Task> = {}): Task => ({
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

const PEOPLE: Record<string, string> = { 'u-1': 'Me', 'u-2': 'Ada Lovelace' }
const nameOf = (id: string) => PEOPLE[id] ?? 'Someone'

function renderBoard(tasks: Task[], over: Partial<React.ComponentProps<typeof TaskBoard>> = {}) {
  const props = {
    tasks,
    showCompleted: true,
    onToggleCompleted: vi.fn(),
    onOpen: vi.fn(),
    nameOf,
    ...over,
  }
  return { ...renderWithProviders(<TaskBoard {...props} />), props }
}

const lane = (id: 'col-open' | 'col-in-progress' | 'col-done') => screen.getByTestId(id)

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({
    user: { id: 'u-1', role: 'member', email: 'u1@x.test', display_name: 'u-1', mfa_enabled: false } as User,
  })
  completeMock.mockResolvedValue(task('a', 'done'))
})

describe('TaskBoard lanes', () => {
  it('draws To do, In progress and Done lanes in a task-kanban, each headed with its count', () => {
    renderBoard([
      task('a', 'open'),
      task('b', 'open'),
      task('c', 'in_progress'),
      task('d', 'done'),
      task('e', 'cancelled'),
      task('f', 'done'),
    ])
    expect(screen.getByTestId('task-kanban')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'To do',
      'In progress',
      'Done',
    ])
    expect(within(lane('col-open')).getByTestId('count-pill')).toHaveTextContent('2')
    expect(within(lane('col-in-progress')).getByTestId('count-pill')).toHaveTextContent('1')
    expect(within(lane('col-done')).getByTestId('count-pill')).toHaveTextContent('3')
    // Each lane is a named region.
    expect(screen.getByRole('region', { name: 'To do' })).toBe(lane('col-open'))
    expect(screen.getByRole('region', { name: 'In progress' })).toBe(lane('col-in-progress'))
    expect(screen.getByRole('region', { name: 'Done' })).toBe(lane('col-done'))
  })

  it('places each task in its lane; a cancelled task sits in Done with the finished ones', () => {
    renderBoard([task('a', 'open'), task('c', 'in_progress'), task('d', 'done'), task('e', 'cancelled')])
    expect(within(lane('col-open')).getByTestId('kanban-card-a')).toBeInTheDocument()
    expect(within(lane('col-in-progress')).getByTestId('kanban-card-c')).toBeInTheDocument()
    expect(within(lane('col-done')).getByTestId('kanban-card-d')).toBeInTheDocument()
    expect(within(lane('col-done')).getByTestId('kanban-card-e')).toBeInTheDocument()
    expect(within(lane('col-open')).queryByTestId('kanban-card-d')).toBeNull()
  })

  // QA #12: an empty lane says what it is (the report's board showed no columns and, where it did,
  // three identical "Nothing here." lines).
  it('each empty lane says its own thing', () => {
    renderBoard([task('a', 'open')])
    expect(within(lane('col-in-progress')).getByText('Nothing in progress.')).toBeInTheDocument()
    expect(within(lane('col-done')).getByText('No completed tasks.')).toBeInTheDocument()
    expect(within(lane('col-open')).queryByText('Nothing to do.')).toBeNull()
  })

  it('the three lanes are drawn, with their own empty lines, when there are no tasks at all', () => {
    renderBoard([])
    expect(screen.getByTestId('task-kanban')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'To do',
      'In progress',
      'Done',
    ])
    expect(within(lane('col-open')).getByText('Nothing to do.')).toBeInTheDocument()
    expect(within(lane('col-in-progress')).getByText('Nothing in progress.')).toBeInTheDocument()
    expect(within(lane('col-done')).getByText('No completed tasks.')).toBeInTheDocument()
    for (const id of ['col-open', 'col-in-progress', 'col-done'] as const) {
      expect(within(lane(id)).getByTestId('count-pill')).toHaveTextContent('0')
    }
  })

  // Re-review N5: `hiddenCompleted: null` is a count still loading: no number, no line, no button
  // (not "Completed tasks are hidden." beside a 0 that turns into the real count a moment later).
  it('Done shows nothing while the hidden count is still loading (null)', () => {
    renderBoard([task('a', 'open')], { showCompleted: false, hiddenCompleted: null })
    const done = lane('col-done')
    expect(within(done).queryByTestId('count-pill')).toBeNull()
    expect(done).not.toHaveTextContent(/completed|Nothing here/i)
    expect(within(done).queryByRole('button', { name: 'Show completed' })).toBeNull()
  })

  it('Done reads "Completed tasks are hidden." with a Show completed button while showCompleted is off', async () => {
    const user = userEvent.setup()
    const { props } = renderBoard([task('a', 'open')], { showCompleted: false })
    const done = lane('col-done')
    expect(within(done).getByText('Completed tasks are hidden.')).toBeInTheDocument()
    expect(within(done).queryByText('Nothing here.')).toBeNull()

    await user.click(within(done).getByRole('button', { name: 'Show completed' }))
    expect(props.onToggleCompleted).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('button', { name: 'Show completed' })).toHaveLength(1)
  })

  // QA #12: "Done 3" on the stat card beside a Done lane that said 0 (and "hidden") contradicted
  // itself. While completed tasks are hidden, the lane carries the server's count of them.
  it('with the completed count known, the hidden Done lane says how many are hidden and counts them', () => {
    renderBoard([task('a', 'open')], { showCompleted: false, hiddenCompleted: 3 })
    const done = lane('col-done')
    expect(within(done).getByText('3 completed tasks are hidden.')).toBeInTheDocument()
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('3')
    expect(within(done).getByRole('button', { name: 'Show completed' })).toBeInTheDocument()
  })

  it('says "1 completed task is hidden." for one', () => {
    renderBoard([], { showCompleted: false, hiddenCompleted: 1 })
    expect(within(lane('col-done')).getByText('1 completed task is hidden.')).toBeInTheDocument()
  })

  it('with no completed task at all there is nothing to show: no hidden line and no button', () => {
    renderBoard([task('a', 'open')], { showCompleted: false, hiddenCompleted: 0 })
    const done = lane('col-done')
    expect(within(done).getByText('No completed tasks yet.')).toBeInTheDocument()
    expect(within(done).queryByRole('button', { name: 'Show completed' })).toBeNull()
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('0')
  })

  it('shows the cards, not the hidden count, once completed tasks are shown', () => {
    renderBoard([task('d', 'done')], { showCompleted: true, hiddenCompleted: 3 })
    const done = lane('col-done')
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('1')
    expect(within(done).queryByText(/hidden/)).toBeNull()
  })

  it('the hidden line is not drawn once completed tasks are shown', () => {
    renderBoard([task('a', 'open')], { showCompleted: true })
    expect(screen.queryByText('Completed tasks are hidden.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show completed' })).toBeNull()
  })

  it('groups through the shared groupTasks: the order the server sent is kept inside a lane', () => {
    renderBoard([task('z', 'open'), task('m', 'in_progress'), task('a', 'open')])
    const ids = within(lane('col-open'))
      .getAllByTestId(/^kanban-card-/)
      .map((c) => c.getAttribute('data-testid'))
    expect(ids).toEqual(['kanban-card-z', 'kanban-card-a'])
  })

  it('renders the footer under the lanes, inside the board', () => {
    renderBoard([task('a', 'open')], { footer: <nav aria-label="Task pages">pager</nav> })
    const board = screen.getByTestId('task-kanban')
    const nav = within(board).getByRole('navigation', { name: 'Task pages' })
    // After the last lane in document order.
    expect(lane('col-done').compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('is one column on a phone and three from 1100px; lanes are radius-14 muted wells with 12px padding and 10px gap', () => {
    renderBoard([task('a', 'open')])
    const grid = lane('col-open').parentElement!
    expect(grid.className).toContain('grid-cols-1')
    expect(grid.className).toContain('min-[1100px]:grid-cols-3')
    expect(grid.className).toContain('gap-4')
    for (const id of ['col-open', 'col-in-progress', 'col-done'] as const) {
      const cls = lane(id).className
      expect(cls).toContain('bg-muted/60')
      expect(cls).toContain('rounded-[14px]')
      expect(cls).toContain('p-3')
      expect(cls).toContain('gap-2.5')
    }
  })
})

describe('TaskBoard lanes in Arabic', () => {
  beforeAll(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterAll(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it.each([
    [0, 'لا مهام منجزة بعد.'],
    [1, 'مهمة منجزة واحدة مخفية.'],
    [2, 'مهمتان منجزتان مخفيتان.'],
    [3, '3 مهام منجزة مخفية.'],
    [11, '11 مهمة منجزة مخفية.'],
  ])('the hidden Done lane for %i completed tasks reads in the right plural form', (count, expected) => {
    renderBoard([], { showCompleted: false, hiddenCompleted: count })
    expect(within(lane('col-done')).getByText(expected)).toBeInTheDocument()
  })

  it('every lane has its own Arabic empty line', () => {
    renderBoard([], { showCompleted: true })
    expect(within(lane('col-open')).getByText(arCommon.tasks.lane_empty_open)).toBeInTheDocument()
    expect(within(lane('col-in-progress')).getByText(arCommon.tasks.lane_empty_in_progress)).toBeInTheDocument()
    expect(within(lane('col-done')).getByText(arCommon.tasks.lane_empty_done)).toBeInTheDocument()
  })
})

describe('TaskCard', () => {
  it('shows the title as a button that opens the task, the priority badge, the due text and the assignees', async () => {
    const user = userEvent.setup()
    const { props } = renderBoard([
      task('a', 'open', {
        priority: 'high',
        due_at: '2026-10-20T09:00:00Z',
        assignees: [
          { user_id: 'u-1', added_by: 'u-2', added_at: NOW },
          { user_id: 'u-2', added_by: 'u-2', added_at: NOW },
        ],
      }),
    ])
    const card = screen.getByTestId('kanban-card-a')
    await user.click(within(card).getByTestId('kanban-open-a'))
    expect(props.onOpen).toHaveBeenCalledWith('a')

    expect(within(card).getByTestId('task-priority')).toHaveTextContent('High')
    expect(within(card).getByTestId('task-due')).toHaveAttribute('data-kind', 'overdue')
    expect(within(card).getByRole('img', { name: 'Assigned to ' + isolate('Me') + ', ' + isolate('Ada Lovelace') })).toBeInTheDocument()
  })

  it('has a checkbox that completes the task, and a kebab named for it', async () => {
    const user = userEvent.setup()
    renderBoard([task('a', 'open')])
    const card = screen.getByTestId('kanban-card-a')
    await user.click(within(card).getByRole('checkbox', { name: 'Mark as done: ' + isolate('Task a') }))
    expect(completeMock).toHaveBeenCalledWith('a')
    expect(within(card).getByRole('button', { name: 'More actions for ' + isolate('Task a') })).toBeInTheDocument()
  })

  it('the kebab holds the same items as a list row (Open details, Start, Complete, Cancel task, Delete)', async () => {
    const user = userEvent.setup()
    renderBoard([task('a', 'open')])
    await user.click(screen.getByRole('button', { name: 'More actions for ' + isolate('Task a') }))
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent)
    expect(items).toEqual(['Open details', 'Start', 'Complete', 'Cancel task', 'Delete'])
  })

  it('a done card is checked, struck through and its due cell reads "Done"; a cancelled one says Cancelled', () => {
    renderBoard([task('d', 'done', { completed_at: NOW }), task('e', 'cancelled')])
    expect(
      within(screen.getByTestId('kanban-card-d')).getByRole('checkbox', { name: 'Mark as not done: ' + isolate('Task d') }),
    ).toBeChecked()
    expect(screen.getByTestId('kanban-open-d')).toHaveClass('line-through')
    expect(within(screen.getByTestId('kanban-card-d')).getByTestId('task-due')).toHaveAttribute('data-kind', 'done')
    const cancelled = within(screen.getByTestId('kanban-card-e'))
    expect(cancelled.getByTestId('task-cancelled')).toHaveTextContent('Cancelled')
    expect(cancelled.queryByTestId('task-due')).toBeNull()
    expect(cancelled.getByRole('checkbox')).toBeDisabled()
  })

  it('links the first document with "+N" for more, and omits the chip without documents', () => {
    const doc = (n: number) => ({
      document_id: `d-${n}`,
      workspace_id: `ws-${n}`,
      title: `Supplier Agreement ${n}.pdf`,
      linked_by: 'u-2',
      linked_at: NOW,
    })
    renderBoard([task('a', 'open', { documents: [doc(1), doc(2), doc(3)] }), task('b', 'open')])
    const link = screen.getByTestId('task-doc-link-a')
    expect(link).toHaveAttribute('href', '/workspaces/ws-1/documents/d-1')
    expect(link).toHaveTextContent('Supplier Agreement 1.pdf')
    expect(link).toHaveTextContent('+2')
    expect(screen.queryByTestId('task-doc-link-b')).toBeNull()
  })

  it('shows who it is from, and the description after " · "', () => {
    renderBoard([task('a', 'open', { description: 'Before Friday' })])
    expect(within(screen.getByTestId('kanban-card-a')).getByTestId('task-meta')).toHaveTextContent(
      'From ' + isolate('Ada Lovelace') + ' · Before Friday',
    )
  })

  it('tolerates a task without assignees or documents and a creator the directory cannot name ("From Someone", "Unassigned")', () => {
    const bare = { ...task('a', 'open', { created_by: 'u-9' }) } as Partial<Task>
    delete bare.assignees
    delete bare.documents
    renderBoard([bare as Task])
    const card = within(screen.getByTestId('kanban-card-a'))
    expect(card.getByTestId('task-meta')).toHaveTextContent('From ' + isolate('Someone'))
    expect(card.getByRole('img', { name: 'Unassigned' })).toBeInTheDocument()
    expect(card.queryByTestId('task-doc-link-a')).toBeNull()
  })

  it('the title is the stretched target of the card; the checkbox, chip, due text and kebab sit above it', () => {
    renderBoard([task('a', 'open', { due_at: '2026-10-20T09:00:00Z' })])
    const card = screen.getByTestId('kanban-card-a')
    expect(card).toHaveClass('relative')
    expect(card.className).toContain('rounded-[10px]')
    expect(card.className).toContain('p-3.5')
    expect(card.className).toContain('[--card-radius:10px]')
    expect(screen.getByTestId('kanban-open-a').className).toContain("after:absolute")
    expect(screen.getByTestId('task-check-a').className).toContain('z-[1]')
    expect(screen.getByTestId('task-due').className).toContain('z-[1]')
    expect(screen.getByTestId('task-menu-a').className).toContain('z-[1]')
  })

  it('a long title wraps (three lines at most) on an inner span: display:block on the button would defeat the clamp', () => {
    renderBoard([task('a', 'open', { title: 'x'.repeat(200) })])
    const button = screen.getByTestId('kanban-open-a')
    expect(button.className).toContain('block')
    expect(button.className).not.toContain('line-clamp')
    expect(button.className).not.toContain('truncate')
    const span = button.querySelector('span')!
    expect(span).not.toBeNull()
    expect(span.className).toContain('line-clamp-3')
    expect(span.className).toContain('[overflow-wrap:anywhere]')
    expect(span).toHaveTextContent('x'.repeat(200))
    // The button's name is still the title.
    expect(screen.getByRole('button', { name: 'x'.repeat(200) })).toBe(button)
  })

  it('keeps the Tab order checkbox, title, kebab', async () => {
    const user = userEvent.setup()
    renderBoard([task('a', 'open')])
    await user.tab()
    expect(screen.getByTestId('task-check-a')).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('kanban-open-a')).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('task-menu-a')).toHaveFocus()
  })
})

describe('TaskBoard checkbox in flight', () => {
  it('keeps keyboard focus on the box while its call runs (aria-disabled, not disabled) and ignores a second activation', async () => {
    const user = userEvent.setup()
    let resolve!: (t: Task) => void
    completeMock.mockReturnValue(new Promise<Task>((r) => (resolve = r)))
    renderBoard([task('a', 'open')])

    const box = screen.getByRole('checkbox', { name: 'Mark as done: ' + isolate('Task a') })
    box.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(box).toHaveAttribute('aria-disabled', 'true'))
    expect(box).not.toBeDisabled()
    expect(box).toHaveFocus()
    expect(box).toHaveAttribute('aria-busy', 'true')

    await user.keyboard(' ')
    await user.click(box)
    expect(completeMock).toHaveBeenCalledTimes(1)

    resolve(task('a', 'done'))
    await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'))
  })
})

describe('TaskBoard axe', () => {
  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = renderWithProviders(
      inMode(
        <TaskBoard
          tasks={[
            task('a', 'open', { priority: 'urgent', due_at: '2026-10-20T09:00:00Z' }),
            task('b', 'in_progress', { description: 'Second pass' }),
            task('c', 'done', { completed_at: NOW }),
            task('e', 'cancelled'),
          ]}
          showCompleted={false}
          onToggleCompleted={vi.fn()}
          onOpen={vi.fn()}
          nameOf={nameOf}
        />,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
