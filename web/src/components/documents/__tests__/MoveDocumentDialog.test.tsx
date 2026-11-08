// MoveDocumentDialog: the folder picker the move and copy commands share. SP3 teaches it to move
// folders (and documents and folders together), to refuse the targets that cannot work, and to
// act as a plain picker (`onMove`) for the explorer, which runs and undoes the move itself.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Folder } from '@/types/api'
import { isolate } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

const getFolders = vi.hoisted(() => vi.fn())
const getWorkspace = vi.hoisted(() => vi.fn())
const updateFolder = vi.hoisted(() => vi.fn())
const moveDocument = vi.hoisted(() => vi.fn())
const copyDocument = vi.hoisted(() => vi.fn())
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const sonner = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getFolders,
  getWorkspace,
  updateFolder,
}))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  moveDocument,
  copyDocument,
}))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast: sonner }))

import { MoveDocumentDialog } from '../MoveDocumentDialog'

const SILENT = { suppressErrorToast: true }

const folder = (id: string, name: string, extra: Partial<Folder> = {}) =>
  ({ id, name, workspace_id: 'ws-1', path: `/${name}`, document_count: 0, ...extra }) as Folder

const ROOT = folder('root', 'Root', { child_folder_count: 1 })
const F2 = folder('f-2', 'Reports', { child_folder_count: 2 })
const F3 = folder('f-3', 'Archive')
const CHILDREN: Record<string, Folder[]> = {
  'f-2': [folder('c-1', 'Q1', { parent_folder_id: 'f-2' }), folder('c-2', 'Q2', { parent_folder_id: 'f-2' })],
  root: [folder('r-1', 'Inbox', { parent_folder_id: 'root' })],
}

type Props = Partial<React.ComponentProps<typeof MoveDocumentDialog>>

function mount(props: Props = {}) {
  const onOpenChange = vi.fn()
  const onDone = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const ui = (p: Props) => (
    <QueryClientProvider client={qc}>
      <MoveDocumentDialog open onOpenChange={onOpenChange} onDone={onDone} workspaceId="ws-1" {...p} />
    </QueryClientProvider>
  )
  const view = render(ui(props))
  return { ...view, qc, invalidate, onOpenChange, onDone, ui }
}

const row = (id: string) => screen.getByTestId(`move-picker-folder-${id}`)
/** The row's keyboard target: the folder's own button, found by the name it shows. */
const pick = (name: string) => screen.getByRole('button', { name })
/** The chevron of a row, named after its folder (the name is bidi-isolated, as in any label). */
const expandOf = (name: string) => ({ name: `Expand ${isolate(name)}` })
const collapseOf = (name: string) => ({ name: `Collapse ${isolate(name)}` })
const submit = () => screen.getByTestId('move-document-submit')
/** The folder list has loaded once the first row is there. */
const loaded = () => screen.findByTestId('move-picker-folder-f-3')

