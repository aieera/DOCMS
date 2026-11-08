import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { createWorkspace } from '@/api/workspaces'
import { CreateWorkspaceDialog } from '@/components/workspaces/CreateWorkspaceDialog'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'

vi.mock('@/api/workspaces', () => ({ createWorkspace: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const mockCreate = vi.mocked(createWorkspace)

function renderDialog() {
  const onOpenChange = vi.fn()
  const utils = renderWithProviders(<CreateWorkspaceDialog open onOpenChange={onOpenChange} />)
  return { onOpenChange, ...utils }
}

const create = () => screen.getByRole('button', { name: 'Create workspace' })

describe('<CreateWorkspaceDialog>', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('"Enter a name." after blur on an empty name, and Create stays disabled', async () => {
    renderDialog()
    expect(screen.queryByText('Enter a name.')).not.toBeInTheDocument()
    expect(create()).toBeDisabled()

    // The name field has focus on open; moving to the next field blurs it.
    await userEvent.click(screen.getByLabelText('Description (optional)'))
    expect(screen.getByText('Enter a name.')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true')
    expect(create()).toBeDisabled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('a whitespace-only name does not enable Create', async () => {
    renderDialog()
    await userEvent.type(screen.getByLabelText('Name'), '   ')
    expect(create()).toBeDisabled()
  })

  it('submit trims and calls createWorkspace("Q4", "desc") then notify.success, invalidates the list and closes', async () => {
    mockCreate.mockResolvedValue({ id: 'w9', name: 'Q4' } as never)
    const { onOpenChange, client } = renderDialog()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    await userEvent.type(screen.getByLabelText('Name'), '  Q4  ')
    await userEvent.type(screen.getByLabelText('Description (optional)'), ' desc ')
    await userEvent.click(create())

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('Q4', 'desc'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(notify.success).toHaveBeenCalledWith('Created "' + isolate('Q4') + '"')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workspaces'] })
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('sends no description when it is left empty', async () => {
    mockCreate.mockResolvedValue({ id: 'w9', name: 'Q4' } as never)
    renderDialog()
    await userEvent.type(screen.getByLabelText('Name'), 'Q4')
    await userEvent.click(create())
    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('Q4', undefined))
  })

  it('a server message surfaces via notify.error and the dialog stays open', async () => {
    mockCreate.mockRejectedValue({ response: { data: { message: 'Workspace name already in use' } } })
    const { onOpenChange } = renderDialog()
    await userEvent.type(screen.getByLabelText('Name'), 'Q4')
    await userEvent.click(create())

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Workspace name already in use'))
    expect(notify.success).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    // The typed name is kept so the user can fix it.
    expect(screen.getByLabelText('Name')).toHaveValue('Q4')
  })

  it('falls back to the catalogue error when the server sends none', async () => {
    mockCreate.mockRejectedValue(new Error('network'))
    renderDialog()
    await userEvent.type(screen.getByLabelText('Name'), 'Q4')
    await userEvent.click(create())
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not create workspace'))
  })

  it('Cancel closes without creating', async () => {
    const { onOpenChange } = renderDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('the name and the description are direction-aware (either script, per field) once they hold text', async () => {
    renderDialog()
    // Empty, they inherit the page's direction (an empty dir=auto field would resolve to LTR).
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('dir')
    expect(screen.getByLabelText('Description (optional)')).not.toHaveAttribute('dir')

    await userEvent.type(screen.getByLabelText('Name'), 'Q4')
    await userEvent.type(screen.getByLabelText('Description (optional)'), 'x')
    expect(screen.getByLabelText('Name')).toHaveAttribute('dir', 'auto')
    expect(screen.getByLabelText('Description (optional)')).toHaveAttribute('dir', 'auto')
  })

  it('limits the name to 120 and the description to 280 characters', () => {
    renderDialog()
    expect(screen.getByLabelText('Name')).toHaveAttribute('maxlength', '120')
    expect(screen.getByLabelText('Description (optional)')).toHaveAttribute('maxlength', '280')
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

    it('renders «إنشاء مساحة العمل», «إلغاء» and the required-name message', async () => {
      renderDialog()
      expect(screen.getByRole('button', { name: 'إنشاء مساحة العمل' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()
      await userEvent.click(screen.getByLabelText(arCommon.workspaces.desc_label))
      expect(screen.getByText('أدخل اسمًا.')).toBeInTheDocument()
    })

    // An empty `dir=auto` field resolves to LTR and puts the Arabic placeholder at the wrong edge;
    // empty, the fields inherit the page's direction, and once typed they follow their text.
    it('keeps the placeholders on the page’s side while the fields are empty, and follows the text once typed', async () => {
      renderDialog()
      const name = screen.getByLabelText(arCommon.workspaces.name_label)
      const description = screen.getByLabelText(arCommon.workspaces.desc_label)
      expect(name).toHaveAttribute('placeholder', arCommon.workspaces.name_placeholder)
      expect(description).toHaveAttribute('placeholder', arCommon.workspaces.desc_placeholder)
      expect(name).not.toHaveAttribute('dir')
      expect(description).not.toHaveAttribute('dir')

      await userEvent.type(name, 'عقود')
      await userEvent.type(description, 'Signed')
      expect(name).toHaveAttribute('dir', 'auto')
      expect(description).toHaveAttribute('dir', 'auto')

      await userEvent.clear(name)
      expect(name).not.toHaveAttribute('dir')
    })
  })

  // The dialog renders in a portal on document.body, outside the mode wrappers
  // (test/axe.ts), so the scan takes the body and the wrapper is the fixture.
  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    renderWithProviders(inMode(<CreateWorkspaceDialog open onOpenChange={() => {}} />, mode))
    await screen.findByRole('dialog')
    await expectNoAxeViolations(document.body)
  })
})
