// /admin/password-policy: the tenant's password rules (GET/PUT /admin/password-policy, a full replace).
// The page loads the policy into a form (a minimum length, four class switches, and the default for
// "users created with a password must choose their own at first sign-in"), saves exactly what the form
// holds, and refuses a length outside 8..72 before the server is asked. Only an owner or an admin gets
// the form; the requests go through the real API client against MSW so the body on the wire is checked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
}))

import { toast } from 'sonner'
import { useAuthStore } from '@/store/authStore'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'
import type { User } from '@/types/api'
import enCommon from '../../../../../public/locales/en/common.json'
import arCommon from '../../../../../public/locales/ar/common.json'

import { Route } from '../password-policy'

const Page = (Route as unknown as { component: () => React.ReactNode }).component
const copy = enCommon.adm.pwpol
const arCopy = arCommon.adm.pwpol
// The strings carry the bounds as {{min}} and {{max}}; the page fills them with 8 and 72.
const bounds = (s: string) => s.replace('{{min}}', '8').replace('{{max}}', '72')

const STORED = {
  min_length: 12,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: true,
  require_change_on_admin_set: false,
}

const asRole = (role: string) =>
  useAuthStore.setState({ user: { id: 'u1', email: 'a@x.test', display_name: 'A', role } as User })

/** Serves GET with `policy` and records every GET and PUT body. */
function serve(policy: Record<string, unknown> = STORED) {
  const seen = { gets: 0, puts: [] as unknown[], csrf: [] as (string | null)[] }
  server.use(
    http.get('*/api/v1/admin/password-policy', () => {
      seen.gets += 1
      return HttpResponse.json(policy)
    }),
    http.put('*/api/v1/admin/password-policy', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      seen.puts.push(body)
      policy = body
      return HttpResponse.json(body)
    }),
  )
  return seen
}

