import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import { AuthAlert } from '../AuthAlert'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('<AuthAlert>', () => {
  it('is an alert by default', () => {
    render(<AuthAlert>Check your tenant, email and password.</AuthAlert>)
    const alert = screen.getByRole('alert')
    expect(alert).toBe(screen.getByTestId('auth-alert'))
    expect(alert).toHaveTextContent('Check your tenant, email and password.')
    expect(alert.className).toContain('border-destructive/30')
    expect(alert.className).toContain('bg-destructive/10')
    expect(alert.className).toContain('rounded-[10px]')
  })

  it('is a status when muted', () => {
    render(<AuthAlert tone="muted">Passkey sign-in was cancelled.</AuthAlert>)
    const status = screen.getByRole('status')
    expect(status).toBe(screen.getByTestId('auth-alert'))
    expect(status).toHaveTextContent('Passkey sign-in was cancelled.')
    expect(status.className).toContain('bg-muted')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('adds no reference line unless asked, and none for an empty one', () => {
    const { rerender } = render(<AuthAlert>Oops</AuthAlert>)
    expect(screen.queryByText(/Reference/)).toBeNull()
    rerender(<AuthAlert reference={null}>Oops</AuthAlert>)
    expect(screen.queryByText(/Reference/)).toBeNull()
    rerender(<AuthAlert reference="">Oops</AuthAlert>)
    expect(screen.queryByText(/Reference/)).toBeNull()
  })

  it('puts the id in a <bdi dir="ltr"> inside the sentence', () => {
    render(<AuthAlert reference="abc">SeDoc could not sign you in.</AuthAlert>)
    const id = screen.getByText('abc')
    expect(id.tagName).toBe('BDI')
    expect(id).toHaveAttribute('dir', 'ltr')
    // The sentence is the <p>'s: globals.css gives every <p> `unicode-bidi: plaintext`, which
    // ignores a dir attribute on the <p>, so the isolate has to be inside it.
    expect(id.parentElement?.tagName).toBe('P')
    expect(id.parentElement).toHaveTextContent('Reference: abc')
    expect(id.parentElement).not.toHaveAttribute('dir')
  })

  it('lets a long id wrap instead of overflowing the card', () => {
    render(<AuthAlert reference={'f'.repeat(120)}>Oops</AuthAlert>)
    expect(screen.getByText('f'.repeat(120)).parentElement).toHaveClass('break-all')
  })

  it('keeps the reference line off text-muted-foreground', () => {
    // Browser axe measured 4.45:1 for muted-foreground on the error tint (AA needs 4.5:1); jsdom
    // cannot compute contrast, so the class is pinned here.
    render(<AuthAlert reference="abc">Oops</AuthAlert>)
    expect(screen.getByText('abc').parentElement?.className).not.toContain('text-muted-foreground')
  })

  it('draws a decorative icon the reader skips', () => {
    const { container } = render(<AuthAlert>Oops</AuthAlert>)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <>
          <AuthAlert reference="abc">Error</AuthAlert>
          <AuthAlert tone="muted">Note</AuthAlert>
        </>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })

  it('has no English literal of its own under the pseudo-locale', async () => {
    await installPseudoLocale()
    const { container } = render(<AuthAlert reference="abc">Child text</AuthAlert>)
    // The child is the caller's and the id is data; the sentence around the id is the alert's own.
    expect(findLiteralText(container, ['Child text', 'abc'])).toEqual([])
    expect(container.textContent).toContain('⟦Reference: ⟧abc')
  })

  it('reads the reference in Arabic', async () => {
    const arAuth = (await import('../../../../public/locales/ar/auth.json')).default
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    render(<AuthAlert reference="abc">x</AuthAlert>)
    const id = screen.getByText('abc')
    expect(id).toHaveAttribute('dir', 'ltr')
    expect(id.parentElement).toHaveTextContent('المرجع: abc')
  })
})
