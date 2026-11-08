// Fix round 2 of Task 13: the viewer runs one burn at a time on every path (N1), and a burn only
// unlocks by itself when its own redacted copy lands (N2, N3, N6); another document starts with no
// lock (N5). Same harness and server as redactionApply.test.tsx.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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
// The queue's Apply: takes the viewer's burn lock as the real request goes out, then settles it.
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
import type { User, Version } from '@/types/api'
import { isThisBurnsCopy, RedactionBurnProvider, useRedactionBurn } from '../redactionBurn'
import { deferred, fakePage, pagedPdf, pdfState, type FakePage } from './pdfFakes'
import { RedactionHarness } from './redactionHarness'
import { renderInViewer } from './viewerTestUtils'

const API = '*/api/v1'
const BLOCKED = 'Another redaction is being applied'
const OTHER = "A new version became current, but it isn't the redacted copy. Check the document's activity before applying again."
const UNCHECKED = "A new version is current, but it couldn't be checked to be the redacted copy. Check the document's activity before applying again."

let posted: unknown[] = []
let queuePosts = 0
let current = 'v1'

const version = (id: string, change_summary: string, created_by = 'u'): Version => ({
  id, document_id: 'd1', version_number: 1, change_summary, size_bytes: 1, created_by, created_by_name: 'U', created_at: '',
})

function serve(queue: () => Response | Promise<Response> = () => HttpResponse.json({ job_id: 'j', candidate_count: 1, status: 'queued' }, { status: 202 })) {
  server.use(
    http.post(`${API}/documents/d1/redact`, async ({ request }) => {
      posted.push(await request.json())
      return HttpResponse.json({ redaction_id: 'r', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 })
    }),
    http.post(`${API}/documents/d1/redaction/apply`, () => {
      queuePosts += 1
      return queue()
    }),
    http.get(`${API}/documents/d1`, () => HttpResponse.json({ id: 'd1', current_version_id: current })),
  )
}

// Page lookups answer at once until `hold` is set; then they wait for `release`.
function holdablePdf() {
  const pages = [fakePage(), fakePage()]
  const held: Array<() => void> = []
  const ctl = { hold: false, release: () => held.splice(0).forEach((go) => go()) }
  const pdf = {
    numPages: 2,
    getPage: (n: number): Promise<FakePage> =>
      ctl.hold ? new Promise((resolve) => held.push(() => resolve(pages[n - 1]))) : Promise.resolve(pages[n - 1]),
  }
  return { pdf, ctl }
}

function renderMode(pdf = pagedPdf([fakePage(), fakePage()])) {
  return renderInViewer(<RedactionHarness pdf={pdfState(pdf as ReturnType<typeof pagedPdf>)} />, {
    role: 'admin',
    state: { mode: 'redact', tab: 'compliance' },
  })
}

async function drawTwo(user: ReturnType<typeof userEvent.setup>) {
  const draw = await screen.findByRole('button', { name: 'Draw area' })
  await waitFor(() => expect(draw).not.toHaveAttribute('aria-disabled'))
  await user.click(draw)
  for (const step of [0, 1]) {
    if (step === 1) {
      await user.click(screen.getByRole('button', { name: 'Next page' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Draw area' })).toHaveAttribute('aria-pressed', 'true'))
    }
    const el = await screen.findByTestId('redaction-surface')
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, x: 0, y: 0, right: 1000, bottom: 1000, toJSON: () => ({}) }) as DOMRect
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 600, clientY: 300 })
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 600, clientY: 300 })
  }
  await screen.findByRole('button', { name: 'Apply 2 redactions' })
}

const TWO = '[{"page":1,"source":"draw"},{"page":2,"source":"draw"}]'

beforeEach(() => {
  posted = []
  queuePosts = 0
  current = 'v1'
  delete document.body.dataset.queue
  useAuthStore.setState({ user: { id: 'u', role: 'admin' } as User })
  vi.mocked(getOCR).mockResolvedValue({ pages: [], status: 'completed', total_pages: 0, avg_confidence: 0 })
  vi.mocked(listRedactionCandidates).mockResolvedValue({ candidates: [], total: 0, limit: 500, offset: 0 })
  vi.mocked(getVersions).mockReset()
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  useAuthStore.setState({ user: null })
})

