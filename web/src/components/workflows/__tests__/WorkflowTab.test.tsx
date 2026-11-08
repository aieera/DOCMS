// The Workflow tab reads the document's latest run. These pin what the QA report's run showed
// wrong: a run that ended, and the step that is actually waiting in a run of more than one.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { useAuthStore } from '@/store/authStore'
import { server } from '@/test/mocks/server'

import { WorkflowTab } from '../WorkflowTab'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))

const ME = 'u-me'
const OTHER = 'u-other'

const instance = (over: Record<string, unknown> = {}) => ({
  id: 'wi-1', tenant_id: 't', definition_id: 'def', document_id: 'd1', initiated_by: OTHER,
  status: 'running', current_step: 0, created_at: '2026-11-07T10:00:00Z', ...over,
})
const task = (id: string, step: string, status: string, assignee = ME) => ({
  id, tenant_id: 't', instance_id: 'wi-1', document_id: 'd1', step_name: step, assignee_id: assignee, status,
  created_at: '2026-11-07T10:00:00Z',
})

let bundle: { instance: unknown; tasks: unknown[] } | null
let recalls: number
let recallStatus: number

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const r = render(
    <QueryClientProvider client={client}>
      <WorkflowTab documentId="d1" />
    </QueryClientProvider>,
  )
  return { ...r, client, invalidate }
}

beforeEach(() => {
  bundle = null
  recalls = 0
  recallStatus = 204
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
  useAuthStore.setState({ user: { id: ME, email: 'me@x', role: 'member', tenant_id: 't' } as never })
  server.use(
    http.get('*/api/v1/workflows/documents/d1', () =>
      bundle ? HttpResponse.json(bundle) : new HttpResponse(null, { status: 204 }),
    ),
    http.post('*/api/v1/workflows/instances/wi-1/recall', () => {
      recalls += 1
      return new HttpResponse(recallStatus === 204 ? null : JSON.stringify({ error: 'too late' }), { status: recallStatus })
    }),
    http.get('*/api/v1/workflows/definitions', () => HttpResponse.json([])),
  )
})

describe('<WorkflowTab> with several steps', () => {
  it('offers the decision on the step that is waiting, not on the first one', async () => {
    bundle = {
      instance: instance({ current_step: 1 }),
      tasks: [task('t1', 'Legal', 'completed', OTHER), task('t2', 'Finance', 'pending')],
    }
    renderTab()
    const rows = within(await screen.findByTestId('workflow-timeline')).getAllByRole('listitem')
    expect(within(rows[0]).queryByRole('button', { name: 'tab.actions.approve' })).not.toBeInTheDocument()
    expect(within(rows[1]).getByRole('button', { name: 'tab.actions.approve' })).toBeInTheDocument()
  })

  // The timeline has more rows than the run has steps: a delegation leaves a row behind.
  it('offers it after a delegation too, where the row is not at the step index', async () => {
    bundle = {
      instance: instance({ current_step: 0 }),
      tasks: [task('t1', 'Legal', 'delegated', OTHER), task('t2', 'Legal', 'pending')],
    }
    renderTab()
    const rows = within(await screen.findByTestId('workflow-timeline')).getAllByRole('listitem')
    expect(within(rows[1]).getByRole('button', { name: 'tab.actions.approve' })).toBeInTheDocument()
  })

  it('names the step that is waiting in the banner', async () => {
    bundle = {
      instance: instance({ current_step: 1 }),
      tasks: [task('t1', 'Legal', 'completed', OTHER), task('t2', 'Finance', 'pending', OTHER)],
    }
    renderTab()
    expect(await screen.findByText('tab.banner.running')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'tab.actions.approve' })).not.toBeInTheDocument()
  })
})

describe('<WorkflowTab> after the run has ended', () => {
  it.each([
    [{ status: 'completed', outcome: 'approved' }, 'tab.banner.approved', 'status.completed'],
    [{ status: 'completed', outcome: 'rejected' }, 'tab.banner.rejected', 'status.rejected'],
    [{ status: 'cancelled', outcome: 'recalled' }, 'tab.banner.recalled', 'status.cancelled'],
    [{ status: 'cancelled' }, 'tab.banner.cancelled', 'status.cancelled'],
    [{ status: 'failed', outcome: 'failed' }, 'tab.banner.failed', 'status.failed'],
  ])('says how it ended: %j', async (end, banner, badge) => {
    bundle = { instance: instance({ ...end, initiated_by: ME }), tasks: [task('t1', 'Legal', 'completed')] }
    renderTab()
    expect(await screen.findByText(banner)).toBeInTheDocument()
    expect(screen.getByTestId('workflow-status-badge')).toHaveTextContent(badge)
    expect(screen.queryByTestId('workflow-tab-recall')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'tab.actions.approve' })).not.toBeInTheDocument()
  })

  it('keeps the timeline, and a way to start another', async () => {
    bundle = { instance: instance({ status: 'completed', outcome: 'rejected' }), tasks: [task('t1', 'Legal', 'rejected')] }
    renderTab()
    expect(await screen.findByTestId('workflow-timeline')).toBeInTheDocument()
    expect(screen.getByTestId('workflow-tab-start')).toBeInTheDocument()
  })

  it('reads the document again when the run ends, so the header follows', async () => {
    bundle = { instance: instance(), tasks: [task('t1', 'Legal', 'pending')] }
    const { client, invalidate } = renderTab()
    await screen.findByTestId('workflow-timeline')
    expect(invalidate).not.toHaveBeenCalled()

    bundle = { instance: instance({ status: 'completed', outcome: 'approved' }), tasks: [task('t1', 'Legal', 'completed')] }
    await client.refetchQueries({ queryKey: ['workflow-instance', 'd1'] })

    await waitFor(() =>
      expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual(
        expect.arrayContaining([['document', 'd1'], ['gql', 'document-detail', 'd1']]),
      ),
    )
  })
})

describe('<WorkflowTab> recall', () => {
  it('lets the person who started it recall it before anyone has decided', async () => {
    bundle = { instance: instance({ initiated_by: ME }), tasks: [task('t1', 'Legal', 'pending', OTHER)] }
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('workflow-tab-recall'))
    await user.click(await screen.findByRole('button', { name: 'tab.recall_confirm.confirm' }))
    await waitFor(() => expect(recalls).toBe(1))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('tab.toasts.recalled'))
  })

  it('offers it to nobody else', async () => {
    bundle = { instance: instance({ initiated_by: OTHER }), tasks: [task('t1', 'Legal', 'pending')] }
    renderTab()
    await screen.findByTestId('workflow-timeline')
    expect(screen.queryByTestId('workflow-tab-recall')).not.toBeInTheDocument()
  })

  it('stops offering it once someone has decided', async () => {
    bundle = {
      instance: instance({ initiated_by: ME, current_step: 1 }),
      tasks: [task('t1', 'Legal', 'completed', OTHER), task('t2', 'Finance', 'pending', OTHER)],
    }
    renderTab()
    await screen.findByTestId('workflow-timeline')
    expect(screen.queryByTestId('workflow-tab-recall')).not.toBeInTheDocument()
  })

  it('says why when an approver got there first', async () => {
    bundle = { instance: instance({ initiated_by: ME }), tasks: [task('t1', 'Legal', 'pending', OTHER)] }
    recallStatus = 409
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('workflow-tab-recall'))
    await user.click(await screen.findByRole('button', { name: 'tab.recall_confirm.confirm' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('tab.recall_too_late'))
  })
})
