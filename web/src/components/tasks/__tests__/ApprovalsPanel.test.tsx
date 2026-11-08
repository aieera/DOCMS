import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { isolate } from '@/lib/bidi'
import arCommon from '../../../../public/locales/ar/common.json'
import type { WorkflowTask } from '@/api/workflows'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, params, ...r }: { children: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={to?.replace('$instanceId', params?.instanceId ?? '')} {...r}>{children}</a>
  ),
}))

vi.mock('@/api/workflows', () => ({
  getMyTasks: vi.fn(),
  signalStep: vi.fn(),
}))

vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// A stray sonner toast would mean useAppMutation's default onError ran.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

import { getMyTasks, signalStep } from '@/api/workflows'
import { notify } from '@/lib/notify'
import { ApprovalsPanel } from '../ApprovalsPanel'

const getMyTasksMock = vi.mocked(getMyTasks)
const signalStepMock = vi.mocked(signalStep)

const HOUR = 3_600_000
const row = (over: Partial<WorkflowTask> = {}): WorkflowTask => ({
  id: 'wt-1',
  tenant_id: 'tn-1',
  instance_id: 'inst-1',
  document_id: 'doc-1',
  document_title: 'Supplier agreement.pdf',
  step_name: 'Legal review',
  assignee_id: 'u-1',
  status: 'pending',
  created_at: new Date(Date.now() - 3 * HOUR).toISOString(),
  due_at: new Date(Date.now() + 48 * HOUR).toISOString(),
  ...over,
})

beforeEach(() => {
  getMyTasksMock.mockReset()
  signalStepMock.mockReset()
  vi.mocked(notify.success).mockClear()
  vi.mocked(notify.error).mockClear()
  getMyTasksMock.mockResolvedValue([row()])
  signalStepMock.mockResolvedValue({})
})

const statusOf = (id: string) => within(screen.getByTestId(`approval-row-${id}`)).getByTestId('approval-status')

