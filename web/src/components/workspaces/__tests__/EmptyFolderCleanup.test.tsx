// EmptyFolderCleanup - the "N empty folders - Clean up" maintenance line, with its scan, its
// confirm and its focus hand-off. QA #20: it lived above the Trash table, where it read as part of
// the trash; it belongs with the workspaces whose folders it counts. The behaviour moved with it,
// so the cases below are the ones the Trash page used to pin (ids, counts, "N+", the confirm
// staying open until the rescan, the catalogue error), plus the gate on the viewer's role.
//
// The line is behind `workspaces.emptyFolderCleanup` (BB-214, review I1). It is on since fix/qa-b4
// stopped the service from listing a workspace's Root as an empty folder: these cases run with the
// catalogue's value, and one case forces the key off to pin that state.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactNode } from 'react'

import arCommon from '../../../../public/locales/ar/common.json'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'

const flags = vi.hoisted(() => ({ forceOff: false }))
// `can` and `Capable` are replaced together (PF-32). The catalogue's value unless a case forces the key off.
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) =>
    cap === 'workspaces.emptyFolderCleanup' && flags.forceOff ? false : actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
vi.mock('@/api/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/trash')>()),
  listEmptyFolders: vi.fn(),
  cleanupEmptyFolders: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { cleanupEmptyFolders, listEmptyFolders } from '@/api/trash'
import { notify } from '@/lib/notify'
import { EmptyFolderCleanup } from '../EmptyFolderCleanup'

// A count with a "+" is one LTR unit (lib/bidi isolateCount).
const more = (n: string) => `⁦${n}+⁩`

const asRole = (role: 'owner' | 'admin' | 'member') =>
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x.test', display_name: 'Ada', role, tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })

const scan = (count: number, truncated = false) =>
  vi.mocked(listEmptyFolders).mockResolvedValue({ items: [], count, truncated })

// The page around it: a main landmark with the h1 the focus hand-off falls back to.
const harness = () => (
  <main>
    <h1>Workspaces</h1>
    <EmptyFolderCleanup />
  </main>
)

// Both calls are quiet (the component reports its own outcome) and skip folders made this week,
// so the count the banner states is the set the cleanup removes.
const SCAN_OPTS = { suppressErrorToast: true, olderThanDays: 7 }

beforeEach(() => {
  flags.forceOff = false
  asRole('admin')
  vi.mocked(listEmptyFolders).mockReset().mockResolvedValue({ items: [], count: 0, truncated: false })
  vi.mocked(cleanupEmptyFolders).mockReset().mockResolvedValue({ deleted: 0, more_remaining: false, items: [] })
  vi.mocked(notify.success).mockReset()
  vi.mocked(notify.error).mockReset()
})

describe('<EmptyFolderCleanup> visibility', () => {
  it('shows nothing when the scan finds no empty folders', async () => {
    renderWithProviders(harness())
    await waitFor(() => expect(listEmptyFolders).toHaveBeenCalled())
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
  })

  it.each(['owner', 'admin'] as const)('shows the banner to an %s', async (role) => {
    asRole(role)
    scan(3)
    renderWithProviders(harness())
    expect(await screen.findByTestId('empty-folder-cleanup')).toHaveTextContent('3 empty folders in your workspaces')
  })

  // The scan and the cleanup are administrator routes: a member would only get a 403 (and a toast).
  it('does not even ask the server when the viewer is a member', async () => {
    asRole('member')
    scan(3)
    renderWithProviders(harness())
    await new Promise((r) => setTimeout(r, 30))
    expect(listEmptyFolders).not.toHaveBeenCalled()
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
  })

  it('asks quietly: a failed scan raises no toast of its own and leaves no banner', async () => {
    vi.mocked(listEmptyFolders).mockRejectedValue(new Error('boom'))
    renderWithProviders(harness())
    await waitFor(() => expect(listEmptyFolders).toHaveBeenCalledWith(200, SCAN_OPTS))
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
    expect(notify.error).not.toHaveBeenCalled()
  })

  // Review I1: with the key off (as it was until BB-214 shipped) there is nothing on the page and
  // no scan, even for an owner.
  it('renders nothing and never scans while workspaces.emptyFolderCleanup is off', async () => {
    flags.forceOff = true
    asRole('owner')
    scan(3)
    const { container } = renderWithProviders(harness())
    await new Promise((r) => setTimeout(r, 30))
    expect(listEmptyFolders).not.toHaveBeenCalled()
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
    expect(container.querySelector('main')?.textContent).toBe('Workspaces')
  })
})

