// Redaction mode end to end, on the harness that stands in for Task 14's ViewerBody (PF-39): draw on
// two pages, apply with a reason (the payload the server burns), the burn lock shared with the queue
// in the Compliance tab, the wait for the redacted version, one toast per failure, the discard guard
// on the way out, and Escape on the draw tool. The server is msw; the real client sends the requests.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn() }) }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
// Drawn redaction (BB-410, DEF-14) is off in the catalogue; this file tests it switched on.
// `can` and `Capable` are replaced together (PF-32).
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => cap === 'viewer.drawnRedaction' || actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
// What stops a burn (B-I1): here nothing (no record, no WORM lock, no compliance hold).
vi.mock('@/api/records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/records')>()),
  getRecordForDocument: vi.fn(async () => null),
}))
vi.mock('@/api/integrity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/integrity')>()),
  getWormStatus: vi.fn(async () => ({ locked: false, worm_retain_until: null })),
}))
vi.mock('@/api/holds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/holds')>()),
  listActiveHolds: vi.fn(async () => []),
}))
vi.mock('@/api/ocr', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/ocr')>()), getOCR: vi.fn() }))
vi.mock('@/api/redaction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/redaction')>()),
  listRedactionCandidates: vi.fn(),
}))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: vi.fn(),
}))
vi.mock('@/components/documents/RetentionExemptToggle', () => ({ RetentionExemptToggle: () => null }))
vi.mock('@/components/records/RecordStatus', () => ({ RecordStatus: () => null }))
vi.mock('@/components/records/IntegrityStatus', () => ({ IntegrityStatus: () => null }))
vi.mock('@/components/intelligence/CompliancePanel', () => ({ CompliancePanel: () => null }))
// The queue: shows what the tab handed it, and stands in for its own Apply: it takes the viewer's
// burn lock as the request goes out (the real `POST /redaction/apply`), then settles it.
vi.mock('@/components/intelligence/RedactionReviewPanel', () => ({
  RedactionReviewPanel: (p: { versionId?: string; applyBlockedReason?: string; reserveBurn?: (v: string) => ((queued: boolean) => void) | null }) => {
    const send = () => {
      const settle = p.reserveBurn?.(p.versionId ?? '')
      document.body.dataset.queue = settle ? 'sent' : 'refused'
      if (!settle) return
      void import('@/api/redaction').then(({ applyRedaction }) =>
        applyRedaction('d1', p.versionId ?? '', false, { suppressErrorToast: true }).then(
          () => settle(true),
          () => settle(false),
        ),
      )
    }
    return (
      <div data-testid="stub-queue" data-blocked={p.applyBlockedReason ?? ''}>
        <button type="button" onClick={send}>
          Queue apply
        </button>
      </div>
    )
  },
}))

import { getVersions } from '@/api/documents'
import { getOCR } from '@/api/ocr'
import { listRedactionCandidates } from '@/api/redaction'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'
import { server } from '@/test/mocks/server'
import type { User } from '@/types/api'
import { toast } from 'sonner'
import { fakePage, pagedPdf, pdfState } from './pdfFakes'
import { RedactionHarness } from './redactionHarness'
import { renderInViewer } from './viewerTestUtils'

const API = '*/api/v1'
const LETTER_PX = { left: 0, top: 0, width: 1000, height: 1000 }

let posted: unknown[] = []
let queuePosts = 0
let docCalls = 0

const QUEUED = () => HttpResponse.json({ job_id: 'j1', candidate_count: 1, status: 'queued' }, { status: 202 })

function serve({
  redact = () => HttpResponse.json({ redaction_id: 'r-1', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 }),
  versions = ['v1', 'v2'],
  queue = QUEUED as () => Response | Promise<Response>,
} = {}) {
  server.use(
    http.post(`${API}/documents/d1/redact`, async ({ request }) => {
      posted.push(await request.json())
      return redact()
    }),
    http.post(`${API}/documents/d1/redaction/apply`, () => {
      queuePosts += 1
      return queue()
    }),
    http.get(`${API}/documents/d1`, () => {
      const id = versions[Math.min(docCalls, versions.length - 1)]
      docCalls += 1
      return HttpResponse.json({ id: 'd1', current_version_id: id, title: 'x', lifecycle_state: 'draft', mime_type: 'application/pdf' })
    }),
  )
}

function renderMode() {
  const r = renderInViewer(<RedactionHarness pdf={pdfState(pagedPdf([fakePage(), fakePage()]))} />, {
    role: 'admin',
    state: { mode: 'redact', tab: 'compliance' },
  })
  return r
}

async function surface() {
  const el = await screen.findByTestId('redaction-surface')
  el.getBoundingClientRect = () => ({ ...LETTER_PX, x: 0, y: 0, right: 1000, bottom: 1000, toJSON: () => ({}) }) as DOMRect
  return el
}

