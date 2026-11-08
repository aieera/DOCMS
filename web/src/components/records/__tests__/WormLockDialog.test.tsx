import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const wormLock = vi.fn()
vi.mock('@/api/integrity', () => ({
  wormLock: (...a: unknown[]) => wormLock(...a),
  getWormStatus: vi.fn(),
  getDocumentMerkleProof: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  readErrorMessage: (err: unknown) => {
    const d = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data
    return d?.error ?? d?.message ?? null
  },
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

import { WormLockDialog } from '../WormLockDialog'

let client: QueryClient
function mount(onOpenChange = vi.fn(), open = true) {
  const ui = (
    <QueryClientProvider client={client}>
      <WormLockDialog documentId="d1" open={open} onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  return { onOpenChange, ...render(ui) }
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  wormLock.mockReset()
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

describe('<WormLockDialog>', () => {
  it('locks until midnight UTC of the chosen day, then closes and refreshes the status', async () => {
    const user = userEvent.setup()
    wormLock.mockResolvedValue({ status: 'ok', worm_retain_until: '2027-01-01T00:00:00Z' })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { onOpenChange } = mount()

    await user.type(screen.getByTestId('worm-until'), '2027-01-01')
    await user.click(screen.getByTestId('worm-apply'))

    // The default mode, and the client's own failure toast switched off: the dialog reports it.
    await waitFor(() => expect(wormLock).toHaveBeenCalledWith('d1', '2027-01-01T00:00:00.000Z', 'COMPLIANCE', { suppressErrorToast: true }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toast.success).toHaveBeenCalledWith('WORM lock applied')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['worm', 'd1'] })
  })

  it('cannot apply without a day', async () => {
    const user = userEvent.setup()
    mount()
    expect(screen.getByTestId('worm-apply')).toBeDisabled()
    await user.click(screen.getByTestId('worm-apply'))
    expect(wormLock).not.toHaveBeenCalled()
  })

  // B-M4: a hold refusal is said in the user's language (lib/refusals), not in the server's words.
  it('stays open and raises one toast with the reason when the lock is refused', async () => {
    const user = userEvent.setup()
    wormLock.mockRejectedValue({ response: { status: 423, data: { error: 'Document is under legal hold' } } })
    const { onOpenChange } = mount()
    await user.type(screen.getByTestId('worm-until'), '2027-01-01')
    await user.click(screen.getByTestId('worm-apply'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('This document is under legal hold.')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('gives any other refusal the server’s reason', async () => {
    const user = userEvent.setup()
    wormLock.mockRejectedValue({ response: { status: 409, data: { error: 'Storage refused to shorten the lock' } } })
    mount()
    await user.type(screen.getByTestId('worm-until'), '2027-01-01')
    await user.click(screen.getByTestId('worm-apply'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Storage refused to shorten the lock'))
  })

  // B-M4: the day is sent as midnight UTC, so the first day the server accepts is tomorrow in UTC;
  // the lock is COMPLIANCE mode, which nobody can lift or shorten.
  describe('the day', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-04T22:30:00Z'))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('starts tomorrow (UTC), and a day before that cannot be applied', async () => {
      const user = userEvent.setup()
      mount()
      const field = screen.getByTestId('worm-until')
      expect(field).toHaveAttribute('min', '2026-11-05')
      await user.type(field, '2026-11-04')
      expect(screen.getByTestId('worm-apply')).toBeDisabled()
      await user.click(screen.getByTestId('worm-apply'))
      expect(wormLock).not.toHaveBeenCalled()
      await user.clear(field)
      await user.type(field, '2026-11-05')
      expect(screen.getByTestId('worm-apply')).toBeEnabled()
    })
  })

  it('says the lock cannot be undone', () => {
    mount()
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      "Locks the stored file against changes and deletion until the date you choose. The lock can't be removed or shortened afterwards, by anyone.",
    )
  })

  it('falls back to its own words when the server sent none', async () => {
    const user = userEvent.setup()
    wormLock.mockRejectedValue(new Error('boom'))
    mount()
    await user.type(screen.getByTestId('worm-until'), '2027-01-01')
    await user.click(screen.getByTestId('worm-apply'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not apply the WORM lock'))
  })

  it('closes on Cancel without locking', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(wormLock).not.toHaveBeenCalled()
  })

  it('renders nothing while closed', () => {
    mount(vi.fn(), false)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    render(inMode(
      <QueryClientProvider client={client}>
        <WormLockDialog documentId="d1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
      mode,
    ))
    await expectNoAxeViolations(await screen.findByRole('dialog'))
  })
})