describe('<EmptyFolderCleanup> cleanup', () => {
  it('runs cleanupEmptyFolders only after the confirm, then the banner leaves', async () => {
    const user = userEvent.setup()
    scan(3)
    vi.mocked(cleanupEmptyFolders).mockResolvedValue({ deleted: 3, more_remaining: false, items: [] })
    renderWithProviders(harness())

    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Clean up empty folders?' })).toBeInTheDocument()
    expect(dialog.textContent).toContain('They move to the trash and can be restored. The action is audited.')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(cleanupEmptyFolders).not.toHaveBeenCalled()

    scan(0)
    await user.click(within(dialog).getByRole('button', { name: 'Clean up' }))
    await waitFor(() => expect(cleanupEmptyFolders).toHaveBeenCalledWith(2000, SCAN_OPTS))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Removed empty folders: 3', undefined))
    await waitFor(() => expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull())
  })

  it('Cancel closes the confirm and runs nothing', async () => {
    const user = userEvent.setup()
    scan(3)
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(cleanupEmptyFolders).not.toHaveBeenCalled()
    // The opener is still there, so focus goes back to it.
    expect(screen.getByTestId('cleanup-empty-folders')).toHaveFocus()
  })

  it('says more remain when the server stopped at its limit', async () => {
    const user = userEvent.setup()
    scan(200, true)
    vi.mocked(cleanupEmptyFolders).mockResolvedValue({ deleted: 2000, more_remaining: true, items: [] })
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    expect(screen.getByTestId('empty-folder-cleanup')).toHaveTextContent(`${more('200')} empty folders`)

    await user.click(screen.getByTestId('cleanup-empty-folders'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clean up' }))

    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith('Removed empty folders: 2,000', { description: 'More remain. Run it again.' }),
    )
  })

  it('keeps the count it opened with when the scan refetches behind the open dialog', async () => {
    const user = userEvent.setup()
    scan(3)
    const { client } = renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('This soft-deletes 3 folders')

    scan(0)
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['empty-folders-scan'] })
    })
    await waitFor(() => expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull())

    expect(screen.getByRole('alertdialog').textContent).toContain('This soft-deletes 3 folders')
  })

  it('stays open, loading, until the scan has been refetched, then closes with the banner gone', async () => {
    const user = userEvent.setup()
    scan(3)
    vi.mocked(cleanupEmptyFolders).mockResolvedValue({ deleted: 3, more_remaining: false, items: [] })
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    const dialog = await screen.findByRole('alertdialog')

    let finishScan: (v: { items: never[]; count: number; truncated: boolean }) => void = () => {}
    vi.mocked(listEmptyFolders).mockImplementation(() => new Promise((resolve) => (finishScan = resolve)) as never)
    await user.click(within(dialog).getByRole('button', { name: 'Clean up' }))

    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    await waitFor(() => expect(listEmptyFolders).toHaveBeenCalledTimes(2))
    // The scan is still in flight: the dialog has not closed and the banner is still up.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByTestId('empty-folder-cleanup')).toBeInTheDocument()

    await act(async () => {
      finishScan({ items: [], count: 0, truncated: false })
    })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
  })

  it('hands focus to the page heading once the banner (the dialog’s opener) has gone', async () => {
    const user = userEvent.setup()
    scan(3)
    vi.mocked(cleanupEmptyFolders).mockResolvedValue({ deleted: 3, more_remaining: false, items: [] })
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    scan(0)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clean up' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Workspaces' })).toHaveFocus())
  })

  it('states a truncated scan as one isolated "200+" in the confirm too', async () => {
    const user = userEvent.setup()
    scan(200, true)
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    expect((await screen.findByRole('alertdialog')).textContent).toContain(`soft-deletes ${more('200')} folders`)
  })

  it('a failed cleanup raises a catalogue error, never a raw one, and keeps the banner', async () => {
    const user = userEvent.setup()
    scan(3)
    vi.mocked(cleanupEmptyFolders).mockRejectedValue(new Error('RAW-TRANSPORT-TEXT'))
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clean up' }))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith("Couldn't clean up empty folders"))
    expect(screen.getByTestId('empty-folder-cleanup')).toBeInTheDocument()
  })

  // Review M2: the client's generic toast stays out of it (the call is quiet), so a failure is
  // reported once, by the component.
  it('reports a failed cleanup once: the call is quiet and the component raises the one error', async () => {
    const user = userEvent.setup()
    scan(3)
    vi.mocked(cleanupEmptyFolders).mockRejectedValue(new Error('boom'))
    renderWithProviders(harness())
    await screen.findByTestId('empty-folder-cleanup')
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clean up' }))

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(cleanupEmptyFolders).toHaveBeenCalledWith(2000, expect.objectContaining({ suppressErrorToast: true }))
  })
})

describe('<EmptyFolderCleanup> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('reads the banner and the confirm from the catalogue, keeping "N+" whole', async () => {
    const user = userEvent.setup()
    scan(200, true)
    vi.mocked(cleanupEmptyFolders).mockResolvedValue({ deleted: 3, more_remaining: true, items: [] })
    renderWithProviders(harness())

    expect((await screen.findByTestId('empty-folder-cleanup')).textContent).toContain(`${more('200')} مجلد فارغ`)
    await user.click(screen.getByTestId('cleanup-empty-folders'))
    const cleanup = await screen.findByRole('alertdialog')
    expect(cleanup.textContent).toContain('تنتقل إلى المهملات ويمكن استعادتها')
    expect(cleanup.textContent).toContain(`${more('200')} مجلد لا يحتوي`)
    await user.click(within(cleanup).getByRole('button', { name: 'تنظيف' }))
    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith('أُزيلت المجلدات الفارغة: 3', { description: 'لا يزال هناك المزيد. شغّله مرة أخرى.' }),
    )
  })
})

describe('<EmptyFolderCleanup> accessibility', () => {
  it.each(AXE_MODES)('the banner and the open confirm have no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    scan(3)
    const { container } = renderWithProviders(inMode(harness(), mode))
    await screen.findByTestId('empty-folder-cleanup')
    await expectNoAxeViolations(container)

    await user.click(screen.getByTestId('cleanup-empty-folders'))
    await screen.findByRole('alertdialog')
    await expectNoAxeViolations(document.body)
  })
})
