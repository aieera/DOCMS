import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Task, TaskStatus } from '@/api/tasks'
import { useAuthStore } from '@/store/authStore'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User } from '@/types/api'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, ...rest }: { children?: React.ReactNode; to?: string } & Record<string, unknown>) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { TaskList } from '../TaskList'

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
  assignees: [],
  documents: [],
  ...over,
})

const nameOf = (id: string) => (id === 'u-2' ? 'Ada Lovelace' : 'Someone')

function renderList(tasks: Task[], over: Partial<React.ComponentProps<typeof TaskList>> = {}) {
  const props = {
    tasks,
    showCompleted: true,
    onToggleCompleted: vi.fn(),
    onOpen: vi.fn(),
    nameOf,
    ...over,
  }
  return { ...renderWithProviders(<TaskList {...props} />), props }
}

const group = (name: string) => screen.getByRole('region', { name })

beforeEach(() => {
  useAuthStore.setState({
    user: { id: 'u-1', role: 'member', email: 'u1@x.test', display_name: 'u-1', mfa_enabled: false } as User,
  })
})

describe('TaskList', () => {
  it('draws three groups, To do, In progress and Done, each headed with its count', () => {
    renderList([
      task('a', 'open'),
      task('b', 'open'),
      task('c', 'in_progress'),
      task('d', 'done'),
      task('e', 'cancelled'),
      task('f', 'done'),
    ])
    expect(screen.getByTestId('task-table')).toBeInTheDocument()

    const heads = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(heads).toEqual(['To do', 'In progress', 'Done'])

    expect(within(group('To do')).getByTestId('count-pill')).toHaveTextContent('2')
    expect(within(group('In progress')).getByTestId('count-pill')).toHaveTextContent('1')
    expect(within(group('Done')).getByTestId('count-pill')).toHaveTextContent('3')
  })

  it('places each task in its group; cancelled tasks sit with the done ones', () => {
    renderList([task('a', 'open'), task('c', 'in_progress'), task('d', 'done'), task('e', 'cancelled')])
    expect(within(group('To do')).getByTestId('task-open-a')).toBeInTheDocument()
    expect(within(group('In progress')).getByTestId('task-open-c')).toBeInTheDocument()
    expect(within(group('Done')).getByTestId('task-open-d')).toBeInTheDocument()
    expect(within(group('Done')).getByTestId('task-open-e')).toBeInTheDocument()
    expect(within(group('To do')).queryByTestId('task-open-d')).toBeNull()
  })

  it('an empty group reads "Nothing here."', () => {
    renderList([task('a', 'open')])
    expect(within(group('In progress')).getByText('Nothing here.')).toBeInTheDocument()
    expect(within(group('Done')).getByText('Nothing here.')).toBeInTheDocument()
    expect(within(group('To do')).queryByText('Nothing here.')).toBeNull()
  })

  // Re-review N5: `hiddenCompleted: null` is a count still loading: no number, no line, no button
  // (not "Completed tasks are hidden." beside a 0 that turns into the real count a moment later).
  it('Done shows nothing while the hidden count is still loading (null)', () => {
    renderList([task('a', 'open')], { showCompleted: false, hiddenCompleted: null })
    const done = group('Done')
    expect(within(done).queryByTestId('count-pill')).toBeNull()
    expect(done).not.toHaveTextContent(/completed|Nothing here/i)
    expect(within(done).queryByRole('button', { name: 'Show completed' })).toBeNull()
  })

  it('Done reads "Completed tasks are hidden." with a Show completed button while showCompleted is off', async () => {
    const user = userEvent.setup()
    const { props } = renderList([task('a', 'open')], { showCompleted: false })
    const done = group('Done')
    expect(within(done).getByText('Completed tasks are hidden.')).toBeInTheDocument()
    expect(within(done).queryByText('Nothing here.')).toBeNull()

    await user.click(within(done).getByRole('button', { name: 'Show completed' }))
    expect(props.onToggleCompleted).toHaveBeenCalledTimes(1)
    // Only the Done group offers it.
    expect(screen.getAllByRole('button', { name: 'Show completed' })).toHaveLength(1)
  })

  // QA #12: the Done stat card said 3 while this group read 0 beside "hidden".
  it('with the completed count known, the hidden Done group says how many and counts them', () => {
    renderList([task('a', 'open')], { showCompleted: false, hiddenCompleted: 3 })
    const done = group('Done')
    expect(within(done).getByText('3 completed tasks are hidden.')).toBeInTheDocument()
    expect(within(done).getByTestId('count-pill')).toHaveTextContent('3')
    expect(within(done).getByRole('button', { name: 'Show completed' })).toBeInTheDocument()
  })

  it('with no completed task at all the hidden Done group offers nothing to show', () => {
    renderList([task('a', 'open')], { showCompleted: false, hiddenCompleted: 0 })
    const done = group('Done')
    expect(within(done).getByText('No completed tasks yet.')).toBeInTheDocument()
    expect(within(done).queryByRole('button', { name: 'Show completed' })).toBeNull()
  })

  it('the hidden line is not drawn once completed tasks are shown', () => {
    renderList([task('a', 'open')], { showCompleted: true })
    expect(screen.queryByText('Completed tasks are hidden.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show completed' })).toBeNull()
  })

  it('renders the footer inside the card', () => {
    renderList([task('a', 'open')], { footer: <nav aria-label="Task pages">pager</nav> })
    const card = screen.getByTestId('task-table')
    expect(within(card).getByRole('navigation', { name: 'Task pages' })).toBeInTheDocument()
  })

  it('opens a task through the title button', async () => {
    const user = userEvent.setup()
    const { props } = renderList([task('a', 'open')])
    await user.click(screen.getByTestId('task-open-a'))
    expect(props.onOpen).toHaveBeenCalledWith('a')
  })

  it('scrolls sideways below 800px (the rows keep their width) and stacks the rows at 640px and below', () => {
    renderList([task('a', 'open')])
    const row = screen.getByTestId('task-row-a')
    const scroller = row.closest('.overflow-x-auto')
    expect(scroller).not.toBeNull()
    expect(scroller!.firstElementChild!.className).toContain('min-[641px]:min-w-[800px]')
    // The 7 desktop tracks, the 3 stacked ones.
    expect(row.className).toContain('min-[641px]:grid-cols-[28px_minmax(220px,1fr)_minmax(160px,220px)_120px_88px_56px_32px]')
    expect(row.className).toContain('grid-cols-[28px_minmax(0,1fr)_32px]')
  })
})
