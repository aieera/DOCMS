import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'

import { server } from '@/test/mocks/server'
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer'
import { describeActivity } from '@/components/tasks/TaskActivity'
import { useAuthStore } from '@/store/authStore'

// The drawer renders TanStack Router <Link>s for linked documents; the
// test only asserts they exist, so a minimal stub keeps the test free of
// a router provider.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...rest }: { children: React.ReactNode; [k: string]: unknown }) => (
    <a data-testid={rest['data-testid'] as string}>{children}</a>
  ),
}))

const TASK = {
  id: 't1',
  title: 'Review supplier agreement',
  description: 'Check the indemnity clause',
  status: 'open',
  priority: 'high',
  source: 'user',
  due_at: null,
  created_by: 'creator-1',
  created_at: '2026-07-28T10:00:00Z',
  updated_at: '2026-07-28T10:00:00Z',
  assignees: [{ user_id: 'assignee-1', added_by: 'creator-1', added_at: '2026-07-28T10:00:00Z' }],
  documents: [
    {
      document_id: 'd1',
      workspace_id: 'w1',
      title: 'Supplier Agreement.pdf',
      linked_by: 'creator-1',
      linked_at: '2026-07-28T10:00:00Z',
    },
  ],
}

function mockTaskRoutes(overrides: Partial<typeof TASK> = {}) {
  server.use(
    http.get('*/api/v1/tasks/t1', () => HttpResponse.json({ ...TASK, ...overrides })),
    http.get('*/api/v1/tasks/t1/comments', () => HttpResponse.json([])),
    http.get('*/api/v1/tasks/t1/activity', () => HttpResponse.json([])),
    http.get('*/api/v1/auth/users/directory', () => HttpResponse.json({ users: [] })),
  )
}

function renderDrawer(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TaskDetailDrawer taskId="t1" onClose={onClose} />
    </QueryClientProvider>,
  )
  return { onClose }
}

function signIn(id: string, role = 'member') {
  useAuthStore.setState({
    user: { id, role, email: `${id}@acme.test`, display_name: id } as never,
  })
}