const saveButton = () => screen.getByRole('button', { name: copy.save })
const lengthInput = () => screen.getByLabelText(copy.min_length) as HTMLInputElement
const sw = (name: string) => screen.getByRole('switch', { name })
async function loaded() {
  await screen.findByLabelText(copy.min_length)
}
const setLength = (value: string) => fireEvent.change(lengthInput(), { target: { value } })

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
  asRole('admin')
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/admin/password-policy', () => {
  it('fills the form with the stored policy', async () => {
    serve({
      min_length: 10,
      require_upper: true,
      require_lower: false,
      require_digit: true,
      require_special: false,
      require_change_on_admin_set: true,
    })
    renderWithProviders(<Page />)
    await loaded()
    expect(lengthInput().value).toBe('10')
    expect(sw(copy.upper)).toBeChecked()
    expect(sw(copy.lower)).not.toBeChecked()
    expect(sw(copy.digit)).toBeChecked()
    expect(sw(copy.special)).not.toBeChecked()
    expect(sw(copy.change_on_admin_set)).toBeChecked()
  })

  it('heads itself with the route map\'s name and says the bounds and the specials', async () => {
    serve()
    renderWithProviders(<Page />)
    await loaded()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(enCommon.route.admin_password_policy)
    expect(lengthInput()).toHaveAccessibleDescription(/\b8\b.*\b72\b/)
    const specials = screen.getByText('!@#$%^&*')
    expect(specials.tagName).toBe('BDI')
    expect(specials).toHaveAttribute('dir', 'ltr')
  })

  it('saves exactly the form: a new length and one switch changed, the rest as loaded', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    expect(saveButton()).toBeDisabled() // nothing changed yet
    setLength('10')
    await user.click(sw(copy.special))
    expect(saveButton()).toBeEnabled()
    await user.click(saveButton())
    await waitFor(() => expect(seen.puts).toHaveLength(1))
    expect(seen.puts[0]).toEqual({
      min_length: 10,
      require_upper: true,
      require_lower: true,
      require_digit: true,
      require_special: false,
      require_change_on_admin_set: false,
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.saved))
    // The saved policy is read again, so the form shows what the server now holds.
    await waitFor(() => expect(seen.gets).toBe(2))
    await waitFor(() => expect(saveButton()).toBeDisabled())
    expect(toast.error).not.toHaveBeenCalled()
  })

  // Final review, item 6: the form kept what was typed after a save, so it showed that, not what the
  // server holds, and Save came back on until the policy was read again.
  it('follows the server after a save: the policy read back is what the form shows', async () => {
    // Another administrator's save lands just after this one, so the read after it returns theirs.
    let policy: Record<string, unknown> = STORED
    let gets = 0
    server.use(
      http.get('*/api/v1/admin/password-policy', () => {
        gets += 1
        return HttpResponse.json(policy)
      }),
      http.put('*/api/v1/admin/password-policy', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        policy = { ...body, min_length: 14 }
        return HttpResponse.json(body)
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    setLength('10')
    await user.click(saveButton())
    await waitFor(() => expect(gets).toBe(2))
    await waitFor(() => expect(lengthInput().value).toBe('14'))
    expect(saveButton()).toBeDisabled()
  })

  it('keeps Save off, and the saved values in the form, while the saved policy is read again', async () => {
    let release!: () => void
    const reread = new Promise<void>((r) => {
      release = r
    })
    let policy: Record<string, unknown> = STORED
    let gets = 0
    server.use(
      http.get('*/api/v1/admin/password-policy', async () => {
        gets += 1
        if (gets > 1) await reread
        return HttpResponse.json(policy)
      }),
      http.put('*/api/v1/admin/password-policy', async ({ request }) => {
        policy = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(policy)
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    setLength('10')
    await user.click(saveButton())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.saved))
    await waitFor(() => expect(gets).toBe(2)) // the read after the save is held
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(saveButton()).toBeDisabled()
    expect(lengthInput().value).toBe('10')
    release()
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(saveButton()).toBeDisabled()
    expect(lengthInput().value).toBe('10')
  })

  it('saves the forced-change default', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    await user.click(sw(copy.change_on_admin_set))
    await user.click(saveButton())
    await waitFor(() => expect(seen.puts).toHaveLength(1))
    expect(seen.puts[0]).toEqual({ ...STORED, require_change_on_admin_set: true })
  })

  it.each([
    ['8', true],
    ['72', true],
    ['9', true],
    ['7', false],
    ['73', false],
    ['0', false],
    ['', false],
    ['10.5', false],
    ['1e1', false],
    ['-12', false],
  ])('length "%s": Save is %s', async (value, ok) => {
    const seen = serve({ ...STORED, min_length: 20 })
    renderWithProviders(<Page />)
    await loaded()
    setLength(value)
    if (ok) {
      expect(saveButton()).toBeEnabled()
      expect(lengthInput()).not.toHaveAttribute('aria-invalid', 'true')
      expect(screen.queryByText(bounds(copy.min_length_error))).toBeNull()
    } else {
      expect(saveButton()).toBeDisabled()
      expect(lengthInput()).toHaveAttribute('aria-invalid', 'true')
      // The reason sits under the input and the input points at it.
      expect(lengthInput()).toHaveAccessibleDescription(expect.stringContaining(bounds(copy.min_length_error)))
    }
    expect(seen.puts).toEqual([])
  })

  it('sends nothing when Save is pressed on an invalid length', async () => {
    const seen = serve()
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    setLength('73')
    await user.click(saveButton()) // disabled: the click does nothing
    expect(seen.puts).toEqual([])
  })

  it('shows the server\'s reason once when the save is refused', async () => {
    serve()
    server.use(
      http.put('*/api/v1/admin/password-policy', () =>
        HttpResponse.json({ type: 'VALIDATION', message: 'min_length must be between 8 and 72' }, { status: 400 }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await loaded()
    setLength('10')
    await user.click(saveButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.error).mock.calls[0][0]).toMatch(/min_length must be between 8 and 72/i)
    expect(toast.success).not.toHaveBeenCalled()
    // The form keeps what was typed, so nothing is lost on a refusal.
    expect(lengthInput().value).toBe('10')
  })

  it('says so, with a retry, when the policy cannot be read', async () => {
    let fail = true
    server.use(
      http.get('*/api/v1/admin/password-policy', () =>
        fail ? HttpResponse.json({ type: 'INTERNAL', message: 'internal error' }, { status: 500 }) : HttpResponse.json(STORED),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    expect(await screen.findByText(copy.load_failed)).toBeInTheDocument()
    expect(screen.queryByLabelText(copy.min_length)).toBeNull()
    expect(toast.error).not.toHaveBeenCalled() // the page reports it, once
    fail = false
    await user.click(screen.getByRole('button', { name: enCommon.actions.retry }))
    await loaded()
    expect(lengthInput().value).toBe('12')
  })

  it.each(['member', 'viewer', 'guest', 'compliance_officer'])(
    'is the restricted state for a %s, and asks the server for nothing',
    async (role) => {
      asRole(role)
      const seen = serve()
      renderWithProviders(<Page />)
      expect(await screen.findByText(copy.admin_only)).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(enCommon.route.admin_password_policy)
      expect(screen.queryByLabelText(copy.min_length)).toBeNull()
      expect(screen.queryAllByRole('switch')).toHaveLength(0)
      expect(screen.queryByRole('button', { name: copy.save })).toBeNull()
      await new Promise((r) => setTimeout(r, 30))
      expect(seen.gets).toBe(0)
      expect(seen.puts).toEqual([])
    },
  )

  it('lets an owner in', async () => {
    asRole('owner')
    serve()
    renderWithProviders(<Page />)
    await loaded()
    expect(saveButton()).toBeInTheDocument()
  })

  it('gives every control a name', async () => {
    serve()
    renderWithProviders(<Page />)
    await loaded()
    for (const name of [copy.upper, copy.lower, copy.digit, copy.special, copy.change_on_admin_set]) {
      expect(sw(name)).toBeInTheDocument()
    }
    expect(screen.getAllByRole('switch')).toHaveLength(5)
    expect(screen.getByRole('spinbutton', { name: copy.min_length })).toBeInTheDocument()
  })
})

describe('/admin/password-policy accessibility', () => {
  it.each(AXE_MODES)('has no axe violations, loaded with a refused length (%s)', async (mode) => {
    serve()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByLabelText(copy.min_length)
    setLength('7') // the error state is the one with the most wiring
    await expectNoAxeViolations(container)
  })

  it('has no axe violations in the restricted state', async () => {
    asRole('member')
    const { container } = renderWithProviders(<Page />)
    await screen.findByText(copy.admin_only)
    await expectNoAxeViolations(container)
  })
})

describe('/admin/password-policy in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })

  it('reads in Arabic: the heading, the labels, the hint, the button', async () => {
    serve()
    renderWithProviders(<Page />)
    await screen.findByLabelText(arCopy.min_length)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(arCommon.route.admin_password_policy)
    for (const name of [arCopy.upper, arCopy.lower, arCopy.digit, arCopy.special, arCopy.change_on_admin_set]) {
      expect(sw(name)).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: arCopy.save })).toBeInTheDocument()
    expect(screen.getByText(arCopy.description)).toBeInTheDocument()
    // The special set is still shown left to right inside the Arabic sentence.
    expect(screen.getByText('!@#$%^&*')).toHaveAttribute('dir', 'ltr')
    // Nothing of the page is left in English.
    expect(screen.queryByText(copy.description)).toBeNull()
    expect(screen.queryByLabelText(copy.min_length)).toBeNull()
    expect(screen.queryByText(copy.save)).toBeNull()
  })

  it('reports an invalid length in Arabic and the restricted state in Arabic', async () => {
    serve()
    const view = renderWithProviders(<Page />)
    await screen.findByLabelText(arCopy.min_length)
    setLengthAr('7')
    expect(within(view.container).getByText(bounds(arCopy.min_length_error))).toBeInTheDocument()
    view.unmount()
    asRole('member')
    renderWithProviders(<Page />)
    expect(await screen.findByText(arCopy.admin_only)).toBeInTheDocument()
  })
})

function setLengthAr(value: string) {
  fireEvent.change(screen.getByLabelText(arCopy.min_length), { target: { value } })
}
