// The "Add a new user" dialog's "Create with password" mode (/admin/identity, Users tab).
//   - A checkbox, "User must choose a new password at first sign-in", sits under the password. Its
//     starting value is the tenant's default (`require_change_on_admin_set`, read through the policy
//     page's own query key so a save there refreshes it here); the admin's choice goes to the server
//     as `must_change_password`.
//   - The password is held to the tenant's `min_length` and to 72 bytes (not the old 12..128
//     characters), counted in bytes the way the server counts them.
// The requests go through the real API client against MSW, so the body on the wire is what is checked.
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, ...r }: { children: ReactNode; to?: string } & Record<string, unknown>) => (
    <a href={to} {...r}>
      {children}
    </a>
  ),
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
}))

import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'
import arCommon from '../../../../../public/locales/ar/common.json'

import { UsersPage } from '../users'

const LABEL = 'User must choose a new password at first sign-in'
const arUsers = arCommon.identity.users

const POLICY = {
  min_length: 12,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: true,
  require_change_on_admin_set: false,
}

const EMAIL = 'new.hire@acme.test'
const GOOD = 'Str0ng!Passw0rd' // 15 bytes
// 72 and 73 bytes of ASCII that meet every class rule, so only the length is in question.
const PW_72 = 'Aa1!' + 'x'.repeat(68)
const PW_73 = 'Aa1!' + 'x'.repeat(69)

/**
 * Serves the policy (or a failure) and records the policy GETs and the POST /admin/users bodies.
 * `gate` holds the policy response back until it is released.
 */
function serve(
  opts: { policy?: Record<string, unknown>; policyStatus?: number; gate?: Promise<void> } = {},
) {
  const seen = { policyGets: 0, creates: [] as Record<string, unknown>[] }
  server.use(
    http.get('*/api/v1/admin/users', () => HttpResponse.json({ users: [] })),
    http.get('*/api/v1/admin/password-policy', async () => {
      seen.policyGets += 1
      if (opts.gate) await opts.gate
      if (opts.policyStatus) return HttpResponse.json({ message: 'nope' }, { status: opts.policyStatus })
      return HttpResponse.json(opts.policy ?? POLICY)
    }),
    http.post('*/api/v1/admin/users', async ({ request }) => {
      seen.creates.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json({ user: { id: 'u-new', email: EMAIL } }, { status: 201 })
    }),
  )
  return seen
}

const checkbox = () => screen.getByRole('checkbox', { name: LABEL })
const passwordInput = () => screen.getByLabelText('Initial password') as HTMLInputElement
const submit = () => screen.getByRole('button', { name: 'Create user' })

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('add-user'))
  await screen.findByRole('tab', { name: 'Create with password' })
}
async function openDirect(user: ReturnType<typeof userEvent.setup>) {
  await openDialog(user)
  await user.click(screen.getByRole('tab', { name: 'Create with password' }))
}
const fillEmail = () => fireEvent.change(screen.getByLabelText('Email'), { target: { value: EMAIL } })
const setPassword = (value: string) => fireEvent.change(passwordInput(), { target: { value } })

beforeEach(() => {
  server.use(http.get('*/api/v1/admin/users', () => HttpResponse.json({ users: [] })))
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('create user: the must-change checkbox', () => {
  it('is pre-checked when the tenant default is on', async () => {
    serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
  })

  it('is unchecked when the tenant default is off', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    expect(checkbox()).not.toBeChecked()
    await act(async () => {})
    expect(checkbox()).not.toBeChecked()
  })

  it('shows only in "Create with password" mode', async () => {
    serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDialog(user)
    expect(screen.queryByRole('checkbox', { name: LABEL })).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Create with password' }))
    expect(checkbox()).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Invite by email' }))
    expect(screen.queryByRole('checkbox', { name: LABEL })).not.toBeInTheDocument()
  })

  it('sends must_change_password: true when it stays ticked', async () => {
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0]).toMatchObject({ email: EMAIL, password: GOOD, role: 'member', must_change_password: true })
  })

  it('sends must_change_password: false once the admin unticks it', async () => {
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    await user.click(checkbox())
    expect(checkbox()).not.toBeChecked()
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(false)
  })

  it('sends must_change_password: true when the admin ticks it over a default of off', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await user.click(checkbox())
    expect(checkbox()).toBeChecked()
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(true)
  })

  it('keeps the admin\'s choice when the policy arrives after they made it', async () => {
    let release = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true }, gate })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    // Still loading: the box is unchecked. The admin leaves it that way on purpose, then the default arrives.
    expect(checkbox()).not.toBeChecked()
    await user.click(checkbox())
    await user.click(checkbox())
    expect(checkbox()).not.toBeChecked()
    release()
    await act(async () => {
      await gate
    })
    await act(async () => {})
    expect(checkbox()).not.toBeChecked()
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(false)
  })

  it('goes back to the tenant default when the dialog is closed and reopened', async () => {
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    await user.click(checkbox())
    expect(checkbox()).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Create with password' })).not.toBeInTheDocument())
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    expect(seen.policyGets).toBeGreaterThanOrEqual(1)
  })
})

