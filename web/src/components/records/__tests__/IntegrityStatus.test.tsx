import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement, ReactNode } from 'react'
import i18n from 'i18next'
import { toast } from 'sonner'

import arDocuments from '../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { MerkleProof } from '@/api/integrity'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const getDocumentMerkleProof = vi.fn()
const getWormStatus = vi.fn()
vi.mock('@/api/integrity', () => ({
  getDocumentMerkleProof: (...a: unknown[]) => getDocumentMerkleProof(...a),
  getWormStatus: (...a: unknown[]) => getWormStatus(...a),
  wormLock: vi.fn(),
}))

// The real readErrorMessage, in miniature: the backend's own words, when it sent any.
vi.mock('@/api/client', () => ({
  readErrorMessage: (err: unknown) => {
    const d = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data
    return d?.error ?? d?.message ?? null
  },
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

import { IntegrityStatus } from '../IntegrityStatus'
import { useIntegrity, useIntegrityState } from '../useIntegrity'

const proof: MerkleProof = {
  tenant_id: 't1',
  count: 3,
  root_hash: 'abcdef0123456789abcdef',
  valid: true,
}

let client: QueryClient
function renderWithClient(ui: ReactElement) {
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  getDocumentMerkleProof.mockReset()
  getWormStatus.mockReset().mockResolvedValue({ locked: false, worm_retain_until: null })
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

describe('<IntegrityStatus>', () => {
  it('shows the verified badge with the root and the number of events once a proof is there', () => {
    client.setQueryData(['merkle', 'd1'], proof)
    renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(screen.getByTestId('badge-verified')).toHaveTextContent('Verified')
    expect(screen.getByText(/3 events/)).toBeInTheDocument()
    expect(screen.getByText(/root .?abcdef01…abcdef/)).toBeInTheDocument()
    expect(screen.queryByTestId('badge-tampered')).not.toBeInTheDocument()
  })

  it('shows the tampered badge for a proof that does not hold', () => {
    client.setQueryData(['merkle', 'd1'], { ...proof, valid: false, broken_at: 'evt-2' })
    renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(screen.getByTestId('badge-tampered')).toHaveTextContent('Tampered')
    expect(screen.queryByTestId('badge-verified')).not.toBeInTheDocument()
  })

  it('says "Not verified" until someone verifies, and fetches no proof on its own', async () => {
    renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(screen.getByText('Not verified')).toBeInTheDocument()
    await waitFor(() => expect(getWormStatus).toHaveBeenCalledWith('d1'))
    expect(getDocumentMerkleProof).not.toHaveBeenCalled()
  })

  it('counts one event in the singular', () => {
    client.setQueryData(['merkle', 'd1'], { ...proof, count: 1 })
    renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(screen.getByText(/ 1 event$/)).toBeInTheDocument()
  })

  it('shows the WORM indicator with the day it lasts until, only when the file is locked', async () => {
    getWormStatus.mockResolvedValue({ locked: true, worm_retain_until: '2027-03-05T00:00:00Z' })
    renderWithClient(<IntegrityStatus documentId="d1" />)
    const indicator = await screen.findByTestId('worm-indicator')
    expect(indicator).toHaveTextContent('WORM until Mar 5, 2027')
  })

  it('has no WORM indicator for an unlocked file', async () => {
    renderWithClient(<IntegrityStatus documentId="d1" />)
    await waitFor(() => expect(getWormStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('worm-indicator')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations when verified and locked, in %s', async (mode) => {
    client.setQueryData(['merkle', 'd1'], proof)
    getWormStatus.mockResolvedValue({ locked: true, worm_retain_until: '2027-03-05T00:00:00Z' })
    const view = renderWithClient(inMode(<IntegrityStatus documentId="d1" />, mode))
    await screen.findByTestId('worm-indicator')
    await expectNoAxeViolations(view.container)
  })

  it.each(AXE_MODES)('has no axe violations when tampered, in %s', async (mode) => {
    client.setQueryData(['merkle', 'd1'], { ...proof, valid: false })
    const view = renderWithClient(inMode(<IntegrityStatus documentId="d1" />, mode))
    await expectNoAxeViolations(view.container)
  })
})

describe('<IntegrityStatus> under Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('reads the badge and the event count in Arabic', () => {
    client.setQueryData(['merkle', 'd1'], proof)
    renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(screen.getByTestId('badge-verified')).toHaveTextContent('تم التحقق')
    expect(screen.getByText(/3 أحداث/)).toBeInTheDocument()
  })

  it.each([
    [0, 'لا أحداث'],
    [1, 'حدث واحد'],
    [2, 'حدثان'],
    [3, '3 أحداث'],
    [11, '11 حدثًا'],
    [100, '100 حدث'],
  ])('counts %i events in the right Arabic form', (count, text) => {
    expect(i18n.t('viewer.records.events', { count, ns: 'documents' })).toBe(text)
  })
})

describe('useIntegrity', () => {
  it('stores the proof under [merkle, id] when verify() resolves, and every reader sees it', async () => {
    getDocumentMerkleProof.mockResolvedValue(proof)
    // Two components read the same document's integrity (the More menu that runs Verify and the
    // Compliance tab that shows it), and a status badge that only reads.
    const verifier = renderHook(() => useIntegrity('d1'), { wrapper })
    const other = renderHook(() => useIntegrity('d1'), { wrapper })
    const reader = renderHook(() => useIntegrityState('d1'), { wrapper })
    const badge = renderWithClient(<IntegrityStatus documentId="d1" />)
    expect(verifier.result.current.proof).toBeUndefined()
    expect(other.result.current.proof).toBeUndefined()
    expect(screen.getByText('Not verified')).toBeInTheDocument()

    act(() => verifier.result.current.verify())
    await waitFor(() => expect(client.getQueryData(['merkle', 'd1'])).toEqual(proof))
    await waitFor(() => expect(verifier.result.current.proof).toEqual(proof))
    await waitFor(() => expect(other.result.current.proof).toEqual(proof))
    expect(reader.result.current.proof).toEqual(proof)
    expect(await screen.findByTestId('badge-verified')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('Audit trail verified — the proof is intact')
    // One call, from the reader that started it; the client's own failure toast is opted out.
    expect(getDocumentMerkleProof).toHaveBeenCalledTimes(1)
    expect(getDocumentMerkleProof).toHaveBeenCalledWith('d1', { suppressErrorToast: true })
    badge.unmount()
  })

  it('shows a Verify in flight in every reader of that document, and in no other', async () => {
    let resolve!: (p: MerkleProof) => void
    getDocumentMerkleProof.mockReturnValue(new Promise<MerkleProof>((r) => { resolve = r }))
    const starter = renderHook(() => useIntegrity('d1'), { wrapper })
    const other = renderHook(() => useIntegrity('d1'), { wrapper })
    const elsewhere = renderHook(() => useIntegrity('d2'), { wrapper })
    expect(starter.result.current.verifying).toBe(false)
    expect(other.result.current.verifying).toBe(false)

    act(() => starter.result.current.verify())
    await waitFor(() => expect(starter.result.current.verifying).toBe(true))
    await waitFor(() => expect(other.result.current.verifying).toBe(true))
    expect(elsewhere.result.current.verifying).toBe(false)

    // A second Verify, from the other reader, waits for the one in flight instead of repeating it.
    act(() => other.result.current.verify())
    expect(getDocumentMerkleProof).toHaveBeenCalledTimes(1)

    await act(async () => { resolve(proof) })
    await waitFor(() => expect(starter.result.current.verifying).toBe(false))
    await waitFor(() => expect(other.result.current.verifying).toBe(false))
  })

  it('reports a proof that does not hold as an error toast, and still stores it', async () => {
    const broken = { ...proof, valid: false }
    getDocumentMerkleProof.mockResolvedValue(broken)
    const hook = renderHook(() => useIntegrity('d1'), { wrapper })
    act(() => hook.result.current.verify())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Tampering detected in the audit trail'))
    expect(client.getQueryData(['merkle', 'd1'])).toEqual(broken)
  })

  it('raises one toast for a failure: the backend\'s words, or the fallback', async () => {
    getDocumentMerkleProof.mockRejectedValueOnce({ response: { data: { error: 'Audit service is unavailable' } } })
    const hook = renderHook(() => useIntegrity('d1'), { wrapper })
    act(() => hook.result.current.verify())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenLastCalledWith('Audit service is unavailable')
    // The failed Verify is over before the next one can start.
    await waitFor(() => expect(hook.result.current.verifying).toBe(false))

    getDocumentMerkleProof.mockRejectedValueOnce(new Error('network'))
    act(() => hook.result.current.verify())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    expect(toast.error).toHaveBeenLastCalledWith('Could not verify integrity')
    expect(client.getQueryData(['merkle', 'd1'])).toBeUndefined()
  })

  it('reads the WORM status', async () => {
    getWormStatus.mockResolvedValue({ locked: true, worm_retain_until: '2027-03-05T00:00:00Z' })
    const hook = renderHook(() => useIntegrity('d1'), { wrapper })
    await waitFor(() => expect(hook.result.current.worm?.locked).toBe(true))
  })
})
