import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { EmailField } from '../EmailField'
import { isWorkEmail } from '../workEmail'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

function Host(p: { invalid?: boolean; onBlur?: () => void; initial?: string }) {
  const [value, setValue] = useState(p.initial ?? '')
  return <EmailField value={value} onChange={setValue} onBlur={p.onBlur} invalid={p.invalid} />
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('isWorkEmail', () => {
  it.each([
    ['name@company.com', true],
    [' a@b.co ', true],
    ['name@', false],
    ['@company.com', false],
    ['name company@x.com', false],
    ['', false],
    ['   ', false],
  ])('%j is %s', (input, expected) => {
    expect(isWorkEmail(input)).toBe(expected)
  })
})

describe('<EmailField>', () => {
  it('keeps the credential-form attributes (BUG-C) and a fixed LTR direction', () => {
    render(<Host />)
    const input = screen.getByRole('textbox', { name: 'Work email' })
    expect(input).toHaveAttribute('type', 'email')
    expect(input).toHaveAttribute('autocomplete', 'username')
    expect(input).toHaveAttribute('name', 'login-email')
    expect(input).toHaveAttribute('dir', 'ltr')
    expect(input).toHaveAttribute('placeholder', 'you@company.com')
    expect(input).toHaveClass('h-10')
  })

  it('reports typing and blur', async () => {
    const user = userEvent.setup()
    const onBlur = vi.fn()
    render(<Host onBlur={onBlur} />)
    const input = screen.getByRole('textbox', { name: 'Work email' })
    await user.type(input, 'a@b.co')
    expect(input).toHaveValue('a@b.co')
    await user.tab()
    expect(onBlur).toHaveBeenCalledTimes(1)
  })

  it('shows no message and no invalid state by default', () => {
    render(<Host />)
    const input = screen.getByRole('textbox', { name: 'Work email' })
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText(/full email address/)).toBeNull()
  })

  it('when invalid, shows the message with the example isolated and ties it to the input', () => {
    render(<Host invalid />)
    const input = screen.getByRole('textbox', { name: 'Work email' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Enter a full email address, like name@company.com.')
    const example = screen.getByText('name@company.com')
    expect(example.tagName).toBe('BDI')
    expect(example).toHaveAttribute('dir', 'ltr')
    expect(input.className).toContain('border-destructive')
    expect(input.className).toContain('ring-[3px]')
    expect(input.className).toContain('ring-destructive/20')
  })

  it('announces the message politely through a region that exists before the error', () => {
    const { container, rerender } = render(<EmailField value="" onChange={vi.fn()} />)
    const region = container.querySelector('[aria-live="polite"]')
    expect(region).not.toBeNull()
    expect(region).toBeEmptyDOMElement()
    rerender(<EmailField value="x" onChange={vi.fn()} invalid />)
    expect(container.querySelector('[aria-live="polite"]')).toBe(region)
    expect(region).toHaveTextContent('Enter a full email address')
  })

  it('does not remount the input when it turns invalid, so focus stays', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<EmailField value="x" onChange={vi.fn()} />)
    await user.click(screen.getByRole('textbox', { name: 'Work email' }))
    rerender(<EmailField value="x" onChange={vi.fn()} invalid />)
    expect(screen.getByRole('textbox', { name: 'Work email' })).toHaveFocus()
  })

  it('hands the input to inputRef', () => {
    const ref = { current: null as HTMLInputElement | null }
    render(<EmailField value="" onChange={vi.fn()} inputRef={ref} />)
    expect(ref.current).toBe(screen.getByRole('textbox', { name: 'Work email' }))
  })

  it.each(AXE_MODES)('has no axe violations in %s (valid and invalid)', async (mode) => {
    const { container, rerender } = render(inMode(<Host />, mode))
    await expectNoAxeViolations(container)
    rerender(inMode(<Host invalid />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no English literal under the pseudo-locale, invalid included', async () => {
    await installPseudoLocale()
    const { container } = render(<Host invalid />)
    expect(findLiteralText(container)).toEqual([])
    expect(container.textContent).toContain('⟦name@company.com⟧')
  })

  it('reads in Arabic with the example left to right', async () => {
    const arAuth = (await import('../../../../public/locales/ar/auth.json')).default
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<Host invalid />)
    expect(screen.getByRole('textbox', { name: 'البريد الإلكتروني للعمل' })).toBeInTheDocument()
    expect(screen.getByText('name@company.com')).toHaveAttribute('dir', 'ltr')
  })
})