function drag(el: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: from[0], clientY: from[1] })
  fireEvent.pointerMove(el, { pointerId: 1, clientX: to[0], clientY: to[1] })
  fireEvent.pointerUp(el, { pointerId: 1, clientX: to[0], clientY: to[1] })
}

/** Turns the draw tool on and draws (10%, 10%)–(60%, 30%) on page 1, then the same on page 2. */
async function drawTwo(user: ReturnType<typeof userEvent.setup>) {
  const draw = await screen.findByRole('button', { name: 'Draw area' })
  await waitFor(() => expect(draw).not.toHaveAttribute('aria-disabled'))
  await user.click(draw)
  drag(await surface(), [100, 100], [600, 300])
  await user.click(screen.getByRole('button', { name: 'Next page' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Draw area' })).toHaveAttribute('aria-pressed', 'true'))
  drag(await surface(), [100, 100], [600, 300])
  await screen.findByRole('button', { name: 'Apply 2 redactions' })
}

const STALLED =
  "The redacted version hasn't appeared yet. The redaction may still be running, or it may have failed: check the document's activity before applying again."

/** Draws two regions and applies them with the reason "PII"; resolves once the burn is queued. */
async function applyTwo(user: ReturnType<typeof userEvent.setup>) {
  await drawTwo(user)
  await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByLabelText('Reason'), 'PII')
  await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redaction queued. The redacted copy becomes a new version.'))
}

beforeEach(() => {
  posted = []
  queuePosts = 0
  docCalls = 0
  delete document.body.dataset.queue
  // The worker writes the redacted copy with created_by = the user who applied (redact.py).
  useAuthStore.setState({ user: { id: 'u', role: 'admin' } as User })
  vi.mocked(getOCR).mockResolvedValue({ pages: [], status: 'completed', total_pages: 0, avg_confidence: 0 })
  vi.mocked(listRedactionCandidates).mockResolvedValue({ candidates: [], total: 0, limit: 500, offset: 0 })
  // The worker writes the redacted copy with this change summary (redact.py).
  vi.mocked(getVersions).mockResolvedValue([
    { id: 'v1', document_id: 'd1', version_number: 1, change_summary: '', size_bytes: 1, created_by: 'u', created_by_name: 'U', created_at: '' },
    { id: 'v2', document_id: 'd1', version_number: 2, change_summary: 'Redacted version', size_bytes: 1, created_by: 'u', created_by_name: 'U', created_at: '' },
  ])
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  vi.mocked(toast.error).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  useAuthStore.setState({ user: null })
})

describe('Apply drawn regions', () => {
  it('sends every region on its 0-based page in PDF points, then waits for the redacted version', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    serve()
    renderMode()
    await drawTwo(user)

    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog', { name: 'Apply 2 redactions' })
    const confirm = within(dialog).getByRole('button', { name: 'Apply' })
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    await user.click(confirm)
    await user.type(within(dialog).getByLabelText('Reason'), '   ')
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    await user.clear(within(dialog).getByLabelText('Reason'))
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    expect(confirm).not.toHaveAttribute('aria-disabled')
    expect(posted).toHaveLength(0)
    await user.click(confirm)

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toEqual({
      reason: 'PII',
      version_id: 'v1',
      regions: [expect.objectContaining({ page: 0 }), expect.objectContaining({ page: 1 })],
    })
    const [first, second] = (posted[0] as { regions: Record<string, number>[] }).regions
    for (const r of [first, second]) {
      expect(r.x).toBeCloseTo(61.2, 9)
      expect(r.y).toBeCloseTo(79.2, 9)
      expect(r.width).toBeCloseTo(306, 9)
      expect(r.height).toBeCloseTo(158.4, 9)
    }
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redaction queued. The redacted copy becomes a new version.'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[]')
    expect(screen.getByRole('button', { name: 'Apply 0 redactions' })).toHaveAttribute('aria-disabled', 'true')
    // The queue in the Compliance tab is locked while this burn runs (BB-405).
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied')

    // The document is polled every 5 s until its current version changes.
    await waitFor(() => expect(docCalls).toBe(1))
    expect(notify.success).not.toHaveBeenCalledWith('Redacted version ready')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
    // One toast per outcome: the client raised none of its own.
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('after two minutes warns and stays locked; a version landing later unlocks it (I2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    serve({ versions: ['v1'] })
    renderMode()
    await applyTwo(user)
    await waitFor(() => expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied'))

    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(notify.warning).toHaveBeenCalledWith(STALLED)
    // Still locked: a second burn from the same version could undo the first (BB-405).
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied')
    expect(screen.getByRole('button', { name: 'Draw area' })).toHaveAttribute('aria-disabled', 'true')
    expect(notify.success).not.toHaveBeenCalledWith('Redacted version ready')

    // Still watched, every 30 s: the redacted copy arrives late.
    serve({ versions: ['v2'] })
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
    expect(screen.queryByTestId('redaction-stalled')).not.toBeInTheDocument()
  })

  it('unlocks only when asked, and gives the regions back for another try (I2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    serve({ versions: ['v1'] })
    renderMode()
    await applyTwo(user)
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[]')
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    await user.click(screen.getByRole('button', { name: 'Unlock and try again' }))

    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"draw"},{"page":2,"source":"draw"}]')
    expect(screen.getByRole('button', { name: 'Apply 2 redactions' })).not.toHaveAttribute('aria-disabled')
    // Polling stopped with the lock.
    const calls = docCalls
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(docCalls).toBe(calls)
  })

  it.each([
    ['a legal hold (423)', () => HttpResponse.json({ code: 423, type: 'LEGAL_HOLD', message: 'document is under legal hold' }, { status: 423 }), 'This document is under legal hold.'],
    ['a refusal with a reason (500)', () => HttpResponse.json({ message: 'storage offline' }, { status: 500 }), 'Storage offline'],
    ['a refusal without a body (502)', () => new HttpResponse(null, { status: 502 }), "Couldn't queue the redaction"],
    // A foreign-key conflict (the document or version went away): not the Submit sentence (M2).
    ['a conflict (409)', () => HttpResponse.json({ type: 'CONFLICT', message: 'conflict' }, { status: 409 }), 'This document or its version changed. Reload it, then try again.'],
  ])('reports %s once, keeps the dialog, the reason and the regions', async (_name, redact, message) => {
    const user = userEvent.setup()
    serve({ redact })
    renderMode()
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith(message)
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Reason')).toHaveValue('PII')
    expect(within(dialog).getByRole('button', { name: 'Apply' })).not.toHaveAttribute('aria-disabled')
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"draw"},{"page":2,"source":"draw"}]')
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })

  it('sends one request on a double click', async () => {
    const user = userEvent.setup()
    serve()
    renderMode()
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.dblClick(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    expect(posted).toHaveLength(1)
  })
})

