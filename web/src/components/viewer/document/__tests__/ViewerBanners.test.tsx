// The page-state banners under the viewer's header (SP1 §9.5 pattern 4), in their order: legal
// hold, processing failure, OCR failure, no content, route suggestion. The legal-hold cases are
// ported from the route's `-documents.legal-hold-banner.test.tsx` (PF-8): both wire shapes.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'

import { ViewerBanners } from '../ViewerBanners'
import { renderInViewer } from './viewerTestUtils'

type World = {
  ocr: string
  processing: string
  suggestions: unknown[]
  /** The document's latest workflow run; null = it never had one. */
  run: { status: string } | null
  lifecycle: number
  lifecycleBody?: unknown
}
let world: World
let reads: string[]
let lifecycleBodies: unknown[]

beforeEach(() => {
  world = { ocr: 'completed', processing: 'completed', suggestions: [], run: null, lifecycle: 200 }
  reads = []
  lifecycleBodies = []
  server.use(
    http.get('*/api/v1/documents/:id/versions/:vid/ocr', ({ params }) => {
      reads.push(`ocr ${params.id} ${params.vid}`)
      return HttpResponse.json({ status: world.ocr, pages: [], total_pages: 0, avg_confidence: 0 })
    }),
    http.get('*/api/v1/documents/:id/processing', () =>
      HttpResponse.json({
        status: world.processing,
        stages: world.processing === 'failed' ? [{ stage: 'ocr', status: 'failed', reason: 'timeout' }] : [],
      }),
    ),
    http.get('*/api/v1/documents/:id/route-suggestions', () => HttpResponse.json({ suggestions: world.suggestions })),
    http.get('*/api/v1/workflows/documents/:id', () => {
      reads.push('workflow')
      return world.run
        ? HttpResponse.json({ instance: { id: 'wi-1', ...world.run }, tasks: [] })
        : new HttpResponse(null, { status: 204 })
    }),
    http.post('*/api/v1/documents/:id/lifecycle', async ({ request }) => {
      lifecycleBodies.push(await request.json())
      return HttpResponse.json(world.lifecycleBody ?? { error: 'The lifecycle service is down' }, { status: world.lifecycle })
    }),
    // Last: MSW tries handlers in order, so this answers only what the ones above do not, and
    // nothing reaches the network.
    http.all('*/api/v1/*', ({ request }) => {
      reads.push(new URL(request.url).pathname)
      return new HttpResponse(null, { status: 404 })
    }),
  )
})

