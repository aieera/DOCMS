// The sign-in steps under axe (light, dark, RTL) and the pseudo-locale, the order of an invalid
// field's error and its focus, and the hidden "Check your email" step, which only `auth.magicLink`
// reaches.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: '/login', ...opts } as never),
  }
})
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  login: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => true), loginWithPasskey: vi.fn() }))

import { isWebAuthnSupported } from '@/api/webauthn'
import { SentStep } from '@/components/auth/steps/SentStep'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import {
  card, emailField, passkeyButton, passwordField, renderLogin, signInButton, tenantField, withPassword,
} from './-loginPage'

const ALLOW = ['globex', 'G', 'alice@example.com']

beforeEach(() => {
  localStorage.clear()
  vi.mocked(isWebAuthnSupported).mockReturnValue(true)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await act(async () => { await i18n.changeLanguage('en') })
})

const startStep = async () => undefined
const passwordStep = async () => {
  fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
  fireEvent.click(withPassword())
}
const ssoStep = async () => {
  fireEvent.click(screen.getByTestId('login-sso'))
}

describe.each([
  ['start', startStep],
  ['password', passwordStep],
  ['sso', ssoStep],
] as const)('sign-in, %s step', (step, enter) => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    await renderLogin('/login?tenant=globex&sso=oidc', (ui) => inMode(ui, mode))
    await enter()
    expect(card()).toHaveAttribute('data-step', step)
    await expectNoAxeViolations(document.body)
  })

  it('renders no literal text', async () => {
    await installPseudoLocale()
    await renderLogin('/login?tenant=globex&sso=oidc')
    await act(async () => {
      fireEvent.change(document.querySelector('input[type=email]') as HTMLInputElement, { target: { value: 'alice@example.com' } })
    })
    if (step === 'password') fireEvent.click(screen.getByTestId('login-with-password'))
    if (step === 'sso') fireEvent.click(screen.getByTestId('login-sso'))
    expect(card()).toHaveAttribute('data-step', step)
    expect(findLiteralText(card(), ALLOW)).toEqual([])
  })
})

describe('sign-in: an invalid field and its focus', () => {
  it('draws the error before it moves focus, so the field is announced with it', async () => {
    await renderLogin()
    const seen: string[] = []
    const record = (e: FocusEvent) => {
      const input = e.target as HTMLInputElement
      const described = (input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
      const error = described.map((id) => document.getElementById(id)?.textContent ?? '').join(' | ')
      seen.push(`${input.name}:${input.getAttribute('aria-invalid')}:${error}`)
    }
    tenantField().addEventListener('focus', record)
    // A pointer press moves focus to the button first (the tenant input has it from the entry focus).
    act(() => passkeyButton().focus())
    fireEvent.click(passkeyButton())
    expect(seen[0]).toMatch(/^tenantSlug:true:Enter a valid tenant ID\./)

    fireEvent.change(tenantField(), { target: { value: 'globex' } })
    emailField().addEventListener('focus', record)
    act(() => passkeyButton().focus())
    fireEvent.click(passkeyButton())
    expect(seen[1]).toBe('login-email:true:Enter a full email address, like name@company.com.')
  })

  it('does the same for an empty password (CredentialSteps PasswordStep, flushSync before focus)', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    fireEvent.click(withPassword())
    const password = passwordField()
    const seen: string[] = []
    password.addEventListener('focus', () => {
      const described = (password.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
      const error = described.map((id) => document.getElementById(id)?.textContent ?? '').join(' | ')
      seen.push(`${password.getAttribute('aria-invalid')}:${error}`)
    })
    const signIn = signInButton()
    act(() => signIn.focus())
    fireEvent.click(signIn)
    expect(seen[0]).toMatch(/^true:.*Enter your password\./)
    expect(password).toHaveFocus()
  })
})

describe('sign-in: the password step in Tab order', () => {
  // The link sits in the label row on screen, but after the input in the DOM: a keyboard user who
  // types the email, Tab, the password, Enter signs in, and never lands on /forgot-password.
  it('reaches the password straight from the email, and "Forgot password?" only after it', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(false)
    const user = userEvent.setup()
    await renderLogin('/login?tenant=globex')
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(emailField()).toHaveFocus()
    await user.tab()
    expect(passwordField()).toHaveFocus()
    const order: string[] = []
    for (let i = 0; i < 4; i++) {
      await user.tab()
      order.push(document.activeElement?.textContent || document.activeElement?.getAttribute('aria-label') || '')
    }
    expect(order.indexOf('Forgot password?')).toBeGreaterThan(-1)
    expect(order.indexOf('Forgot password?')).toBeLessThan(order.indexOf('Sign in'))
  })
})

describe('<SentStep>', () => {
  const props = {
    email: 'alice@example.com',
    tenant: 'globex',
    resent: false,
    onResend: vi.fn(),
    onDifferentEmail: vi.fn(),
    onPassword: vi.fn(),
  }

  it('says where the link went, with the email and tenant left to right', () => {
    const { container } = render(<SentStep {...props} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Check your email' })).toBeInTheDocument()
    expect(container).toHaveTextContent(
      'We sent a sign-in link to alice@example.com for globex. Open it on this device to finish signing in.',
    )
    const ltr = [...container.querySelectorAll('bdi[dir="ltr"]')].map((b) => b.textContent)
    expect(ltr).toEqual(['alice@example.com', 'globex'])
  })

  it('takes focus on its heading', () => {
    render(<SentStep {...props} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('notes a resend only after one', () => {
    const { rerender } = render(<SentStep {...props} />)
    expect(screen.queryByText('We sent another link. Check your spam folder too.')).not.toBeInTheDocument()
    rerender(<SentStep {...props} resent />)
    expect(screen.getByText('We sent another link. Check your spam folder too.')).toBeInTheDocument()
  })

  it('wires its three ways out', () => {
    render(<SentStep {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Resend link' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    expect(props.onResend).toHaveBeenCalledTimes(1)
    expect(props.onDifferentEmail).toHaveBeenCalledTimes(1)
    expect(props.onPassword).toHaveBeenCalledTimes(1)
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<SentStep {...props} resent />, mode))
    await expectNoAxeViolations(container)
  })

  it('renders no literal text', async () => {
    await installPseudoLocale()
    const { container } = render(<SentStep {...props} resent />)
    expect(findLiteralText(container, ALLOW)).toEqual([])
  })
})
