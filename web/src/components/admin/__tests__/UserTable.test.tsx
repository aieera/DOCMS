// QA 2026-11-04 #15 -- the identity table says "sign-in", never "login".
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { act } from '@testing-library/react'
import { http, HttpResponse } from 'msw'

// The two real failure paths, the client's own toast and the mutation's, both end in sonner's
// `toast.error`: the reset-password cases count its calls.
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { renderWithProviders } from '@/test/renderWithProviders'
import { server } from '@/test/mocks/server'
import { useAuthStore } from '@/store/authStore'
import arCommon from '../../../../public/locales/ar/common.json'
import { UserTable } from '../UserTable'
import type { User } from '@/types/api'

const user = (over: Partial<User>): User => ({
  id: 'u1',
  email: 'new@acme.test',
  display_name: 'New Person',
  role: 'member',
  status: 'active',
  mfa_enabled: false,
  last_login_at: null,
  ...over,
})

describe('UserTable sign-in wording', () => {
  it('heads the column "Last sign-in"', () => {
    renderWithProviders(<UserTable users={[user({})]} />)
    expect(screen.getByRole('columnheader', { name: 'Last sign-in' })).toBeInTheDocument()
    expect(screen.queryByText(/last login/i)).not.toBeInTheDocument()
  })

  it('labels an account that never signed in "Never signed in"', () => {
    renderWithProviders(<UserTable users={[user({})]} />)
    expect(screen.getByText('Never signed in')).toBeInTheDocument()
    expect(screen.queryByText(/logged in/i)).not.toBeInTheDocument()
  })

  it('heads the column «آخر تسجيل دخول» in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      renderWithProviders(<UserTable users={[user({})]} />)
      expect(screen.getByRole('columnheader', { name: 'آخر تسجيل دخول' })).toBeInTheDocument()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})

// QA review X Minor 6: the status pill and the Last sign-in cell were English literals ("Never signed
// in", "active", "Never") in the Arabic table.
describe('UserTable status words', () => {
  it('names each status in a word, and an account that never signed in "Never" in its column', () => {
    renderWithProviders(
      <UserTable
        users={[
          user({}),
          user({ id: 'u2', email: 'b@acme.test', status: 'active', last_login_at: '2026-11-01T09:00:00Z' }),
          user({ id: 'u3', email: 'c@acme.test', status: 'suspended', last_login_at: '2026-10-01T09:00:00Z' }),
          user({ id: 'u4', email: 'd@acme.test', status: 'deactivated', last_login_at: '2026-09-01T09:00:00Z' }),
        ]}
      />,
    )
    // Sentence case as written: CSS `capitalize` drew "Never Signed In".
    expect(screen.getByText('Never signed in')).not.toHaveClass('capitalize')
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Suspended')).toBeInTheDocument()
    expect(screen.getByText('Deactivated')).toBeInTheDocument()
    expect(screen.getByText('Never')).toBeInTheDocument()
  })

  it('names them in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      renderWithProviders(
        <UserTable users={[user({}), user({ id: 'u3', email: 'c@acme.test', status: 'suspended', last_login_at: '2026-10-01T09:00:00Z' })]} />,
      )
      const words = arCommon.identity.users
      expect(screen.getByText(words.status_never_signed_in)).toBeInTheDocument()
      expect(screen.getByText(words.status_suspended)).toBeInTheDocument()
      expect(screen.getByText(words.never)).toBeInTheDocument()
      expect(screen.queryByText(/^(Never signed in|Never|suspended|active)$/i)).not.toBeInTheDocument()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })
})

