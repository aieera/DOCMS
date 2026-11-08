// The inspector's Activity tab (Task 12): the comments (CommentsPanel, with the inline presence in its
// header) above the document's history, a timeline with an "Insights" button that opens the audit
// visualisation in a wide sheet. The comments panel and the visualisation are stubs here (they have
// their own tests); the feed's hook is mocked, so nothing reaches the network.
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GqlActivityEvent } from '@/hooks/useDocumentDetailGQL'
import { formatDateTime } from '@/lib/formatters'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { ActivityTab } from '../tabs/ActivityTab'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const feed = vi.hoisted(() => ({
  result: {} as Record<string, unknown>,
  refetch: vi.fn(),
  ids: [] as (string | undefined)[],
}))
vi.mock('@/hooks/useDocumentDetailGQL', () => ({
  useActivityForDocument: (id: string | undefined) => {
    feed.ids.push(id)
    return feed.result
  },
}))
vi.mock('@/components/documents/CommentsPanel', () => ({
  CommentsPanel: ({ documentId, headerAddon }: { documentId: string; headerAddon?: ReactNode }) => (
    <section aria-label="Comments" data-testid="comments-stub" data-document-id={documentId}>
      {headerAddon}
    </section>
  ),
}))
vi.mock('@/components/documents/AuditVisualization', () => ({
  AuditVisualization: ({ documentId }: { documentId: string }) => <p>Insights for {documentId}</p>,
}))

const T1 = '2026-01-05T09:00:00Z'
const T2 = '2026-01-06T10:30:00Z'
const T3 = '2026-01-07T08:15:00Z'

const event = (over: Partial<GqlActivityEvent> = {}): GqlActivityEvent => ({
  id: 'e1',
  kind: 'audit',
  summary: 'dms.version.uploaded.v1',
  actorName: 'Sam Rivera',
  occurredAt: T1,
  ...over,
})

function answer(over: Record<string, unknown>) {
  feed.result = { data: undefined, isLoading: false, isError: false, error: null, isFetching: false, refetch: feed.refetch, ...over }
}

const NODES = [
  event({ id: 'e3', kind: 'audit.update', summary: 'dms.document.updated.v1', actorName: 'Alice', occurredAt: T3 }),
  event({ id: 'e2', kind: 'comment', summary: 'Added a comment', actorName: 'Bob', occurredAt: T2 }),
  event({ id: 'e1', kind: 'audit.upload', summary: 'dms.version.uploaded.v1', actorName: undefined, occurredAt: T1 }),
]

const renderTab = (opts: RenderInViewerOptions = {}) => renderInViewer(<ActivityTab />, opts)

beforeEach(() => {
  feed.ids = []
  feed.refetch.mockReset()
  answer({ data: { nodes: NODES } })
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<ActivityTab> comments', () => {
  it('shows the comments panel for the document, with the inline presence in its header', () => {
    renderTab({ presence: { status: 'connected', peers: [] } })
    const comments = screen.getByTestId('comments-stub')
    expect(comments).toHaveAttribute('data-document-id', 'd1')
    expect(within(comments).getByText('Only you are viewing')).toBeInTheDocument()
    expect(within(comments).getByTestId('viewer-presence-inline')).toBeInTheDocument()
  })

  it('reads the presence from the viewer, not a connection of its own (PF-12)', () => {
    renderTab({ presence: { status: 'connected', peers: [{ id: 'u-2', name: 'Alice' }, { id: 'u-3', name: 'Bob' }] } })
    expect(within(screen.getByTestId('comments-stub')).getByText('2 others viewing')).toBeInTheDocument()
  })

  it('leaves the header addon empty while there is no live connection', () => {
    renderTab({ presence: { status: 'connecting', peers: [] } })
    expect(within(screen.getByTestId('comments-stub')).queryByTestId('viewer-presence-inline')).not.toBeInTheDocument()
  })
})

