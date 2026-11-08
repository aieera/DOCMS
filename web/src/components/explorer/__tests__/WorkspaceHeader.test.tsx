import { screen, waitFor } from '@testing-library/react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { isolate } from '@/lib/bidi'
import { expectNoAxeViolations } from '@/test/axe'
import type { Workspace } from '@/types/api'

import { WorkspaceHeader } from '../WorkspaceHeader'
import { axeInModes, renderWithExplorer, type DeepPartial } from './harness'
import type { ExplorerContextValue } from '../ExplorerProvider'

// The header reads the workspace and the role from the explorer context, its members through
// `listWorkspaceMembers` (mocked here), and opens SP2's settings dialog. The dialog is replaced by
// a stand-in built on the real Dialog primitive: it records the props the header gives it and keeps
// the primitive's focus handling, which is what the focus test needs.

const workspacesApi = vi.hoisted(() => ({ listWorkspaceMembers: vi.fn() }))
const dialogProps = vi.hoisted(() => ({ last: null as null | { open: boolean; workspaceId: string; focusSection?: string } }))

vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/components/workspaces/WorkspaceSettingsDialog', async () => {
  const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('@/components/ui/shadcn/dialog')
  return {
    WorkspaceSettingsDialog: (props: { open: boolean; onOpenChange(o: boolean): void; workspaceId: string; focusSection?: 'members' }) => {
      dialogProps.last = props
      return (
        <Dialog open={props.open} onOpenChange={props.onOpenChange}>
          <DialogContent data-testid="settings-dialog" data-workspace={props.workspaceId} data-focus-section={props.focusSection}>
            <DialogTitle>Workspace settings</DialogTitle>
            <DialogDescription>Details, members and more.</DialogDescription>
          </DialogContent>
        </Dialog>
      )
    },
  }
})

const WORKSPACE: Workspace = {
  id: 'ws-1',
  name: 'Contracts',
  description: 'Everything we sign',
  document_count: 12,
  member_count: '3' as unknown as number,
  shared_with_count: 2,
  created_at: '2026-01-01T09:00:00Z',
}

const MEMBERS = [
  { user_id: 'u-1', email: 'sam@example.com', display_name: 'Sam Rivera', role: 'admin', added_at: '2026-01-01T00:00:00Z' },
  { user_id: 'u-2', email: 'zed@example.com', role: 'member', added_at: '2026-01-02T00:00:00Z' },
  { user_id: 'u-3', email: 'lee@example.com', display_name: 'Lee Chen', role: 'viewer', added_at: '2026-01-03T00:00:00Z' },
  { user_id: 'u-4', email: 'kim@example.com', display_name: 'Kim Park', role: 'viewer', added_at: '2026-01-04T00:00:00Z' },
]

const MORE = `More actions for ${isolate('Contracts')}`

const MEMBERS_KEY = ['workspace-members', 'ws-1']

/** The test's QueryClient, to read the members query's settled state instead of sleeping on it. */
let client: QueryClient

/**
 * Keeps the render's QueryClient for the test. `defaults` stand in for the app's own query defaults
 * (main.tsx: one retry), which the harness turns off: they are set before the header's query exists,
 * so the header's own `retry` is what decides, as in the app.
 */
function Probe({ defaults }: { defaults?: { retry: number; retryDelay: number } }) {
  const qc = useQueryClient()
  useState(() => {
    if (defaults) qc.setDefaultOptions({ queries: { ...defaults, gcTime: 0 } })
  })
  useLayoutEffect(() => {
    client = qc
  })
  return <WorkspaceHeader />
}

/** The header under a fake explorer: an owner of "Contracts" by default; `value` is laid over that. */
const renderHeader = (
  value: DeepPartial<ExplorerContextValue> = {},
  opts: Parameters<typeof renderWithExplorer>[1] & { defaults?: { retry: number; retryDelay: number } } = {},
) =>
  renderWithExplorer(<Probe defaults={opts.defaults} />, { ...opts, value: { ...value, data: { workspace: WORKSPACE, ...value.data } } })