beforeEach(() => {
  getFolders.mockReset().mockImplementation((_ws: string, parent?: string) =>
    Promise.resolve(parent ? (CHILDREN[parent] ?? []) : [ROOT, F2, F3]),
  )
  getWorkspace.mockReset().mockResolvedValue({ id: 'ws-1', name: 'Acme' })
  updateFolder.mockReset().mockResolvedValue({})
  moveDocument.mockReset().mockResolvedValue({})
  copyDocument.mockReset().mockResolvedValue({})
  for (const fn of Object.values(notify)) fn.mockReset()
  for (const fn of Object.values(sonner)) fn.mockReset()
})

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('MoveDocumentDialog: folders as the thing being moved', () => {
  it('refuses the folder being moved as a target', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-2'] })
    await loaded()

    await user.click(row('f-2'))
    expect(submit()).toBeDisabled()

    await user.click(row('f-3'))
    expect(submit()).toBeEnabled()
  })

  it('takes a folder to the top level: the workspace is a target, and the move lands in the root folder', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-2'] })
    await loaded()
    await user.click(row('root'))
    await user.click(submit())
    await waitFor(() => expect(updateFolder).toHaveBeenCalledWith('f-2', { new_parent_folder_id: 'root' }, SILENT))
  })

  it('allows the top level as a target while only documents move', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(row('root'))
    expect(submit()).toBeEnabled()
  })

  // QA's two root levels, in the picker: a row called "Root" with folders under it, beside folders
  // that were not. There is one level, and it goes by the workspace's name.
  it('shows the top level once, named after the workspace, with every top-level folder under it', async () => {
    mount({ documentIds: ['d1'] })
    await loaded()
    expect(within(row('root')).getByRole('button', { name: 'Acme' })).toBeInTheDocument()
    expect(screen.queryByText('Root')).toBeNull()
    // Both kinds of top-level folder: a parentless one, and one inside the root folder.
    expect(row('f-2')).toHaveStyle({ paddingInlineStart: '24px' })
    expect(await screen.findByTestId('move-picker-folder-r-1')).toHaveStyle({ paddingInlineStart: '24px' })
    // Nothing to open on the top level's row: its folders are already showing.
    expect(within(row('root')).queryByRole('button', { expanded: false })).toBeNull()
  })

  it('a folder that is moving cannot be opened, so its subtree cannot be picked', async () => {
    mount({ folderIds: ['f-2'] })
    await loaded()
    expect(within(row('f-2')).queryByRole('button', expandOf('Reports'))).toBeNull()
    expect(getFolders).not.toHaveBeenCalledWith('ws-1', 'f-2')
  })

  it('a folder that is not moving opens, and its subfolders can be picked', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-3'] })
    await loaded()
    await user.click(within(row('f-2')).getByRole('button', expandOf('Reports')))
    await user.click(await screen.findByTestId('move-picker-folder-c-1'))
    expect(submit()).toBeEnabled()
    expect(getFolders).toHaveBeenCalledWith('ws-1', 'f-2')
  })

  it('the current folder is refused as a target but still opens: what is inside it is a valid target', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-3'], currentFolderId: 'f-2' })
    await loaded()
    await user.click(row('f-2')) // the current folder: a move to where it already is
    expect(submit()).toBeDisabled()
    await user.click(within(row('f-2')).getByRole('button', expandOf('Reports')))
    await user.click(await screen.findByTestId('move-picker-folder-c-2'))
    expect(submit()).toBeEnabled()
  })

  it('the top level is refused while the items already sit on it', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'], currentFolderId: 'root' })
    await loaded()
    await user.click(row('root'))
    expect(submit()).toBeDisabled()
  })

  it('a document-only move still refuses the current folder, and a copy does not', async () => {
    const user = userEvent.setup()
    const move = mount({ documentIds: ['d1'], currentFolderId: 'f-3' })
    await loaded()
    expect(within(row('f-3')).getByText('current')).toBeInTheDocument()
    await user.click(row('f-3'))
    expect(submit()).toBeDisabled()
    move.unmount()

    mount({ mode: 'copy', documentId: 'd1', currentFolderId: 'f-3' })
    await loaded()
    await user.click(row('f-3'))
    expect(screen.getByTestId('copy-document-submit')).toBeEnabled()
  })
})

describe('MoveDocumentDialog: the title', () => {
  it('counts documents and folders together', async () => {
    mount({ documentIds: ['d1', 'd2'], folderIds: ['f-2'] })
    expect(await screen.findByRole('dialog', { name: 'Move 3 items' })).toBeInTheDocument()
  })

  it('says "1 item" for a single folder', async () => {
    mount({ folderIds: ['f-2'] })
    expect(await screen.findByRole('dialog', { name: 'Move 1 item' })).toBeInTheDocument()
  })

  it('keeps the single-document titles', async () => {
    mount({ documentId: 'd1' })
    expect(await screen.findByRole('dialog', { name: 'Move document' })).toBeInTheDocument()
  })

  it('is plural in Arabic by its own form (3 -> few)', async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    mount({ documentIds: ['d1', 'd2'], folderIds: ['f-2'] })
    const title = i18n.t('explorer.move.title', { count: 3 })
    expect(title).toContain('عناصر')
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument()
    await loaded()
  })
})

