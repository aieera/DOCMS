// The Security section on a real router and the real frame, against the auth service's real answers.
// Not a test file: the name keeps it out of the test glob, and the test files import it.
//
// The handlers below copy services/auth/internal/handler/endpoints.go:239-335 and service/mfa.go: the
// routes that decode a body are strict (`readJSON`, DisallowUnknownFields), so an extra key is a 400
// here as it is there, and a refused code is a 400 or a 409, never a 401.
import type { RouterHistory } from '@tanstack/react-router'
import { act, screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import { useAuthStore } from '@/store/authStore'
import { authBody } from '@/test/authFixtures'
import { server } from '@/test/mocks/server'
import type { User } from '@/types/api'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { sectionsOf } from './fakeSections'

export const SECRET = 'ABCDEFGHIJKL'
export const QR_URI = `otpauth://totp/SeDoc:a%40x.test?algorithm=SHA1&digits=6&issuer=SeDoc&period=30&secret=${SECRET}`
export const CODES = ['AAAA2222', 'BBBB3333', 'CCCC4444', 'DDDD5555', 'EEEE6666', 'FFFF7777', 'GGGG8888', 'HHHH9999']
export const NEW_CODES = ['JJJJ2222', 'KKKK3333', 'LLLL4444', 'MMMM5555', 'NNNN6666', 'PPPP7777', 'QQQQ8888', 'RRRR9999']

// endpoints.go:256-261.
export const SETUP_REPLY = {
  secret: SECRET,
  qr_code_uri: QR_URI,
  recovery_codes: CODES,
  warning: 'Recovery codes are shown only once. Save them now.',
}

type Body = Record<string, string>
type Reply = (body: Body) => Response | Promise<Response>

const refused = (body: Record<string, string>, status = 400) => HttpResponse.json(body, { status })

const defaults = {
  setup: (() => HttpResponse.json(SETUP_REPLY)) as () => Response | Promise<Response>,
  confirm: ((b) =>
    b.totp_code === '123456' ? HttpResponse.json({ mfa_enabled: true }) : refused(authBody.totpInvalid)) as Reply,
  disable: ((b) =>
    b.totp_code === '123456' || b.recovery_code === 'ABCDEFGH'
      ? HttpResponse.json({ mfa_enabled: false })
      : refused(authBody.disableInvalid)) as Reply,
  regenerate: ((b) => {
    if (b.totp_code === '654321') return refused(authBody.totpUsed)
    return b.totp_code === '123456' ? HttpResponse.json({ recovery_codes: NEW_CODES }) : refused(authBody.totpInvalid)
  }) as Reply,
  methods: (() => HttpResponse.json({ methods: [{ method: 'totp', strength: 4 }] })) as () => Response | Promise<Response>,
}

/** Installs the MFA routes, each overridable, and returns every call they received. */
export function mockTotpServer(overrides: Partial<typeof defaults> = {}) {
  const replies = { ...defaults, ...overrides }
  const calls = { setup: 0, confirm: [] as Body[], disable: [] as Body[], regenerate: [] as Body[] }
  const strict = (path: string, keys: string[], log: Body[], reply: Reply) =>
    http.post(`*/api/v1/auth/mfa/${path}`, async ({ request }) => {
      const body = (await request.json()) as Body
      log.push(body)
      if (Object.keys(body).some((k) => !keys.includes(k))) return refused(authBody.invalidBody)
      return reply(body)
    })
  server.use(
    http.post('*/api/v1/auth/mfa/setup', () => {
      calls.setup += 1
      return replies.setup()
    }),
    strict('confirm', ['totp_code', 'recovery_code'], calls.confirm, replies.confirm),
    strict('disable', ['totp_code', 'recovery_code'], calls.disable, replies.disable),
    strict('recovery-codes', ['totp_code'], calls.regenerate, replies.regenerate),
    http.get('*/api/v1/auth/mfa/methods', () => replies.methods()),
  )
  return calls
}

export const USER: User = {
  id: 'u-1',
  tenant_id: 't-1',
  email: 'a@x.test',
  display_name: 'Ada',
  role: 'member',
  status: 'active',
  mfa_enabled: false,
  created_at: '2026-01-01T00:00:00Z',
} as User

export function signIn(mfaEnabled: boolean) {
  useAuthStore.setState({ user: { ...USER, mfa_enabled: mfaEnabled }, tenantId: 't-1', isAuthenticated: true })
}

/** After a test. In `act`: the page is still mounted, and it reads the store. */
export const signOutOfStore = () =>
  act(() => useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false }))

export const mfaInStore = () => useAuthStore.getState().user?.mfa_enabled

const SECTIONS = { security: SecuritySection }

export function openSecurity(opts: { mfa?: boolean; history?: RouterHistory; path?: string } = {}) {
  signIn(opts.mfa ?? false)
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: { component: () => <SettingsPageView sections={sectionsOf(SECTIONS)} />, validateSearch: validateSettingsSearch },
    path: opts.path ?? '/settings?section=security',
    history: opts.history,
  })
}

// Regular expressions, so the same helpers work under the pseudo-locale's ⟦ ⟧.
export const twoStepSwitch = () => screen.getByRole('switch', { name: /Two-step verification/ })
export const codeField = () => screen.getByLabelText(/Authenticator code/)
export const turnOnButton = () => screen.getByRole('button', { name: /Turn on/ })
export const finishButton = () => screen.getByRole('button', { name: /Finish/ })
export const savedBox = () => screen.getByRole('checkbox', { name: /I've saved these codes/ })
export const getNewCodesButton = () => screen.getByRole('button', { name: /Get new codes/ })

/**
 * A reply the test sends by hand, for a call that is still out. The promise exists before the request
 * does: `answer` may come before the handler runs (a cold lazy import, a loaded machine), and must not
 * be lost then.
 */
export function held() {
  let send: (r: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => {
    send = resolve
  })
  return { reply: () => promise, answer: (r: Response) => act(async () => send(r)) }
}

/** Lets the blocker and the router answer: both work a tick after the navigation starts. */
export const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })

/** From the switch to the first step of set-up. */
export async function reachSetup(user: UserEvent) {
  await user.click(twoStepSwitch())
  return screen.findByRole('dialog', { name: /Set up two-step verification/ })
}

/** From the switch to the codes step of set-up. */
export async function reachSetupCodes(user: UserEvent) {
  await reachSetup(user)
  await user.type(codeField(), '123456')
  await user.click(turnOnButton())
  return screen.findByTestId('recovery-codes-list')
}

/** From "Get new codes" to the box for the current code. */
export async function reachNewCodesForm(user: UserEvent) {
  await user.click(getNewCodesButton())
  return screen.findByTestId('recovery-totp-code')
}

/** From "Get new codes" to the codes step. */
export async function reachNewCodes(user: UserEvent) {
  await user.type(await reachNewCodesForm(user), '123456')
  await user.click(getNewCodesButton())
  return screen.findByTestId('recovery-codes-list')
}