describe('The two burns lock each other (BB-405)', () => {
  it('locks the band’s Apply as soon as the queue sends its request', async () => {
    const user = userEvent.setup()
    serve({ versions: ['v1'] })
    renderMode()
    await drawTwo(user)
    expect(screen.getByRole('button', { name: 'Apply 2 redactions' })).not.toHaveAttribute('aria-disabled')
    await user.click(screen.getByRole('button', { name: 'Queue apply' }))
    expect(document.body.dataset.queue).toBe('sent')
    const apply = screen.getByRole('button', { name: 'Apply 2 redactions' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).toHaveAccessibleDescription('Another redaction is being applied')
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', 'Another redaction is being applied')
    await waitFor(() => expect(queuePosts).toBe(1))
  })

  it('tells the queue about a legal hold before anything else', () => {
    serve()
    renderInViewer(<RedactionHarness pdf={pdfState(pagedPdf([fakePage()]))} />, {
      role: 'admin',
      state: { mode: 'redact', tab: 'compliance' },
      doc: { lifecycle_state: 'legal_hold' },
    })
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', 'This document is under legal hold.')
  })
})

describe('Leaving Redaction mode', () => {
  it('asks before dropping drawn regions; Cancel keeps them, Discard clears them and leaves', async () => {
    const user = userEvent.setup()
    serve()
    const { set } = renderMode()
    await drawTwo(user)
    set.mockClear()

    await user.click(screen.getByRole('button', { name: 'Leave redaction' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Discard 2 pending redactions?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(set).not.toHaveBeenCalled()
    expect(screen.getByTestId('harness-mode')).toHaveTextContent('redact')
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"draw"},{"page":2,"source":"draw"}]')

    await user.click(screen.getByRole('button', { name: 'Leave redaction' }))
    dialog = await screen.findByRole('alertdialog', { name: 'Discard 2 pending redactions?' })
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(set).toHaveBeenCalledWith({ mode: 'preview' }))
    expect(set).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[]')
    expect(screen.getByTestId('harness-mode')).toHaveTextContent('preview')
  })

  it('leaves at once when nothing is drawn', async () => {
    const user = userEvent.setup()
    serve()
    const { set } = renderMode()
    await user.click(screen.getByRole('button', { name: 'Leave redaction' }))
    expect(set).toHaveBeenCalledWith({ mode: 'preview' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

describe('The draw tool', () => {
  it('is stopped by Escape (the viewer’s Escape chain calls stopDrawing)', async () => {
    const user = userEvent.setup()
    serve()
    renderMode()
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(draw).not.toHaveAttribute('aria-disabled'))
    await user.click(draw)
    expect(draw).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Escape' }))
    expect(draw).toHaveAttribute('aria-pressed', 'false')
  })

  it('removes a region with its button', async () => {
    const user = userEvent.setup()
    serve()
    renderMode()
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Remove pending redaction 2' }))
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"draw"}]')
  })
})