describe('MoveDocumentDialog: as a picker (onMove)', () => {
  it('hands the chosen folder to onMove and closes, moving nothing itself', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    const { onOpenChange, onDone } = mount({ documentIds: ['d1'], folderIds: ['f-2'], onMove })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith('f-3')
    expect(moveDocument).not.toHaveBeenCalled()
    expect(updateFolder).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    // onDone belongs to the dialog's own move.
    expect(onDone).not.toHaveBeenCalled()
  })

  it('waits for an async onMove before it closes, and cannot be submitted twice meanwhile', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    const onMove = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    const { onOpenChange } = mount({ folderIds: ['f-2'], onMove })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    expect(onMove).toHaveBeenCalledTimes(1)
    expect(submit()).toBeDisabled()
    expect(onOpenChange).not.toHaveBeenCalled()
    await user.click(submit())
    expect(onMove).toHaveBeenCalledTimes(1)

    await act(async () => finish())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('keeps the dialog open and says so when onMove rejects', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn().mockRejectedValue({ response: { data: { message: 'Folder is locked' } } })
    const { onOpenChange } = mount({ folderIds: ['f-2'], onMove })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Folder is locked'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(submit()).toBeEnabled()
  })

  it('names the failure itself when the rejection carries no message', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn().mockRejectedValue(new Error('boom'))
    mount({ folderIds: ['f-2'], onMove })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith("Couldn't move the items"))
  })
})

describe('MoveDocumentDialog: its own move of documents and folders', () => {
  it('moves each document and each folder to the chosen folder, then says how many moved', async () => {
    const user = userEvent.setup()
    const { onOpenChange, onDone } = mount({ documentIds: ['d1'], folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(moveDocument).toHaveBeenCalledWith('d1', 'f-3', SILENT)
    expect(updateFolder).toHaveBeenCalledWith('f-2', { new_parent_folder_id: 'f-3' }, SILENT)
    expect(notify.success).toHaveBeenCalledWith('Moved 2 items')
    expect(notify.error).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('says "Moved 1 item" for one', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 1 item'))
  })

  it('reports a partial move once, with the server reason of the first failure', async () => {
    const user = userEvent.setup()
    updateFolder.mockRejectedValue({ response: { data: { message: 'Folder is on legal hold' } } })
    const { onOpenChange } = mount({ documentIds: ['d1'], folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('1 of 2 moved, 1 failed', { description: 'Folder is on legal hold' })
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('reports a partial move without a description when the server gave no reason', async () => {
    const user = userEvent.setup()
    moveDocument.mockRejectedValue(new Error('Network Error'))
    mount({ documentIds: ['d1', 'd2'], folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith('1 of 3 moved, 2 failed')
  })

  it('writes the counts of a partial move in the language of the page', async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    const user = userEvent.setup()
    updateFolder.mockRejectedValue(new Error('x'))
    mount({ documentIds: ['d1'], folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error.mock.calls[0][0]).toBe(
      i18n.t('explorer.toast.move_partial', { ok: formatNumber(1), total: formatNumber(2), failed: formatNumber(1) }),
    )
  })

  it('asks every call not to toast its own failure', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1', 'd2'], folderIds: ['f-2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    for (const call of moveDocument.mock.calls) expect(call[2]).toEqual(SILENT)
    for (const call of updateFolder.mock.calls) expect(call[2]).toEqual(SILENT)
  })

  it('runs five calls at a time', async () => {
    const user = userEvent.setup()
    let active = 0
    let peak = 0
    const release: (() => void)[] = []
    moveDocument.mockImplementation(
      () =>
        new Promise((resolve) => {
          active++
          peak = Math.max(peak, active)
          release.push(() => {
            active--
            resolve({})
          })
        }),
    )
    const ids = Array.from({ length: 12 }, (_, i) => `d${i}`)
    mount({ documentIds: ids })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    await waitFor(() => expect(release).toHaveLength(5))
    expect(peak).toBe(5)
    while (release.length > 0) {
      await act(async () => release.shift()!())
    }
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 12 items'))
    expect(peak).toBe(5)
    expect(moveDocument).toHaveBeenCalledTimes(12)
  })

  it('keeps the dialog busy while it runs: Cancel and Move wait, and a second submit moves nothing twice', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())

    expect(submit()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(submit())
    expect(moveDocument).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
  })

  it('refreshes the documents, the folder lists and, since folders moved, the folder caches', async () => {
    const user = userEvent.setup()
    const { invalidate } = mount({ documentIds: ['d1'], folderIds: ['f-2'], currentFolderId: 'f-1' })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.success).toHaveBeenCalled())

    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify((filters as { queryKey: unknown[] }).queryKey))
    for (const key of [['documents'], ['folders', 'ws-1'], ['folder'], ['folders'], ['folder-ancestors']]) {
      expect(keys).toContain(JSON.stringify(key))
    }
  })

  it('leaves the folder caches alone when only documents moved', async () => {
    const user = userEvent.setup()
    const { invalidate } = mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.success).toHaveBeenCalled())

    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify((filters as { queryKey: unknown[] }).queryKey))
    expect(keys).toContain(JSON.stringify(['documents']))
    expect(keys).toContain(JSON.stringify(['folders', 'ws-1']))
    expect(keys).not.toContain(JSON.stringify(['folder-ancestors']))
  })

  it('refreshes even when everything failed', async () => {
    const user = userEvent.setup()
    moveDocument.mockRejectedValue(new Error('x'))
    const { invalidate } = mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('0 of 1 moved, 1 failed'))
    expect(invalidate).toHaveBeenCalled()
  })
})

