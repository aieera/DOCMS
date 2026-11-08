// The Workspaces page hosts the "N empty folders - Clean up" line (QA 2026-11-04 #20: it used to sit
// above the Trash table). Its own behaviour is pinned in
// components/workspaces/__tests__/EmptyFolderCleanup.test.tsx; this file only pins that the page
// mounts it, for an administrator, above the list. The line is behind `workspaces.emptyFolderCleanup`
// (BB-214), on since fix/qa-b4; this file reads the catalogue's value (the off state is pinned in
// the component's own tests).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'

import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { User, Workspace } from '@/types/api'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  // The page reads its filters from the address bar (QA #19, part Q2): an empty search here.
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}) }),
}))
vi.mock('@/api/workspaces', () => ({
  getWorkspaces: vi.fn(),
  createWorkspace: vi.fn(),
  updateWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}))
vi.mock('@/api/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/trash')>()),
  listEmptyFolders: vi.fn(),
  cleanupEmptyFolders: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/components/documents/DashboardUploadDialog', () => ({ DashboardUploadDialog: () => null }))
vi.mock('@/components/workspaces/WorkspaceSettingsDialog', () => ({ WorkspaceSettingsDialog: () => null }))

import { listEmptyFolders } from '@/api/trash'
import { getWorkspaces } from '@/api/workspaces'
import { Route } from '../_authenticated/workspaces/index'

const Page = (Route as unknown as { component: () => React.ReactNode }).component

const asUser = (role: User['role']) =>
  useAuthStore.setState({ user: { id: 'u-1', role, email: 'u@x.test', display_name: 'U', mfa_enabled: false } })

const WORKSPACE = {
  id: 'w1',
  name: 'Contracts',
  description: 'Contracts documents',
  document_count: '3',
  member_count: '3',
  shared_with_count: '0',
  created_at: '2026-03-01T00:00:00Z',
} as unknown as Workspace

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useUIStore.setState({ workspacesViewMode: 'grid', workspacesSort: 'newest' })
  vi.mocked(getWorkspaces).mockResolvedValue([WORKSPACE])
  vi.mocked(listEmptyFolders).mockResolvedValue({ items: [], count: 3, truncated: false })
})

describe('workspaces page: empty-folder cleanup', () => {
  it('shows the cleanup line to an administrator, between the toolbar and the list', async () => {
    asUser('admin')
    renderWithProviders(<Page />)
    const banner = await screen.findByTestId('empty-folder-cleanup')
    expect(banner).toHaveTextContent('3 empty folders in your workspaces')
    const card = await screen.findByTestId('workspace-card-w1')
    // Above the list, not under it.
    expect(banner.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('cleanup-empty-folders')).toBeEnabled()
  })

  it('shows nothing to a member, and never asks for the scan', async () => {
    asUser('member')
    renderWithProviders(<Page />)
    await screen.findByTestId('workspace-card-w1')
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
    expect(listEmptyFolders).not.toHaveBeenCalled()
  })
})
