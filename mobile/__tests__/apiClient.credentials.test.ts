// The app authenticates with a Bearer session (ADR 0117). React Native's XHR
// defaults to withCredentials=true, so left unset the native cookie store
// replays the dms_session cookie the login response set. Cookies win over
// Bearer on the server, and a cookie session must send the CSRF pair, which
// this app does not hold: every mutation would answer 403.
// The mobile deps are not installed in CI's web toolchain; only the options
// handed to axios.create matter here.
vi.mock('axios', () => ({
  default: {
    create: (config: object) => ({
      defaults: config,
      interceptors: { request: { use: () => {} }, response: { use: () => {} } },
    }),
  },
}))
vi.mock('zustand', () => ({
  create: (init: (set: unknown, get: unknown) => object) => {
    const state = init(() => {}, () => state)
    return Object.assign(() => state, { getState: () => state })
  },
}))
vi.mock('expo-secure-store', () => ({
  setItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}))
vi.mock('../lib/queryClient', () => ({ clearQueryCache: vi.fn() }))
vi.mock('../lib/docCache', () => ({ wipeDocCache: vi.fn() }))

import { api } from '../api/client'

test('the API client keeps the native cookie store out of its requests', () => {
  expect(api.defaults.withCredentials).toBe(false)
})
