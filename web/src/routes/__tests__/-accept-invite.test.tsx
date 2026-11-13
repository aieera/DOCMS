// /accept-invite. Every failure body is the server's own (src/test/authFixtures.ts, read from
// services/auth), and what happens next is PF-4: a dead link is the invalid-link state, a refused
// password is the rules, anything else an alert on the form (-accept-invite.failures.test.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: p, ...opts } as never),
  }
})
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  acceptInvite: vi.fn(),
}))

import { acceptInvite } from '@/api/auth'
import { authBody, axiosFailure } from '@/test/authFixtures'
import { server } from '@/test/mocks/server'
import { AXE_MODES, expectNoAxeViolations } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import {
  confirmPassword, flush, GOOD_PASSWORD, heading, markedOnFocus, newPassword, typePasswords, WRONG_SPECIAL,
} from './-authRoute'
import { ACTIVATED, activate, LINK, open } from './-acceptInvitePage'

beforeEach(() => {
  vi.mocked(acceptInvite).mockReset().mockResolvedValue(ACTIVATED)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/accept-invite — the form', () => {
  it('locks the tenant named by the link and offers no way to change it', async () => {
    await open()
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('acme')
    expect(screen.queryByTestId('tenant-change')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /change/i })).not.toBeInTheDocument()
  })

  it('opens with the focus in the new password', async () => {
    await open()
    expect(newPassword()).toHaveFocus()
  })

  it('both fields are new-password fields described by the rules, and warn about Caps Lock', async () => {
    await open()
    const rules = within(newPassword().closest('form') as HTMLElement).getByRole('list')
    for (const field of [newPassword(), confirmPassword()]) {
      expect(field).toHaveAttribute('autocomplete', 'new-password')
      expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(rules.id)
      fireEvent.keyDown(field, { key: 'A', modifierCapsLock: true })
      expect(screen.getByText('Caps Lock is on')).toBeInTheDocument()
      fireEvent.blur(field)
    }
  })

  it('keeps a numeric slug: the router hands ?tenant=2024 over as a number', async () => {
    await open('/accept-invite?tenant=2024&token=inv-token')
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('2024')
    typePasswords(GOOD_PASSWORD)
    activate()
    await waitFor(() => expect(acceptInvite).toHaveBeenCalledWith('2024', 'inv-token', GOOD_PASSWORD))
  })

  it('reads ?tenant= as sign-in does (tenantFromSearch): a fraction is no slug, so the link is invalid', async () => {
    await open('/accept-invite?tenant=1.5&token=inv-token')
    expect(heading()).toHaveTextContent('This activation link is invalid')
  })

  it('refuses a password the server would refuse out loud: the rules alert, the field marked before it takes focus', async () => {
    await open()
    typePasswords(WRONG_SPECIAL)
    confirmPassword().focus()
    const marked = markedOnFocus(newPassword())
    activate()
    await flush()
    expect(acceptInvite).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(newPassword()).toHaveFocus()
    expect(marked()).toBe('true')
    expect(confirmPassword()).not.toHaveAttribute('aria-invalid')
    // An edit takes the alert and the mark away: the list says what is still unmet.
    fireEvent.change(newPassword(), { target: { value: GOOD_PASSWORD } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(newPassword()).not.toHaveAttribute('aria-invalid')
  })

  it('sends nothing while the two fields differ, and sends the reader to Confirm', async () => {
    await open()
    typePasswords(GOOD_PASSWORD, `${GOOD_PASSWORD}x`)
    const marked = markedOnFocus(confirmPassword())
    activate()
    await flush()
    expect(acceptInvite).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(confirmPassword()).toHaveFocus()
    expect(marked()).toBe('true')
    expect(newPassword()).not.toHaveAttribute('aria-invalid')
  })

  it('sends one request however often it is submitted', async () => {
    vi.mocked(acceptInvite).mockReturnValue(new Promise(() => {}))
    await open()
    typePasswords(GOOD_PASSWORD)
    const form = newPassword().closest('form') as HTMLFormElement
    fireEvent.submit(form)
    fireEvent.submit(form)
    await flush()
    expect(acceptInvite).toHaveBeenCalledTimes(1)
  })
})

