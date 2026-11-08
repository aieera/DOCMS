// The viewer's header (spec §6): Back, the tile, the title block with its badges and meta line,
// and the actions — presence, Share, Download, Submit, More, theme, Close — at each width, read-only,
// under legal hold and embedded (Quick look).
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCanGoBack, useRouter } from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/components/layout/theme-provider'
import { isolate } from '@/lib/bidi'
import { saveVersionFile } from '@/lib/download'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { fixtures } from '@/test/mocks/handlers'
import { server } from '@/test/mocks/server'

import { ViewerHeader } from '../ViewerHeader'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useCanGoBack: vi.fn(() => false),
}))

vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  saveVersionFile: vi.fn(() => Promise.resolve()),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))

let risk: string

beforeEach(() => {
  risk = 'none'
  vi.mocked(useCanGoBack).mockReturnValue(false)
  vi.mocked(saveVersionFile).mockClear()
  useAuthStore.setState({ user: fixtures.user, tenantId: fixtures.tenantId })
  window.localStorage.removeItem('vaultdms-theme')
  server.use(
    http.get('*/api/v1/documents/:id/compliance', () =>
      HttpResponse.json({ summary: { overall_risk: risk, entity_types_found: [] }, findings: [] }),
    ),
    http.get('*/api/v1/documents/:id/worm', () => HttpResponse.json({ locked: false, worm_retain_until: null })),
    http.get('*/api/v1/documents/:id/record', () => HttpResponse.json({ record: null })),
    http.get('*/api/v1/storage/downloads/:id/:vid', () => HttpResponse.json({ url: 'https://s/1', expires_at: '2099-01-01T00:00:00Z' })),
    // Last: MSW tries handlers in order, so this answers only what the ones above do not, and
    // nothing reaches the network.
    http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
  )
})

afterEach(() => {
  useAuthStore.setState({ user: null, tenantId: null })
  vi.restoreAllMocks()
})

const themed = (ui: ReactElement) => <ThemeProvider>{ui}</ThemeProvider>
const mount = (opts: RenderInViewerOptions = {}) => renderInViewer(themed(<ViewerHeader />), opts)

const BACK = 'Back to ' + isolate('Contracts')