describe('one burn at a time, on every path (N1)', () => {
  it('queue Apply in flight, band dialog open, 202 lands: the dialog’s Apply is refused, the regions stay, one POST', async () => {
    const user = userEvent.setup()
    const answer = deferred<Response>()
    serve(() => answer.promise)
    renderMode()
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog', { name: 'Apply 2 redactions' })
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    const apply = within(dialog).getByRole('button', { name: 'Apply' })
    expect(apply).not.toHaveAttribute('aria-disabled')

    // The queue's Apply goes out behind the dialog (the stand-in for a click that raced it).
    fireEvent.click(screen.getByRole('button', { name: 'Queue apply', hidden: true }))
    expect(document.body.dataset.queue).toBe('sent')
    await waitFor(() => expect(apply).toHaveAttribute('aria-disabled', 'true'))
    expect(apply).toHaveAccessibleDescription(BLOCKED)
    await user.click(apply)

    await act(async () => answer.resolve(HttpResponse.json({ job_id: 'j', candidate_count: 1, status: 'queued' }, { status: 202 })))
    await waitFor(() => expect(queuePosts).toBe(1))
    await user.click(apply)
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(posted).toHaveLength(0)
    expect(screen.getByTestId('harness-draft')).toHaveTextContent(TWO)
    expect(within(dialog).getByLabelText('Reason')).toHaveValue('PII')
  })

  it('a burn taken while the band’s request is being prepared refuses it at send time (read at once, not from a render)', async () => {
    const user = userEvent.setup()
    serve()
    const { pdf, ctl } = holdablePdf()
    renderMode(pdf as unknown as ReturnType<typeof pagedPdf>)
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    // The band's Apply waits on its page measurements while the queue takes the lock.
    ctl.hold = true
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    fireEvent.click(screen.getByRole('button', { name: 'Queue apply', hidden: true }))
    expect(document.body.dataset.queue).toBe('sent')
    ctl.hold = false
    await act(async () => ctl.release())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith(BLOCKED))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(posted).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Reason')).toHaveValue('PII')
    expect(screen.getByTestId('harness-draft')).toHaveTextContent(TWO)
  })

  it('a band request in flight refuses the queue’s Apply, which sends nothing', async () => {
    const user = userEvent.setup()
    serve()
    let answer!: (r: Response) => void
    server.use(
      http.post(`${API}/documents/d1/redact`, async ({ request }) => {
        posted.push(await request.json())
        return new Promise<Response>((resolve) => {
          answer = resolve
        })
      }),
    )
    renderMode()
    await drawTwo(user)
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(posted).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Queue apply', hidden: true }))
    expect(document.body.dataset.queue).toBe('refused')
    expect(queuePosts).toBe(0)
    await act(async () => answer(HttpResponse.json({ redaction_id: 'r', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 })))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redaction queued. The redacted copy becomes a new version.'))
  })
})