describe('MoveDocumentDialog: the single-document move and copy it already did', () => {
  it('moves one document with the mutation hook', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount({ documentId: 'd1' })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    // The hook reports a failure itself (one toast), so the request turns the client's own off.
    expect(moveDocument).toHaveBeenCalledWith('d1', 'f-3', SILENT)
  })

  // C-M-7: the viewer reads ['document', id]: its Close and Back link to the folder, and the next
  // Move's current folder. The lists alone being refreshed left them on the old folder.
  it('refreshes the moved document itself, not only the lists', async () => {
    const user = userEvent.setup()
    const { onOpenChange, invalidate } = mount({ documentId: 'd1', currentFolderId: 'f-2' })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toContainEqual(['document', 'd1'])
  })

  it("refreshes each document of its own batch move", async () => {
    const user = userEvent.setup()
    const { onOpenChange, invalidate } = mount({ documentIds: ['d1', 'd2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey)
    expect(keys).toContainEqual(['document', 'd1'])
    expect(keys).toContainEqual(['document', 'd2'])
  })

  it('copies one document', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount({ mode: 'copy', documentId: 'd1' })
    await loaded()
    await user.click(row('f-3'))
    await user.click(screen.getByTestId('copy-document-submit'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    // The hook reports a failure itself (one toast), so the request turns the client's own off.
    expect(copyDocument).toHaveBeenCalledWith('d1', 'f-3', SILENT)
  })

  it('still works for a caller that passes an empty document id and a list', async () => {
    const user = userEvent.setup()
    mount({ documentId: '', documentIds: ['d1', 'd2'] })
    await loaded()
    await user.click(row('f-3'))
    await user.click(submit())
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 2 items'))
  })

  it('has nothing to move without a document, a list, a folder or a picker', async () => {
    const user = userEvent.setup()
    mount({})
    await loaded()
    await user.click(row('f-3'))
    expect(submit()).toBeDisabled()
  })
})

describe('MoveDocumentDialog: names', () => {
  it('shows a folder name under dir="auto" so an Arabic name keeps its own direction', async () => {
    getFolders.mockResolvedValue([ROOT, folder('ar-1', 'تقارير')])
    mount({ documentIds: ['d1'] })
    const name = await screen.findByText('تقارير')
    expect(name).toHaveAttribute('dir', 'auto')
  })
})

/** Tabs until `el` has focus: proof that it is in the tab order, reached by keyboard alone. */
async function tabTo(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, limit = 12) {
  for (let i = 0; i < limit && document.activeElement !== el; i++) await user.tab()
  expect(el).toHaveFocus()
}

describe('MoveDocumentDialog: with the keyboard', () => {
  it('a folder is picked by Tab and Enter, and Move is then reached and pressed the same way', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    mount({ documentIds: ['d1'], onMove })
    await loaded()
    expect(submit()).toBeDisabled()

    await tabTo(user, pick('Archive'))
    await user.keyboard('{Enter}')
    expect(submit()).toBeEnabled()
    expect(pick('Archive')).toHaveAttribute('aria-pressed', 'true')

    await tabTo(user, submit())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(onMove).toHaveBeenCalledWith('f-3'))
  })

  it('Space picks a folder too', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'] })
    await loaded()
    await tabTo(user, pick('Archive'))
    await user.keyboard(' ')
    expect(submit()).toBeEnabled()
  })

  it('choosing another folder moves the pressed state with it', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(pick('Archive'))
    expect(pick('Archive')).toHaveAttribute('aria-pressed', 'true')
    await user.click(pick('Reports'))
    expect(pick('Archive')).toHaveAttribute('aria-pressed', 'false')
    expect(pick('Reports')).toHaveAttribute('aria-pressed', 'true')
  })

  it('a refused folder is reachable but picks nothing, and says why', async () => {
    const user = userEvent.setup()
    mount({ folderIds: ['f-2'], currentFolderId: 'f-3' })
    await loaded()

    const cases: [string, string][] = [
      ['Reports', 'This folder is being moved'], // moving
      ['Archive', 'current'], // the current folder
    ]
    for (const [name, why] of cases) {
      const target = pick(name)
      expect(target).toHaveAttribute('aria-disabled', 'true')
      expect(target).not.toBeDisabled() // still in the tab order
      expect(target).toHaveAccessibleDescription(why)
      await tabTo(user, target)
      await user.keyboard('{Enter}')
      await user.keyboard(' ')
      expect(submit()).toBeDisabled()
      expect(target).toHaveAttribute('aria-pressed', 'false')
    }
  })

  it('a refused row is dimmed, but its focus ring is drawn at full strength (the dim lifts while the row has focus)', async () => {
    mount({ folderIds: ['f-2'] })
    await loaded()
    // jsdom loads no stylesheet, so the contract is the classes: dim the row, un-dim it only while a
    // control in it shows a focus ring (focus-visible), not on a mouse click on its chevron.
    expect(row('f-2')).toHaveClass('opacity-50', 'has-[:focus-visible]:opacity-100')
    expect(row('f-2')).not.toHaveClass('focus-within:opacity-100')
    expect(row('f-3')).not.toHaveClass('opacity-50')
  })

  it('a folder that can be picked has no description and is not marked disabled', async () => {
    mount({ folderIds: ['f-2'] })
    await loaded()
    expect(pick('Archive')).not.toHaveAttribute('aria-disabled')
    expect(pick('Archive')).not.toHaveAccessibleDescription()
  })

  it('the chevron says what it will do to which folder, and whether it is open', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'] })
    await loaded()
    const chevron = within(row('f-2')).getByRole('button', expandOf('Reports'))
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await tabTo(user, chevron)
    await user.keyboard('{Enter}')
    await screen.findByTestId('move-picker-folder-c-1')

    const open = within(row('f-2')).getByRole('button', collapseOf('Reports'))
    expect(open).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Enter}')
    expect(screen.queryByTestId('move-picker-folder-c-1')).toBeNull()
  })

  it('a child folder is picked by keyboard once its parent is open', async () => {
    const user = userEvent.setup()
    mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(within(row('f-2')).getByRole('button', expandOf('Reports')))
    await screen.findByTestId('move-picker-folder-c-1')
    await tabTo(user, pick('Q1'))
    await user.keyboard('{Enter}')
    expect(submit()).toBeEnabled()
  })
})