describe('<ViewerBanners>', () => {
  it.each(['legal_hold', 'LIFECYCLE_STATE_LEGAL_HOLD'])('shows the legal-hold banner for %s, with what is blocked', (state) => {
    renderInViewer(<ViewerBanners />, { doc: { lifecycle_state: state } })
    const banner = screen.getByTestId('legal-hold-banner')
    expect(banner).toHaveTextContent('Legal hold active')
    expect(banner).toHaveTextContent(/Delete and move operations are blocked/)
  })

  it.each(['active', 'LIFECYCLE_STATE_ACTIVE', 'LIFECYCLE_STATE_UNSPECIFIED', ''])('shows no legal-hold banner for %j', (state) => {
    renderInViewer(<ViewerBanners />, { doc: { lifecycle_state: state } })
    expect(screen.queryByTestId('legal-hold-banner')).not.toBeInTheDocument()
  })

  it('shows the WORM banner with the day and what the lock refuses', async () => {
    server.use(http.get('*/api/v1/documents/:id/worm', () => HttpResponse.json({ locked: true, worm_retain_until: '2099-03-01T00:00:00Z' })))
    renderInViewer(<ViewerBanners />)
    const banner = await screen.findByTestId('worm-banner')
    expect(banner).toHaveTextContent('WORM-locked until Mar 1, 2099')
    expect(banner).toHaveTextContent(/New versions, restoring an older version and deletion are refused/)
  })

  it('shows no WORM banner without a lock, or once it has run out', async () => {
    server.use(http.get('*/api/v1/documents/:id/worm', () => HttpResponse.json({ locked: false, worm_retain_until: '2020-01-01T00:00:00Z' })))
    renderInViewer(<ViewerBanners />)
    await waitFor(() => expect(screen.getByTestId('viewer-banners')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('worm-banner')).not.toBeInTheDocument()
  })

  it('says a PDF with no version has no content, as a message without a button', () => {
    renderInViewer(<ViewerBanners />, { doc: { current_version_id: undefined } })
    const banner = screen.getByTestId('no-content-banner')
    expect(banner).toHaveTextContent('No file uploaded')
    expect(banner).toHaveTextContent('This document record has no content yet.')
    expect(within(banner).queryByRole('button')).not.toBeInTheDocument()
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByTestId('no-content-upload-cta')).not.toBeInTheDocument()
  })

  it('shows no no-content banner for a note with no version yet (its editor is the content)', () => {
    renderInViewer(<ViewerBanners />, { doc: { current_version_id: undefined, doc_type: 'note', mime_type: 'text/markdown' } })
    expect(screen.queryByTestId('no-content-banner')).not.toBeInTheDocument()
  })

  it('reads no version-bound status for a document with no version', async () => {
    renderInViewer(<ViewerBanners />, { doc: { current_version_id: undefined } })
    await new Promise((r) => setTimeout(r, 20))
    expect(reads.filter((r) => r.startsWith('ocr') || r.endsWith('/processing'))).toEqual([])
  })

  it('shows the OCR failure with its re-run for a manager, and nothing once OCR succeeded', async () => {
    world.ocr = 'failed'
    const r = renderInViewer(<ViewerBanners />, { role: 'admin' })
    const banner = await screen.findByTestId('ocr-failure-banner')
    expect(banner).toHaveTextContent('OCR failed')
    expect(banner).toHaveTextContent('Re-run to try again')
    // The banner's button carries the same name as Text mode's (QA review X Important 2).
    const rerun = within(banner).getByTestId('ocr-failure-rerun')
    expect(within(rerun).getByRole('button', { name: 'Re-run text recognition' })).toBeInTheDocument()
    expect(reads).toContain('ocr d1 v1')
    r.unmount()

    world.ocr = 'completed'
    renderInViewer(<ViewerBanners />, { role: 'admin' })
    await waitFor(() => expect(reads.filter((x) => x === 'ocr d1 v1')).toHaveLength(2))
    expect(screen.queryByTestId('ocr-failure-banner')).not.toBeInTheDocument()
  })

  // The server's gate: owner, admin or compliance officer, with edit, outside a legal hold.
  it('offers the re-run, and the words that explain it, to a compliance officer with edit', async () => {
    world.ocr = 'failed'
    renderInViewer(<ViewerBanners />, { role: 'compliance_officer' })
    const banner = await screen.findByTestId('ocr-failure-banner')
    expect(within(banner).getByTestId('ocr-failure-rerun')).toBeInTheDocument()
    expect(banner).toHaveTextContent('Re-run to try again')
  })

  // QA review X Important 2: a reader without the button read "Re-run to try again — use Auto…".
  it.each([
    ['a member with edit', { role: 'member' }],
    ['an admin without edit', { role: 'admin', doc: { permissions: { can_edit: false } } }],
    ['an admin under a legal hold', { role: 'admin', doc: { lifecycle_state: 'legal_hold' } }],
  ] as const)('shows the OCR failure without the re-run, or words that ask for one, to whoever cannot re-run (%s)', async (_, who) => {
    world.ocr = 'failed'
    renderInViewer(<ViewerBanners />, who)
    const banner = await screen.findByTestId('ocr-failure-banner')
    expect(within(banner).queryByTestId('ocr-failure-rerun')).not.toBeInTheDocument()
    expect(banner).toHaveTextContent('OCR failed')
    expect(banner).toHaveTextContent('Text extraction did not complete.')
    expect(banner).not.toHaveTextContent(/Re-run|Auto|engine/)
  })

  // QA R1 re-review I-1 (related): reprocess is the OCR re-run's gate on the server (role, edit, no
  // hold), so its Retry follows the same predicate, not the role alone.
  it('offers Retry on a dropped stage to whoever the server lets reprocess, and to nobody else', async () => {
    world.processing = 'failed'
    const cases = [
      ['a compliance officer with edit', { role: 'compliance_officer' }, true],
      ['a member with edit', { role: 'member' }, false],
      ['an admin without edit', { role: 'admin', doc: { permissions: { can_edit: false } } }, false],
      ['an admin under a legal hold', { role: 'admin', doc: { lifecycle_state: 'legal_hold' } }, false],
    ] as const
    for (const [who, opts, retry] of cases) {
      const r = renderInViewer(<ViewerBanners />, opts)
      const banner = await screen.findByTestId('processing-failure-banner')
      expect(within(banner).queryByTestId('reprocess-button') !== null, who).toBe(retry)
      r.unmount()
    }
  })

  it('stacks the banners in order: hold, processing, OCR, route suggestion', async () => {
    world.ocr = 'failed'
    world.processing = 'failed'
    world.suggestions = [
      { id: 's1', document_id: 'd1', suggested_folder_id: 'f-2', folder_path: 'Contracts / Signed', match_source: 'rule', match_detail: {}, confidence: 0.9, status: 'pending', created_at: '' },
    ]
    renderInViewer(<ViewerBanners />, { doc: { lifecycle_state: 'legal_hold' }, role: 'admin' })
    await screen.findByTestId('ocr-failure-banner')
    await screen.findByTestId('processing-failure-banner')
    const route = await screen.findByText('Contracts / Signed')
    const order = [
      screen.getByTestId('legal-hold-banner'),
      screen.getByTestId('processing-failure-banner'),
      screen.getByTestId('ocr-failure-banner'),
      route,
    ]
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('renders nothing when there is nothing to say', async () => {
    const { container } = renderInViewer(<ViewerBanners />)
    await waitFor(() => expect(reads).toContain('ocr d1 v1'))
    expect(container.textContent).toBe('')
  })

  it('has no axe violations (light, dark, RTL)', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<ViewerBanners />, mode), {
        doc: { lifecycle_state: 'legal_hold', current_version_id: undefined },
      })
      expect(screen.getByTestId('no-content-banner')).toBeInTheDocument()
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  // QA: submitted with no workflow, the document stayed In review with nobody to approve it and no
  // way back.
  describe('in review with nothing running', () => {
    const inReview = { lifecycle_state: 'in_review' }

    it('says nobody has been asked, with a way forward and a way back', async () => {
      const r = renderInViewer(<ViewerBanners />, { doc: inReview })
      const banner = await screen.findByTestId('in-review-no-run-banner')
      expect(banner).toHaveTextContent('Nobody has been asked to approve this')
      await userEvent.click(within(banner).getByRole('button', { name: 'Start a workflow' }))
      expect(r.showTab).toHaveBeenCalledWith('workflow')
    })

    it.each(['cancelled', 'failed', 'completed'])('offers the same after a run that ended %s', async (status) => {
      world.run = { status }
      renderInViewer(<ViewerBanners />, { doc: inReview })
      expect(await screen.findByTestId('in-review-no-run-banner')).toBeInTheDocument()
    })

    it.each(['running', 'pending'])('says nothing while a run is %s', async (status) => {
      world.run = { status }
      renderInViewer(<ViewerBanners />, { doc: inReview })
      await waitFor(() => expect(reads).toContain('workflow'))
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByTestId('in-review-no-run-banner')).not.toBeInTheDocument()
    })

    it('reads no workflow for a document that is not in review', async () => {
      renderInViewer(<ViewerBanners />, { doc: { lifecycle_state: 'draft' } })
      await new Promise((r) => setTimeout(r, 20))
      expect(reads).not.toContain('workflow')
      expect(screen.queryByTestId('in-review-no-run-banner')).not.toBeInTheDocument()
    })

    it('offers nothing to someone who may not edit, or under a hold', async () => {
      const reader = renderInViewer(<ViewerBanners />, { doc: { ...inReview, permissions: { can_edit: false } as never } })
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByTestId('in-review-no-run-banner')).not.toBeInTheDocument()
      reader.unmount()
      renderInViewer(<ViewerBanners />, { doc: { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' } })
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByTestId('in-review-no-run-banner')).not.toBeInTheDocument()
    })

    it('withdraws it back to draft, with a reason the trail can show, and reads it again', async () => {
      world.lifecycle = 200
      const r = renderInViewer(<ViewerBanners />, { doc: inReview })
      const invalidate = vi.spyOn(r.client, 'invalidateQueries')
      const banner = await screen.findByTestId('in-review-no-run-banner')
      await userEvent.click(within(banner).getByRole('button', { name: 'Withdraw' }))
      await waitFor(() =>
        expect(lifecycleBodies).toEqual([{ action: 'LIFECYCLE_ACTION_REJECT', reason: 'Withdrawn by the submitter' }]),
      )
      await waitFor(() =>
        expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual(
          expect.arrayContaining([['document', 'd1'], ['gql', 'document-detail', 'd1'], ['workflow-instance', 'd1']]),
        ),
      )
    })

    it('says why a withdrawal failed', async () => {
      world.lifecycle = 500
      const notifyError = vi.spyOn(notify, 'error')
      renderInViewer(<ViewerBanners />, { doc: inReview })
      const banner = await screen.findByTestId('in-review-no-run-banner')
      await userEvent.click(within(banner).getByRole('button', { name: 'Withdraw' }))
      await waitFor(() => expect(notifyError).toHaveBeenCalledWith('The lifecycle service is down'))
    })

    // Hand-back decision 4: a run started since the banner read (another tab, another user) owns the
    // decision now, and the server refuses the withdrawal with 409 WORKFLOW_ACTIVE.
    it('points to the approval task when a run has started since', async () => {
      world.lifecycle = 409
      world.lifecycleBody = { type: 'WORKFLOW_ACTIVE', message: 'an approval workflow is running for this document' }
      const notifyError = vi.spyOn(notify, 'error')
      renderInViewer(<ViewerBanners />, { doc: inReview })
      const banner = await screen.findByTestId('in-review-no-run-banner')
      await userEvent.click(within(banner).getByRole('button', { name: 'Withdraw' }))
      await waitFor(() =>
        expect(notifyError).toHaveBeenCalledWith(
          'An approval workflow is running for this document. Its approvers decide it from their approval task, on the Workflow tab or in My tasks.',
        ),
      )
    })
  })
})
