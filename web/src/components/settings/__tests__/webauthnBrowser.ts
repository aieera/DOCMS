// The browser's half of a passkey ceremony, faked at the one call the Passkeys card makes
// (`navigator.credentials.create`). Not a test file: the name keeps it out of the test glob.
import { vi } from 'vitest'

const bytes = () => new Uint8Array([1, 2, 3]).buffer

/** What `navigator.credentials.create` hands back from a platform authenticator. */
export function fakeAttestation() {
  return {
    id: 'AQID',
    rawId: bytes(),
    type: 'public-key',
    response: { attestationObject: bytes(), clientDataJSON: bytes(), getTransports: () => ['internal'] },
    getClientExtensionResults: () => ({}),
    authenticatorAttachment: 'platform',
  }
}

/**
 * A browser with WebAuthn, on a secure origin. `create` is the ceremony: resolve it with
 * `fakeAttestation()`, or reject it with the DOMException a real browser throws.
 */
export function withWebAuthn(create: () => Promise<unknown> = async () => fakeAttestation()) {
  const spy = { create: vi.fn(create) }
  vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {})
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: spy.create, get: vi.fn() },
  })
  return spy
}

export function withoutWebAuthn() {
  vi.stubGlobal('PublicKeyCredential', undefined)
}

/** After a test: jsdom has neither. */
export function restoreWebAuthn() {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'credentials')
}
