import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Task } from '@/api/tasks'
import { isolate } from '@/lib/bidi'
import { useAuthStore } from '@/store/authStore'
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
// A stray sonner toast would mean useAppMutation's default onError ran.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

import { cancelTask, completeTask, deleteTask, reopenTask, startTask } from '@/api/tasks'
import { TaskRow } from '../TaskRow'

const startMock = vi.mocked(startTask)
const completeMock = vi.mocked(completeTask)
const reopenMock = vi.mocked(reopenTask)
const cancelMock = vi.mocked(cancelTask)
const deleteMock = vi.mocked(deleteTask)

const PEOPLE: Record<string, string> = { 'u-1': 'You', 'u-2': 'Ada Lovelace', 'u-3': 'Grace Hopper' }
const nameOf = (id: string) => PEOPLE[id] ?? 'Someone'

const NOW = '2026-10-27T09:00:00Z'
const assignee = (user_id: string) => ({ user_id, added_by: 'u-2', added_at: NOW })

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't-1',
    title: 'Send NDA',
    description: '',
    status: 'open',
    priority: 'normal',
    source: 'user',
    due_at: null,
    created_by: 'u-2',
    created_at: NOW,
    updated_at: NOW,
    assignees: [assignee('u-1')],
    documents: [],
    ...over,
  }
}

const doc = (n: number) => ({
  document_id: `d-${n}`,
  workspace_id: `ws-${n}`,
  title: `Supplier Agreement ${n}.pdf`,
  linked_by: 'u-2',
  linked_at: NOW,
})

function renderRow(t: Task = task(), onOpen = vi.fn()) {
  const utils = renderWithProviders(
    <ul>
      <TaskRow task={t} nameOf={nameOf} onOpen={onOpen} />
    </ul>,
  )
  return { ...utils, onOpen }
}

const markDone = (title = 'Send NDA') => 'Mark as done: ' + isolate(title)
const markUndone = (title = 'Send NDA') => 'Mark as not done: ' + isolate(title)
const checkbox = (name: string) => screen.getByRole('checkbox', { name })
const kebab = (title = 'Send NDA') => screen.getByRole('button', { name: 'More actions for ' + isolate(title) })
const meta = () => screen.getByTestId('task-meta')

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const asUser = (id: string) =>
  useAuthStore.setState({
    user: { id, role: 'member', email: `${id}@x.test`, display_name: id, mfa_enabled: false } as User,
  })

beforeEach(() => {
  vi.clearAllMocks()
  asUser('u-1')
  startMock.mockResolvedValue(task({ status: 'in_progress' }))
  completeMock.mockResolvedValue(task({ status: 'done' }))
  reopenMock.mockResolvedValue(task({ status: 'open' }))
  cancelMock.mockResolvedValue(task({ status: 'cancelled' }))
  deleteMock.mockResolvedValue(undefined)
})

