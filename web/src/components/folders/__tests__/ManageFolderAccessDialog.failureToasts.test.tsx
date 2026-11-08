// Granting and revoking folder access: a refused call raises one toast. The dialog words the failure
// itself (the server's reason, else its own translated sentence), and used to do it from a per-call
// handler that react-query runs IN ADDITION to the hook's default, with the client's toast on top.
//
// The real dialog runs through the real hooks and client (msw answers), and the toasts are counted at
// sonner (a spy).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'
import type { Folder } from '@/types/api'
import foldersEn from '../../../../public/locales/en/folders.json'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { ManageFolderAccessDialog } from '../ManageFolderAccessDialog'

const FOLDER = { id: 'f-1', name: 'Contracts', workspace_id: 'ws-1', path: '/Contracts', document_count: 0, visibility: 'private', owner_id: 'u-owner' } as Folder

beforeAll(() => {
  i18n.addResourceBundle('en', 'folders', foldersEn, true, true)
})

beforeEach(() => {
  for (const fn of Object.values(toast)) fn.mockReset()
  server.use(
    http.get('*/api/v1/admin/users', () => HttpResponse.json({ users: [{ id: 'u-1', email: 'ann@example.com', display_name: 'Ann' }] })),
    http.get('*/api/v1/admin/groups', () => HttpResponse.json([])),
    http.get('*/api/v1/folders/f-1/grants', () => HttpResponse.json({ grants: [{ id: 'g-1', folder_id: 'f-1', grantee_type: 'user', grantee_id: 'u-2', created_at: '2026-01-01T00:00:00Z' }] })),
  )
})

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={qc}><ManageFolderAccessDialog open onOpenChange={() => {}} folder={FOLDER} /></QueryClientProvider>)
}

async function errorToasts() {
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 50))
  return toast.error.mock.calls.map((c) => c[0])
}

describe('ManageFolderAccessDialog: a refused grant or revoke', () => {
  it.each([
    [403, 'Only the folder owner can share it'],
    [423, 'Folder is locked'],
    [500, 'Database is down'],
  ])('a %i on Add says the server\'s reason once', async (status, message) => {
    server.use(http.post('*/api/v1/folders/f-1/grants', () => HttpResponse.json({ message }, { status })))
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByTestId('grant-user-pick-u-1'))
    expect(await errorToasts()).toEqual([message])
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a failure on Add with no reason says the dialog\'s own sentence once, also for a bodiless 502', async () => {
    server.use(http.post('*/api/v1/folders/f-1/grants', () => new HttpResponse(null, { status: 502 })))
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByTestId('grant-user-pick-u-1'))
    expect(await errorToasts()).toEqual(['Could not complete folder action'])
  })

  it.each([
    [403, 'Only the folder owner can revoke it'],
    [500, 'Database is down'],
  ])('a %i on Revoke says the server\'s reason once', async (status, message) => {
    server.use(http.delete('*/api/v1/folders/f-1/grants/user/u-2', () => HttpResponse.json({ message }, { status })))
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByTestId('folder-grant-revoke-u-2'))
    expect(await errorToasts()).toEqual([message])
  })

  it('a grant that goes through says so, and raises no error', async () => {
    server.use(http.post('*/api/v1/folders/f-1/grants', () => HttpResponse.json({ id: 'g-9' })))
    const user = userEvent.setup()
    mount()
    await user.click(await screen.findByTestId('grant-user-pick-u-1'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Access granted'))
    expect(toast.error).not.toHaveBeenCalled()
  })
})