describe('<ActivityTab> history', () => {
  it('asks for the document\'s own feed', () => {
    renderTab()
    expect(feed.ids.every((id) => id === 'd1')).toBe(true)
  })

  it('lists one item per event, in the order the feed sends them', () => {
    renderTab()
    const items = within(screen.getByTestId('activity-feed')).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('Details updated')).toBeInTheDocument()
    expect(within(items[1]).getByText('Added a comment')).toBeInTheDocument()
    expect(within(items[2]).getByText('New version uploaded')).toBeInTheDocument()
  })

  it('names the actor and the time, and keeps the event kind one hover away', () => {
    renderTab()
    const [first, second, third] = within(screen.getByTestId('activity-feed')).getAllByRole('listitem')
    expect(within(first).getByText('Alice')).toBeInTheDocument()
    expect(within(first).getByText('Details updated')).toHaveAttribute('title', 'audit.update')
    expect(within(first).getByText(formatDateTime(T3))).toBeInTheDocument()
    expect(within(second).getByText('Bob')).toBeInTheDocument()
    expect(within(second).getByText(formatDateTime(T2))).toBeInTheDocument()
    // An event with no actor names only what happened.
    expect(within(third).getByText('New version uploaded')).toHaveAttribute('title', 'audit.upload')
    expect(within(third).queryByText('Sam Rivera')).not.toBeInTheDocument()
  })

  it('marks the time up as a time, with the machine-readable instant', () => {
    renderTab()
    const first = within(screen.getByTestId('activity-feed')).getAllByRole('listitem')[0]
    const time = within(first).getByText(formatDateTime(T3))
    expect(time.tagName).toBe('TIME')
    expect(time).toHaveAttribute('datetime', T3)
  })

  it('never shows the event-bus topic', () => {
    renderTab()
    expect(screen.queryByText(/dms\./)).not.toBeInTheDocument()
  })

  it('draws a dot per event, solid on the newest and muted on the others', () => {
    renderTab()
    const dots = screen.getAllByTestId('activity-dot')
    expect(dots).toHaveLength(3)
    expect(dots[0]).toHaveClass('bg-foreground', 'h-2', 'w-2')
    expect(dots[1]).toHaveClass('bg-muted-foreground/50')
    expect(dots[2]).toHaveClass('bg-muted-foreground/50')
    expect(dots[1]).not.toHaveClass('bg-foreground')
    // Decoration only.
    expect(dots[0].closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('titles the section History', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument()
  })

  it('says so when there is no activity yet', () => {
    answer({ data: { nodes: [] } })
    renderTab()
    expect(screen.getByTestId('activity-empty')).toHaveTextContent('No activity yet.')
    expect(screen.queryByTestId('activity-feed')).not.toBeInTheDocument()
  })

  it('shows a busy placeholder while the feed loads', () => {
    answer({ isLoading: true })
    renderTab()
    expect(screen.getByTestId('activity-loading')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByTestId('activity-empty')).not.toBeInTheDocument()
    expect(screen.queryByTestId('activity-error')).not.toBeInTheDocument()
  })

  it('keeps the error message and a Retry that asks again', async () => {
    const user = userEvent.setup()
    answer({ isError: true, error: new Error('gateway timeout') })
    renderTab()
    const error = screen.getByTestId('activity-error')
    expect(error).toHaveTextContent('Could not load activity')
    expect(error).toHaveTextContent('gateway timeout')
    expect(screen.queryByTestId('activity-empty')).not.toBeInTheDocument()
    await user.click(within(error).getByRole('button', { name: 'Retry' }))
    expect(feed.refetch).toHaveBeenCalledTimes(1)
  })

  it('disables Retry while it is retrying', () => {
    answer({ isError: true, error: new Error('boom'), isFetching: true })
    renderTab()
    expect(within(screen.getByTestId('activity-error')).getByRole('button', { name: 'Retry' })).toBeDisabled()
  })

  it('reads a thrown non-Error as text', () => {
    answer({ isError: true, error: 'plain failure' })
    renderTab()
    expect(screen.getByTestId('activity-error')).toHaveTextContent('plain failure')
  })
})

describe('<ActivityTab> insights', () => {
  it('opens the audit visualisation in a 720px sheet named "Activity insights"', async () => {
    const user = userEvent.setup()
    renderTab()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Insights' }))
    const dialog = await screen.findByRole('dialog', { name: 'Activity insights' })
    expect(within(dialog).getByText('Insights for d1')).toBeInTheDocument()
    expect(dialog).toHaveStyle({ width: '720px' })
  })

  it('closes with Escape and gives focus back to the Insights button', async () => {
    const user = userEvent.setup()
    renderTab()
    const button = screen.getByRole('button', { name: 'Insights' })
    await user.click(button)
    await screen.findByRole('dialog', { name: 'Activity insights' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('offers the insights even when the feed is empty or failed', () => {
    answer({ data: { nodes: [] } })
    renderTab()
    expect(screen.getByRole('button', { name: 'Insights' })).toBeInTheDocument()
  })
})

describe('<ActivityTab> in Arabic', () => {
  it('reads from the Arabic catalogue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    answer({ data: { nodes: [] } })
    renderTab({ dir: 'rtl' })
    expect(screen.getByRole('heading', { name: arDocuments.viewer.activity.history })).toBeInTheDocument()
    expect(screen.getByTestId('activity-empty')).toHaveTextContent(arDocuments.viewer.activity.empty)
    expect(screen.getByRole('button', { name: arDocuments.viewer.activity.insights })).toBeInTheDocument()
  })
})

describe('<ActivityTab> accessibility (axe x3)', () => {
  it('has no violations with events, empty, loading and failed, in light, dark and RTL', async () => {
    const states: Record<string, unknown>[] = [
      { data: { nodes: NODES } },
      { data: { nodes: [] } },
      { isLoading: true },
      { isError: true, error: new Error('boom') },
    ]
    for (const state of states) {
      answer(state)
      for (const mode of AXE_MODES) {
        const r = renderInViewer(inMode(<ActivityTab />, mode), {
          dir: mode === 'rtl' ? 'rtl' : 'ltr',
          presence: { status: 'connected', peers: [] },
        })
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})