describe('TaskRow checkbox', () => {
  it('"Mark as done: Send NDA" calls completeTask once, stays aria-disabled and aria-busy until it resolves, and does not flip on its own', async () => {
    const user = userEvent.setup()
    const call = deferred<Task>()
    completeMock.mockReturnValue(call.promise)
    renderRow()

    const box = checkbox(markDone())
    expect(box).not.toBeChecked()
    await user.click(box)

    expect(completeMock).toHaveBeenCalledTimes(1)
    expect(completeMock).toHaveBeenCalledWith('t-1')
    await waitFor(() => expect(box).toHaveAttribute('aria-disabled', 'true'))
    expect(box).toHaveAttribute('aria-busy', 'true')
    // Not optimistic: the box shows the task's status, and that has not changed.
    expect(box).not.toBeChecked()

    call.resolve(task({ status: 'done' }))
    await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'))
    expect(box).not.toHaveAttribute('aria-busy')
    expect(completeMock).toHaveBeenCalledTimes(1)
  })

  it('while the call runs the box keeps focus (aria-disabled, never the disabled attribute) and a second activation does nothing', async () => {
    const user = userEvent.setup()
    const call = deferred<Task>()
    completeMock.mockReturnValue(call.promise)
    renderRow()

    const box = checkbox(markDone())
    box.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(box).toHaveAttribute('aria-disabled', 'true'))
    // A natively disabled control would drop focus to <body>.
    expect(box).not.toBeDisabled()
    expect(box).toHaveFocus()

    await user.keyboard(' ')
    await user.click(box)
    expect(completeMock).toHaveBeenCalledTimes(1)
    expect(reopenMock).not.toHaveBeenCalled()

    call.resolve(task({ status: 'done' }))
    await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'))
    expect(box).toHaveFocus()
  })

  it('looks disabled while busy (the dimmed style survives the move off the disabled attribute)', async () => {
    const user = userEvent.setup()
    completeMock.mockReturnValue(new Promise(() => {}))
    renderRow()
    const box = checkbox(markDone())
    expect(box.className).toContain('aria-disabled:opacity-50')
    expect(box.className).toContain('aria-disabled:cursor-not-allowed')
    await user.click(box)
    await waitFor(() => expect(box).toHaveAttribute('aria-disabled', 'true'))
  })

  it('a done task is checked "Mark as not done: …" and unchecking it calls reopenTask', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'done', completed_at: NOW }))

    const box = checkbox(markUndone())
    expect(box).toBeChecked()
    await user.click(box)

    expect(reopenMock).toHaveBeenCalledWith('t-1')
    expect(completeMock).not.toHaveBeenCalled()
  })

  it('an in-progress task is unchecked and can be completed', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'in_progress' }))
    const box = checkbox(markDone())
    expect(box).not.toBeChecked()
    await user.click(box)
    expect(completeMock).toHaveBeenCalledWith('t-1')
  })

  it('cancelled: the checkbox is disabled, the title is struck through and the cell reads "Cancelled"', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'cancelled' }))

    const box = checkbox(markDone())
    expect(box).toBeDisabled()
    expect(box).not.toBeChecked()
    await user.click(box)
    expect(completeMock).not.toHaveBeenCalled()

    expect(screen.getByTestId('task-open-t-1')).toHaveClass('line-through')
    const badge = screen.getByTestId('task-cancelled')
    expect(badge).toHaveTextContent('Cancelled')
    // The due text is replaced by the badge, not repeated beside it.
    expect(screen.queryByTestId('task-due')).toBeNull()
  })

  it('Space on the focused checkbox toggles it', async () => {
    const user = userEvent.setup()
    renderRow()
    checkbox(markDone()).focus()
    await user.keyboard(' ')
    expect(completeMock).toHaveBeenCalledWith('t-1')
  })

  it('a failed completion keeps the box unchecked and re-enables it', async () => {
    const user = userEvent.setup()
    completeMock.mockRejectedValue(new Error('boom'))
    renderRow()
    const box = checkbox(markDone())
    await user.click(box)
    await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'))
    expect(box).not.toBeChecked()
  })
})

describe('TaskRow title', () => {
  it('Enter on the title button calls onOpen with the task id; a done title is struck through', async () => {
    const user = userEvent.setup()
    const { onOpen } = renderRow()
    const title = screen.getByTestId('task-open-t-1')
    expect(title).toHaveTextContent('Send NDA')
    expect(title).not.toHaveClass('line-through')
    title.focus()
    await user.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledWith('t-1')
  })

  it('a done title is struck through and muted', () => {
    renderRow(task({ status: 'done', completed_at: NOW }))
    expect(screen.getByTestId('task-open-t-1')).toHaveClass('line-through', 'text-muted-foreground')
  })

  it('the title is the stretched target of the row and the row does not clip its overlay radius', () => {
    renderRow()
    const row = screen.getByTestId('task-row-t-1')
    expect(row).toHaveClass('relative')
    expect(row.className).toContain('[--card-radius:0px]')
    expect(screen.getByTestId('task-open-t-1').className).toContain("after:absolute")
    // The controls above the cover.
    expect(checkbox(markDone())).toHaveClass('relative', 'z-[1]')
    expect(kebab()).toHaveClass('relative', 'z-[1]')
  })
})

describe('TaskRow meta line', () => {
  it('"Your own task" when the user made it for themselves, or for nobody', () => {
    const { unmount } = renderRow(task({ created_by: 'u-1', assignees: [assignee('u-1')] }))
    expect(meta()).toHaveTextContent('Your own task')
    unmount()
    renderRow(task({ created_by: 'u-1', assignees: [] }))
    expect(meta()).toHaveTextContent('Your own task')
  })

  it('"You asked Ada Lovelace" when the user made it for someone else, with +N for more people', () => {
    const { unmount } = renderRow(task({ created_by: 'u-1', assignees: [assignee('u-2')] }))
    expect(meta()).toHaveTextContent('You asked ' + isolate('Ada Lovelace'))
    expect(meta()).not.toHaveTextContent('+')
    unmount()
    // Me, Ada and Grace: the first person other than me, then +1.
    renderRow(task({ created_by: 'u-1', assignees: [assignee('u-1'), assignee('u-2'), assignee('u-3')] }))
    expect(meta()).toHaveTextContent('You asked ' + isolate('Ada Lovelace') + ' +1')
  })

  it('"From Ada Lovelace" when someone else made it', () => {
    renderRow(task({ created_by: 'u-2' }))
    expect(meta()).toHaveTextContent('From ' + isolate('Ada Lovelace'))
  })

  it('"From a workflow" for a workflow task, whoever created it', () => {
    renderRow(task({ source: 'workflow', created_by: 'u-1' }))
    expect(meta()).toHaveTextContent('From a workflow')
  })

  it('the description follows after " · "', () => {
    renderRow(task({ created_by: 'u-2', description: 'Needs a countersignature' }))
    expect(meta()).toHaveTextContent('From ' + isolate('Ada Lovelace') + ' · Needs a countersignature')
  })

  it('has no separator when there is no description', () => {
    renderRow(task({ created_by: 'u-2', description: '' }))
    expect(meta().textContent).not.toContain('·')
  })

  it('tolerates assignees and documents undefined and a creator the directory cannot resolve ("From Someone")', () => {
    const bare = { ...task({ created_by: 'u-unknown' }), assignees: undefined, documents: undefined } as unknown as Task
    renderRow(bare)
    expect(meta()).toHaveTextContent('From ' + isolate('Someone'))
    expect(screen.getByRole('img', { name: 'Unassigned' })).toBeInTheDocument()
    expect(screen.queryByTestId('task-doc-link-t-1')).toBeNull()
  })
})

