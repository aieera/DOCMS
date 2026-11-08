import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { toast } from 'sonner'

import arCommon from '../../../../public/locales/ar/common.json'
import { updateWorkspace } from '@/api/workspaces'
import { RenameWorkspaceDialog } from '@/components/workspaces/RenameWorkspaceDialog'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'

vi.mock('@/api/workspaces', () => ({ updateWorkspace: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const mockUpdate = vi.mocked(updateWorkspace)

const WS = { id: 'w1', name: 'Contracts', description: 'Signed agreements' }

type Target = { id: string; name: string; description?: string }

function renderDialog(workspace: Target | null = WS) {
  const onOpenChange = vi.fn()
  const utils = renderWithProviders(<RenameWorkspaceDialog workspace={workspace} onOpenChange={onOpenChange} />)
  return { onOpenChange, ...utils }
}

const field = () => screen.getByLabelText('Name')
const save = () => screen.getByRole('button', { name: 'Save' })

describe('<RenameWorkspaceDialog>', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('is closed while workspace is null', () => {
    renderDialog(null)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens titled "Rename workspace" with the field prefilled with the current name', async () => {
    renderDialog()
    expect(await screen.findByRole('dialog', { name: 'Rename workspace' })).toBeInTheDocument()
    expect(field()).toHaveValue('Contracts')
  })

  it('limits the name to 120 characters', () => {
    renderDialog()
    expect(field()).toHaveAttribute('maxlength', '120')
  })

  it('Save is disabled while the name is unchanged, empty, or only blanks', async () => {
    renderDialog()
    expect(save()).toBeDisabled()

    await userEvent.clear(field())
    expect(save()).toBeDisabled()
    await userEvent.type(field(), '   ')
    expect(save()).toBeDisabled()

    // Back to the same name, padded: still unchanged once trimmed.
    await userEvent.clear(field())
    await userEvent.type(field(), '  Contracts ')
    expect(save()).toBeDisabled()

    await userEvent.type(field(), '2')
    expect(save()).toBeEnabled()
  })

  it('submit calls updateWorkspace(id, { name, description }) trimmed, toasts, refreshes the list and closes', async () => {
    mockUpdate.mockResolvedValue({ id: 'w1', name: 'New' } as never)
    const { onOpenChange, client } = renderDialog()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    await userEvent.clear(field())
    await userEvent.type(field(), '  New ')
    await userEvent.click(save())

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('w1', { name: 'New', description: 'Signed agreements' }),
    )
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(notify.success).toHaveBeenCalledWith('Renamed to “' + isolate('New') + '”')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workspaces'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workspace', 'w1'] })
  })

  it('Enter in the field submits', async () => {
    mockUpdate.mockResolvedValue({ id: 'w1', name: 'New' } as never)
    renderDialog()
    await userEvent.clear(field())
    await userEvent.type(field(), 'New{Enter}')
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('w1', { name: 'New', description: 'Signed agreements' }),
    )
  })

  // UpdateWorkspaceRequest.description is a plain proto3 string: a body without it
  // reaches the repo as "" and clears the stored description (BB-211). So the
  // rename always sends the description it was opened with.
  it('keeps the description: it is sent back with the new name, whatever it holds', async () => {
    mockUpdate.mockResolvedValue({ id: 'w1', name: 'New' } as never)
    renderDialog({ id: 'w1', name: 'Contracts', description: 'Line one\nلاين تو' })
    await userEvent.clear(field())
    await userEvent.type(field(), 'New')
    await userEvent.click(save())
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('w1', { name: 'New', description: 'Line one\nلاين تو' }),
    )
  })

  it('a workspace with no description sends an empty one, not an absent field', async () => {
    mockUpdate.mockResolvedValue({ id: 'w1', name: 'New' } as never)
    renderDialog({ id: 'w1', name: 'Contracts' })
    await userEvent.clear(field())
    await userEvent.type(field(), 'New')
    await userEvent.click(save())
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('w1', { name: 'New', description: '' }))
  })

  it('the name field is direction-aware (a name may be in either script)', () => {
    renderDialog()
    expect(field()).toHaveAttribute('dir', 'auto')
  })

  describe('a rename that answers after the dialog moved on', () => {
    const deferred = () => {
      let resolve!: (v: never) => void
      const promise = new Promise<never>((r) => (resolve = r))
      return { promise, resolve }
    }

    it('still toasts, but does not close the dialog now open for another workspace', async () => {
      const pending = deferred()
      mockUpdate.mockReturnValue(pending.promise)
      const { rerender, onOpenChange, client } = renderDialog()
      const again = (workspace: Target | null) =>
        rerender(
          <QueryClientProvider client={client}>
            <RenameWorkspaceDialog workspace={workspace} onOpenChange={onOpenChange} />
          </QueryClientProvider>,
        )

      await userEvent.clear(field())
      await userEvent.type(field(), 'New')
      await userEvent.click(save())
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('w1', expect.anything()))

      // Esc, then Rename on another workspace, before the answer arrives.
      again(null)
      again({ id: 'w2', name: 'Finance', description: '' })
      expect(await screen.findByDisplayValue('Finance')).toBeInTheDocument()

      await act(async () => {
        pending.resolve({ id: 'w1', name: 'New' } as never)
        await pending.promise
      })
      // The rename itself happened, so it is announced...
      await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Renamed to “' + isolate('New') + '”'))
      // ...but the dialog that is open now belongs to w2 and is left alone.
      expect(onOpenChange).not.toHaveBeenCalledWith(false)
      expect(screen.getByRole('dialog', { name: 'Rename workspace' })).toBeInTheDocument()
    })

    it('closes as usual when the dialog still targets the same workspace', async () => {
      const pending = deferred()
      mockUpdate.mockReturnValue(pending.promise)
      const { onOpenChange } = renderDialog()
      await userEvent.clear(field())
      await userEvent.type(field(), 'New')
      await userEvent.click(save())
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled())
      expect(onOpenChange).not.toHaveBeenCalled()
      await act(async () => {
        pending.resolve({ id: 'w1', name: 'New' } as never)
        await pending.promise
      })
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    })
  })

  it('a failed rename keeps the dialog open with the typed name, and does not toast success', async () => {
    mockUpdate.mockRejectedValue(new Error('network'))
    const { onOpenChange } = renderDialog()
    await userEvent.clear(field())
    await userEvent.type(field(), 'New')
    await userEvent.click(save())

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled())
    expect(notify.success).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(field()).toHaveValue('New')
  })

  it('a failed rename toasts the server’s reason through notify, once (not a second, English one)', async () => {
    mockUpdate.mockRejectedValue({ response: { status: 403, data: { message: 'only the owner can rename it' } } })
    const sonner = vi.spyOn(toast, 'error').mockImplementation(() => '')
    renderDialog()
    await userEvent.clear(field())
    await userEvent.type(field(), 'New')
    await userEvent.click(save())

    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith('Only the owner can rename it')
    expect(sonner).not.toHaveBeenCalled()
    sonner.mockRestore()
  })

  it('a failed rename with no reason from the server toasts the catalogue fallback', async () => {
    mockUpdate.mockRejectedValue(new Error('network'))
    const sonner = vi.spyOn(toast, 'error').mockImplementation(() => '')
    renderDialog()
    await userEvent.clear(field())
    await userEvent.type(field(), 'New')
    await userEvent.click(save())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith("Couldn't update the workspace"))
    expect(sonner).not.toHaveBeenCalled()
    sonner.mockRestore()
  })

  it('Cancel closes without renaming', async () => {
    const { onOpenChange } = renderDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('opening it for another workspace shows that workspace\'s name, not the last typed text', async () => {
    const { rerender, onOpenChange, client } = renderDialog()
    const again = (workspace: Target | null) =>
      rerender(
        <QueryClientProvider client={client}>
          <RenameWorkspaceDialog workspace={workspace} onOpenChange={onOpenChange} />
        </QueryClientProvider>,
      )
    await userEvent.clear(field())
    await userEvent.type(field(), 'Half typed')

    again(null)
    again({ id: 'w2', name: 'Finance', description: 'Money' })
    expect(await screen.findByDisplayValue('Finance')).toBeInTheDocument()
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('titles the dialog «إعادة تسمية مساحة العمل» and toasts «أُعيدت التسمية إلى «…»»', async () => {
      mockUpdate.mockResolvedValue({ id: 'w1', name: 'جديد' } as never)
      renderDialog()
      expect(await screen.findByRole('dialog', { name: 'إعادة تسمية مساحة العمل' })).toBeInTheDocument()
      const input = screen.getByLabelText(arCommon.workspaces.name_label)
      await userEvent.clear(input)
      await userEvent.type(input, 'جديد')
      await userEvent.click(screen.getByRole('button', { name: arCommon.actions.save }))
      await waitFor(() => expect(notify.success).toHaveBeenCalledWith('أُعيدت التسمية إلى «' + isolate('جديد') + '»'))
    })
  })

  // The dialog renders in a portal on document.body, outside the mode wrappers
  // (test/axe.ts), so the scan takes the body and the wrapper is the fixture.
  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    renderWithProviders(inMode(<RenameWorkspaceDialog workspace={WS} onOpenChange={() => {}} />, mode))
    await screen.findByRole('dialog')
    await expectNoAxeViolations(document.body)
  })
})
