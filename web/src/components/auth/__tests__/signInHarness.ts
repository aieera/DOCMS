// Shared by the useSignIn tests. Not a test file: the name keeps it out of the test glob. Each test
// file mocks `@/api/auth` (`login`, and the MFA verifies where it needs them) and `@/api/webauthn`
// (`isWebAuthnSupported`, `loginWithPasskey`) itself, and this module reads those mocks.
import { vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { login } from '@/api/auth'
import { mfaChallengeWith, mfaMethod } from '@/test/authFixtures'
import { useSignIn, type MethodOption, type SignInController } from '../useSignIn'

/** The second-factor methods of `authFixtures`, by name. */
export const METHOD = mfaMethod

export type Params = Parameters<typeof useSignIn>[0]

/** The clock every test starts at; `now` is injected so a wait can be computed exactly. */
export const T0 = 1_800_000_000_000

/** The hook, signing in to `globex` unless `search` says otherwise. `c()` reads the latest value. */
export function hook(over: Partial<Params> = {}) {
  const onSignedIn = vi.fn<Params['onSignedIn']>()
  const view = renderHook(() => useSignIn({ search: { tenant: 'globex' }, onSignedIn, now: () => T0, ...over }))
  return { ...view, onSignedIn, c: (): SignInController => view.result.current }
}

export const asPassword = (c: () => SignInController) =>
  act(async () => {
    await c().signInWithPassword('correct-horse')
  })

export const asPasskey = (c: () => SignInController) =>
  act(async () => {
    await c().signInWithPasskey()
  })

/** A password sign-in that the server answers with a challenge. `login` is the test file's mock. */
export async function challenged(c: () => SignInController, methods: readonly MethodOption[]) {
  vi.mocked(login).mockResolvedValueOnce(mfaChallengeWith(methods) as never)
  act(() => c().setEmail('alice@example.com'))
  await asPassword(c)
}
