import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

describe('<PasswordInput>', () => {
  it('renders a password input by default', () => {
    render(<PasswordInput aria-label="Password" />)
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password')
  })

  it('toggle reveals and re-hides the value', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" />)
    const input = screen.getByLabelText('Password')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(input).toHaveAttribute('type', 'text')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(input).toHaveAttribute('type', 'password')
  })

  it('keeps the typed value across a toggle', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" />)
    const input = screen.getByLabelText('Password')
    await user.type(input, 'hunter2')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(input).toHaveValue('hunter2')
  })

  it('disables the toggle when the input is disabled', () => {
    render(<PasswordInput aria-label="Password" disabled />)
    expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled()
  })
})

describe('<PasswordInput capsLockWarning>', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('keeps an empty, visually hidden status region mounted while Caps Lock is off', () => {
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    expect(status).toHaveClass('sr-only')
    expect(screen.getByLabelText('Password')).not.toHaveAttribute('aria-describedby')
  })

  it('warns when Caps Lock is on and joins the warning to the input', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    const input = screen.getByLabelText('Password')
    const status = screen.getByRole('status')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    // The same node the screen reader already watches, now with its text.
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Caps Lock is on')
    expect(status).not.toHaveClass('sr-only')
    expect(status.id).not.toBe('')
    expect(input.getAttribute('aria-describedby')).toContain(status.id)
    expect(input).toHaveAccessibleDescription('Caps Lock is on')
    expect(status.className).toContain('text-warning-strong')
    expect(status.className).toContain('text-xs')
    expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('clears when focus leaves the input, leaving the region mounted and out of describedby', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    const input = screen.getByLabelText('Password')
    const status = screen.getByRole('status')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    expect(status).toHaveTextContent('Caps Lock is on')
    await user.tab()
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toBeEmptyDOMElement()
    expect(status).toHaveClass('sr-only')
    expect(input).not.toHaveAttribute('aria-describedby')
  })

  it('follows the modifier state on keydown and on keyup', () => {
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    const input = screen.getByLabelText('Password')
    const status = screen.getByRole('status')
    fireEvent.keyDown(input, { key: 'a', modifierCapsLock: true })
    expect(status).toHaveTextContent('Caps Lock is on')
    fireEvent.keyUp(input, { key: 'CapsLock', modifierCapsLock: false })
    expect(status).toBeEmptyDOMElement()
    fireEvent.keyUp(input, { key: 'a', modifierCapsLock: true })
    expect(status).toHaveTextContent('Caps Lock is on')
    fireEvent.keyDown(input, { key: 'a', modifierCapsLock: false })
    expect(status).toBeEmptyDOMElement()
  })

  it('renders nothing without the prop, even with Caps Lock on', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" />)
    const input = screen.getByLabelText('Password')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    expect(screen.queryByRole('status')).toBeNull()
    expect(input).not.toHaveAttribute('aria-describedby')
  })

  it('keeps the caller\'s handlers and describedby', async () => {
    const user = userEvent.setup()
    const onKeyDown = vi.fn()
    const onKeyUp = vi.fn()
    const onBlur = vi.fn()
    render(
      <>
        <p id="hint">Use 12 characters.</p>
        <PasswordInput
          aria-label="Password"
          aria-describedby="hint"
          capsLockWarning
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={onBlur}
        />
      </>,
    )
    const input = screen.getByLabelText('Password')
    expect(input).toHaveAttribute('aria-describedby', 'hint')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    expect(onKeyDown).toHaveBeenCalled()
    expect(onKeyUp).toHaveBeenCalled()
    expect(input).toHaveAccessibleDescription('Use 12 characters. Caps Lock is on')
    await user.tab()
    expect(onBlur).toHaveBeenCalledTimes(1)
    expect(input).toHaveAttribute('aria-describedby', 'hint')
  })

  it('keeps the same input node, and its focus, as the warning comes and goes', async () => {
    const user = userEvent.setup()
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    const input = screen.getByLabelText('Password')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    expect(screen.getByLabelText('Password')).toBe(input)
    expect(input).toHaveFocus()
    await user.keyboard('{CapsLock}')
    expect(screen.getByLabelText('Password')).toBe(input)
    expect(input).toHaveFocus()
  })

  it('still labels and toggles when it carries a label and a warning', async () => {
    const user = userEvent.setup()
    render(<PasswordInput label="Password" capsLockWarning />)
    const input = screen.getByLabelText('Password')
    await user.click(input)
    await user.keyboard('{CapsLock}a')
    expect(screen.getByRole('status')).toHaveTextContent('Caps Lock is on')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(input).toHaveAttribute('type', 'text')
  })

  it.each(AXE_MODES)('has no axe violations with the warning off and showing in %s', async (mode) => {
    const user = userEvent.setup()
    const { container } = render(inMode(<PasswordInput label="Password" capsLockWarning />, mode))
    await expectNoAxeViolations(container)
    await user.click(screen.getByLabelText('Password'))
    await user.keyboard('{CapsLock}a')
    expect(screen.getByRole('status')).toHaveTextContent('Caps Lock is on')
    await expectNoAxeViolations(container)
  })

  it('has no English literal under the pseudo-locale', async () => {
    const user = userEvent.setup()
    await installPseudoLocale()
    const { container } = render(<PasswordInput label="Password" capsLockWarning />)
    await user.click(container.querySelector('input') as HTMLInputElement)
    await user.keyboard('{CapsLock}a')
    expect(screen.getByRole('status')).toHaveTextContent('Caps Lock is on')
    // The label is the caller's.
    expect(findLiteralText(container, ['Password'])).toEqual([])
  })

  it('reads in Arabic', async () => {
    const user = userEvent.setup()
    const arCommon = (await import('../../../../public/locales/ar/common.json')).default
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<PasswordInput aria-label="Password" capsLockWarning />)
    await user.click(screen.getByLabelText('Password'))
    await user.keyboard('{CapsLock}a')
    expect(screen.getByRole('status')).toHaveTextContent('مفتاح Caps Lock مفعَّل')
  })
})
