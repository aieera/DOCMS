// `window.location.assign` as a mock, for the sign-in tests that check where a success or an SSO
// button sends the browser. jsdom's `location` cannot be spied on, so the property is replaced; call
// `restoreLocation()` in `afterEach`.
import { vi } from 'vitest'

const realLocation = window.location

export function stubLocation() {
  const assign = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, assign } })
  return assign
}

export function restoreLocation() {
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
}
