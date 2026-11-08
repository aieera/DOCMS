// The one way the viewer opens a version's file in a new tab (final review A-I5). The More menu's
// tests drive it through the menu (fresh, stale, refused, blocked); these pin the helper itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))

import { getDownloadURL } from '@/api/documents'
import { openVersionInNewTab } from '@/lib/openVersion'

const FAR = '2099-01-01T00:00:00Z'
let qc: QueryClient

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.mocked(getDownloadURL).mockReset()
  vi.mocked(toast.error).mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('openVersionInNewTab', () => {
  it('opens the cached signed URL at once while it is fresh, with no handle back', () => {
    qc.setQueryData(['download-url', 'd1', 'v1'], { url: 'https://s/1?sig=a', expires_at: FAR })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    openVersionInNewTab(qc, 'd1', 'v1')
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('https://s/1?sig=a', '_blank', 'noopener,noreferrer')
    expect(getDownloadURL).not.toHaveBeenCalled()
  })

  it('never opens a cached address that is not a web address, and says so once', () => {
    qc.setQueryData(['download-url', 'd1', 'v1'], { url: 'javascript:alert(1)', expires_at: FAR })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    openVersionInNewTab(qc, 'd1', 'v1')
    expect(open).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith("Couldn't open the original", expect.anything())
  })

  it('with nothing cached, opens a blank tab inside the call and sends it to a freshly minted URL', async () => {
    vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://s/1?sig=fresh', expires_at: FAR })
    const tab = { opener: window as unknown, location: { replace: vi.fn() }, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    openVersionInNewTab(qc, 'd1', 'v1')
    expect(open).toHaveBeenCalledWith('', '_blank')
    await vi.waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith('https://s/1?sig=fresh'))
    expect(tab.opener).toBeNull()
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1', { suppressErrorToast: true })
    expect(qc.getQueryData(['download-url', 'd1', 'v1'])).toMatchObject({ url: 'https://s/1?sig=fresh' })
  })
})