describe('<ViewerHeader>', () => {
  // QA 2026-11-07: a WORM lock was only to be found in the Compliance tab.
  it('shows a WORM lock beside the lifecycle, with the day', async () => {
    server.use(http.get('*/api/v1/documents/:id/worm', () => HttpResponse.json({ locked: true, worm_retain_until: '2099-03-01T00:00:00Z' })))
    mount()
    expect(await screen.findByTestId('worm-badge')).toHaveTextContent('WORM until Mar 1, 2099')
  })

  it('shows no WORM badge without a lock', async () => {
    mount()
    await screen.findByRole('heading', { level: 1 })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('worm-badge')).toBeNull()
  })

  it('links Back to the folder the document is in', () => {
    mount()
    expect(screen.getByRole('link', { name: BACK })).toHaveAttribute('href', '/workspaces/ws-1?folder=f-1')
  })

  it('links Back to the workspace root for a document outside a folder', () => {
    mount({ doc: { folder_id: undefined } })
    expect(screen.getByRole('link', { name: BACK })).toHaveAttribute('href', '/workspaces/ws-1')
  })

  it('goes back in history when the previous entry is in the app', () => {
    let router: ReturnType<typeof useRouter> | undefined
    function Probe() {
      router = useRouter()
      return null
    }
    vi.mocked(useCanGoBack).mockReturnValue(true)
    renderInViewer(themed(<><Probe /><ViewerHeader /></>))
    const back = vi.spyOn(router!.history, 'back').mockImplementation(() => {})
    // fireEvent returns false when the click's default was prevented: no navigation to the folder.
    expect(fireEvent.click(screen.getByRole('link', { name: BACK }))).toBe(false)
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('does not go back in history when the previous entry is not in the app', () => {
    let router: ReturnType<typeof useRouter> | undefined
    function Probe() {
      router = useRouter()
      return null
    }
    renderInViewer(themed(<><Probe /><ViewerHeader /></>))
    const back = vi.spyOn(router!.history, 'back').mockImplementation(() => {})
    fireEvent.click(screen.getByRole('link', { name: BACK }))
    expect(back).not.toHaveBeenCalled()
  })

  it('titles the document with its full name, in its own direction, and its lifecycle', () => {
    mount()
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1).toHaveTextContent('Master Services Agreement.pdf')
    expect(h1).toHaveAttribute('title', 'Master Services Agreement.pdf')
    expect(h1).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('Draft')).toBeInTheDocument()
  })

  it('shows the meta line: workspace, type, size and who uploaded it when', () => {
    mount()
    expect(screen.getByRole('link', { name: 'Contracts' })).toHaveAttribute('href', '/workspaces/ws-1')
    // The kind in words, as the Overview's Type row says it (C-M-3), not a raw MIME subtype.
    expect(screen.getByText('PDF document')).toBeInTheDocument()
    expect(screen.getByText(/2\.3\s*MB/)).toBeInTheDocument()
    expect(screen.getByText(`Uploaded by ${isolate('Sam Rivera')} on Jan 5, 2026`)).toBeInTheDocument()
  })

  it("names a removed uploader as such, and says why in the tooltip", () => {
    mount({ doc: { created_by_name: '' } })
    const meta = screen.getByText(`Uploaded by ${isolate('Deleted user')} on Jan 5, 2026`)
    expect(meta).toHaveAttribute('title', 'Uploaded by a user whose account has been removed from this tenant.')
  })

  it('links the workflow badge to the Workflow tab when the document has a workflow', async () => {
    const user = userEvent.setup()
    const { set, showTab } = mount({
      doc: {
        workflow_instance: { id: 'wi-1', definition_id: 'wf-1', definition_name: 'Contract review', status: 'running', current_step: 0, started_at: '' },
      },
    })
    await user.click(screen.getByTestId('badge-link-workflow'))
    // Through the one "show tab" path, which also shows a hidden inspector (C-I-1).
    expect(showTab).toHaveBeenCalledWith('workflow')
    expect(set).not.toHaveBeenCalled()
  })

  it('links the compliance badge to the Compliance tab when there are findings, and shows neither badge without data', async () => {
    const r = mount()
    await waitFor(() => expect(r.client.getQueryState(['compliance', 'd1'])?.status).toBe('success'))
    expect(screen.queryByTestId('badge-link-workflow')).not.toBeInTheDocument()
    expect(screen.queryByTestId('badge-link-compliance')).not.toBeInTheDocument()
    r.unmount()

    risk = 'critical'
    const user = userEvent.setup()
    const { showTab } = mount()
    await user.click(await screen.findByTestId('badge-link-compliance'))
    expect(showTab).toHaveBeenCalledWith('compliance')
  })

  it('offers Share, Download, Submit for approval and More on an editable draft', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument()
    expect(screen.getByTestId('action-download')).toHaveAccessibleName('Download')
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Theme: System' })).toBeInTheDocument()
    // Labelled, so no tooltip.
    expect(screen.getByRole('button', { name: 'Share' })).not.toHaveAttribute('title')
    expect(screen.getByTestId('action-download')).not.toHaveAttribute('title')
  })

  // DEF-12: the /versions/{vid}/download alias answers with JSON, so Download mints the signed URL
  // (saveVersionFile, which also reports a failure itself, once) instead of clicking the alias.
  it('downloads the version shown, named after the document', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByTestId('action-download'))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'Master Services Agreement.pdf')
  })

  it('opens the share dialog from Share', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(await screen.findByRole('dialog', { name: /^Share "/ })).toBeInTheDocument()
  })

  it('opens the submit dialog from Submit for approval', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByRole('alertdialog', { name: 'Submit for approval?' })).toBeInTheDocument()
  })

  it('shows Submitted for approval, inert but focusable, while the document is in review', async () => {
    const user = userEvent.setup()
    mount({ doc: { lifecycle_state: 'LIFECYCLE_STATE_IN_REVIEW' } })
    const submitted = screen.getByRole('button', { name: 'Submitted for approval' })
    expect(submitted).toHaveAttribute('aria-disabled', 'true')
    expect(submitted).not.toBeDisabled()
    await user.click(submitted)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('offers neither Submit nor Share to a reader who may not edit or share', () => {
    mount({ doc: { permissions: { can_edit: false, can_share: false } } })
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument()
  })

  it('offers neither Download nor Submit for a document with no version', () => {
    mount({ doc: { current_version_id: undefined } })
    expect(screen.queryByTestId('action-download')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).not.toBeInTheDocument()
  })

  it('under legal hold offers no Submit, and More lists Delete disabled with the reason', async () => {
    const user = userEvent.setup()
    mount({ doc: { lifecycle_state: 'legal_hold' } })
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    const del = screen.getByRole('menuitem', { name: 'Delete' })
    expect(del).toHaveAttribute('data-disabled')
    expect(del).toHaveAccessibleDescription(/legal hold/i)
  })

  it('shows presence above 1180px only', () => {
    const presence = { status: 'connected' as const, peers: [] }
    const r = mount({ presence, rootWidth: 1181 })
    expect(screen.getByText('Only you are viewing')).toBeInTheDocument()
    r.unmount()
    mount({ presence, rootWidth: 1180 })
    expect(screen.queryByText('Only you are viewing')).not.toBeInTheDocument()
  })

  it('keeps the Share and Download names, and adds tooltips, when their labels are hidden at 900px and below', () => {
    mount({ rootWidth: 900 })
    const share = screen.getByRole('button', { name: 'Share' })
    expect(within(share).getByText('Share')).toHaveClass('sr-only')
    expect(share).toHaveAttribute('title', 'Share')
    const download = screen.getByTestId('action-download')
    expect(download).toHaveAccessibleName('Download')
    expect(within(download).getByText('Download')).toHaveClass('sr-only')
    expect(download).toHaveAttribute('title', 'Download')
  })

  it('at 640px and below drops the tile and moves the theme into More', async () => {
    const user = userEvent.setup()
    mount({ rootWidth: 600 })
    expect(screen.queryByRole('button', { name: /^Theme/ })).not.toBeInTheDocument()
    expect(screen.queryByTestId('file-type-tile')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getByRole('menuitem', { name: /^Theme/ })).toBeInTheDocument()
  })

  it('shows the file-type tile on a wider viewer', () => {
    mount({ rootWidth: 641 })
    expect(screen.getByTestId('file-type-tile')).toBeInTheDocument()
  })

  it('closes to the folder on the full page', () => {
    mount()
    expect(screen.getByRole('link', { name: 'Close document' })).toHaveAttribute('href', '/workspaces/ws-1?folder=f-1')
  })

  it("embedded: no Back, no theme, the title is the dialog's h1, Close calls onClose", async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    mount({ embedded: { onClose } })
    expect(screen.queryByRole('link', { name: BACK })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Theme/ })).not.toBeInTheDocument()
    // The dialog hides the page behind it, so its outline is its own: the title is the h1 and the
    // inspector's sections (h2) sit under it, as on the full page (C-M-12).
    expect(screen.getByTestId('document-viewer-modal-title').tagName).toBe('H1')

    await user.click(screen.getByTestId('document-viewer-modal-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('document-viewer-modal-close')).toHaveAccessibleName('Close document')
  })

  // C-I-4: closing Quick look from the link queued a history Back that ran after the link's push, so
  // the user landed on the explorer. The route change unmounts Quick look by itself; the link
  // replaces the Quick look entry and carries the reader's place (C-M-1).
  it('embedded: Open as full page does not close the dialog itself, and carries page, mode, tab and copy', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    mount({ embedded: { onClose }, state: { page: 7, mode: 'text', tab: 'activity', copy: 'original' } })
    const expand = screen.getByTestId('document-viewer-modal-expand')
    expect(expand).toHaveAccessibleName('Open as full page')
    const href = new URL(expand.getAttribute('href') ?? '', 'http://x')
    expect(href.pathname).toBe('/workspaces/ws-1/documents/d1')
    expect(Object.fromEntries(href.searchParams)).toEqual({ page: '7', mode: 'text', tab: 'activity', copy: 'original' })
    await user.click(expand)
    expect(onClose).not.toHaveBeenCalled()
  })

  // C-N-3: a link that names a tab shows the inspector; the reader hid it, so the link names none.
  it('embedded: Open as full page does not name the tab when the reader has hidden the inspector', () => {
    mount({ embedded: { onClose: vi.fn() }, state: { page: 7, tab: 'activity', inspector: false } })
    const href = new URL(screen.getByTestId('document-viewer-modal-expand').getAttribute('href') ?? '', 'http://x')
    expect(Object.fromEntries(href.searchParams)).toEqual({ page: '7' })
  })

  it('embedded: Open as full page on the first page in Preview on the Overview is the plain link', () => {
    mount({ embedded: { onClose: vi.fn() } })
    expect(screen.getByTestId('document-viewer-modal-expand')).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')
  })


  it('has no axe violations (light, dark, RTL)', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(themed(inMode(<ViewerHeader />, mode)), {
        presence: { status: 'connected', peers: [{ id: 'u-ana', name: 'Ana Ruiz' }] },
        doc: {
          workflow_instance: { id: 'wi-1', definition_id: 'wf-1', definition_name: 'Contract review', status: 'running', current_step: 0, started_at: '' },
        },
      })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('has no axe violations embedded and narrow (light, dark, RTL)', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(themed(inMode(<ViewerHeader />, mode)), { embedded: { onClose: vi.fn() }, rootWidth: 600 })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
