// The TOTP secret and the recovery codes live in component state and on screen, nowhere else: not a
// toast, a log, a URL, the browser's storage or a react-query cache (useSetupMFA's mutation cache kept
// the secret, PF-27). Each test runs a whole flow with every sink watched.
import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import * as security from '@/hooks/useSecurity'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { sectionsOf } from './fakeSections'
import {
  CODES, NEW_CODES, QR_URI, SECRET, finishButton, mockTotpServer, reachNewCodes, reachSetupCodes, savedBox, signIn,
  signOutOfStore,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const SECRETS = [SECRET, QR_URI, 'ABCD EFGH IJKL', ...CODES, ...NEW_CODES]

const LOG_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

let client: QueryClient

function Page() {
  const queryClient = useQueryClient()
  useEffect(() => {
    client = queryClient
  }, [queryClient])
  return <SettingsPageView sections={sectionsOf({ security: SecuritySection })} />
}

async function open(mfa: boolean) {
  signIn(mfa)
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: { component: Page, validateSearch: validateSettingsSearch },
    path: '/settings?section=security',
  })
}

const spies = () => LOG_METHODS.map((m) => vi.spyOn(console, m).mockImplementation(() => {}))

function expectNoSecretIn(text: string) {
  for (const secret of SECRETS) expect(text).not.toContain(secret)
}

function expectNoLeak(router: Awaited<ReturnType<typeof open>>, logs: ReturnType<typeof spies>) {
  expectNoSecretIn(JSON.stringify(logs.map((spy) => spy.mock.calls)))
  expectNoSecretIn(
    JSON.stringify([
      vi.mocked(toast.success).mock.calls,
      vi.mocked(toast.error).mock.calls,
      vi.mocked(toast.info).mock.calls,
      vi.mocked(toast.warning).mock.calls,
    ]),
  )
  expectNoSecretIn(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie)
  expectNoSecretIn(router.state.location.href + window.location.href)
  expectNoSecretIn(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data)))
  expect(client.getMutationCache().getAll()).toEqual([])
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.restoreAllMocks()
  signOutOfStore()
})

describe('secrets stay on screen', () => {
  it('through set-up', async () => {
    const logs = spies()
    const user = userEvent.setup()
    mockTotpServer()
    const router = await open(false)
    await reachSetupCodes(user)
    expect(screen.getByTestId('recovery-codes-list')).toHaveTextContent(CODES[0])
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expectNoLeak(router, logs)
  })

  it('through getting new codes', async () => {
    const logs = spies()
    const user = userEvent.setup()
    mockTotpServer()
    const router = await open(true)
    await reachNewCodes(user)
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expectNoLeak(router, logs)
  })

  it('are gone from the page when the dialog closes', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await open(false)
    await reachSetupCodes(user)
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expectNoSecretIn(document.body.innerHTML)
  })
})

describe('the hooks that cached them', () => {
  it('are gone (PF-41)', () => {
    expect(Object.keys(security)).not.toEqual(expect.arrayContaining(['useSetupMFA']))
    expect(Object.keys(security)).not.toEqual(expect.arrayContaining(['useConfirmMFA']))
    expect(Object.keys(security)).not.toEqual(expect.arrayContaining(['useDisableMFA']))
  })
})