describe('TaskRow cells', () => {
  it('the chip links to documents[0] with "+2" for three documents', () => {
    renderRow(task({ documents: [doc(1), doc(2), doc(3)] }))
    const chip = screen.getByTestId('task-doc-link-t-1')
    expect(chip).toHaveAttribute('href', '/workspaces/ws-1/documents/d-1')
    expect(chip).toHaveTextContent('Supplier Agreement 1.pdf')
    expect(chip).toHaveTextContent('+2')
    expect(chip).toHaveClass('relative', 'z-[1]')
  })

  it('a single document shows no "+N"', () => {
    renderRow(task({ documents: [doc(1)] }))
    expect(screen.getByTestId('task-doc-link-t-1')).not.toHaveTextContent('+')
  })

  it('shows the priority as a badge ("Medium" for normal) and the due text', () => {
    renderRow(task({ priority: 'urgent' }))
    expect(screen.getByTestId('task-priority')).toHaveTextContent('Urgent')
    expect(screen.getByTestId('task-due')).toHaveTextContent('No due date')
  })

  it('names the assignees "Assigned to …" on the avatar stack, or "Unassigned" without any', () => {
    const { unmount } = renderRow(task({ assignees: [assignee('u-1'), assignee('u-2')] }))
    expect(screen.getByRole('img', { name: /^Assigned to / })).toHaveAccessibleName(
      expect.stringContaining('Ada Lovelace'),
    )
    unmount()
    renderRow(task({ assignees: [] }))
    expect(screen.getByRole('img', { name: 'Unassigned' })).toHaveTextContent('—')
  })

  it('draws at most two 24px avatars and the +N chip, which fits the 56px assignees track', () => {
    renderRow(task({ assignees: [assignee('u-1'), assignee('u-2'), assignee('u-3')] }))
    const stack = screen.getByRole('img', { name: /^Assigned to / })
    // 24 + (24 - 8 overlap) + (24 - 8 overlap) = 56.
    expect(stack.querySelectorAll('.h-6.w-6')).toHaveLength(2)
    expect(stack.querySelector('.h-7')).toBeNull()
    expect(stack).toHaveTextContent('+1')
  })

  it('puts the due cell above the stretched title cover so its full-text tooltip is reachable, without widening the cell', () => {
    renderRow(task({ due_at: '2026-10-20T09:00:00Z' }))
    const due = screen.getByTestId('task-due')
    expect(due).toHaveClass('relative', 'z-[1]', 'justify-self-start')
    expect(due).toHaveAttribute('title')
  })

  it('keeps the Tab order checkbox, title, chip, kebab', async () => {
    const user = userEvent.setup()
    renderRow(task({ documents: [doc(1)] }))
    await user.tab()
    expect(checkbox(markDone())).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('task-open-t-1')).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('task-doc-link-t-1')).toHaveFocus()
    await user.tab()
    expect(kebab()).toHaveFocus()
  })
})

