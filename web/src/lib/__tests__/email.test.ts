// QA 2026-11-07: the send-for-signature form accepted "kk" as a signer's
// address. The form refuses what the server refuses (pkg/validation
// IsEmailAddress), internationalised addresses included.
import { describe, expect, it } from 'vitest'

import { isEmailAddress } from '@/lib/email'

describe('isEmailAddress', () => {
  it('accepts addresses mail can reach, internationalised ones too', () => {
    for (const s of [
      'alice@example.com',
      'Alice.Smith+sign@sub.example.co.uk',
      'nazeeb@sedoc.local',
      "o'brien@example.ie",
      'user@xn--bcher-kva.example',
      'user@bücher.example',
      'δοκιμή@παράδειγμα.δοκιμή',
      'مستخدم@مثال.امارات',
    ]) {
      expect(isEmailAddress(s), s).toBe(true)
    }
  })

  it('refuses the rest', () => {
    for (const s of [
      '', 'kk', 'kk@', '@example.com', 'kk@localhost', 'a b@example.com', 'alice@example .com',
      'alice@@example.com', 'alice@example..com', 'alice@.example.com', 'alice@example.com.',
      'Alice <alice@example.com>', `${'a'.repeat(250)}@example.com`,
    ]) {
      expect(isEmailAddress(s), s).toBe(false)
    }
  })

  it('ignores the spaces around an address, as the server does', () => {
    expect(isEmailAddress('  alice@example.com ')).toBe(true)
  })
})
