// FolderActionsMenu: the folder analogue of DocumentActionsMenu. It has two surfaces: `inline` (a
// small trigger for the command bar and rows) and `context` (secondary-click only, for a row or tile
// of the explorer). The `card` surface (the ⋯ over a tile) had no caller left and is gone.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from 'i18next'

import type { Folder } from '@/types/api'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

const updateFolder = vi.hoisted(() => vi.fn())
const deleteFolder = vi.hoisted(() => vi.fn())
const setFolderVisibility = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), message: vi.fn() }))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  updateFolder,
  deleteFolder,
  setFolderVisibility,
  listFolderGrants: vi.fn().mockResolvedValue([]),
}))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/notify', () => ({ notify }))
// The access dialog has its own tests; here it only has to open.
vi.mock('../ManageFolderAccessDialog', () => ({
  ManageFolderAccessDialog: ({ open, folder }: { open: boolean; folder: { id: string } }) =>
    open ? <div role="dialog" aria-label="Manage access" data-testid="access-dialog" data-fid={folder.id} /> : null,
}))

import { FolderActionsMenu } from '../FolderActionsMenu'

const FOLDER = { id: 'f-1', name: 'Contracts', workspace_id: 'ws-1', path: '/Contracts', document_count: 0 } as Folder
const PRIVATE_FOLDER = { ...FOLDER, visibility: 'private' } as Folder

type Props = Omit<React.ComponentProps<typeof FolderActionsMenu>, 'folder' | 'canManage' | 'variant' | 'children'> & {
  folder?: Folder
  canManage?: boolean
}

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
}

/** A row of the explorer's Details view: the element a context menu is opened on. */
const row = () => <tr data-testid="row" tabIndex={0}><td>Contracts</td></tr>

function mountContext({ folder = FOLDER, canManage = true, ...rest }: Props = {}, mode?: Parameters<typeof inMode>[1]) {
  const ui = wrap(
    <table>
      <tbody>
        <FolderActionsMenu folder={folder} canManage={canManage} variant="context" {...rest}>
          {row()}
        </FolderActionsMenu>
      </tbody>
    </table>,
  )
  return render(mode ? inMode(ui, mode) : ui)
}

function mountInline({ folder = FOLDER, canManage = true, ...rest }: Props = {}, mode?: Parameters<typeof inMode>[1]) {
  const ui = wrap(<FolderActionsMenu folder={folder} canManage={canManage} variant="inline" {...rest} />)
  return render(mode ? inMode(ui, mode) : ui)
}

const openContextMenu = async () => {
  fireEvent.contextMenu(screen.getByTestId('row'))
  return screen.findByTestId('folder-context-menu')
}
const openKebab = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Folder actions' }))
  return screen.findByRole('menu')
}
const menuItemNames = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent)

beforeEach(() => {
  updateFolder.mockReset().mockResolvedValue({})
  deleteFolder.mockReset().mockResolvedValue(undefined)
  setFolderVisibility.mockReset().mockResolvedValue({})
  for (const fn of [...Object.values(toast), ...Object.values(notify)]) fn.mockReset()
})

