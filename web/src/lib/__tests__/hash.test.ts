// Over plain HTTP the browser has no crypto.subtle. The hash is optional in
// the upload contract (it only drives the duplicate check and early dedup), so
// sha256HexOfFile returns null and useUpload sends none; useUpload.test.tsx
// pins that half.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { sha256HexOfFile } from '@/lib/hash'

afterEach(() => vi.unstubAllGlobals())

function file(bytes: Uint8Array): File {
  const f = new File([bytes], 'a.bin')
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.buffer.slice(0) })
  return f
}

const ABC = new TextEncoder().encode('abc')

describe('sha256HexOfFile', () => {
  it('hashes in a secure context', async () => {
    expect(await sha256HexOfFile(file(ABC))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('returns null without crypto.subtle, as on plain HTTP', async () => {
    vi.stubGlobal('crypto', { getRandomValues: () => {} })
    await expect(sha256HexOfFile(file(ABC))).resolves.toBeNull()
  })

  it('returns null rather than throwing when the digest fails', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: () => Promise.reject(new Error('nope')) } })
    await expect(sha256HexOfFile(file(ABC))).resolves.toBeNull()
  })
})
