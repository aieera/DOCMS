// One failure, one toast, for the folder commands the explorer shares with the old folder cards:
// renaming and deleting a folder. Each used to raise two: the hook's own (react-query runs the
// hook-level handler as well as a per-call one) and, for a 403 / 423 / 5xx / 400, the client's.
//
// The real dialog and menu run through the real hooks and the real client (msw answers the request),
// and the toasts are counted at sonner (a spy), so a second toast from any of the three fails them.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'
import type { Folder } from '@/types/api'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
// The access dialog has its own tests; here it only has to exist.
vi.mock('../ManageFolderAccessDialog', () => ({ ManageFolderAccessDialog: () => null }))

import { FolderActionsMenu } from '../FolderActionsMenu'
import { RenameFolderDialog } from '../RenameFolderDialog'

const FOLDER = { id: 'f-1', name: 'Contracts', workspace_id: 'ws-1', path: '/Contracts', document_count: 0 } as Folder

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
}

beforeEach(() => {
  for (const fn of Object.values(toast)) fn.mockReset()
})

/** Wait for the first error toast, then give a second one (from the other side) time to show up. */
async function errorToasts() {
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 50))
  return toast.error.mock.calls.map((c) => c[0])
}

describe('RenameFolderDialog: a refused rename raises one toast', () => {
  async function rename() {
    const user = userEvent.setup()
    render(wrap(<RenameFolderDialog folder={FOLDER} open onOpenChange={() => {}} />))
    const input = screen.getByRole('textbox', { name: 'Name' })
    await user.clear(input)
    await user.type(input, 'Deals')
    await user.click(screen.getByRole('button', { name: 'Rename' }))
  }

  it.each([
    [409, 'A folder with that name already exists'],
    [403, 'Only folder owners can rename it'],
    [423, 'Folder is locked'],
    [500, 'Database is down'],
  ])('a %i says the server\'s reason once, and keeps the dialog open', async (status, message) => {
    server.use(http.patch('*/api/v1/folders/f-1', () => HttpResponse.json({ message }, { status })))
    await rename()
    expect(await errorToasts()).toEqual([message])
    expect(screen.getByRole('dialog', { name: 'Rename folder' })).toBeInTheDocument()
  })

  it('a failure with no reason says the dialog\'s own sentence once', async () => {
    server.use(http.patch('*/api/v1/folders/f-1', () => HttpResponse.json({}, { status: 502 })))
    await rename()
    expect(await errorToasts()).toEqual(['Rename failed'])
  })

  it('a bodiless 502 says the dialog\'s own sentence once, not an empty toast', async () => {
    server.use(http.patch('*/api/v1/folders/f-1', () => new HttpResponse(null, { status: 502 })))
    await rename()
    expect(await errorToasts()).toEqual(['Rename failed'])
  })
})

describe('FolderActionsMenu: a refused delete raises one toast', () => {
  async function deleteFolder() {
    const user = userEvent.setup()
    render(wrap(<FolderActionsMenu folder={FOLDER} canManage variant="inline" />))
    await user.click(screen.getByRole('button', { name: 'Folder actions' }))
    await user.click(await screen.findByTestId('folder-action-delete'))
    const alert = await screen.findByRole('alertdialog')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    // See FolderActionsMenu.test: userEvent's pointer pipeline trips Radix's overlay dismiss.
    fireEvent.click(within(alert).getByRole('button', { name: 'Delete' }))
  }

  it('a folder that is not empty says so, in its own sentence, once', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({ message: 'Folder is not empty' }, { status: 409 })))
    await deleteFolder()
    expect(await errorToasts()).toEqual(['Folder isn’t empty — remove its contents first'])
  })

  it('a 400 that says the folder is not empty is the same sentence, once (the client has a toast for a 400)', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({ message: 'Folder is not empty' }, { status: 400 })))
    await deleteFolder()
    expect(await errorToasts()).toEqual(['Folder isn’t empty — remove its contents first'])
  })

  it.each([
    [403, 'Only folder owners can delete it'],
    [423, 'Folder is locked'],
    [500, 'Database is down'],
  ])('a %i says the server\'s reason once', async (status, message) => {
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({ message }, { status })))
    await deleteFolder()
    expect(await errorToasts()).toEqual([message])
  })

  it('a failure with no reason says the fallback once', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({}, { status: 502 })))
    await deleteFolder()
    expect(await errorToasts()).toEqual(['Could not delete folder'])
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => new HttpResponse(null, { status: 502 })))
    await deleteFolder()
    expect(await errorToasts()).toEqual(['Could not delete folder'])
  })
})