/** The members query has settled (answered or failed), whatever the answer was. */
const membersSettled = (status: 'success' | 'error') =>
  waitFor(() => {
    const state = client.getQueryState(MEMBERS_KEY)
    expect(state?.status).toBe(status)
    expect(state?.fetchStatus).toBe('idle')
  })

beforeEach(() => {
  workspacesApi.listWorkspaceMembers.mockReset().mockResolvedValue(MEMBERS)
  dialogProps.last = null
})

describe('WorkspaceHeader', () => {
  describe('the title block', () => {
    it('is the page title: an h1 with the workspace name, drawn and not offscreen', async () => {
      await renderHeader()
      const h1 = screen.getByRole('heading', { level: 1, name: 'Contracts' })
      expect(h1).not.toHaveClass('sr-only')
      expect(h1.closest('.sr-only')).toBeNull()
    })

    it('shows the description', async () => {
      await renderHeader()
      expect(screen.getByText('Everything we sign')).toBeInTheDocument()
    })

    it('shows no description line for a workspace without one (or with a blank one)', async () => {
      await renderHeader({ data: { workspace: { ...WORKSPACE, description: '   ' } } })
      expect(screen.queryByText('Everything we sign')).not.toBeInTheDocument()
    })

    it('names the access: "Shared · 2" from shared_with_count', async () => {
      await renderHeader()
      expect(screen.getByTitle(/2 people have been given access/)).toHaveTextContent('Shared · 2')
    })

    it('names a private workspace "Private"', async () => {
      await renderHeader({ data: { workspace: { ...WORKSPACE, shared_with_count: 0, member_count: 1 } } })
      expect(screen.getByText('Private')).toBeInTheDocument()
    })

    it('draws the workspace glyph, hidden from assistive technology, in front of the title', async () => {
      await renderHeader()
      const glyph = screen.getByTestId('workspace-glyph')
      expect(glyph.tagName.toLowerCase()).toBe('svg')
      expect(glyph).toHaveAttribute('aria-hidden', 'true')
      const title = screen.getByRole('heading', { level: 1, name: 'Contracts' })
      expect(glyph.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })

  describe('while the workspace loads', () => {
    it('draws skeletons and no controls or title', async () => {
      const { container } = await renderHeader({ data: { workspace: undefined } })
      expect(screen.getByTestId('workspace-header-loading')).toBeInTheDocument()
      expect(container.querySelectorAll('.animate-pulse')).toHaveLength(3)
      expect(screen.queryByRole('heading')).not.toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      expect(screen.queryByTestId('open-upload')).not.toBeInTheDocument()
    })

    it('has no axe violations', async () => {
      await axeInModes((mode) => renderHeader({ data: { workspace: undefined } }, { mode }))
    })
  })

  describe('the member stack', () => {
    it('is a button named by the member count for a manager: "3 members" from member_count "3"', async () => {
      await renderHeader()
      const stack = await screen.findByRole('button', { name: '3 members' })
      expect(stack).toBeInTheDocument()
      expect(screen.queryByRole('img', { name: '3 members' })).not.toBeInTheDocument()
    })

    it('is a plain image with that name for someone who cannot manage', async () => {
      await renderHeader({ manage: false })
      expect(await screen.findByRole('img', { name: '3 members' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '3 members' })).not.toBeInTheDocument()
    })

    it('counts with the plural of its number: "1 member"', async () => {
      await renderHeader({ data: { workspace: { ...WORKSPACE, member_count: '1' as unknown as number } } })
      expect(await screen.findByRole('button', { name: '1 member' })).toBeInTheDocument()
    })

    it('shows three people and a "+1" for the fourth, named by display name else email', async () => {
      await renderHeader()
      const stack = await screen.findByTestId('workspace-members')
      // Initials: "Sam Rivera" -> SR, the email-only member -> Z, "Lee Chen" -> LC; the fourth is the +1.
      expect(stack).toHaveTextContent('SR')
      expect(stack).toHaveTextContent('Z')
      expect(stack).toHaveTextContent('LC')
      expect(stack).not.toHaveTextContent('KP')
      expect(stack).toHaveTextContent('+1')
    })

    it('reads the list through the quiet call: the 403 of a folder-grant user raises no toast', async () => {
      await renderHeader()
      await screen.findByRole('button', { name: '3 members' })
      expect(workspacesApi.listWorkspaceMembers).toHaveBeenCalledTimes(1)
      expect(workspacesApi.listWorkspaceMembers).toHaveBeenCalledWith('ws-1', { suppressErrorToast: true })
    })

    it('is not drawn when the list cannot be read, and the rest of the header is unharmed', async () => {
      workspacesApi.listWorkspaceMembers.mockRejectedValue(Object.assign(new Error('forbidden'), { response: { status: 403 } }))
      await renderHeader()
      await membersSettled('error')
      expect(screen.queryByTestId('workspace-members')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'Contracts' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Ask this workspace' })).toBeInTheDocument()
    })

    it('is not drawn for a workspace with nobody listed', async () => {
      workspacesApi.listWorkspaceMembers.mockResolvedValue([])
      await renderHeader()
      await membersSettled('success')
      expect(screen.queryByTestId('workspace-members')).not.toBeInTheDocument()
    })

    it('asks for no members of a workspace that failed to open', async () => {
      await renderHeader({ data: { workspaceFailure: 'forbidden' } })
      // The members query is switched off (its key has no workspace): nothing was fetched, and
      // nothing is on its way, so there is nothing to wait for.
      expect(client.getQueryState(MEMBERS_KEY)).toBeUndefined()
      expect(client.isFetching({ queryKey: ['workspace-members'] })).toBe(0)
      expect(workspacesApi.listWorkspaceMembers).not.toHaveBeenCalled()
    })

    describe('retrying', () => {
      // The app's defaults retry once (main.tsx); the harness has none. These put the app's back.
      const APP = { retry: 1, retryDelay: 0 }
      const refused = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

      it('does not ask again after a 403: one request, not two', async () => {
        workspacesApi.listWorkspaceMembers.mockRejectedValue(refused(403))
        await renderHeader({}, { defaults: APP })
        await membersSettled('error')
        expect(workspacesApi.listWorkspaceMembers).toHaveBeenCalledTimes(1)
      })

      it('still asks once more after any other failure, and then stops', async () => {
        workspacesApi.listWorkspaceMembers.mockRejectedValue(refused(503))
        await renderHeader({}, { defaults: APP })
        await membersSettled('error')
        expect(workspacesApi.listWorkspaceMembers).toHaveBeenCalledTimes(2)
      })

      it('shows the stack when the retry after a hiccup succeeds', async () => {
        workspacesApi.listWorkspaceMembers.mockRejectedValueOnce(refused(503)).mockResolvedValue(MEMBERS)
        await renderHeader({}, { defaults: APP })
        expect(await screen.findByRole('button', { name: '3 members' })).toBeInTheDocument()
        expect(workspacesApi.listWorkspaceMembers).toHaveBeenCalledTimes(2)
      })
    })

    it('opens the workspace settings on the Members card', async () => {
      const { user } = await renderHeader()
      await user.click(await screen.findByRole('button', { name: '3 members' }))
      const dialog = await screen.findByTestId('settings-dialog')
      expect(dialog).toHaveAttribute('data-workspace', 'ws-1')
      expect(dialog).toHaveAttribute('data-focus-section', 'members')
    })
  })

  describe('Ask this workspace', () => {
    it('is a link to /ask preselecting this workspace', async () => {
      await renderHeader()
      const link = screen.getByRole('link', { name: 'Ask this workspace' })
      expect(link.getAttribute('href')).toMatch(/\/ask\?workspace=ws-1$/)
    })

    it('is there for a member as well', async () => {
      await renderHeader({ manage: false })
      expect(screen.getByRole('link', { name: 'Ask this workspace' })).toBeInTheDocument()
    })
  })

  describe('the settings dialog', () => {
    it('is mounted for a manager, closed', async () => {
      await renderHeader()
      expect(dialogProps.last).toMatchObject({ open: false, workspaceId: 'ws-1' })
    })

    it('is not mounted at all for someone who cannot manage', async () => {
      const { user } = await renderHeader({ manage: false })
      await user.click(screen.getByRole('button', { name: MORE }))
      await user.click(await screen.findByRole('menuitem', { name: 'Open workspace trash' }))
      expect(dialogProps.last).toBeNull()
      expect(screen.queryByTestId('settings-dialog')).not.toBeInTheDocument()
    })
  })

  // QA #17.2: the header's Share and Upload stood a few pixels above the toolbar's own. The toolbar
  // keeps them (Upload into the open folder, Share for the selection); sharing the WORKSPACE moves
  // into the header's More menu, beside its settings.
  describe('Share and Upload are the toolbar\'s', () => {
    it('draws no Share and no Upload button in the header', async () => {
      await renderHeader()
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('open-upload')).not.toBeInTheDocument()
    })

    it('keeps Ask and the More menu as the header\'s actions', async () => {
      await renderHeader()
      expect(screen.getByRole('link', { name: 'Ask this workspace' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: MORE })).toBeInTheDocument()
    })

    it('the More menu shares the workspace for a manager: the settings on the Members card', async () => {
      const { user } = await renderHeader()
      await user.click(screen.getByRole('button', { name: MORE }))
      await user.click(await screen.findByRole('menuitem', { name: 'Share workspace' }))
      const dialog = await screen.findByTestId('settings-dialog')
      expect(dialog).toHaveAttribute('data-workspace', 'ws-1')
      expect(dialog).toHaveAttribute('data-focus-section', 'members')
    })

    it('hands focus back to the More button when that dialog closes', async () => {
      const { user } = await renderHeader()
      const more = screen.getByRole('button', { name: MORE })
      await user.click(more)
      await user.click(await screen.findByRole('menuitem', { name: 'Share workspace' }))
      await screen.findByTestId('settings-dialog')
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByTestId('settings-dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(more).toHaveFocus())
    })
  })

  describe('the More menu', () => {
    it('is a button named for the workspace, name isolated', async () => {
      await renderHeader()
      expect(screen.getByRole('button', { name: MORE })).toBeInTheDocument()
    })

    // Review M7: "Share workspace", not "Share": the toolbar's Share is for the selected files.
    it('holds Share workspace, Workspace settings and the trash for a manager', async () => {
      const { user } = await renderHeader()
      await user.click(screen.getByRole('button', { name: MORE }))
      const settings = await screen.findByRole('menuitem', { name: 'Workspace settings' })
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Share workspace', 'Workspace settings', 'Open workspace trash'])
      expect(screen.getByRole('menuitem', { name: 'Share workspace' })).toHaveAttribute('data-testid', 'kebab-item-share-ws')
      expect(settings).toHaveAttribute('data-testid', 'kebab-item-open-ws-settings')
      expect(screen.getByRole('menuitem', { name: 'Open workspace trash' })).toHaveAttribute('data-testid', 'kebab-item-open-ws-trash')
    })

    it('holds only the trash for someone who cannot manage', async () => {
      const { user } = await renderHeader({ manage: false })
      await user.click(screen.getByRole('button', { name: MORE }))
      await screen.findByRole('menuitem', { name: 'Open workspace trash' })
      expect(screen.queryByRole('menuitem', { name: 'Workspace settings' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Share workspace' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('kebab-item-share-ws')).not.toBeInTheDocument()
      expect(screen.queryByTestId('kebab-item-open-ws-settings')).not.toBeInTheDocument()
    })

    it('opens this workspace\'s trash', async () => {
      const { user, router } = await renderHeader()
      await user.click(screen.getByRole('button', { name: MORE }))
      await user.click(await screen.findByRole('menuitem', { name: 'Open workspace trash' }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/trash'))
      expect(router.state.location.href).toBe('/trash?workspace=ws-1')
    })

    it('opens the settings, with no section, once the menu has closed', async () => {
      const { user } = await renderHeader()
      await user.click(screen.getByRole('button', { name: MORE }))
      await user.click(await screen.findByRole('menuitem', { name: 'Workspace settings' }))
      const dialog = await screen.findByTestId('settings-dialog')
      expect(dialog).toHaveAttribute('data-workspace', 'ws-1')
      expect(dialog).not.toHaveAttribute('data-focus-section')
      expect(dialogProps.last?.focusSection).toBeUndefined()
    })

    it('gives focus back to its button when Escape closes the settings (PF-9)', async () => {
      const { user } = await renderHeader()
      const more = screen.getByRole('button', { name: MORE })
      await user.click(more)
      await user.click(await screen.findByRole('menuitem', { name: 'Workspace settings' }))
      expect(await screen.findByRole('dialog')).toBeInTheDocument()

      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(more).toHaveFocus())
    })

    it('opens the settings from the keyboard as well', async () => {
      const { user } = await renderHeader()
      screen.getByRole('button', { name: MORE }).focus()
      await user.keyboard('{Enter}')
      await screen.findByRole('menuitem', { name: 'Workspace settings' })
      await user.keyboard('{Enter}')
      expect(await screen.findByTestId('settings-dialog')).toBeInTheDocument()
    })
  })

  describe('the order of the controls', () => {
    it('is the members, Ask, then More (Share and Upload are the toolbar\'s, QA #17.2)', async () => {
      await renderHeader()
      await screen.findByRole('button', { name: '3 members' })
      const names = [...document.querySelectorAll<HTMLElement>('a[href], button')].map(
        (el) => el.getAttribute('aria-label') ?? el.textContent,
      )
      expect(names).toEqual(['3 members', 'Ask this workspace', MORE])
    })
  })

  describe('in Arabic', () => {
    it('speaks the plural of the member count: «عضوان» for two', async () => {
      await renderHeader({ data: { workspace: { ...WORKSPACE, member_count: '2' as unknown as number } } }, { lang: 'ar' })
      expect(await screen.findByRole('button', { name: 'عضوان' })).toBeInTheDocument()
    })

    it.each([
      ['0', '0 عضو'],
      ['1', 'عضو واحد'],
      ['2', 'عضوان'],
      ['3', '3 أعضاء'],
      ['11', '11 عضوًا'],
      ['100', '100 عضو'],
    ])('names %s members «%s»', async (count, name) => {
      await renderHeader({ data: { workspace: { ...WORKSPACE, member_count: count as unknown as number } } }, { lang: 'ar' })
      expect(await screen.findByTestId('workspace-members')).toHaveAttribute('aria-label', name)
    })

    it('labels its actions in Arabic', async () => {
      await renderHeader({}, { lang: 'ar' })
      expect(screen.getByRole('link', { name: 'اسأل عن مساحة العمل هذه' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: `المزيد من الإجراءات لـ ${isolate('Contracts')}` })).toBeInTheDocument()
    })

    it('has no axe violations', async () => {
      const { container } = await renderHeader({}, { lang: 'ar' })
      await screen.findByTestId('workspace-members')
      await expectNoAxeViolations(container)
    })
  })

  describe('accessibility', () => {
    it('has no axe violations for a manager, in light, dark and RTL', async () => {
      await axeInModes(async (mode) => {
        const view = await renderHeader({}, { mode })
        await screen.findByRole('button', { name: '3 members' })
        return view
      })
    })

    it('has no axe violations for someone who cannot manage', async () => {
      await axeInModes(async (mode) => {
        const view = await renderHeader({ manage: false }, { mode })
        await screen.findByRole('img', { name: '3 members' })
        return view
      })
    })

    it('has no axe violations when nothing can be written', async () => {
      await axeInModes((mode) => renderHeader({ writable: false }, { mode }))
    })
  })
})