describe('MoveDocumentDialog: closing while it works', () => {
  it('Escape closes it when nothing is running', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(pick('Archive'))
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('Escape does not close it in the middle of a batch; it closes itself when the batch ends', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    const { onOpenChange } = mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())

    await user.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => finish())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onOpenChange).toHaveBeenCalledTimes(1)
  })

  it('nor while it waits for onMove', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    const onMove = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    const { onOpenChange } = mount({ folderIds: ['f-2'], onMove })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())
    await user.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()
    await act(async () => finish())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('nor while a single document is moving', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    const { onOpenChange } = mount({ documentId: 'd1' })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())
    await user.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()
    await act(async () => finish())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('a reopened dialog starts with nothing picked', async () => {
    const user = userEvent.setup()
    const { rerender, ui, onOpenChange } = mount({ documentIds: ['d1'] })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    rerender(ui({ documentIds: ['d1'] }))
    expect(pick('Archive')).toHaveAttribute('aria-pressed', 'false')
    expect(submit()).toBeDisabled()
  })
})

describe('MoveDocumentDialog: every string is translated', () => {
  const toArabic = async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
  }

  it('reads from the catalogue in English: the single-document move', async () => {
    mount({ documentId: 'd1' })
    expect(await screen.findByRole('dialog', { name: 'Move document' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(submit()).toHaveTextContent('Move')
  })

  it('and the copy', async () => {
    mount({ mode: 'copy', documentId: 'd1' })
    expect(await screen.findByRole('dialog', { name: 'Copy document' })).toBeInTheDocument()
    expect(screen.getByTestId('copy-document-submit')).toHaveTextContent('Copy')
  })

  it('in Arabic: the title, the buttons and the hints on the rows', async () => {
    await toArabic()
    mount({ documentId: 'd1', currentFolderId: 'f-3' })
    expect(await screen.findByRole('dialog', { name: 'نقل المستند' })).toBeInTheDocument()
    await loaded()
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
    expect(submit()).toHaveTextContent('نقل')
    expect(within(row('f-3')).getByText('الحالي')).toBeInTheDocument()
    // The chevron's label names its folder, in Arabic.
    expect(within(row('f-2')).getByRole('button', { name: `توسيع ${isolate('Reports')}` })).toBeInTheDocument()
  })

  it('in Arabic: the copy dialog', async () => {
    await toArabic()
    mount({ mode: 'copy', documentId: 'd1' })
    expect(await screen.findByRole('dialog', { name: 'نسخ المستند' })).toBeInTheDocument()
    expect(screen.getByTestId('copy-document-submit')).toHaveTextContent('نسخ')
  })

  it('in Arabic: the reason a moving folder is refused', async () => {
    await toArabic()
    mount({ folderIds: ['f-2'] })
    await loaded()
    expect(pick('Reports')).toHaveAccessibleDescription('يجري نقل هذا المجلد')
  })

  it('says so when the folders cannot be loaded', async () => {
    getFolders.mockRejectedValue(new Error('x'))
    mount({ documentIds: ['d1'] })
    expect(await screen.findByText('Could not load folders.')).toBeInTheDocument()
  })

  it('says so when the workspace has no folders', async () => {
    getFolders.mockResolvedValue([])
    mount({ documentIds: ['d1'] })
    expect(await screen.findByText('No folders in this workspace.')).toBeInTheDocument()
  })

  it('in Arabic: both of those', async () => {
    await toArabic()
    getFolders.mockResolvedValue([])
    const first = mount({ documentIds: ['d1'] })
    expect(await screen.findByText('لا توجد مجلدات في مساحة العمل هذه.')).toBeInTheDocument()
    first.unmount()
    getFolders.mockRejectedValue(new Error('x'))
    mount({ documentIds: ['d1'] })
    expect(await screen.findByText('تعذّر تحميل المجلدات.')).toBeInTheDocument()
  })

  it('confirms a single move and a single copy in the language of the page', async () => {
    const user = userEvent.setup()
    const moved = mount({ documentId: 'd1' })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())
    await waitFor(() => expect(sonner.success).toHaveBeenCalledWith('Document moved'))
    moved.unmount()

    const copied = mount({ mode: 'copy', documentId: 'd1' })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(screen.getByTestId('copy-document-submit'))
    await waitFor(() => expect(sonner.success).toHaveBeenCalledWith('Document copied'))
    copied.unmount()

    await toArabic()
    sonner.success.mockReset()
    mount({ documentId: 'd1' })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())
    await waitFor(() => expect(sonner.success).toHaveBeenCalledWith('تم نقل المستند'))
  })

  it('names the failure of a refused picker move in Arabic', async () => {
    await toArabic()
    const user = userEvent.setup()
    mount({ folderIds: ['f-2'], onMove: vi.fn().mockRejectedValue(new Error('x')) })
    await loaded()
    await user.click(pick('Archive'))
    await user.click(submit())
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('تعذّر نقل العناصر'))
  })
})

describe('MoveDocumentDialog: accessibility', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    render(
      inMode(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MoveDocumentDialog
            open
            onOpenChange={() => {}}
            workspaceId="ws-1"
            folderIds={['f-2']}
            currentFolderId="f-1"
          />
        </QueryClientProvider>,
        mode,
      ),
    )
    await loaded()
    await expectNoAxeViolations(screen.getByRole('dialog'))
  })
})