describe('TaskRow kebab', () => {
  const items = () => screen.getAllByRole('menuitem').map((el) => el.textContent)

  it('open: Open details, Start, Complete, Cancel task, Delete', async () => {
    const user = userEvent.setup()
    renderRow()
    await user.click(kebab())
    await screen.findByRole('menuitem', { name: 'Open details' })
    expect(items()).toEqual(['Open details', 'Start', 'Complete', 'Cancel task', 'Delete'])
  })

  it('in progress: no Start', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'in_progress' }))
    await user.click(kebab())
    await screen.findByRole('menuitem', { name: 'Open details' })
    expect(items()).toEqual(['Open details', 'Complete', 'Cancel task', 'Delete'])
  })

  it('done: Reopen and no Cancel task, no Complete', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'done', completed_at: NOW }))
    await user.click(kebab())
    await screen.findByRole('menuitem', { name: 'Open details' })
    expect(items()).toEqual(['Open details', 'Reopen', 'Delete'])
  })

  it('cancelled: Reopen is how it comes back', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'cancelled' }))
    await user.click(kebab())
    await screen.findByRole('menuitem', { name: 'Open details' })
    expect(items()).toEqual(['Open details', 'Reopen', 'Delete'])
  })

  it('Open details calls onOpen with the id', async () => {
    const user = userEvent.setup()
    const { onOpen } = renderRow()
    await user.click(kebab())
    await user.click(await screen.findByRole('menuitem', { name: 'Open details' }))
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('t-1'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Start', startMock],
    ['Complete', completeMock],
    ['Cancel task', cancelMock],
  ])('%s calls its action once', async (name, fn) => {
    const user = userEvent.setup()
    renderRow()
    await user.click(kebab())
    await user.click(await screen.findByRole('menuitem', { name }))
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1))
    expect(fn).toHaveBeenCalledWith('t-1')
  })

  it('Reopen calls reopenTask', async () => {
    const user = userEvent.setup()
    renderRow(task({ status: 'done', completed_at: NOW }))
    await user.click(kebab())
    await user.click(await screen.findByRole('menuitem', { name: 'Reopen' }))
    await waitFor(() => expect(reopenMock).toHaveBeenCalledWith('t-1'))
  })

  it('Delete opens a confirm that starts on Cancel, names the task, and calls deleteTask only on confirm', async () => {
    const user = userEvent.setup()
    renderRow()
    const trigger = kebab()
    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete task?' })
    expect(deleteMock).not.toHaveBeenCalled()
    expect(dialog).toHaveTextContent(
      '“' + isolate('Send NDA') + '” will be removed from every inbox. Its comments and activity go with it.',
    )
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith('t-1'))
  })

  it('Cancel in the confirm gives focus back to the kebab and deletes nothing', async () => {
    const user = userEvent.setup()
    renderRow()
    const trigger = kebab()
    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteMock).not.toHaveBeenCalled()
    expect(trigger).toHaveFocus()
  })

  it('while one action runs every item is disabled, Delete included (one call at a time on a task)', async () => {
    const user = userEvent.setup()
    const call = deferred<Task>()
    startMock.mockReturnValue(call.promise)
    renderRow()
    await user.click(kebab())
    await user.click(await screen.findByRole('menuitem', { name: 'Start' }))
    await waitFor(() => expect(checkbox(markDone())).toHaveAttribute('aria-disabled', 'true'))

    await user.click(kebab())
    for (const name of ['Complete', 'Cancel task', 'Delete']) {
      expect(await screen.findByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true')
    }
    // Choosing the disabled Delete does not open the confirm.
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    call.resolve(task({ status: 'in_progress' }))
  })

  it('shares one set of mutations with the checkbox: a pending menu action disables (aria-disabled) the checkbox', async () => {
    const user = userEvent.setup()
    const call = deferred<Task>()
    startMock.mockReturnValue(call.promise)
    renderRow()
    await user.click(kebab())
    await user.click(await screen.findByRole('menuitem', { name: 'Start' }))
    await waitFor(() => expect(checkbox(markDone())).toHaveAttribute('aria-disabled', 'true'))
    // Not a complete/reopen call, so the checkbox is disabled but not busy.
    expect(checkbox(markDone())).not.toHaveAttribute('aria-busy')
    call.resolve(task({ status: 'in_progress' }))
    await waitFor(() => expect(checkbox(markDone())).not.toHaveAttribute('aria-disabled'))
  })
})

// QA 2026-11-07: "+971…" read "…971+" in Arabic. A phone number in a task's title or description
// is held left to right as one unit (BidiText), in an RTL page as anywhere.
describe('TaskRow in an RTL page', () => {
  beforeEach(() => document.documentElement.setAttribute('dir', 'rtl'))
  afterEach(() => document.documentElement.removeAttribute('dir'))

  it('holds a phone number in the title and the description left to right', () => {
    renderRow(task({ title: 'اتصل بالمورد +971 55 808 6462', description: 'الرقم البديل 04 123 4567' }))
    const title = screen.getByTestId('task-open-t-1')
    expect(title.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 55 808 6462')
    expect(title).toHaveTextContent('اتصل بالمورد +971 55 808 6462')
    expect(meta().querySelector('bdi[dir="ltr"]')?.textContent).toBe('04 123 4567')
  })
})