describe('create user: must_change_password when the tenant default is unknown', () => {
  // The box reads unticked while the policy is unknown, but an untouched box says nothing: the field
  // is left out so the server applies the tenant's own default. A choice the admin made is always sent.
  async function openWithFailedPolicy() {
    const seen = serve({ policyStatus: 500 })
    const user = userEvent.setup()
    const { client } = renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(client.getQueryState(['admin-password-policy'])?.status).toBe('error'))
    expect(checkbox()).not.toBeChecked()
    fillEmail()
    setPassword(GOOD)
    return { seen, user }
  }

  it('omits it when the policy read failed and the box was not touched', async () => {
    const { seen, user } = await openWithFailedPolicy()
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0]).toMatchObject({ email: EMAIL, password: GOOD })
    expect('must_change_password' in seen.creates[0]).toBe(false)
  })

  it('sends true when the policy read failed and the admin ticked the box', async () => {
    const { seen, user } = await openWithFailedPolicy()
    await user.click(checkbox())
    expect(checkbox()).toBeChecked()
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(true)
  })

  it('sends false when the policy read failed and the admin ticked the box and then unticked it', async () => {
    const { seen, user } = await openWithFailedPolicy()
    await user.click(checkbox())
    await user.click(checkbox())
    expect(checkbox()).not.toBeChecked()
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(false)
  })

  it('omits it when the admin submits while the policy is still loading', async () => {
    let release = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true }, gate })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    expect(checkbox()).not.toBeChecked()
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect('must_change_password' in seen.creates[0]).toBe(false)
    release()
  })

  it('sends the loaded default when the policy is on and the box was not touched', async () => {
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(true)
  })

  it('sends the loaded default when the policy is off and the box was not touched', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    fillEmail()
    setPassword(GOOD)
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].must_change_password).toBe(false)
  })
})

describe('create user: the policy feeding the dialog', () => {
  it('is not requested until the dialog opens', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await screen.findByTestId('add-user')
    await act(async () => {})
    expect(seen.policyGets).toBe(0)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
  })

  it('is read through the policy page\'s own query key, so its cache is shared', async () => {
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    const user = userEvent.setup()
    const { client } = renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(checkbox()).toBeChecked())
    expect(client.getQueryData(['admin-password-policy'])).toEqual({
      ...POLICY,
      require_change_on_admin_set: true,
    })
    expect(seen.policyGets).toBe(1)
  })

  it('honours a policy another page already cached, without asking again', async () => {
    // What the policy page left in the cache is current: the dialog reads it and does not refetch.
    const seen = serve({ policy: { ...POLICY, require_change_on_admin_set: false, min_length: 8 } })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
    })
    client.setQueryData(['admin-password-policy'], { ...POLICY, require_change_on_admin_set: true, min_length: 20 })
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <UsersPage />
      </QueryClientProvider>,
    )
    await openDirect(user)
    expect(checkbox()).toBeChecked() // on the first render, from the cache
    fillEmail()
    setPassword('Aa1!' + 'x'.repeat(12)) // 16 bytes: enough for the default 12, short of the cached 20
    await user.click(submit())
    expect(await screen.findByText('Must be at least 20 bytes')).toBeInTheDocument()
    expect(seen.policyGets).toBe(0)
    expect(seen.creates).toHaveLength(0)
  })

  it('falls back to the default rules and an unticked box when the policy cannot be read', async () => {
    const seen = serve({ policyStatus: 500 })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    expect(checkbox()).not.toBeChecked()
    setPassword('Aa1!xxxxxxx') // 11 bytes
    expect(await screen.findByText('Must be at least 12 bytes')).toBeInTheDocument()
    setPassword('Aa1!xxxxxxxx') // 12 bytes
    await waitFor(() => expect(screen.queryByText('Must be at least 12 bytes')).not.toBeInTheDocument())
  })
})

