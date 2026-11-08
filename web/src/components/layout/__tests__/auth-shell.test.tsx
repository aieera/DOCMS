// The two-pane sign-in shell (SP6 4.1): the form column first in the DOM, the product panel
// after it and drawn at the inline start from 961px, a top bar with the language and theme
// controls, the step card keyed by the step, and a footer. These pin the structure the four
// unauthenticated routes and the e2e specs rely on. Classes are asserted where jsdom has no
// layout to measure; the widths are looked at in the browser (preflight 8.4).
import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import type { ReactElement } from 'react'

import { AuthShell } from '../auth-shell'
import { ThemeProvider } from '../theme-provider'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

afterEach(async () => {
  vi.unstubAllEnvs()
  localStorage.clear()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

const shell = (stepKey = 'start', body: ReactElement = <button type="button">Continue</button>) => (
  <ThemeProvider>
    <AuthShell stepKey={stepKey}>{body}</AuthShell>
  </ThemeProvider>
)

const card = () => screen.getByTestId('auth-card')
const main = () => screen.getByRole('main')
const aside = () => screen.getByRole('complementary', { name: 'About SeDoc' })

describe('AuthShell', () => {
  it('is a full-height page that becomes two equal columns from 961px', () => {
    const { container } = render(shell())
    expect(container.firstElementChild).toHaveClass(
      'min-h-dvh', 'bg-background', 'text-foreground', 'min-[961px]:grid', 'min-[961px]:grid-cols-2',
    )
  })

  it('puts the form first in the DOM and the panel after it, drawn first from 961px', () => {
    render(shell())
    // Tab and screen readers reach the form before the panel...
    expect(main().compareDocumentPosition(aside()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // ...and the panel is the inline-start column on a wide screen, hidden on a narrow one.
    expect(aside()).toHaveClass('dark', 'hidden', 'min-[961px]:flex', 'min-[961px]:order-first')
  })

  it('holds the step content in a card keyed by the step, inside the main landmark', () => {
    render(shell('password', <p>fields</p>))
    expect(main()).toContainElement(card())
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(card()).toHaveClass('flex', 'flex-col', 'gap-6')
    expect(within(card()).getByText('fields')).toBeInTheDocument()
    expect(card()).not.toHaveAttribute('aria-busy')
  })

  it('re-mounts the card when the step changes, so each step starts fresh', () => {
    const { rerender } = render(shell('start'))
    const first = card()
    expect(first).toHaveAttribute('data-step', 'start')
    rerender(shell('mfa-verify'))
    expect(card()).toHaveAttribute('data-step', 'mfa-verify')
    expect(card()).not.toBe(first)
    expect(first).not.toBeInTheDocument()
  })

  it('keeps the form column 380px wide at most, centred, with 24px of padding (16px on a phone)', () => {
    render(shell())
    const column = card().parentElement as HTMLElement
    expect(column).toHaveClass('w-full', 'max-w-[380px]')
    expect(column.parentElement).toHaveClass('p-6', 'max-[960px]:p-4')
  })

  it('has the language and theme controls at the inline end of the top bar', () => {
    render(shell())
    const bar = screen.getByTestId('auth-topbar')
    expect(bar).toHaveClass('flex', 'items-center', 'gap-4', 'px-5', 'py-4')
    expect(main()).toContainElement(bar)
    const controls = bar.lastElementChild as HTMLElement
    expect(controls).toHaveClass('ms-auto')
    expect(within(controls).getByRole('combobox', { name: 'Language' })).toBeInTheDocument()
    expect(within(controls).getByRole('button', { name: /^Theme: / })).toBeInTheDocument()
  })

  it('shows the brand in the top bar only where the panel is hidden', () => {
    render(shell())
    const brand = within(screen.getByTestId('auth-topbar')).getByText('SeDoc')
    expect(brand.parentElement).toHaveClass('min-[961px]:hidden')
    expect(brand.parentElement?.querySelector('.h-8.w-8.bg-primary')).not.toBeNull()
    // Not a link: the brand link back to sign-in went with the single-column shell.
    expect(screen.queryByRole('link', { name: 'SeDoc' })).toBeNull()
  })

  it('has one h1 at most: the panel headline is an h2', () => {
    render(shell('start', <h1>Sign in to SeDoc</h1>))
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(within(aside()).getByRole('heading', { level: 2 })).toBeInTheDocument()
  })

  it('says how to get access under the form, and offers no way to sign up (DEF-09)', () => {
    render(shell())
    const need = screen.getByText('Need access? Ask your SeDoc administrator to invite you.')
    expect(main()).toContainElement(need)
    expect(card()).not.toContainElement(need)
    expect(need.parentElement).toHaveClass('border-t', 'pt-5', 'flex', 'flex-col', 'gap-2.5')
    expect(screen.queryByRole('link', { name: /create an account/i })).toBeNull()
    expect(screen.queryByText(/new to sedoc/i)).toBeNull()
  })

  describe('the terms line', () => {
    const TERMS = 'https://example.com/terms'
    const PRIVACY = 'https://example.com/privacy'
    const line = () => screen.queryByText(/By signing in you agree to the/)

    it('is absent when no URL is configured', () => {
      render(shell())
      expect(line()).toBeNull()
      expect(screen.queryByRole('link', { name: 'Terms of Service' })).toBeNull()
    })

    it('is present with both URLs, as two links that open apart and send no referrer', () => {
      vi.stubEnv('VITE_TERMS_URL', TERMS)
      vi.stubEnv('VITE_PRIVACY_URL', PRIVACY)
      render(shell())
      expect(line()).toHaveClass('text-xs', 'leading-[18px]', 'text-muted-foreground')
      expect(main()).toContainElement(line())
      const terms = screen.getByRole('link', { name: 'Terms of Service' })
      const privacy = screen.getByRole('link', { name: 'Privacy Policy' })
      expect(terms).toHaveAttribute('href', TERMS)
      expect(privacy).toHaveAttribute('href', PRIVACY)
      for (const link of [terms, privacy]) {
        expect(link).toHaveAttribute('target', '_blank')
        expect(link.getAttribute('rel')?.split(' ').sort()).toEqual(['noopener', 'noreferrer'])
      }
    })

    it.each([
      ['only the terms URL', { VITE_TERMS_URL: TERMS }],
      ['only the privacy URL', { VITE_PRIVACY_URL: PRIVACY }],
      ['blank URLs', { VITE_TERMS_URL: '  ', VITE_PRIVACY_URL: '' }],
    ])('is absent with %s', (_name, env) => {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
      render(shell())
      expect(line()).toBeNull()
      expect(screen.queryByRole('link', { name: 'Terms of Service' })).toBeNull()
    })
  })

  it('has no English literal under the pseudo-locale', async () => {
    await installPseudoLocale()
    vi.stubEnv('VITE_TERMS_URL', 'https://example.com/terms')
    vi.stubEnv('VITE_PRIVACY_URL', 'https://example.com/privacy')
    const { container } = render(
      <ThemeProvider>
        <AuthShell stepKey="start">
          <span>⟦step content⟧</span>
        </AuthShell>
      </ThemeProvider>,
    )
    expect(findLiteralText(container)).toEqual([])
    // Accessible names the walker cannot see: the panel and the controls.
    expect(screen.getByRole('complementary').getAttribute('aria-label')).toContain('⟦')
    expect(screen.getByRole('combobox').getAttribute('aria-label')).toContain('⟦')
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    vi.stubEnv('VITE_TERMS_URL', 'https://example.com/terms')
    vi.stubEnv('VITE_PRIVACY_URL', 'https://example.com/privacy')
    const { container } = render(inMode(
      shell('start', <h1 className="auth-title">Sign in to SeDoc</h1>),
      mode,
    ))
    await expectNoAxeViolations(container)
  })
})