// Task 17: an administrator issues a reset link from the row menu. The request goes through the real
// client (msw answers it); the caller is the signed-in user of the auth store.
describe('UserTable reset password', () => {
  const TOKEN_1 = `019a5c1e-0000-7000-8000-000000000002.${'c3'.repeat(32)}`
  const TOKEN_2 = `019a5c1e-0000-7000-8000-000000000002.${'d4'.repeat(32)}`
  const EXPIRES = '2026-11-12T10:30:00Z'
  const linkOf = (token: string) => `${window.location.origin}/reset-password?token=${encodeURIComponent(token)}`

  const signedInAs = (role: User['role'], id = 'me') =>
    useAuthStore.setState({
      user: user({ id, email: 'me@acme.test', display_name: 'Me', role }),
      isAuthenticated: true,
    })

  const asked: string[] = []
  const serveLink = (tokens: string[] = [TOKEN_1]) => {
    let n = 0
    server.use(
      http.post('*/api/v1/admin/users/:id/reset-link', ({ params }) => {
        asked.push(String(params.id))
        return HttpResponse.json(
          { reset_token: tokens[Math.min(n++, tokens.length - 1)], expires_at: EXPIRES },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      }),
    )
  }
  const refuse = (status: number, message: string) =>
    server.use(http.post('*/api/v1/admin/users/:id/reset-link', () => HttpResponse.json({ type: 'REFUSED', message }, { status })))

  const openMenu = async (u: ReturnType<typeof userEvent.setup>, id: string) => {
    await u.click(screen.getByTestId(`user-actions-${id}`))
    await screen.findByRole('menu')
  }
  const resetItem = (id: string) => screen.queryByTestId(`reset-password-${id}`)

  beforeEach(() => {
    asked.length = 0
    for (const fn of Object.values(toast)) fn.mockReset()
    signedInAs('owner')
  })
  afterEach(() => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
  })

  it('asks for the link of that row and shows it with the exact token and when it stops working', async () => {
    serveLink()
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'u7', email: 'seven@acme.test' })]} />)
    await openMenu(u, 'u7')
    await u.click(screen.getByRole('menuitem', { name: 'Reset password' }))

    const dialog = await screen.findByRole('dialog', { name: 'Password reset link' })
    expect(asked).toEqual(['u7'])
    expect(within(dialog).getByLabelText('Reset link')).toHaveValue(linkOf(TOKEN_1))
    expect(within(dialog).getByText('seven@acme.test')).toBeInTheDocument()
    expect(within(dialog).getByText('Using it signs the user out everywhere.')).toBeInTheDocument()
    expect(dialog.textContent).not.toContain(EXPIRES)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('asks nothing before the item is chosen, and nothing twice for one choice', async () => {
    serveLink()
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({})]} />)
    await openMenu(u, 'u1')
    expect(asked).toEqual([])
    await u.click(screen.getByTestId('reset-password-u1'))
    await screen.findByRole('dialog')
    expect(asked).toEqual(['u1'])
  })

  it('drops the token when the dialog closes: nothing in the page, nothing held by the client, and a new issue shows only the new one', async () => {
    serveLink([TOKEN_1, TOKEN_2])
    const u = userEvent.setup()
    const { client } = renderWithProviders(<UserTable users={[user({})]} />)
    await openMenu(u, 'u1')
    await u.click(screen.getByTestId('reset-password-u1'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Reset link')).toHaveValue(linkOf(TOKEN_1))

    await u.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(document.body.innerHTML).not.toContain(TOKEN_1)
    // The mutation's result is state too: the cache must not keep the token once the dialog is gone.
    await waitFor(() => expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state))).not.toContain(TOKEN_1))

    await openMenu(u, 'u1')
    await u.click(screen.getByTestId('reset-password-u1'))
    const again = await screen.findByRole('dialog')
    expect(within(again).getByLabelText('Reset link')).toHaveValue(linkOf(TOKEN_2))
    expect(document.body.innerHTML).not.toContain(TOKEN_1)
    expect(asked).toEqual(['u1', 'u1'])
  })

  it('is absent from the caller\'s own row, whatever the role', async () => {
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'me', role: 'owner' }), user({ id: 'u2', email: 'two@acme.test' })]} />)
    await openMenu(u, 'me')
    expect(screen.getByTestId('edit-role-me')).toBeInTheDocument()
    expect(resetItem('me')).not.toBeInTheDocument()
    await u.keyboard('{Escape}')
    await openMenu(u, 'u2')
    expect(resetItem('u2')).toBeInTheDocument()
  })

  it.each(['owner', 'admin'] as const)('is absent from a %s row when an admin is signed in', async (role) => {
    signedInAs('admin')
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'u3', role })]} />)
    await openMenu(u, 'u3')
    expect(screen.getByTestId('reset-mfa-u3')).toBeInTheDocument()
    expect(resetItem('u3')).not.toBeInTheDocument()
  })

  it.each(['member', 'viewer', 'guest', 'compliance_officer'] as const)('is there on a %s row when an admin is signed in', async (role) => {
    signedInAs('admin')
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'u4', role })]} />)
    await openMenu(u, 'u4')
    expect(resetItem('u4')).toBeInTheDocument()
  })

  it.each(['admin', 'owner', 'member'] as const)('is there on another user\'s %s row when an owner is signed in', async (role) => {
    signedInAs('owner')
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'u5', role })]} />)
    await openMenu(u, 'u5')
    expect(resetItem('u5')).toBeInTheDocument()
  })

  it('is not offered while nobody is signed in: the server would refuse', async () => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'u6' })]} />)
    await openMenu(u, 'u6')
    expect(screen.getByTestId('edit-role-u6')).toBeInTheDocument()
    expect(resetItem('u6')).not.toBeInTheDocument()
  })

  // One failure, one message. The request is silent, so the client toasts nothing of its own and the
  // table says the server's words once ("user is not active", ...), whatever the status.
  describe('a refusal', () => {
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)) })

    it.each([
      [403, 'only an owner can reset an owner or admin password'],
      [404, 'user not found'],
      [409, 'cannot reset your own password this way'],
      [409, 'user is not active'],
      [409, 'user has no local password (a pending invitation, or an SSO or LDAP account)'],
      [429, 'too many reset links requested; try again later'],
      [500, 'database is down'],
    ])('a %i says one thing, and opens no dialog', async (status, message) => {
      refuse(status, message)
      const u = userEvent.setup()
      renderWithProviders(<UserTable users={[user({})]} />)
      await openMenu(u, 'u1')
      await u.click(screen.getByTestId('reset-password-u1'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      await settle()
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(String(toast.error.mock.calls[0][0]).toLowerCase()).toContain(message.toLowerCase())
    })

    it('a failure with no reason says the fallback once', async () => {
      server.use(http.post('*/api/v1/admin/users/:id/reset-link', () => HttpResponse.json({}, { status: 502 })))
      const u = userEvent.setup()
      renderWithProviders(<UserTable users={[user({})]} />)
      await openMenu(u, 'u1')
      await u.click(screen.getByTestId('reset-password-u1'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      await settle()
      expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not create a reset link'])
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('a request that never got an answer says so once', async () => {
      server.use(http.post('*/api/v1/admin/users/:id/reset-link', () => HttpResponse.error()))
      const u = userEvent.setup()
      renderWithProviders(<UserTable users={[user({})]} />)
      await openMenu(u, 'u1')
      await u.click(screen.getByTestId('reset-password-u1'))
      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      await settle()
      expect(toast.error).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})

// Final review, item 1: an admin could demote another admin to member, reset the "member", and promote
// the account back. The server now lets only an owner change an admin's role; the table mirrors it, as
// it does for "Reset password", so the refusal is not a click away. The server stays the authority.
describe('UserTable edit role', () => {
  const signedInAs = (role: User['role']) =>
    useAuthStore.setState({
      user: user({ id: 'me', email: 'me@acme.test', display_name: 'Me', role }),
      isAuthenticated: true,
    })
  const openMenu = async (u: ReturnType<typeof userEvent.setup>, id: string) => {
    await u.click(screen.getByTestId(`user-actions-${id}`))
    await screen.findByRole('menu')
  }
  const editItem = (id: string) => screen.queryByTestId(`edit-role-${id}`)

  afterEach(() => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
  })

  it('is absent from another admin\'s row when an admin is signed in', async () => {
    signedInAs('admin')
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'a2', role: 'admin' })]} />)
    await openMenu(u, 'a2')
    expect(screen.getByTestId('reset-mfa-a2')).toBeInTheDocument()
    expect(editItem('a2')).not.toBeInTheDocument()
  })

  it('is there on an admin row when an owner is signed in, and opens the role dialog', async () => {
    signedInAs('owner')
    const u = userEvent.setup()
    renderWithProviders(<UserTable users={[user({ id: 'a3', email: 'admin3@acme.test', role: 'admin' })]} />)
    await openMenu(u, 'a3')
    await u.click(screen.getByTestId('edit-role-a3'))
    expect(await screen.findByRole('dialog', { name: 'Change role for admin3@acme.test' })).toBeInTheDocument()
  })

  it.each(['member', 'viewer', 'guest', 'compliance_officer'] as const)(
    'is there on a %s row when an admin is signed in',
    async (role) => {
      signedInAs('admin')
      const u = userEvent.setup()
      renderWithProviders(<UserTable users={[user({ id: 'm4', role })]} />)
      await openMenu(u, 'm4')
      expect(editItem('m4')).toBeInTheDocument()
    },
  )
})
