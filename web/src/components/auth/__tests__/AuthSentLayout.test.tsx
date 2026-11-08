import { useRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import { AuthSentLayout } from '../AuthSentLayout'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

const sample = (
  <AuthSentLayout title="Check your email" actions={<button type="button">Resend link</button>}>
    <p>Whatever the caller says.</p>
  </AuthSentLayout>
)

describe('<AuthSentLayout>', () => {
  it('has one h1 with the title, the body and the actions', () => {
    render(sample)
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Check your email' })).toBeInTheDocument()
    expect(screen.getByText('Whatever the caller says.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resend link' })).toBeInTheDocument()
  })

  it('has an h1 that can take focus from code but is not a tab stop', () => {
    render(sample)
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1).toHaveAttribute('tabindex', '-1')
    h1.focus()
    expect(h1).toHaveFocus()
  })

  it('draws the 48px Mail tile above the title, hidden from readers', () => {
    const { container } = render(sample)
    const tile = container.querySelector('[data-testid="auth-sent-icon"]')
    expect(tile).not.toBeNull()
    expect(tile).toHaveAttribute('aria-hidden', 'true')
    expect(tile?.className).toContain('h-12')
    expect(tile?.className).toContain('w-12')
    expect(tile?.className).toContain('rounded-xl')
    expect(tile?.className).toContain('bg-muted')
    expect(tile?.compareDocumentPosition(screen.getByRole('heading'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('lets the caller name the heading for its form and focus it', () => {
    function Host() {
      const ref = useRef<HTMLHeadingElement>(null)
      return (
        <>
          <button type="button" onClick={() => ref.current?.focus()}>
            go
          </button>
          <AuthSentLayout title="Check your email" headingId="sent-h1" headingRef={ref}>
            <p>Body</p>
          </AuthSentLayout>
        </>
      )
    }
    render(<Host />)
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1).toHaveAttribute('id', 'sent-h1')
    screen.getByRole('button', { name: 'go' }).click()
    expect(h1).toHaveFocus()
  })

  it('works without actions', () => {
    render(<AuthSentLayout title="Done">Text</AuthSentLayout>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Text')).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(sample, mode))
    await expectNoAxeViolations(container)
  })

  it('carries no text of its own', async () => {
    await installPseudoLocale()
    const { container } = render(sample)
    expect(findLiteralText(container, ['Check your email', 'Whatever the caller says.', 'Resend link'])).toEqual([])
  })
})