describe('TaskDetailDrawer', () => {
  beforeEach(() => signIn('assignee-1'))

  it('renders nothing when no task is selected', () => {
    const qc = new QueryClient()
    const { container } = render(
      <QueryClientProvider client={qc}>
        <TaskDetailDrawer taskId={null} onClose={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  // QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence.
  it('holds a phone number in an Arabic title and description left to right', async () => {
    mockTaskRoutes({ title: 'اتصل بالمورد +971 55 808 6462', description: 'أو راسل sales@acme.ae' })
    renderDrawer()
    const heading = await screen.findByRole('heading', { name: /اتصل بالمورد/ })
    expect(heading).toHaveAttribute('dir', 'auto')
    expect(heading.querySelector('bdi[dir="ltr"]')?.textContent).toBe('+971 55 808 6462')
    expect(screen.getByText(/أو راسل/).querySelector('bdi[dir="ltr"]')?.textContent).toBe('sales@acme.ae')
  })

  it('shows the task detail, status/priority badges and linked documents', async () => {
    mockTaskRoutes()
    renderDrawer()

    expect(await screen.findByText('Review supplier agreement')).toBeInTheDocument()
    expect(screen.getByText('Check the indemnity clause')).toBeInTheDocument()
    expect(screen.getByText('open')).toBeInTheDocument()
    expect(screen.getByText('High')).toBeInTheDocument()
    expect(screen.queryByText('high')).toBeNull()
    expect(await screen.findByTestId('task-doc-link-d1')).toBeInTheDocument()
  })

  it("a normal-priority task's badge reads \"Medium\", never the raw \"normal\"", async () => {
    mockTaskRoutes({ priority: 'normal' })
    renderDrawer()

    const badge = (await screen.findByText('Medium')).closest('[data-testid="status-badge"]') as HTMLElement
    expect(badge).not.toBeNull()
    expect(screen.queryByText('normal')).toBeNull()
    // The priority badge is the shared StatusBadge in the priority's tone (PRIORITY_TONE.normal).
    expect((badge.querySelector('span[aria-hidden="true"]') as HTMLElement).style.backgroundColor).toBe('var(--chart-5)')
  })

  it.each([
    ['urgent', 'Urgent', 'var(--destructive)'],
    ['high', 'High', 'var(--chart-1)'],
    ['low', 'Low', 'var(--muted-foreground)'],
  ])('priority %s reads "%s" in its tone', async (priority, label, dot) => {
    mockTaskRoutes({ priority })
    renderDrawer()

    const badge = (await screen.findByText(label)).closest('[data-testid="status-badge"]') as HTMLElement
    expect((badge.querySelector('span[aria-hidden="true"]') as HTMLElement).style.backgroundColor).toBe(dot)
  })

  it('an assignee can complete the task — the "anyone completes" rule', async () => {
    mockTaskRoutes()
    let completed = false
    server.use(
      http.post('*/api/v1/tasks/t1/complete', () => {
        completed = true
        return HttpResponse.json({ ...TASK, status: 'done' })
      }),
    )
    renderDrawer()

    await userEvent.click(await screen.findByTestId('task-complete'))
    await waitFor(() => expect(completed).toBe(true))
  })

  it('hides status actions from a user who is neither assignee, creator nor admin', async () => {
    signIn('stranger-9')
    mockTaskRoutes()
    renderDrawer()

    await screen.findByText('Review supplier agreement')
    expect(screen.queryByTestId('task-actions')).not.toBeInTheDocument()
    expect(screen.queryByTestId('task-complete')).not.toBeInTheDocument()
  })

  it('offers Delete to the creator but not to a plain assignee', async () => {
    mockTaskRoutes()
    renderDrawer()
    await screen.findByText('Review supplier agreement')
    expect(screen.queryByTestId('task-delete')).not.toBeInTheDocument()

    signIn('creator-1')
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <TaskDetailDrawer taskId="t1" onClose={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('task-delete')).toBeInTheDocument()
  })

  it('shows Reopen instead of Complete once the task is done', async () => {
    mockTaskRoutes({ status: 'done' })
    renderDrawer()

    expect(await screen.findByRole('button', { name: /reopen/i })).toBeInTheDocument()
    expect(screen.queryByTestId('task-complete')).not.toBeInTheDocument()
  })

  it('posts a comment through the comment box', async () => {
    mockTaskRoutes()
    let body: unknown
    server.use(
      http.post('*/api/v1/tasks/t1/comments', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 'c1', body: 'looks fine', mentions: [] }, { status: 201 })
      }),
    )
    renderDrawer()

    await userEvent.type(await screen.findByTestId('task-comment-input'), 'looks fine')
    await userEvent.click(screen.getByRole('button', { name: /comment/i }))
    await waitFor(() => expect(body).toEqual({ body: 'looks fine' }))
  })

  // The box shows "@Alice", never the wire token "@[Alice](uuid)"; what is posted is still the token.
  it('shows a picked mention as @name in the comment box and posts the wire token', async () => {
    const ALICE = '01a1b786-fcb2-7519-b647-2f11abbfa78e'
    mockTaskRoutes()
    let body: unknown
    server.use(
      http.get('*/api/v1/auth/users/directory', () =>
        HttpResponse.json({ users: [{ id: ALICE, email: 'alice@example.com', display_name: 'Alice' }] }),
      ),
      http.post('*/api/v1/tasks/t1/comments', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 'c1', body: 'x', mentions: [] }, { status: 201 })
      }),
    )
    renderDrawer()

    const input = await screen.findByTestId('task-comment-input')
    await userEvent.type(input, 'Hey @al')
    await userEvent.click(await within(await screen.findByTestId('task-comment-mentions')).findByRole('button', { name: /Alice/ }))
    expect(input).toHaveValue('Hey @Alice ')
    await userEvent.type(input, 'please check')
    await userEvent.click(screen.getByRole('button', { name: /comment/i }))
    await waitFor(() => expect(body).toEqual({ body: `Hey @[Alice](${ALICE}) please check` }))
  })
})

describe('describeActivity', () => {
  it('renders each action as a sentence, reading only its own detail keys', () => {
    expect(describeActivity({ action: 'created', detail: {} } as never)).toBe('created the task')
    expect(
      describeActivity({ action: 'status_changed', detail: { from: 'open', to: 'done' } } as never),
    ).toBe('moved it from open to done')
    expect(
      describeActivity({ action: 'updated', detail: { fields: ['title', 'priority'] } } as never),
    ).toBe('updated title, priority')
    expect(
      describeActivity({ action: 'document_linked', detail: { title: 'Invoice.pdf' } } as never),
    ).toBe('linked Invoice.pdf')
    // Unknown actions fall back to the raw verb rather than crashing.
    expect(describeActivity({ action: 'future_action', detail: {} } as never)).toBe('future_action')
  })
})
