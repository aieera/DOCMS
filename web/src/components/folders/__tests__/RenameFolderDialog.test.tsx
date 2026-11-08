// RenameFolderDialog: the rename dialog FolderActionsMenu used to keep inline, extracted so the
// explorer's command bar, context menu and F2 open the same one.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Folder } from '@/types/api'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

const updateFolder = vi.hoisted(() => vi.fn())
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  updateFolder,
  listFolderGrants: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/notify', () => ({ notify }))

import { FolderActionsMenu } from '../FolderActionsMenu'
import { RenameFolderDialog } from '../RenameFolderDialog'

const FOLDER = { id: 'f-1', name: 'Contracts', workspace_id: 'ws-1', path: '/Contracts', document_count: 0 } as Folder

function mount(props: Partial<React.ComponentProps<typeof RenameFolderDialog>> = {}) {
  const onOpenChange = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const ui = (p: Partial<React.ComponentProps<typeof RenameFolderDialog>>) => (
    <QueryClientProvider client={qc}>
      <RenameFolderDialog folder={FOLDER} open onOpenChange={onOpenChange} {...p} />
    </QueryClientProvider>
  )
  const view = render(ui(props))
  return { ...view, qc, invalidate, onOpenChange, ui }
}

// The failure of a rename is the dialog's to report (one toast), so the request turns the client's own off.
const QUIET = { suppressErrorToast: true }
const input = () => screen.getByRole('textbox', { name: 'Name' })