describe('create user: the password length', () => {
  it('refuses 73 bytes, says so under the field, and does not submit', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    fillEmail()
    setPassword(PW_73)
    expect(await screen.findByText('Must be 72 bytes or fewer')).toBeInTheDocument()
    await user.click(submit())
    await act(async () => {})
    expect(seen.creates).toHaveLength(0)
  })

  it('accepts exactly 72 bytes (the old 128-character ceiling is gone, and so is the 73rd byte)', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    fillEmail()
    setPassword(PW_72)
    expect(screen.queryByText('Must be 72 bytes or fewer')).not.toBeInTheDocument()
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
    expect(seen.creates[0].password).toBe(PW_72)
  })

  it('refuses a password shorter than the policy\'s min_length and does not submit', async () => {
    const seen = serve({ policy: { ...POLICY, min_length: 14 } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    fillEmail()
    setPassword('Aa1!' + 'x'.repeat(9)) // 13 bytes
    expect(await screen.findByText('Must be at least 14 bytes')).toBeInTheDocument()
    await user.click(submit())
    await act(async () => {})
    expect(seen.creates).toHaveLength(0)
    setPassword('Aa1!' + 'x'.repeat(10)) // 14 bytes
    await waitFor(() => expect(screen.queryByText('Must be at least 14 bytes')).not.toBeInTheDocument())
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
  })

  it('follows a policy that allows shorter passwords than the old 12', async () => {
    const seen = serve({ policy: { ...POLICY, min_length: 8 } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    fillEmail()
    setPassword('Aa1!xxxx') // 8 bytes
    expect(screen.queryByText(/Must be at least/)).not.toBeInTheDocument()
    await user.click(submit())
    await waitFor(() => expect(seen.creates).toHaveLength(1))
  })

  // Final review, item 2: the placeholder said "≥12 chars, mix of upper/lower/digit/special" over a
  // field the tenant's own policy governs (here 8 bytes and no class rules). It now names no rule.
  it('has a placeholder that states no rule of its own, whatever the policy', async () => {
    const seen = serve({
      policy: { ...POLICY, min_length: 8, require_upper: false, require_digit: false, require_special: false },
    })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    expect(passwordInput()).toHaveAttribute('placeholder', 'Temporary password')
  })

  it('names the policy\'s bounds when the password is left empty on submit', async () => {
    const seen = serve({ policy: { ...POLICY, min_length: 10 } })
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    fillEmail()
    await user.click(submit())
    expect(await screen.findByText('Enter an initial password (10–72 bytes).')).toBeInTheDocument()
    expect(seen.creates).toHaveLength(0)
  })

  it('counts bytes, not characters: 37 Arabic letters are 74 bytes (RF 1)', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    fillEmail()
    const arabic37 = 'ب'.repeat(37)
    expect(arabic37).toHaveLength(37)
    expect(new TextEncoder().encode(arabic37).length).toBe(74)
    setPassword(arabic37)
    expect(await screen.findByText('Must be 72 bytes or fewer')).toBeInTheDocument()
    await user.click(submit())
    await act(async () => {})
    expect(seen.creates).toHaveLength(0)
    // 36 letters are 72 bytes: the most the server takes.
    setPassword('ب'.repeat(36))
    await waitFor(() => expect(screen.queryByText('Must be 72 bytes or fewer')).not.toBeInTheDocument())
  })

  it('counts bytes, not characters: 6 Arabic letters are 12 bytes and meet a minimum of 12', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    setPassword('ب'.repeat(5)) // 10 bytes
    expect(await screen.findByText('Must be at least 12 bytes')).toBeInTheDocument()
    setPassword('ب'.repeat(6)) // 12 bytes
    await waitFor(() => expect(screen.queryByText('Must be at least 12 bytes')).not.toBeInTheDocument())
  })
})

describe('create user: Arabic and layout', () => {
  async function inArabic() {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  }

  it('renders the checkbox label in Arabic', async () => {
    serve()
    const user = userEvent.setup()
    await inArabic()
    expect(arUsers.must_change_password).toBeTruthy()
    expect(arUsers.must_change_password).not.toBe(LABEL)
    renderWithProviders(<UsersPage />)
    await openDirect(user) // the mode tabs are hardcoded English, so they are found by name in Arabic too
    expect(await screen.findByRole('checkbox', { name: arUsers.must_change_password })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: LABEL })).not.toBeInTheDocument()
  })

  it('has the policy-neutral placeholder in Arabic', async () => {
    serve()
    const user = userEvent.setup()
    await inArabic()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    const input = await screen.findByLabelText(arUsers.initial_password)
    expect(input).toHaveAttribute('placeholder', 'كلمة مرور مؤقتة')
    expect(input.getAttribute('placeholder')).not.toMatch(/[0-9٠-٩]/)
  })

  it('renders the length errors in Arabic with the policy\'s numbers', async () => {
    const seen = serve({ policy: { ...POLICY, min_length: 14 } })
    const user = userEvent.setup()
    await inArabic()
    renderWithProviders(<UsersPage />)
    await openDirect(user)
    await waitFor(() => expect(seen.policyGets).toBe(1))
    await act(async () => {})
    const input = screen.getByLabelText(arUsers.initial_password)
    fireEvent.change(input, { target: { value: 'Aa1!xxxx' } })
    expect(await screen.findByText(arUsers.password_too_short.replace('{{min}}', '14'))).toBeInTheDocument()
    fireEvent.change(input, { target: { value: PW_73 } })
    expect(await screen.findByText(arUsers.password_too_long.replace('{{max}}', '72'))).toBeInTheDocument()
  })

  it('has no axe violations with the checkbox showing, in light, dark and RTL', async () => {
    serve({ policy: { ...POLICY, require_change_on_admin_set: true } })
    for (const mode of AXE_MODES) {
      const user = userEvent.setup()
      const { unmount } = renderWithProviders(inMode(<UsersPage />, mode))
      await openDirect(user)
      await waitFor(() => expect(checkbox()).toBeChecked())
      await expectNoAxeViolations(document.body)
      unmount()
    }
  })
})