describe('ApprovalsPanel actions', () => {
  it('Approve calls signalStep("inst-1", 0, "approve") and notify.success("Approval recorded")', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('approve-wt-1'))

    await waitFor(() => expect(signalStepMock).toHaveBeenCalledWith('inst-1', 0, 'approve'))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Approval recorded'))
  })

  it('Reject calls signalStep("inst-1", 0, "reject") and notify.success("Rejection recorded")', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('reject-wt-1'))

    await waitFor(() => expect(signalStepMock).toHaveBeenCalledWith('inst-1', 0, 'reject'))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Rejection recorded'))
  })

  it('refetches the list after a decision (the shared [workflow-tasks] key is invalidated)', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)
    await user.click(await screen.findByTestId('approve-wt-1'))
    await waitFor(() => expect(getMyTasksMock).toHaveBeenCalledTimes(2))
  })

  it('a failed decision raises the server reason through notify.error, never sonner', async () => {
    const user = userEvent.setup()
    signalStepMock.mockRejectedValue({ response: { data: { error: 'step already completed' } } })
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('approve-wt-1'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Step already completed'))
    expect(notify.success).not.toHaveBeenCalled()
    const { toast } = await import('sonner')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a failed decision with no server reason falls back to the catalogue sentence', async () => {
    const user = userEvent.setup()
    signalStepMock.mockRejectedValue(new Error('Network Error'))
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('reject-wt-1'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not record approval decision'))
  })

  it('Delegate posts signalStep(..., "delegate", { delegate_to: "u-9", notes: "fyi" }) and closes the dialog', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    const dialog = await screen.findByRole('dialog', { name: 'Delegate approval' })
    // The description is the catalogue sentence with the step name in it.
    expect(within(dialog).getByText(`Pass “${isolate('Legal review')}” to another user.`)).toBeInTheDocument()

    await user.type(screen.getByTestId('delegate-to-input'), ' u-9 ')
    await user.type(screen.getByTestId('delegate-note-input'), ' fyi ')
    await user.click(screen.getByTestId('delegate-submit'))

    await waitFor(() =>
      expect(signalStepMock).toHaveBeenCalledWith('inst-1', 0, 'delegate', { delegate_to: 'u-9', notes: 'fyi' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(notify.success).toHaveBeenCalledWith('Task delegated')
  })

  it('refuses a blank delegate-to without calling the service, and keeps the dialog open', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    await user.type(await screen.findByTestId('delegate-to-input'), '   ')
    await user.click(screen.getByTestId('delegate-submit'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Delegate-to user is required'))
    expect(signalStepMock).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('a failed delegate reports the server reason, keeps the dialog and what was typed', async () => {
    const user = userEvent.setup()
    signalStepMock.mockRejectedValue({ response: { data: { error: 'no such user' } } })
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    await user.type(await screen.findByTestId('delegate-to-input'), 'u-9')
    await user.click(screen.getByTestId('delegate-submit'))

    // readErrorMessage sentence-cases the server's reason.
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('No such user'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('delegate-to-input')).toHaveValue('u-9')
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('a failed delegate with no server reason says "Could not delegate", never the transport message', async () => {
    const user = userEvent.setup()
    // An AxiosError is an Error: its message is a transport string, not a fix.
    signalStepMock.mockRejectedValue(new Error('Request failed with status code 409'))
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    await user.type(await screen.findByTestId('delegate-to-input'), 'u-9')
    await user.click(screen.getByTestId('delegate-submit'))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not delegate'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('Cancel closes the delegate dialog without a call', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(signalStepMock).not.toHaveBeenCalled()
  })

  it('reopens the delegate dialog empty, never with the last row\'s text', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('delegate-wt-1'))
    await user.type(await screen.findByTestId('delegate-to-input'), 'u-9')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await user.click(screen.getByTestId('delegate-wt-1'))
    expect(await screen.findByTestId('delegate-to-input')).toHaveValue('')
  })

  it('shows Approve (primary), Reject (outline), Delegate (ghost) and a View flow link on a pending row only', async () => {
    getMyTasksMock.mockResolvedValue([row(), row({ id: 'wt-2', instance_id: 'inst-2', status: 'completed' })])
    renderWithProviders(<ApprovalsPanel />)

    const pending = await screen.findByTestId('approval-row-wt-1')
    expect(within(pending).getByTestId('approve-wt-1')).toHaveClass('bg-primary', 'h-8')
    expect(within(pending).getByTestId('reject-wt-1')).toHaveClass('border', 'h-8')
    expect(within(pending).getByTestId('delegate-wt-1')).toHaveClass('hover:bg-accent', 'h-8')
    expect(within(pending).getByRole('link', { name: 'View flow' })).toHaveAttribute('href', '/workflows/instances/inst-1')

    const done = screen.getByTestId('approval-row-wt-2')
    expect(within(done).queryByTestId('approve-wt-2')).toBeNull()
    expect(within(done).queryByTestId('reject-wt-2')).toBeNull()
    expect(within(done).queryByTestId('delegate-wt-2')).toBeNull()
    expect(within(done).queryByRole('link', { name: 'View flow' })).toBeNull()
  })

  it('disables the three actions while a decision is in flight', async () => {
    const user = userEvent.setup()
    let settle!: () => void
    signalStepMock.mockReturnValue(new Promise((res) => { settle = () => res({}) }))
    renderWithProviders(<ApprovalsPanel />)

    await user.click(await screen.findByTestId('approve-wt-1'))
    await waitFor(() => expect(screen.getByTestId('reject-wt-1')).toBeDisabled())
    expect(screen.getByTestId('approve-wt-1')).toBeDisabled()
    expect(screen.getByTestId('delegate-wt-1')).toBeDisabled()
    await act(async () => { settle() })
  })
})

describe('ApprovalsPanel filter', () => {
  it('is a small segmented control named "Approval status" with Pending selected', async () => {
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approve-wt-1')

    const group = screen.getByRole('group', { name: 'Approval status' })
    expect(within(group).getByRole('button', { name: 'Pending' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(group).getByRole('button', { name: 'Completed' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(group).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false')
    // size="sm": the 32px track.
    expect(group).toHaveClass('h-8')
  })

  it('Pending / Completed / All request getMyTasks({ status: "pending" | "completed" | undefined })', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approve-wt-1')
    expect(getMyTasksMock).toHaveBeenLastCalledWith({ status: 'pending' })

    await user.click(screen.getByRole('button', { name: 'Completed' }))
    await waitFor(() => expect(getMyTasksMock).toHaveBeenLastCalledWith({ status: 'completed' }))

    await user.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(getMyTasksMock).toHaveBeenLastCalledWith({ status: undefined }))

    await user.click(screen.getByRole('button', { name: 'Pending' }))
    await waitFor(() => expect(getMyTasksMock).toHaveBeenLastCalledWith({ status: 'pending' }))
  })

  it('keeps the query key [workflow-tasks, filter], shared with the segment count', async () => {
    const user = userEvent.setup()
    const { client } = renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approve-wt-1')
    expect(client.getQueryData(['workflow-tasks', 'pending'])).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(client.getQueryData(['workflow-tasks', 'all'])).toBeDefined())
  })
})

describe('ApprovalsPanel rows', () => {
  it('reads the step name, then "on {document}" · "Assigned {relative}" · "due {relative}"', async () => {
    renderWithProviders(<ApprovalsPanel />)
    const r = await screen.findByTestId('approval-row-wt-1')

    expect(within(r).getByRole('heading', { name: 'Legal review' })).toBeInTheDocument()
    const meta = within(r).getByTestId('approval-meta')
    expect(meta).toHaveTextContent('on Supplier agreement.pdf · Assigned 3 hours ago · due in 2 days')
    // A document title is user text: it is isolated, not interpolated bare.
    expect(within(meta).getByText('Supplier agreement.pdf').closest('bdi')).not.toBeNull()
    // A step name is user text: isolated in <bdi>, so an Arabic name does not
    // reorder or flip the heading.
    expect(within(r).getByTestId('approval-title').querySelector('bdi')).toHaveTextContent('Legal review')
  })

  it('omits the document part and the due part when the task carries neither', async () => {
    getMyTasksMock.mockResolvedValue([row({ document_title: undefined, due_at: undefined })])
    renderWithProviders(<ApprovalsPanel />)
    const meta = within(await screen.findByTestId('approval-row-wt-1')).getByTestId('approval-meta')
    expect(meta).toHaveTextContent(/^Assigned 3 hours ago$/)
  })

  it('does not render the dead hidden user-id span', async () => {
    renderWithProviders(<ApprovalsPanel />)
    const r = await screen.findByTestId('approval-row-wt-1')
    expect(r.closest('section')?.querySelector('span.hidden')).toBeNull()
  })

  it('status badges read the catalogue label, never the raw "pending"', async () => {
    renderWithProviders(<ApprovalsPanel />)
    const badge = within(await screen.findByTestId('approval-row-wt-1')).getByTestId('approval-status')
    expect(badge).toHaveTextContent('Pending')
    expect(badge.textContent).not.toBe('pending')
  })

  // The API returns exactly these (services/workflow/internal/handler/handler.go:451);
  // an approve outcome is stored as `completed`, never `approved`.
  it.each([
    ['pending', 'Pending', 'var(--chart-5)'],
    ['completed', 'Completed', 'var(--chart-2)'],
    ['rejected', 'Rejected', 'var(--destructive)'],
    ['delegated', 'Delegated', 'var(--chart-3)'],
    ['escalated', 'Escalated', 'var(--chart-4)'],
    ['skipped', 'Skipped', 'var(--muted-foreground)'],
    ['in_progress', 'In progress', 'var(--chart-5)'],
  ])('status %s reads "%s" with the %s dot', async (status, label, dot) => {
    getMyTasksMock.mockResolvedValue([row({ status })])
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approval-row-wt-1')
    const badge = statusOf('wt-1')
    expect(badge).toHaveTextContent(new RegExp(`^${label}$`))
    expect((badge.querySelector('span[aria-hidden="true"]') as HTMLElement).style.backgroundColor).toBe(dot)
  })

  it('keeps a legacy "approved" status labelled "Approved" in the done tone', async () => {
    getMyTasksMock.mockResolvedValue([row({ status: 'approved' })])
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approval-row-wt-1')
    expect(statusOf('wt-1')).toHaveTextContent(/^Approved$/)
  })

  it('an unknown status renders a neutral badge with a humanised label, never the raw key', async () => {
    getMyTasksMock.mockResolvedValue([row({ status: 'on_hold' }), row({ id: 'wt-2', status: 'done' })])
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approval-row-wt-1')

    expect(statusOf('wt-1')).toHaveTextContent(/^On hold$/)
    expect((statusOf('wt-1').querySelector('span[aria-hidden="true"]') as HTMLElement).style.backgroundColor).toBe('var(--muted-foreground)')
    // `done` is a lightweight-task key in the catalogue; it must not leak into this badge.
    expect(statusOf('wt-2')).toHaveTextContent(/^Done$/)
    expect(screen.queryByText(/tasks\.status_/)).toBeNull()
    expect(screen.queryByText('on_hold')).toBeNull()
  })

  it('a pending row does not show the Completed label and vice versa', async () => {
    getMyTasksMock.mockResolvedValue([row(), row({ id: 'wt-2', status: 'completed' })])
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByTestId('approval-row-wt-1')
    expect(statusOf('wt-1')).toHaveTextContent(/^Pending$/)
    expect(statusOf('wt-2')).toHaveTextContent(/^Completed$/)
  })
})

describe('ApprovalsPanel states', () => {
  it('shows skeleton rows (aria-busy) while the list loads', () => {
    getMyTasksMock.mockReturnValue(new Promise(() => {}))
    renderWithProviders(<ApprovalsPanel />)
    expect(screen.getAllByTestId('approval-skeleton').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByTestId('approvals-list')).toHaveAttribute('aria-busy', 'true')
  })

  it('an empty list shows "No approvals waiting"', async () => {
    getMyTasksMock.mockResolvedValue([])
    renderWithProviders(<ApprovalsPanel />)
    expect(await screen.findByText('No approvals waiting')).toBeInTheDocument()
    expect(screen.getByText('Approval steps assigned to you appear here.')).toBeInTheDocument()
  })

  it('a null body (the API sends null for none) is also the empty state', async () => {
    getMyTasksMock.mockResolvedValue(null as never)
    renderWithProviders(<ApprovalsPanel />)
    expect(await screen.findByText('No approvals waiting')).toBeInTheDocument()
  })

  it('failure shows Retry, never the empty state, and Retry refetches', async () => {
    const user = userEvent.setup()
    getMyTasksMock.mockRejectedValueOnce(new Error('boom')).mockResolvedValue([row()])
    renderWithProviders(<ApprovalsPanel />)

    const retry = await screen.findByRole('button', { name: /retry/i })
    expect(screen.getByText("Couldn't load approvals")).toBeInTheDocument()
    expect(screen.queryByText('No approvals waiting')).toBeNull()

    await user.click(retry)
    expect(await screen.findByTestId('approve-wt-1')).toBeInTheDocument()
  })

  it('keeps the filter control while loading, failed and empty, so the user can switch', async () => {
    getMyTasksMock.mockRejectedValue(new Error('boom'))
    renderWithProviders(<ApprovalsPanel />)
    await screen.findByRole('button', { name: /retry/i })
    expect(screen.getByRole('group', { name: 'Approval status' })).toBeInTheDocument()
  })
})

describe('ApprovalsPanel Arabic', () => {
  it('reads the approval wording «موافقة» / «موافق عليها», never «معتمد»', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      getMyTasksMock.mockResolvedValue([
        row(),
        row({ id: 'wt-2', status: 'completed' }),
        row({ id: 'wt-3', status: 'skipped' }),
        row({ id: 'wt-4', status: 'approved' }),
      ])
      renderWithProviders(<ApprovalsPanel />)
      await screen.findByTestId('approve-wt-1')

      expect(screen.getByTestId('approve-wt-1')).toHaveTextContent('موافقة')
      expect(screen.getByRole('group', { name: 'حالة الموافقات' })).toBeInTheDocument()
      expect(statusOf('wt-1')).toHaveTextContent('في الانتظار')
      expect(statusOf('wt-2')).toHaveTextContent('مكتملة')
      expect(statusOf('wt-3')).toHaveTextContent('تم تخطيها')
      expect(statusOf('wt-4')).toHaveTextContent('موافق عليها')
      expect(document.body.textContent).not.toMatch(/معتمد|اعتماد/)
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe('ApprovalsPanel accessibility', () => {
  it.each(AXE_MODES)('has no axe violations with a pending row (%s)', async (mode) => {
    getMyTasksMock.mockResolvedValue([row(), row({ id: 'wt-2', instance_id: 'inst-2', status: 'completed', due_at: undefined })])
    const { container } = renderWithProviders(inMode(<ApprovalsPanel />, mode))
    await screen.findByTestId('approve-wt-1')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations with the delegate dialog open (%s)', async (mode) => {
    const user = userEvent.setup()
    renderWithProviders(inMode(<ApprovalsPanel />, mode))
    await user.click(await screen.findByTestId('delegate-wt-1'))
    await screen.findByRole('dialog')
    // The dialog is portalled to document.body, outside the mode wrapper.
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('has no axe violations when empty (%s)', async (mode) => {
    getMyTasksMock.mockResolvedValue([])
    const { container } = renderWithProviders(inMode(<ApprovalsPanel />, mode))
    await screen.findByText('No approvals waiting')
    await expectNoAxeViolations(container)
  })
})
