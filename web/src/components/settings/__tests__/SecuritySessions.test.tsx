// "Where you're signed in": the real section, frame and router against GET/DELETE /auth/sessions as
// the handler answers them. The current session comes as `is_current` (PF-1): the old page read
// `current`, so it never marked the user's own row and offered to sign it out.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  IPHONE_SAFARI, IPV4, IPV6, S1, S2, S3, TWO_SESSIONS, cardBody, mockSecurityCards, session,
} from './securityCardsFixtures'
import { openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const row = (id: string) => screen.findByTestId(`session-row-${id}`)
const signOutAll = () => screen.queryByRole('button', { name: 'Sign out of all other sessions' })

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('the rows', () => {
  it('marks the current session from is_current, and offers no way to sign it out', async () => {
    mockSecurityCards()
    await openSecurity()
    const current = await row(S1)
    expect(current).toHaveTextContent('macOS · Firefox')
    expect(current).toHaveTextContent('This device · Active now')
    expect(within(current).getByText('Current')).toBeInTheDocument()
    expect(within(current).queryByRole('button')).toBeNull()
  })

  it('names the other row by its device and shows where and when, the IP left to right', async () => {
    mockSecurityCards()
    await openSecurity()
    const other = await row(S2)
    expect(other).toHaveTextContent('Windows · Chrome')
    // The IP and the time of the sign-in: both exact (service/session.go:51-61).
    expect(other).toHaveTextContent(`${IPV4} · Signed in 3 days ago`)
    const ip = within(other).getByText(IPV4)
    expect(ip.tagName).toBe('BDI')
    expect(ip).toHaveAttribute('dir', 'ltr')
    expect(within(other).getByRole('button', { name: 'Sign out of \u2068Windows · Chrome\u2069' })).toHaveTextContent('Sign out')
    expect(within(other).queryByText('Current')).toBeNull()
  })

  it('draws a phone for a mobile agent and a monitor otherwise', async () => {
    mockSecurityCards({ sessions: [...TWO_SESSIONS, session(S3, { user_agent: IPHONE_SAFARI, ip_address: IPV6 })] })
    await openSecurity()
    expect((await row(S3)).querySelector('svg.lucide-smartphone')).not.toBeNull()
    expect((await row(S2)).querySelector('svg.lucide-monitor')).not.toBeNull()
    expect(within(await row(S3)).getByText(IPV6)).toHaveAttribute('dir', 'ltr')
  })

  it('says so when an agent tells nothing, and leaves out an IP the server does not have', async () => {
    mockSecurityCards({ sessions: [TWO_SESSIONS[0], session(S2, { user_agent: '', ip_address: '' })] })
    await openSecurity()
    const other = await row(S2)
    expect(other).toHaveTextContent('Unknown device')
    expect(other).toHaveTextContent(/^Unknown deviceSigned in 3 days ago/)
    expect(within(other).getByRole('button', { name: 'Sign out of \u2068Unknown device\u2069' })).toBeInTheDocument()
  })

  it('never says "Active" for another session: last_activity_at moves only on auth-service calls', async () => {
    const quiet = session(S2, {
      created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      last_activity_at: new Date(Date.now() - 6 * 3_600_000).toISOString(),
    })
    mockSecurityCards({ sessions: [TWO_SESSIONS[0], quiet] })
    await openSecurity()
    const other = await row(S2)
    expect(other).toHaveTextContent(`${IPV4} · Signed in 2 days ago`)
    expect(other).not.toHaveTextContent(/Active|6 hours/)
  })

  it('offers no sign-out at all when the server marks no session as this one', async () => {
    mockSecurityCards({ sessions: TWO_SESSIONS.map((s) => ({ ...s, is_current: false })) })
    await openSecurity()
    await row(S2)
    expect(within(screen.getByTestId('session-list')).queryByRole('button')).toBeNull()
    expect(signOutAll()).toBeNull()
    expect(screen.queryByText('Current')).toBeNull()
  })

  it('labels the list with the row and its help', async () => {
    mockSecurityCards()
    await openSecurity()
    const list = await screen.findByTestId('session-list')
    expect(list).toHaveAccessibleName("Where you're signed in")
    expect(screen.getByText("Sign out anywhere you don't recognize")).toBeInTheDocument()
  })
})

describe('signing out of one session', () => {
  it('signs out of that session alone, says so once, and takes the row away', async () => {
    const calls = mockSecurityCards()
    await openSecurity()
    const user = userEvent.setup()
    await user.click(within(await row(S2)).getByRole('button', { name: 'Sign out of \u2068Windows · Chrome\u2069' }))
    await waitFor(() => expect(screen.queryByTestId(`session-row-${S2}`)).toBeNull())
    expect(calls.revoked).toEqual([S2])
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('Signed out of \u2068Windows · Chrome\u2069.', expect.anything())
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('hands focus to the next row, and to the list when none is left', async () => {
    mockSecurityCards({ sessions: [...TWO_SESSIONS, session(S3, { user_agent: IPHONE_SAFARI })] })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(within(await row(S2)).getByRole('button', { name: /^Sign out of/ }))
    const next = within(await row(S3)).getByRole('button', { name: 'Sign out of \u2068iPhone · Safari\u2069' })
    await waitFor(() => expect(screen.queryByTestId(`session-row-${S2}`)).toBeNull())
    expect(next).toHaveFocus()
    await user.click(next)
    await waitFor(() => expect(screen.queryByTestId(`session-row-${S3}`)).toBeNull())
    expect(screen.getByTestId('session-list')).toHaveFocus()
  })

  it('reports a failure once, through its own message, and keeps the row', async () => {
    mockSecurityCards({ revoke: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    const user = userEvent.setup()
    const button = within(await row(S2)).getByRole('button', { name: /^Sign out of/ })
    await user.click(button)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith("Couldn't sign out of that session.", expect.anything())
    expect(screen.getByTestId(`session-row-${S2}`)).toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('sends one request for a double click', async () => {
    const calls = mockSecurityCards()
    await openSecurity()
    const user = userEvent.setup()
    await user.dblClick(within(await row(S2)).getByRole('button', { name: /^Sign out of/ }))
    await waitFor(() => expect(screen.queryByTestId(`session-row-${S2}`)).toBeNull())
    expect(calls.revoked).toEqual([S2])
  })
})

describe('signing out of all other sessions', () => {
  it('is not offered with one session', async () => {
    mockSecurityCards({ sessions: [TWO_SESSIONS[0]] })
    await openSecurity()
    await row(S1)
    expect(signOutAll()).toBeNull()
  })

  it('asks first, then signs out of the others and keeps this one', async () => {
    const calls = mockSecurityCards()
    await openSecurity()
    const user = userEvent.setup()
    await row(S2)
    const opener = signOutAll()!
    expect(opener).toHaveAttribute('data-testid', 'revoke-all-sessions')
    await user.click(opener)
    const dialog = await screen.findByRole('alertdialog', { name: 'Sign out of all other sessions?' })
    expect(calls.revokeAll).toBe(0)
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(screen.queryByTestId(`session-row-${S2}`)).toBeNull())
    expect(calls.revokeAll).toBe(1)
    expect(screen.getByTestId(`session-row-${S1}`)).toBeInTheDocument()
    expect(signOutAll()).toBeNull()
    expect(screen.getByTestId('session-list')).toHaveFocus()
    expect(toast.success).toHaveBeenCalledWith('Signed out of all other sessions.', expect.anything())
  })

  it('does nothing on Cancel, and gives focus back to the button', async () => {
    const calls = mockSecurityCards()
    await openSecurity()
    const user = userEvent.setup()
    await row(S2)
    await user.click(signOutAll()!)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.revokeAll).toBe(0)
    await waitFor(() => expect(signOutAll()).toHaveFocus())
  })
})

describe('reading the list', () => {
  it('shows a failed read with Retry, which reads again', async () => {
    let fail = true
    const calls = mockSecurityCards({
      sessions: () => (fail ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json({ sessions: TWO_SESSIONS })),
    })
    await openSecurity()
    const user = userEvent.setup()
    expect(await screen.findByText('Could not load active sessions.')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    fail = false
    await user.click(screen.getByTestId('sessions-retry'))
    expect(await row(S2)).toBeInTheDocument()
    expect(calls.sessionReads).toBe(2)
  })

  it('keeps the list when a later read fails, and says it may be out of date, with Retry', async () => {
    let fail = false
    mockSecurityCards({
      sessions: () => (fail ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json({ sessions: TWO_SESSIONS })),
      revoke: () => {
        fail = true
        return new HttpResponse(null, { status: 204 })
      },
    })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(within(await row(S2)).getByRole('button', { name: /^Sign out of/ }))
    expect(await screen.findByText("Couldn't refresh this list, so it may be out of date.")).toBeInTheDocument()
    expect(screen.getByTestId('session-list')).toBeInTheDocument()
    expect(screen.getByTestId(`session-row-${S1}`)).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText("Couldn't refresh this list, so it may be out of date.")).toBeNull())
  })

  it('reads the nil list the server sends for none as empty', async () => {
    mockSecurityCards({ sessions: () => HttpResponse.json({ sessions: null }) })
    await openSecurity()
    expect(await screen.findByText('No active sessions found.')).toBeInTheDocument()
  })
})