beforeEach(() => {
  updateFolder.mockReset().mockResolvedValue({})
  for (const fn of Object.values(notify)) fn.mockReset()
})

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('RenameFolderDialog', () => {
  it('renders nothing while closed', () => {
    mount({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens on the folder name, titled "Rename folder"', () => {
    mount()
    expect(screen.getByRole('dialog', { name: 'Rename folder' })).toBeInTheDocument()
    expect(input()).toHaveValue('Contracts')
    expect(input()).toHaveFocus()
  })

  it('trims the new name and renames the folder with it', async () => {
    const user = userEvent.setup()
    const { onOpenChange, invalidate } = mount()
    await user.clear(input())
    await user.type(input(), '  New  ')
    await user.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(updateFolder).toHaveBeenCalledTimes(1)
    expect(updateFolder).toHaveBeenCalledWith('f-1', { name: 'New' }, QUIET)
    expect(notify.success).toHaveBeenCalledWith('Folder renamed')
    // The folder lists, the folder's detail and the explorer's crumbs all show the name.
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify((filters as { queryKey: unknown[] }).queryKey))
    for (const key of [['folders'], ['folder'], ['folder-ancestors']]) expect(keys).toContain(JSON.stringify(key))
  })

  it('submits on Enter', async () => {
    const user = userEvent.setup()
    mount()
    await user.clear(input())
    await user.type(input(), 'Deals{Enter}')
    await waitFor(() => expect(updateFolder).toHaveBeenCalledWith('f-1', { name: 'Deals' }, QUIET))
  })

  it('does not call the server for an empty name, and says it is required', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount()
    await user.clear(input())
    await user.click(screen.getByRole('button', { name: 'Rename' }))

    expect(updateFolder).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith('Name is required')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('treats a name of spaces as empty', async () => {
    const user = userEvent.setup()
    mount()
    await user.clear(input())
    await user.type(input(), '   ')
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    expect(updateFolder).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith('Name is required')
  })

  it('keeps the dialog open and shows the server reason when the rename is refused', async () => {
    const user = userEvent.setup()
    updateFolder.mockRejectedValue({ response: { data: { message: 'A folder with that name already exists' } } })
    const { onOpenChange } = mount()
    await user.clear(input())
    await user.type(input(), 'Deals')
    await user.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('A folder with that name already exists'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(input()).toHaveValue('Deals')
  })

  describe('while the rename is in flight', () => {
    // The request is held open, so Esc, the overlay and the X are all pressed mid-mutation.
    const pending = () => {
      let settle!: () => void
      updateFolder.mockImplementation(() => new Promise((resolve) => { settle = () => resolve({}) }))
      return () => settle()
    }

    it('Esc does not close it, nor does the X', async () => {
      const user = userEvent.setup()
      const settle = pending()
      const { onOpenChange } = mount()
      await user.clear(input())
      await user.type(input(), 'Deals')
      await user.click(screen.getByRole('button', { name: 'Rename' }))
      await waitFor(() => expect(updateFolder).toHaveBeenCalledTimes(1))

      await user.keyboard('{Escape}')
      await user.click(screen.getByRole('button', { name: 'Close' }))
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog', { name: 'Rename folder' })).toBeInTheDocument()

      settle()
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    })

    it('Cancel waits too, and the dialog closes itself once the rename succeeds', async () => {
      const user = userEvent.setup()
      const settle = pending()
      const { onOpenChange } = mount()
      await user.click(screen.getByRole('button', { name: 'Rename' }))
      await waitFor(() => expect(updateFolder).toHaveBeenCalledTimes(1))
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
      expect(onOpenChange).not.toHaveBeenCalled()

      settle()
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(1))
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('Esc closes it again once a refused rename has finished', async () => {
      const user = userEvent.setup()
      updateFolder.mockRejectedValue(new Error('Network Error'))
      const { onOpenChange } = mount()
      await user.click(screen.getByRole('button', { name: 'Rename' }))
      await waitFor(() => expect(notify.error).toHaveBeenCalled())
      await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled())

      await user.keyboard('{Escape}')
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  it('falls back to "Rename failed" when the server gave no reason', async () => {
    const user = userEvent.setup()
    updateFolder.mockRejectedValue(new Error('Network Error'))
    mount()
    await user.clear(input())
    await user.type(input(), 'Deals')
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Rename failed'))
  })

  it('Cancel closes it without renaming', async () => {
    const user = userEvent.setup()
    const { onOpenChange } = mount()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(updateFolder).not.toHaveBeenCalled()
  })

  it('opens fresh each time: a typed name is not kept across a close', async () => {
    const user = userEvent.setup()
    const { rerender, ui } = mount()
    await user.clear(input())
    await user.type(input(), 'Half typed')
    rerender(ui({ open: false }))
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender(ui({ open: true }))
    expect(input()).toHaveValue('Contracts')
  })

  it('opens on the folder as it is now, not as it was when the page loaded', () => {
    const { rerender, ui } = mount({ open: false })
    rerender(ui({ open: true, folder: { ...FOLDER, name: 'Renamed elsewhere' } }))
    expect(input()).toHaveValue('Renamed elsewhere')
  })

  it('limits the name to 120 characters', () => {
    mount()
    expect(input()).toHaveAttribute('maxlength', '120')
  })
})

describe('RenameFolderDialog: direction of the name (SP2 rule)', () => {
  it('leaves the direction to the page while the input is empty, and to the text once it has some', async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    const user = userEvent.setup()
    mount({ folder: { ...FOLDER, name: 'عقود' } })
    const field = screen.getByRole('textbox')
    expect(field).toHaveValue('عقود')
    expect(field).toHaveAttribute('dir', 'auto')

    await user.clear(field)
    expect(field).not.toHaveAttribute('dir')
    await user.type(field, 'Deals')
    expect(field).toHaveAttribute('dir', 'auto')
  })

  it('does the same in English', async () => {
    const user = userEvent.setup()
    mount()
    expect(input()).toHaveAttribute('dir', 'auto')
    await user.clear(input())
    expect(input()).not.toHaveAttribute('dir')
  })
})

describe('RenameFolderDialog: every string is translated', () => {
  const toArabic = async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
  }

  it('in Arabic: the title, the description, the label and the buttons', async () => {
    await toArabic()
    mount()
    expect(screen.getByRole('dialog', { name: 'إعادة تسمية المجلد' })).toHaveAccessibleDescription(
      'أحرف وأرقام ومسافات وواصلات وشرطات سفلية.',
    )
    expect(screen.getByRole('textbox', { name: 'الاسم' })).toHaveValue('Contracts')
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إعادة تسمية' })).toBeInTheDocument()
  })

  it('in Arabic: the three toasts', async () => {
    await toArabic()
    const user = userEvent.setup()
    const { onOpenChange } = mount()

    await user.clear(screen.getByRole('textbox', { name: 'الاسم' }))
    await user.click(screen.getByRole('button', { name: 'إعادة تسمية' }))
    expect(notify.error).toHaveBeenCalledWith('الاسم مطلوب')

    await user.type(screen.getByRole('textbox', { name: 'الاسم' }), 'Deals')
    updateFolder.mockRejectedValueOnce(new Error('Network Error'))
    await user.click(screen.getByRole('button', { name: 'إعادة تسمية' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('تعذّرت إعادة التسمية'))

    await user.click(screen.getByRole('button', { name: 'إعادة تسمية' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('تمت إعادة تسمية المجلد'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})

describe('FolderActionsMenu opens it', () => {
  function mountMenu() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    return render(
      <QueryClientProvider client={qc}>
        <FolderActionsMenu folder={FOLDER} canManage variant="inline" onOpen={() => {}} />
      </QueryClientProvider>,
    )
  }

  it('from the ⋯ menu: the rename item opens the dialog on the folder name', async () => {
    const user = userEvent.setup()
    mountMenu()
    await user.click(screen.getByRole('button', { name: 'Folder actions' }))
    await user.click(await screen.findByTestId('folder-action-rename'))

    expect(await screen.findByRole('dialog', { name: 'Rename folder' })).toBeInTheDocument()
    expect(input()).toHaveValue('Contracts')
  })

  it('and renames through it', async () => {
    const user = userEvent.setup()
    mountMenu()
    await user.click(screen.getByRole('button', { name: 'Folder actions' }))
    await user.click(await screen.findByTestId('folder-action-rename'))
    await screen.findByRole('dialog', { name: 'Rename folder' })
    await user.clear(input())
    await user.type(input(), 'Deals')
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(updateFolder).toHaveBeenCalledWith('f-1', { name: 'Deals' }, QUIET))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename folder' })).toBeNull())
  })
})

describe('RenameFolderDialog: accessibility', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      inMode(
        <QueryClientProvider client={qc}>
          <RenameFolderDialog folder={FOLDER} open onOpenChange={() => {}} />
        </QueryClientProvider>,
        mode,
      ),
    )
    await expectNoAxeViolations(screen.getByRole('dialog'))
  })
})