describe('/accept-invite — the tenant policy', () => {
  const RELAXED = { min_length: 8, require_upper: true, require_lower: true, require_digit: true, require_special: false }
  const policyAsked: (string | null)[] = []
  const servePolicy = (respond: () => Response) => {
    policyAsked.length = 0
    server.use(
      http.get('*/api/v1/auth/password-policy', ({ request }) => {
        policyAsked.push(new URL(request.url).searchParams.get('tenant'))
        return respond()
      }),
    )
  }

  it('asks for the policy of the tenant slug in the link, and shows only its rules', async () => {
    servePolicy(() => HttpResponse.json(RELAXED))
    await open()
    expect(await screen.findByText('8 to 72 characters')).toBeInTheDocument()
    expect(policyAsked).toEqual(['acme'])
    expect(screen.queryByText(/^One of/)).not.toBeInTheDocument()
    expect(within(newPassword().closest('form') as HTMLElement).getAllByRole('listitem')).toHaveLength(5)
  })

  it('never puts the invitation token in the request', async () => {
    servePolicy(() => HttpResponse.json(RELAXED))
    await open()
    await screen.findByText('8 to 72 characters')
    expect(JSON.stringify(policyAsked)).not.toContain('inv-token')
  })

  it('sends a password that meets the tenant policy and not the default one', async () => {
    servePolicy(() => HttpResponse.json(RELAXED))
    await open()
    await screen.findByText('8 to 72 characters')
    typePasswords('Abcdefg1')
    activate()
    await flush()
    expect(acceptInvite).toHaveBeenCalledWith('acme', 'inv-token', 'Abcdefg1')
  })

  it('holds a password to a stricter minimum than the default', async () => {
    servePolicy(() => HttpResponse.json({ ...RELAXED, min_length: 20, require_special: true }))
    await open()
    await screen.findByText('20 to 72 characters')
    typePasswords('Abcdefghij1!') // 12 bytes: enough for the default, short for this tenant
    activate()
    await flush()
    expect(acceptInvite).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(newPassword()).toHaveFocus()
  })

  it('keeps the default rules when the policy cannot be read, and the server decides', async () => {
    servePolicy(() => HttpResponse.json({ type: 'INTERNAL', message: 'internal error' }, { status: 500 }))
    await open()
    await waitFor(() => expect(policyAsked).toHaveLength(1))
    await flush()
    expect(screen.getByText('12 to 72 characters')).toBeInTheDocument()
    expect(screen.getByText(/^One of/)).toBeInTheDocument()
  })
})

describe('/accept-invite — activated', () => {
  it('shows the activated state, then hands over to sign-in after 1500 ms with the tenant', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const router = await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await flush()
    expect(acceptInvite).toHaveBeenCalledWith('acme', 'inv-token', GOOD_PASSWORD)
    expect(heading()).toHaveTextContent('Account activated')

    await act(async () => { vi.advanceTimersByTime(1499) })
    expect(router.state.location.pathname).toBe('/accept-invite')
    await act(async () => { vi.advanceTimersByTime(1) })
    vi.useRealTimers()
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.search).toEqual({ tenant: 'acme' })
    expect(router.history.length).toBe(1) // in place of the form: Back skips a used-up link
  })

  it('moves the focus to the heading, since the step it left is gone', async () => {
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await screen.findByRole('heading', { name: 'Account activated' })
    await waitFor(() => expect(heading()).toHaveFocus())
  })

  it('does not hand over after the page has gone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const router = await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await flush()
    expect(heading()).toHaveTextContent('Account activated') // the timer is running
    const navigate = vi.spyOn(router, 'navigate')
    router.unmountTree()
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('/accept-invite — a dead link', () => {
  it.each([
    ['no token', '/accept-invite?tenant=acme'],
    ['an empty token', '/accept-invite?tenant=acme&token=%20'],
    ['no tenant', '/accept-invite?token=inv-token'],
    ['a tenant the slug rule refuses', '/accept-invite?tenant=acme%20corp&token=inv-token'],
    ['a bidi control in the tenant', '/accept-invite?tenant=acme%E2%80%AE&token=inv-token'],
  ])('shows the invalid-link state for %s, with no form', async (_name, path) => {
    await open(path)
    expect(heading()).toHaveTextContent('This activation link is invalid')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
    expect(heading()).not.toHaveFocus() // arriving here, nothing to move the focus away from
  })

  it.each([
    ['a used or expired token', authBody.inviteTokenFailed],
    ['a missing token', authBody.inviteTokenRequired],
    ['an unknown tenant', authBody.inviteTenantUnknown],
  ])('turns the 400 for %s into the same state, with the focus on its heading', async (_name, body) => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(400, body))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await screen.findByRole('heading', { name: 'This activation link is invalid' })
    await waitFor(() => expect(heading()).toHaveFocus())
    expect(screen.queryByText(body.message)).not.toBeInTheDocument()
  })

  it('states what the server does: 3 days, and promises no resend', async () => {
    await open('/accept-invite?tenant=acme')
    const card = screen.getByTestId('auth-card')
    expect(within(card).getByText('Activation links expire after 3 days.')).toBeInTheDocument()
    expect(card.textContent).not.toMatch(/7 days|resend|new one/i)
  })
})

describe('/accept-invite — every state', () => {
  it.each(AXE_MODES)('the form has no axe violations in %s', async (mode) => {
    await open(LINK, mode)
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the invalid-link state has no axe violations in %s', async (mode) => {
    await open('/accept-invite', mode)
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the activated state has no axe violations in %s', async (mode) => {
    await open(LINK, mode)
    typePasswords(GOOD_PASSWORD)
    activate()
    await screen.findByRole('heading', { name: 'Account activated' })
    await expectNoAxeViolations(document.body)
  })

  it('has no literal text in the form or the invalid-link state', async () => {
    await installPseudoLocale()
    const router = await open()
    expect(findLiteralText(document.body, ['acme', 'A'])).toEqual([])
    router.unmountTree()
    await open('/accept-invite')
    expect(findLiteralText(document.body)).toEqual([])
  })

  it('has no literal text once activated', async () => {
    await installPseudoLocale()
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Activate/ })).not.toBeInTheDocument())
    expect(findLiteralText(document.body)).toEqual([])
  })
})