describe('a burn unlocks by itself only when its own copy lands (N2, N3, N6)', () => {
  async function queueBurn(user: ReturnType<typeof userEvent.setup>) {
    serve()
    renderMode()
    await screen.findByRole('button', { name: 'Draw area' })
    await user.click(screen.getByRole('button', { name: 'Queue apply' }))
    await waitFor(() => expect(queuePosts).toBe(1))
    await waitFor(() => expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED))
  }

  it.each([
    ['not a redacted copy (a restore)', [version('v2', 'Restored from v1')]],
    ['a redacted copy by someone else (another tab or user)', [version('v2', 'Redacted version', 'someone-else')]],
    // B1: a copy that does not say who made it is not taken for this burn's.
    ['a redacted copy with an empty creator', [version('v2', 'Redacted version', '')]],
    ['a redacted copy with no creator at all', [{ ...version('v2', 'Redacted version'), created_by: undefined as unknown as string }]],
  ])('another version becoming current (%s) keeps the lock as stalled, says so once, until this burn’s copy lands', async (_n, versions) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(getVersions).mockResolvedValue(versions)
    await queueBurn(user)
    current = 'v2'
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(notify.warning).toHaveBeenCalledWith(OTHER))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED)
    expect(screen.getByTestId('redaction-stalled')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(vi.mocked(notify.warning).mock.calls.filter(([m]) => m === OTHER)).toHaveLength(1)
    expect(notify.success).not.toHaveBeenCalledWith('Redacted version ready')

    vi.mocked(getVersions).mockResolvedValue([...versions, version('v3', 'Redacted version', 'u')])
    current = 'v3'
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })

  it('a version list that cannot be read is not success: stalled, warned once, polled, checked again (N2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(getVersions).mockRejectedValue(new Error('offline'))
    await queueBurn(user)
    current = 'v2'
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(notify.warning).toHaveBeenCalledWith(UNCHECKED))
    expect(notify.success).not.toHaveBeenCalled()
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED)
    expect(screen.getByTestId('redaction-stalled')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(vi.mocked(notify.warning).mock.calls.filter(([m]) => m === UNCHECKED)).toHaveLength(1)

    vi.mocked(getVersions).mockResolvedValue([version('v2', 'Redacted version', 'u')])
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })

  it('a current version the list does not show yet is "could not be checked", not another version (B2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(getVersions).mockResolvedValue([version('v1', '')])
    await queueBurn(user)
    current = 'v2'
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(notify.warning).toHaveBeenCalledWith(UNCHECKED))
    expect(notify.warning).not.toHaveBeenCalledWith(OTHER)
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED)

    vi.mocked(getVersions).mockResolvedValue([version('v1', ''), version('v2', 'Redacted version', 'u')])
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })

  it('reads the version list afresh, not through a fetch already in flight from before the copy existed (B2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(getVersions).mockResolvedValue([version('v2', 'Redacted version', 'u')])
    serve()
    const { client } = renderMode()
    await screen.findByRole('button', { name: 'Draw area' })
    await user.click(screen.getByRole('button', { name: 'Queue apply' }))
    await waitFor(() => expect(queuePosts).toBe(1))
    // The version history's read, started before the copy existed and still out (it would list no v2).
    await waitFor(() => expect(client.isFetching({ queryKey: ['versions', 'd1'] })).toBe(0))
    void client.fetchQuery({ queryKey: ['versions', 'd1'], queryFn: () => new Promise<Version[]>(() => {}), staleTime: 0 })
    expect(client.isFetching({ queryKey: ['versions', 'd1'] })).toBe(1)
    current = 'v2'
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redacted version ready'))
    expect(getVersions).toHaveBeenCalled()
    expect(client.getQueryData(['versions', 'd1'])).toEqual([version('v2', 'Redacted version', 'u')])
  })

  it('a request that never answers stalls after two minutes, and the user may unlock (B3)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    serve(() => new Promise<Response>(() => {}))
    renderMode()
    await screen.findByRole('button', { name: 'Draw area' })
    await user.click(screen.getByRole('button', { name: 'Queue apply' }))
    await waitFor(() => expect(queuePosts).toBe(1))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED)
    await act(() => vi.advanceTimersByTimeAsync(119_000))
    expect(screen.queryByTestId('redaction-stalled')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(notify.warning).toHaveBeenCalledWith(
      "The redacted version hasn't appeared yet. The redaction may still be running, or it may have failed: check the document's activity before applying again.",
    )
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', BLOCKED)
    await user.click(screen.getByRole('button', { name: 'Unlock and try again' }))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })

  it('the user may unlock a stalled burn', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    vi.mocked(getVersions).mockRejectedValue(new Error('offline'))
    await queueBurn(user)
    current = 'v2'
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await user.click(await screen.findByRole('button', { name: 'Unlock and try again' }))
    expect(screen.getByTestId('stub-queue')).toHaveAttribute('data-blocked', '')
  })
})

describe('isThisBurnsCopy (N6, B1: fails closed)', () => {
  it.each([
    ['its own redacted copy', version('v2', 'Redacted version', 'u'), 'u', true],
    ['another user’s redacted copy', version('v2', 'Redacted version', 'x'), 'u', false],
    ['an empty creator', version('v2', 'Redacted version', ''), 'u', false],
    ['no creator', { ...version('v2', 'Redacted version'), created_by: undefined as unknown as string }, 'u', false],
    ['no signed-in user', version('v2', 'Redacted version', 'u'), undefined, false],
    ['an empty signed-in user and an empty creator', version('v2', 'Redacted version', ''), '', false],
    ['a version that is not a redacted copy', version('v2', 'Uploaded', 'u'), 'u', false],
    ['no version', undefined, 'u', false],
  ])('%s → %s', (_n, v, userId, expected) => {
    expect(isThisBurnsCopy(v, userId)).toBe(expected)
  })
})

describe('the lock belongs to one document (N5)', () => {
  it('another document starts with no lock and no timers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serve()
    function Lock() {
      const burn = useRedactionBurn()
      return (
        <>
          <output>{burn.pending ? `${burn.pending.documentId}:${burn.pending.phase}` : 'free'}</output>
          <button
            type="button"
            onClick={() => {
              const id = burn.reserve('regions', [], 'v1')
              if (id !== null) burn.confirm(id)
            }}
          >
            Burn
          </button>
        </>
      )
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ui = (doc: string) => (
      <QueryClientProvider client={client}>
        <RedactionBurnProvider documentId={doc}>
          <Lock />
        </RedactionBurnProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(ui('d1'))
    fireEvent.click(screen.getByRole('button', { name: 'Burn' }))
    expect(screen.getByRole('status')).toHaveTextContent('d1:queued')
    rerender(ui('d2'))
    expect(screen.getByRole('status')).toHaveTextContent('free')
    await act(() => vi.advanceTimersByTimeAsync(130_000))
    expect(notify.warning).not.toHaveBeenCalled()
    rerender(ui('d1'))
    expect(screen.getByRole('status')).toHaveTextContent('free')
  })
})
