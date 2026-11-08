import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { TaskQuickAdd } from '../TaskQuickAdd'

const field = () => screen.getByRole('textbox', { name: 'New task title' })
const addButton = () => screen.getByRole('button', { name: 'Add' })

// A promise the test settles by hand, to hold the add "pending".
function deferred() {
  let resolve!: () => void
  let reject!: (e: unknown) => void
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('TaskQuickAdd', () => {
  it('is a form with a field named "New task title" and the prompt as its placeholder', () => {
    const { container } = render(<TaskQuickAdd onAdd={vi.fn()} />)
    expect(container.querySelector('form')).not.toBeNull()
    // QA #12: the old prompt ("Add a task for yourself and press Enter") was cut off in the
    // toolbar; the placeholder is now short enough to fit and the Enter hint is a key badge.
    expect(field()).toHaveAttribute('placeholder', 'Quick add a task…')
    // 36px field, the title limit the create dialog and the service share.
    expect(field()).toHaveClass('h-9')
    expect(field()).toHaveAttribute('maxlength', '200')
  })

  it('shows the Enter hint as a key badge beside the field, not in the placeholder', () => {
    render(<TaskQuickAdd onAdd={vi.fn()} />)
    const badge = screen.getByText('Enter', { selector: 'kbd' })
    // The key cap is decoration: the field's description says it in words.
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge).toHaveAttribute('dir', 'ltr')
    expect(field()).toHaveAccessibleDescription('Press Enter to add the task')
    // The badge sits inside the field's box (the text keeps clear of it).
    expect(field().parentElement).toContainElement(badge)
    expect(field().className).toContain('pe-14')
    expect(field()).not.toHaveAttribute('placeholder', expect.stringMatching(/Enter/))
  })

  // A task title is user text: once there is some, its direction follows its first strong letter.
  // While the field is empty it must inherit the page's: an empty `dir=auto` field resolves to LTR
  // and puts an Arabic placeholder at the wrong edge.
  it('follows the text it holds: no dir while empty, dir="auto" once something is typed', async () => {
    const user = userEvent.setup()
    render(<TaskQuickAdd onAdd={vi.fn()} />)
    expect(field()).not.toHaveAttribute('dir')
    await user.type(field(), 'x')
    expect(field()).toHaveAttribute('dir', 'auto')
    await user.clear(field())
    expect(field()).not.toHaveAttribute('dir')
  })

  describe('in Arabic', () => {
    beforeAll(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterAll(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('keeps the Arabic placeholder on the page’s side while empty, and follows the text once typed', async () => {
      const user = userEvent.setup()
      render(<TaskQuickAdd onAdd={vi.fn()} />)
      const input = screen.getByRole('textbox', { name: arCommon.tasks.add_label })
      expect(input).toHaveAttribute('placeholder', arCommon.tasks.add_placeholder)
      expect(input).not.toHaveAttribute('dir')
      await user.type(input, 'مهمة')
      expect(input).toHaveAttribute('dir', 'auto')
    })
  })

  it('keeps Add disabled while the field is empty or only spaces', async () => {
    const user = userEvent.setup()
    render(<TaskQuickAdd onAdd={vi.fn()} />)
    expect(addButton()).toBeDisabled()
    await user.type(field(), '   ')
    expect(addButton()).toBeDisabled()
    await user.type(field(), 'x')
    expect(addButton()).toBeEnabled()
  })

  it('submits the trimmed title on Enter, then clears the field and keeps focus in it', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn().mockResolvedValue(undefined)
    render(<TaskQuickAdd onAdd={onAdd} />)

    await user.type(field(), '  Call Ada  {Enter}')

    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd).toHaveBeenCalledWith('Call Ada')
    await waitFor(() => expect(field()).toHaveValue(''))
    expect(field()).toHaveFocus()
    expect(addButton()).toBeDisabled()
  })

  it('submits on the Add button too and hands focus back to the field', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn().mockResolvedValue(undefined)
    render(<TaskQuickAdd onAdd={onAdd} />)

    await user.type(field(), 'Send the contract')
    await user.click(addButton())

    expect(onAdd).toHaveBeenCalledWith('Send the contract')
    await waitFor(() => expect(field()).toHaveValue(''))
    expect(field()).toHaveFocus()
  })

  it('does nothing on Enter in an empty or blank field', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn().mockResolvedValue(undefined)
    render(<TaskQuickAdd onAdd={onAdd} />)

    await user.click(field())
    await user.keyboard('{Enter}')
    await user.type(field(), '   {Enter}')

    expect(onAdd).not.toHaveBeenCalled()
  })

  it('calls onAdd once for a double click while the add is pending, and disables Add meanwhile', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const onAdd = vi.fn().mockReturnValue(pending.promise)
    render(<TaskQuickAdd onAdd={onAdd} />)

    await user.type(field(), 'Call Ada')
    await user.dblClick(addButton())

    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(addButton()).toBeDisabled()

    // Enter is a second way to submit; it is held off too.
    await user.type(field(), '{Enter}')
    expect(onAdd).toHaveBeenCalledTimes(1)

    pending.resolve()
    await waitFor(() => expect(field()).toHaveValue(''))
  })

  it('keeps the focus in the field while the add is pending', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    render(<TaskQuickAdd onAdd={() => pending.promise} />)

    await user.type(field(), 'Call Ada{Enter}')

    expect(field()).toHaveFocus()
    pending.resolve()
    await waitFor(() => expect(field()).toHaveValue(''))
    expect(field()).toHaveFocus()
  })

  it('keeps the text, the focus and a usable Add when onAdd rejects', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn().mockRejectedValue(new Error('boom'))
    render(<TaskQuickAdd onAdd={onAdd} />)

    await user.type(field(), 'Call Ada{Enter}')

    await waitFor(() => expect(addButton()).toBeEnabled())
    expect(field()).toHaveValue('Call Ada')
    expect(field()).toHaveFocus()

    // The same text can be sent again.
    await user.click(addButton())
    expect(onAdd).toHaveBeenCalledTimes(2)
    expect(onAdd).toHaveBeenLastCalledWith('Call Ada')
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<TaskQuickAdd onAdd={vi.fn()} />, mode))
    await expectNoAxeViolations(container)
  })
})