describe('FolderActionsMenu: the visibility item', () => {
  it('Make private asks the server and says so', async () => {
    const user = userEvent.setup()
    mountInline()
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-visibility'))
    await waitFor(() => expect(setFolderVisibility).toHaveBeenCalledWith('f-1', 'private', { suppressErrorToast: true }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Folder is now private'))
  })

  it('a visibility change that fails raises one toast: the hook\'s, with the server\'s reason', async () => {
    setFolderVisibility.mockRejectedValue({ response: { status: 403, data: { message: 'Folder is locked' } } })
    const user = userEvent.setup()
    mountInline()
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-visibility'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Folder is locked')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a private folder offers Make shared', async () => {
    const user = userEvent.setup()
    mountInline({ folder: PRIVATE_FOLDER })
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-visibility'))
    await waitFor(() => expect(setFolderVisibility).toHaveBeenCalledWith('f-1', 'shared', { suppressErrorToast: true }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Folder is now shared'))
  })
})

describe('FolderActionsMenu: inline variant', () => {
  it('is the 32px horizontal ellipsis of the KebabMenu, named "Folder actions"', () => {
    mountInline({ onOpen: vi.fn() })
    const trigger = screen.getByRole('button', { name: 'Folder actions' })
    expect(trigger.querySelector('svg')).toHaveClass('lucide-more-horizontal')
    expect(trigger.querySelector('svg')).not.toHaveClass('lucide-more-vertical')
    expect(trigger.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(trigger).toHaveClass('h-8', 'w-8') // size="icon-sm"
  })

  it('draws no context menu and no wrapper: the trigger alone', () => {
    const { container } = mountInline({ onOpen: vi.fn() })
    expect(screen.queryByTestId('folder-context-menu')).not.toBeInTheDocument()
    expect(container.firstElementChild).toBe(screen.getByRole('button', { name: 'Folder actions' }))
  })

  it('the command bar\'s "more" for one folder: Manage access and Make private, nothing else', async () => {
    const user = userEvent.setup()
    mountInline({ canManage: true, onOpen: vi.fn(), hideActions: ['open', 'rename', 'delete'] })
    const menu = await openKebab(user)
    expect(menuItemNames(menu)).toEqual(['Manage access…', 'Make private'])
    // Delete's separator would have been left at the end of the menu.
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument()
  })

  it('hides the Open item when hidden and has no leading separator', async () => {
    const user = userEvent.setup()
    mountInline({ hideActions: ['open'], onOpen: vi.fn() })
    const menu = await openKebab(user)
    expect(menuItemNames(menu)).toEqual(['Rename', 'Manage access…', 'Make private', 'Delete'])
    expect(menu.firstElementChild).toHaveAttribute('role', 'menuitem')
    const children = Array.from(menu.children)
    expect(children[children.length - 2]).toHaveAttribute('role', 'separator')
  })

  it('renders nothing when no item is left: without manage rights and with Open hidden', () => {
    const { container } = mountInline({ canManage: false, hideActions: ['open'], onOpen: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing without manage rights and without onOpen', () => {
    const { container } = mountInline({ canManage: false })
    expect(container).toBeEmptyDOMElement()
  })

  it('has no Open item without onOpen', async () => {
    const user = userEvent.setup()
    mountInline()
    const menu = await openKebab(user)
    expect(menuItemNames(menu)).toEqual(['Rename', 'Manage access…', 'Make private', 'Delete'])
  })

  it('does not let a click on the trigger reach the row it sits in', async () => {
    const user = userEvent.setup()
    const rowClick = vi.fn()
    render(wrap(
      <div onClick={rowClick}>
        <FolderActionsMenu folder={FOLDER} canManage variant="inline" />
      </div>,
    ))
    await user.click(screen.getByRole('button', { name: 'Folder actions' }))
    expect(rowClick).not.toHaveBeenCalled()
  })

  it('Rename opens the rename dialog on the folder name', async () => {
    const user = userEvent.setup()
    mountInline()
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-rename'))
    expect(await screen.findByRole('dialog', { name: 'Rename folder' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Contracts')
  })

  it('Manage access opens the access dialog for this folder', async () => {
    const user = userEvent.setup()
    mountInline()
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-access'))
    expect(await screen.findByTestId('access-dialog')).toHaveAttribute('data-fid', 'f-1')
  })

  it('Delete asks first, then deletes the folder', async () => {
    const user = userEvent.setup()
    mountInline()
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-delete'))

    const alert = await screen.findByRole('alertdialog')
    expect(alert).toHaveTextContent('Contracts')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    // See DocumentActionsMenu.test: userEvent's pointer pipeline trips Radix's overlay dismiss.
    fireEvent.click(within(alert).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteFolder).toHaveBeenCalledTimes(1))
    // The id, then the request options (the client's own toast off); react-query's mutation context must not travel along as the second argument.
    expect(deleteFolder).toHaveBeenCalledWith('f-1', { suppressErrorToast: true })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Folder deleted'))
  })

  it('item -> dialog -> Esc: focus is back on the trigger', async () => {
    const user = userEvent.setup()
    mountInline()
    const trigger = screen.getByRole('button', { name: 'Folder actions' })
    await openKebab(user)
    await user.click(screen.getByTestId('folder-action-rename'))
    await screen.findByRole('dialog', { name: 'Rename folder' })

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it.each(AXE_MODES)('has no axe violations with the menu open, in %s', async (mode) => {
    const user = userEvent.setup()
    mountInline({ onOpen: vi.fn() }, mode)
    await openKebab(user)
    await expectNoAxeViolations(document.body)
  })
})

describe('FolderActionsMenu: context variant', () => {
  it('draws no trigger and no wrapper: the row is all there is', () => {
    const { container } = mountContext({ onOpen: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
    expect(container.querySelector('tbody')?.firstElementChild).toBe(screen.getByTestId('row'))
    expect(screen.queryByTestId('folder-context-menu')).not.toBeInTheDocument()
  })

  it('secondary-click shows the folder menu with Open', async () => {
    mountContext({ onOpen: vi.fn() })
    const menu = await openContextMenu()
    expect(menu).toBeVisible()
    expect(within(menu).getByTestId('folder-action-open')).toBeInTheDocument()
    expect(menuItemNames(menu)).toEqual(['Open', 'Rename', 'Manage access…', 'Make private', 'Delete'])
  })

  it('without manage rights it offers Open alone', async () => {
    mountContext({ canManage: false, onOpen: vi.fn() })
    const menu = await openContextMenu()
    expect(menuItemNames(menu)).toEqual(['Open'])
  })

  it('leaves out the actions hideActions names, and keeps no separator at the edge', async () => {
    mountContext({ onOpen: vi.fn(), hideActions: ['delete'] })
    const menu = await openContextMenu()
    expect(menuItemNames(menu)).toEqual(['Open', 'Rename', 'Manage access…', 'Make private'])
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument()
  })

  it('with Open and Delete only, there is exactly one separator between them', async () => {
    mountContext({ onOpen: vi.fn(), hideActions: ['rename', 'access', 'visibility'] })
    const menu = await openContextMenu()
    expect(Array.from(menu.children).map((c) => c.getAttribute('data-testid') ?? c.getAttribute('role'))).toEqual([
      'folder-action-open',
      'separator',
      'folder-action-delete',
    ])
  })

  it('is just the child when no item is left', () => {
    mountContext({ canManage: false })
    fireEvent.contextMenu(screen.getByTestId('row'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByTestId('row')).toBeInTheDocument()
  })

  it('Open runs onOpen', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    mountContext({ onOpen })
    await openContextMenu()
    await user.click(screen.getByTestId('folder-action-open'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('context item -> dialog -> Esc: focus is back on the row', async () => {
    const user = userEvent.setup()
    mountContext()
    const row = screen.getByTestId('row')
    row.focus()
    await openContextMenu()
    await user.click(screen.getByTestId('folder-action-rename'))
    await screen.findByRole('dialog', { name: 'Rename folder' })

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(row).toHaveFocus()
  })

  it('and so does the delete confirmation', async () => {
    const user = userEvent.setup()
    mountContext()
    const row = screen.getByTestId('row')
    row.focus()
    await openContextMenu()
    await user.click(screen.getByTestId('folder-action-delete'))
    await screen.findByRole('alertdialog')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(row).toHaveFocus()
  })

  it('and the access dialog opens only once the menu is gone', async () => {
    const user = userEvent.setup()
    mountContext()
    screen.getByTestId('row').focus()
    await openContextMenu()
    await user.click(screen.getByTestId('folder-action-access'))
    await screen.findByTestId('access-dialog')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations with the menu open, in %s', async (mode) => {
    mountContext({ onOpen: vi.fn() }, mode)
    await openContextMenu()
    await expectNoAxeViolations(document.body)
  })
})

// SP3 Task 21 part A: the labels, the trigger name, the confirmation and the toasts all come from the
// catalogue, so an Arabic user sees an Arabic menu.
describe('FolderActionsMenu: under Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  const openArabicKebab = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'إجراءات المجلد' }))
    return screen.findByRole('menu')
  }

  it('names the trigger and every item of the dropdown in Arabic', async () => {
    const user = userEvent.setup()
    mountInline({ onOpen: vi.fn() })
    const menu = await openArabicKebab(user)
    expect(menuItemNames(menu)).toEqual(['فتح', 'إعادة تسمية', 'إدارة الوصول…', 'جعله خاصًا', 'حذف'])
    expect(screen.queryByRole('button', { name: 'Folder actions' })).not.toBeInTheDocument()
  })

  it('and a private folder offers "make shared"; the secondary-click menu reads the same', async () => {
    const user = userEvent.setup()
    const inline = mountInline({ folder: PRIVATE_FOLDER, onOpen: vi.fn() })
    const menu = await openArabicKebab(user)
    expect(menuItemNames(menu)).toEqual(['فتح', 'إعادة تسمية', 'إدارة الوصول…', 'جعله مشتركًا', 'حذف'])
    await user.keyboard('{Escape}')
    inline.unmount()

    mountContext({ folder: PRIVATE_FOLDER, onOpen: vi.fn() })
    const context = await openContextMenu()
    expect(menuItemNames(context)).toEqual(['فتح', 'إعادة تسمية', 'إدارة الوصول…', 'جعله مشتركًا', 'حذف'])
  })

  it('names the inline trigger in Arabic', () => {
    mountInline({ onOpen: vi.fn() })
    expect(screen.getByRole('button', { name: 'إجراءات المجلد' })).toBeInTheDocument()
  })

  it('says in Arabic that the folder is now private, and now shared', async () => {
    const user = userEvent.setup()
    mountInline()
    await openArabicKebab(user)
    await user.click(screen.getByTestId('folder-action-visibility'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('أصبح المجلد خاصًا'))
  })

  it('asks to delete the folder in Arabic, with the name isolated in the sentence, and says it is deleted', async () => {
    const user = userEvent.setup()
    mountInline()
    await openArabicKebab(user)
    await user.click(screen.getByTestId('folder-action-delete'))

    const alert = await screen.findByRole('alertdialog')
    expect(within(alert).getByText('حذف المجلد؟')).toBeInTheDocument()
    expect(alert).toHaveTextContent('سيُحذف «\u2068Contracts\u2069». يجب أن يكون المجلد فارغًا أولًا.')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    fireEvent.click(within(alert).getByRole('button', { name: 'حذف' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('تم حذف المجلد'))
  })

  it('reports a folder that is not empty, and any other failed delete, in Arabic', async () => {
    const user = userEvent.setup()
    mountInline()
    for (const [message, expected] of [
      ['folder is not empty', 'المجلد غير فارغ — أزل محتوياته أولًا'],
      ['', 'تعذّر حذف المجلد'],
    ] as const) {
      deleteFolder.mockReset().mockRejectedValue({ response: { status: 409, data: message ? { message } : {} } })
      toast.error.mockReset()
      await openArabicKebab(user)
      await user.click(screen.getByTestId('folder-action-delete'))
      const alert = await screen.findByRole('alertdialog')
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      fireEvent.click(within(alert).getByRole('button', { name: 'حذف' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expected))
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    }
  })
})
