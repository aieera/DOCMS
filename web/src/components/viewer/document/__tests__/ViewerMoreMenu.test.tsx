// The viewer's More menu (spec §6.2): the document's own actions from `useDocumentActions` (its
// Download and Share are the header's), then the viewer's extras, then Delete behind its rule.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from 'i18next'

import { ThemeProvider } from '@/components/layout/theme-provider'
import { server } from '@/test/mocks/server'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'

import { ViewerMoreMenu } from '../ViewerMoreMenu'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
// Where Delete takes the reader: the router is a context only in these tests, so the navigation is
// what is pinned.
const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

const SIGNED = 'https://storage.test/d1/v1?sig=abc'
const FRESH = 'https://storage.test/d1/v1?sig=fresh'
const FAR = '2099-01-01T00:00:00Z'

type Signed = { url: string; expires_at: string } | 'fail'
type World = {
  worm: { locked: boolean; worm_retain_until: string | null }
  record: unknown
  /** The signed-URL answers, in order; the last one repeats. */
  signed: Signed[]
  /** What DELETE /documents/d1 answers. */
  deleteStatus: number
}
let world: World
let merkleReads: number
let signedReads: number

beforeEach(() => {
  world = { worm: { locked: false, worm_retain_until: null }, record: null, signed: [{ url: SIGNED, expires_at: FAR }], deleteStatus: 204 }
  merkleReads = 0
  signedReads = 0
  window.localStorage.removeItem('vaultdms-theme')
  server.use(
    http.get('*/api/v1/documents/:id/worm', () => HttpResponse.json(world.worm)),
    http.get('*/api/v1/documents/:id/record', () => HttpResponse.json({ record: world.record })),
    http.get('*/api/v1/storage/downloads/:id/:vid', () => {
      signedReads += 1
      const answer = world.signed.length > 1 ? world.signed.shift()! : world.signed[0]
      return answer === 'fail' ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(answer)
    }),
    http.delete('*/api/v1/documents/:id', () => new HttpResponse(null, { status: world.deleteStatus })),
    http.get('*/api/v1/audit/merkle-proof', () => {
      merkleReads += 1
      return HttpResponse.json({ tenant_id: 't-1', count: 3, root_hash: 'abc', valid: true })
    }),
    // Last: MSW tries handlers in order, so this answers only what the ones above do not, and
    // nothing reaches the network.
    http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
  )
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  navigate.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const themed = (ui: ReactElement) => <ThemeProvider>{ui}</ThemeProvider>

const MANAGER: RenderInViewerOptions = { role: 'owner', wm: { status: 'ready', pageCount: 3 } }

function mount(opts: RenderInViewerOptions = MANAGER) {
  return renderInViewer(themed(<ViewerMoreMenu />), opts)
}

/** Waits for what the menu reads (signed URL, WORM status, record) to settle, then opens it. */
async function openMenu(user: ReturnType<typeof userEvent.setup>, client: QueryClient) {
  for (const key of [['download-url', 'd1', 'v1'], ['worm', 'd1'], ['record', 'd1']]) {
    await waitFor(() => expect(client.getQueryState(key)?.status ?? 'pending').not.toBe('pending'))
  }
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  return screen.getByRole('menu')
}

const labels = () => screen.getAllByRole('menuitem').map((m) => m.textContent)

describe('<ViewerMoreMenu>', () => {
  it("lists the document's actions, then the viewer's, then Delete (a manager, a ready watermark, a signed URL)", async () => {
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    expect(labels()).toEqual([
      'Rename',
      'Move to folder…',
      'Copy to folder…',
      'Protect & share…',
      'Add to task…',
      'Manage access…',
      'Compare with…',
      'Open original in new tab',
      'Print watermarked copy',
      'Declare as record…',
      'Verify audit trail',
      'WORM lock…',
      'Delete',
    ])
  })

  it('keeps Declare and WORM lock for managers', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, role: 'member' })
    await openMenu(user, client)
    expect(labels()).toContain('Open original in new tab')
    expect(labels()).not.toContain('Declare as record…')
    expect(labels()).not.toContain('WORM lock…')
    expect(labels()).toContain('Verify audit trail')
  })

  it('leaves Delete out without can_delete, and Rename and Move without can_edit', async () => {
    const user = userEvent.setup()
    const r = mount({ ...MANAGER, doc: { permissions: { can_delete: false } } })
    await openMenu(user, r.client)
    expect(labels()).not.toContain('Delete')
    expect(labels()).toContain('Rename')
    await user.keyboard('{Escape}')
    r.unmount()

    const again = mount({ ...MANAGER, doc: { permissions: { can_edit: false } } })
    await openMenu(user, again.client)
    expect(labels()).not.toContain('Rename')
    expect(labels()).not.toContain('Move to folder…')
    expect(labels()).toContain('Copy to folder…')
    expect(labels()).toContain('Delete')
  })

  // Protect & share and Manage access share the document like the header's Share, which follows
  // can_share (final review B-M5).
  it('leaves Protect & share and Manage access out without can_share', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, doc: { permissions: { can_share: false } } })
    await openMenu(user, client)
    expect(labels()).not.toContain('Protect & share…')
    expect(labels()).not.toContain('Manage access…')
    expect(labels()).toContain('Add to task…')
    expect(labels()).toContain('Delete')
  })

  // Delete leaves a document that is now in the Trash (final review C-I-3, B-M6): the full page goes
  // to its folder in place, Quick look closes, and the document's own query is stale.
  describe('Delete', () => {
    async function deleteIt(opts: RenderInViewerOptions) {
      const user = userEvent.setup()
      const r = mount(opts)
      // The harness's cache keeps nothing unobserved (gcTime 0), so the invalidation is what is read.
      const invalidated = vi.spyOn(r.client, 'invalidateQueries')
      await openMenu(user, r.client)
      await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
      const confirm = await screen.findByRole('alertdialog')
      await user.click(within(confirm).getByRole('button', { name: 'Move to Trash' }))
      return { ...r, invalidated }
    }

    it('takes the full page to the document\'s folder, in place, once the delete lands', async () => {
      const { invalidated } = await deleteIt(MANAGER)
      await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))
      expect(navigate).toHaveBeenCalledWith({
        to: '/workspaces/$workspaceId',
        params: { workspaceId: 'ws-1' },
        search: { folder: 'f-1' },
        replace: true,
      })
      expect(invalidated).toHaveBeenCalledWith({ queryKey: ['document', 'd1'] })
    })

    it('closes Quick look instead of navigating', async () => {
      const onClose = vi.fn()
      const { invalidated } = await deleteIt({ ...MANAGER, embedded: { onClose } })
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
      expect(navigate).not.toHaveBeenCalled()
      expect(invalidated).toHaveBeenCalledWith({ queryKey: ['document', 'd1'] })
    })

    it('stays on the document when the delete is refused', async () => {
      world.deleteStatus = 403
      const onClose = vi.fn()
      await deleteIt({ ...MANAGER, embedded: { onClose } })
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(onClose).not.toHaveBeenCalled()
      expect(navigate).not.toHaveBeenCalled()
    })
  })

  it('offers no WORM lock once the file is locked, and no Declare once it is a record', async () => {
    world.worm = { locked: true, worm_retain_until: '2030-01-01T00:00:00Z' }
    world.record = { id: 'r1', document_id: 'd1', disposition_state: 'declared' }
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    expect(client.getQueryData(['worm', 'd1'])).toEqual(world.worm)
    expect(labels()).not.toContain('WORM lock…')
    expect(labels()).not.toContain('Declare as record…')
  })

  it('offers neither Open original before the signed URL is loaded, nor Print before the watermark is ready', async () => {
    world.signed = ['fail']
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, wm: { status: 'processing', pageCount: 0 } })
    await openMenu(user, client)
    expect(labels()).not.toContain('Open original in new tab')
    expect(labels()).not.toContain('Print watermarked copy')
  })

  it('opens the original in a new tab synchronously, inside the click, while the signed URL is fresh', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Open original in new tab' }))
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(SIGNED, '_blank', 'noopener,noreferrer')
    expect(signedReads).toBe(1)
  })

  /** A tab as `window.open('', '_blank')` hands it back: still linked to its opener, at about:blank. */
  function blankTab() {
    return { opener: window as unknown, location: { replace: vi.fn() }, close: vi.fn() }
  }

  it('with a stale signed URL, opens a blank tab inside the click and sends it to a fresh one', async () => {
    // Expires in 10 s: inside the margin, so it is not handed to a tab.
    world.signed = [{ url: SIGNED, expires_at: new Date(Date.now() + 10_000).toISOString() }, { url: FRESH, expires_at: FAR }]
    const tab = blankTab()
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Open original in new tab' }))
    // Opened inside the click, before the fetch, so a popup blocker lets it through.
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('', '_blank')
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(FRESH))
    expect(tab.opener).toBeNull()
    expect(tab.close).not.toHaveBeenCalled()
    expect(signedReads).toBe(2)
    // The fresh URL is the cache's now, for the canvas too.
    expect(client.getQueryData(['download-url', 'd1', 'v1'])).toMatchObject({ url: FRESH })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('with a stale signed URL that cannot be refreshed, closes the tab and says so once', async () => {
    world.signed = [{ url: SIGNED, expires_at: '2020-01-01T00:00:00Z' }, 'fail']
    const tab = blankTab()
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Open original in new tab' }))
    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1))
    expect(tab.location.replace).not.toHaveBeenCalled()
    // One toast: the client's own 5xx toast is kept out.
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith("Couldn't open the original", expect.anything())
  })

  it('with a stale signed URL and a blocked popup, says so instead of doing nothing', async () => {
    world.signed = [{ url: SIGNED, expires_at: '2020-01-01T00:00:00Z' }, { url: FRESH, expires_at: FAR }]
    vi.spyOn(window, 'open').mockReturnValue(null)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Open original in new tab' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith("Couldn't open the original", expect.anything())
  })

  it('never sends the blank tab to an address that is not a web address', async () => {
    world.signed = [{ url: SIGNED, expires_at: '2020-01-01T00:00:00Z' }, { url: 'javascript:alert(1)', expires_at: FAR }]
    const tab = blankTab()
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Open original in new tab' }))
    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1))
    expect(tab.location.replace).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('opens the watermarked PDF to print', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Print watermarked copy' }))
    expect(open).toHaveBeenCalledWith('/api/v1/documents/d1/versions/v1/wm/download', '_blank', 'noopener,noreferrer')
  })

  it('verifies the audit trail', async () => {
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: 'Verify audit trail' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Audit trail verified — the proof is intact'))
    expect(merkleReads).toBe(1)
  })

  it.each([
    ['Compare with…', /^Compare "/],
    ['Declare as record…', 'Declare as record'],
    ['WORM lock…', 'WORM lock'],
  ])('%s opens its dialog, and closing it gives focus back to the menu button', async (item, title) => {
    const user = userEvent.setup()
    const { client } = mount()
    await openMenu(user, client)
    await user.click(screen.getByRole('menuitem', { name: item }))
    const dialog = await screen.findByRole('dialog', { name: title })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus())
  })

  it('lists Move, Copy and Delete under legal hold, disabled, with the reason', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, doc: { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' } })
    const menu = await openMenu(user, client)
    for (const [name, reason] of [
      ['Move to folder…', /move is not permitted/],
      ['Copy to folder…', /copy is not permitted/],
      ['Delete', /delete is not permitted/],
    ] as const) {
      const item = within(menu).getByRole('menuitem', { name })
      expect(item).toHaveAttribute('data-disabled')
      expect(item).toHaveAccessibleDescription(reason)
    }
  })

  // QA review X Minor 8 (the #17.4 pattern at 640px and below): one item that stepped to the next
  // mode gave no hint of what came next. It opens the header's radio group as a submenu.
  it('carries the theme as a submenu when the viewer is narrow: the three modes, the current one checked', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, rootWidth: 600 })
    await openMenu(user, client)
    const theme = screen.getByRole('menuitem', { name: 'Theme: System' })
    expect(theme).toHaveAttribute('aria-haspopup', 'menu')
    // Above Delete's group, after the viewer's own items.
    expect(labels().indexOf('Theme: System')).toBe(labels().indexOf('Delete') - 1)
    await user.click(theme)
    const modes = await screen.findAllByRole('menuitemradio')
    expect(modes.map((m) => m.textContent)).toEqual(['Light', 'Dark', 'System'])
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).toHaveAttribute('aria-checked', 'false')

    // Chosen from the keyboard: jsdom has no pointer geometry, so Radix's pointer grace between the
    // trigger and its submenu reads every pointer move as leaving it.
    screen.getByRole('menuitemradio', { name: 'Dark' }).focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(window.localStorage.getItem('vaultdms-theme')).toBe('dark')
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getByRole('menuitem', { name: 'Theme: Dark' })).toBeInTheDocument()
  })

  it('opens the theme submenu from the keyboard and moves through its modes', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, rootWidth: 600 })
    await openMenu(user, client)
    const theme = screen.getByRole('menuitem', { name: 'Theme: System' })
    theme.focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Light' })).toHaveFocus())
    await user.keyboard('{ArrowDown}{Enter}')
    expect(window.localStorage.getItem('vaultdms-theme')).toBe('dark')
  })

  // R1 re-review M-4: in Arabic the submenu opens to the left (and with ArrowLeft), so its chevron
  // has to point left too; the primitive draws a ChevronRight.
  it('mirrors the theme submenu in Arabic: ArrowLeft opens it, and its chevron points that way', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    try {
      const user = userEvent.setup()
      const { client } = mount({ ...MANAGER, rootWidth: 600, dir: 'rtl' })
      for (const key of [['download-url', 'd1', 'v1'], ['worm', 'd1'], ['record', 'd1']]) {
        await waitFor(() => expect(client.getQueryState(key)?.status ?? 'pending').not.toBe('pending'))
      }
      await user.click(screen.getByRole('button', { name: arDocuments.viewer.more.label }))
      const theme = screen.getByTestId('kebab-item-theme')
      const chevron = theme.querySelector('svg:last-child')!
      expect(chevron).toHaveClass('lucide-chevron-right')
      expect(theme).toHaveClass('[&>svg:last-child]:-scale-x-100')
      theme.focus()
      await user.keyboard('{ArrowLeft}')
      await waitFor(() => expect(screen.getByRole('menuitemradio', { name: arCommon.theme.light })).toHaveFocus())
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('keeps the chevron as drawn in English', async () => {
    const user = userEvent.setup()
    const { client } = mount({ ...MANAGER, rootWidth: 600 })
    await openMenu(user, client)
    expect(screen.getByTestId('kebab-item-theme')).not.toHaveClass('[&>svg:last-child]:-scale-x-100')
  })

  it('carries no theme when the viewer is wide, or when it is embedded', async () => {
    const user = userEvent.setup()
    const r = mount()
    await openMenu(user, r.client)
    expect(labels().some((l) => l?.startsWith('Theme'))).toBe(false)
    await user.keyboard('{Escape}')
    r.unmount()

    const embedded = mount({ ...MANAGER, rootWidth: 600, embedded: { onClose: vi.fn() } })
    await openMenu(user, embedded.client)
    expect(labels().some((l) => l?.startsWith('Theme'))).toBe(false)
  })
})
