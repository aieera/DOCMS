// WorkspaceSettingsDialog `focusSection="members"` — the Workspaces page's
// "Share…" action opens the settings modal already pointed at Members.
//
// Contract pinned here:
//   - once the workspace query has resolved, the Members card is scrolled
//     into view (exactly once) and focus lands on the member search when the
//     caller can manage members, else on the card's heading;
//   - the dialog's own first-tabbable auto-focus is prevented while the
//     workspace is still loading, so focus is parked on the dialog rather than
//     jumping to a control the user did not ask for;
//   - without `focusSection` the dialog behaves exactly as before (nothing is
//     scrolled, nothing is focused programmatically).
//
// Mock pattern: routes/_authenticated/workspaces/__tests__/memberPicker.test.tsx.

import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WorkspaceSettingsDialog } from '../WorkspaceSettingsDialog'
import { getWorkspace } from '@/api/workspaces'
import { listUserDirectory } from '@/api/auth'
import { getUsers } from '@/api/admin'
import { renderWithProviders } from '@/test/renderWithProviders'

const auth = vi.hoisted(() => ({
  user: { id: 'admin-1', role: 'owner' } as { id: string; role: string },
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
  Link: ({ children, to: _t, params: _p, ...rest }: Record<string, unknown> & { children?: React.ReactNode }) => (
    <a {...rest}>{children}</a>
  ),
}))
vi.mock('@/api/auth', () => ({ listUserDirectory: vi.fn() }))
vi.mock('@/api/admin', () => ({ getUsers: vi.fn() }))
vi.mock('@/api/workspaces', () => ({ getWorkspace: vi.fn() }))
vi.mock('@/hooks/useAuth', () => ({ useCurrentUser: () => auth.user }))
vi.mock('@/hooks/useWorkspaces', () => ({
  useUpdateWorkspace: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteWorkspace: () => ({ mutate: vi.fn(), isPending: false }),
  useTransferWorkspaceOwnership: () => ({ mutate: vi.fn(), isPending: false }),
  useWorkspaceMembers: () => ({ data: [], isLoading: false }),
  useAddWorkspaceMember: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateWorkspaceMemberRole: () => ({ mutate: vi.fn(), isPending: false }),
  useRemoveWorkspaceMember: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/components/intelligence/WorkspaceAISettings', () => ({
  WorkspaceAISettingsSection: () => null,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const WORKSPACE = {
  id: 'ws-1', name: 'QA Shared Workspace', description: '',
  created_by: 'admin-1', document_count: 0, member_count: 1,
}

let scrollSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  auth.user = { id: 'admin-1', role: 'owner' }
  vi.mocked(getWorkspace).mockReset().mockResolvedValue(WORKSPACE as never)
  vi.mocked(getUsers).mockReset().mockResolvedValue({ items: [], total_count: 0 })
  vi.mocked(listUserDirectory).mockReset().mockResolvedValue([])
  scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView')
})

afterEach(() => {
  scrollSpy.mockRestore()
})

describe('WorkspaceSettingsDialog focusSection="members"', () => {
  it('scrolls Members into view and focuses the picker', async () => {
    renderWithProviders(
      <WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" focusSection="members" />,
    )
    await waitFor(() => expect(screen.getByTestId('ws-member-picker-search')).toHaveFocus())
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    // It is the Members card that was scrolled, with the heading aligned to the top.
    expect(scrollSpy.mock.contexts[0]).toBe(screen.getByTestId('ws-settings-members'))
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' })
  })

  it('without focusSection nothing is scrolled', async () => {
    renderWithProviders(<WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" />)
    // Wait for the sections to render, then give any (wrongly) scheduled effect a tick.
    expect(await screen.findByTestId('ws-settings-members')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 0))
    expect(scrollSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId('ws-member-picker-search')).not.toHaveFocus()
  })

  it('a non-manager (member role, not the creator) gets focus on the Members heading', async () => {
    auth.user = { id: 'u-9', role: 'member' }
    renderWithProviders(
      <WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" focusSection="members" />,
    )
    const heading = await screen.findByRole('heading', { name: 'Members' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.queryByTestId('ws-member-picker-search')).not.toBeInTheDocument()
    expect(scrollSpy).toHaveBeenCalledTimes(1)
  })

  it('scrolls only once even if the caller becomes a manager after the first render', async () => {
    auth.user = { id: 'u-9', role: 'member' }
    function Harness() {
      const [, bump] = useState(0)
      return (
        <>
          <button type="button" onClick={() => { auth.user = { id: 'admin-1', role: 'owner' }; bump((n) => n + 1) }}>
            hydrate
          </button>
          <WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" focusSection="members" />
        </>
      )
    }
    renderWithProviders(<Harness />)
    const heading = await screen.findByRole('heading', { name: 'Members' })
    await waitFor(() => expect(heading).toHaveFocus())

    // The current user finishes hydrating as an owner: the picker appears, but
    // the card is not scrolled or refocused a second time. (The modal makes the
    // rest of the page inert, hence fireEvent.)
    fireEvent.click(screen.getByText('hydrate'))
    expect(await screen.findByTestId('ws-member-picker-search')).toBeInTheDocument()
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    expect(heading).toHaveFocus()
  })

  it('parks focus on the dialog while the workspace is still loading', async () => {
    vi.mocked(getWorkspace).mockReturnValue(new Promise(() => {}))
    renderWithProviders(
      <WorkspaceSettingsDialog open onOpenChange={vi.fn()} workspaceId="ws-1" focusSection="members" />,
    )
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(dialog).toHaveFocus())
    // Radix's default (first tabbable) would have put focus on the Close button.
    expect(screen.getByRole('button', { name: /close/i })).not.toHaveFocus()
    expect(scrollSpy).not.toHaveBeenCalled()
  })

  it('still returns focus to the opener on close', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" data-testid="opener" onClick={() => setOpen(true)}>Share</button>
          <WorkspaceSettingsDialog open={open} onOpenChange={setOpen} workspaceId="ws-1" focusSection="members" />
        </>
      )
    }
    renderWithProviders(<Harness />)
    await user.click(screen.getByTestId('opener'))
    await waitFor(() => expect(screen.getByTestId('ws-member-picker-search')).toHaveFocus())

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('opener')).toHaveFocus()
  })
})
