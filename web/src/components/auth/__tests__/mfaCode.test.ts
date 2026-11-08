// When a second-factor code is whole enough to send (steps/mfaCode.ts): each refused code costs one
// of three tries, so the gate must stop a code that can only fail and never one that can pass.
import { describe, expect, it } from 'vitest'

import { RECOVERY_CODE_LENGTH, codeComplete, recoveryComplete } from '../steps/mfaCode'

describe('codeComplete', () => {
  it.each(['totp', 'email'] as const)('%s: six digits, after spaces and Arabic-Indic digits are mapped', (m) => {
    expect(codeComplete(m, '123456')).toBe(true)
    expect(codeComplete(m, '123 456')).toBe(true)
    expect(codeComplete(m, '١٢٣٤٥٦')).toBe(true)
    expect(codeComplete(m, '12345')).toBe(false)
    expect(codeComplete(m, '1234567')).toBe(false)
    expect(codeComplete(m, '')).toBe(false)
  })

  it('sms: any digits, since Twilio Verify sets the length (4 to 10)', () => {
    expect(codeComplete('sms', '0000')).toBe(true)
    expect(codeComplete('sms', '1234567890')).toBe(true)
    expect(codeComplete('sms', ' ')).toBe(false)
    expect(codeComplete('sms', '')).toBe(false)
  })
})

describe('recoveryComplete', () => {
  it('is the 8 characters the server stores, however they were typed or pasted', () => {
    expect(RECOVERY_CODE_LENGTH).toBe(8)
    expect(recoveryComplete('ABCDEFGH')).toBe(true)
    expect(recoveryComplete(' abcd-efgh ')).toBe(true)
    expect(recoveryComplete('ABCD‐EFGH\n')).toBe(true)
    expect(recoveryComplete('ABCD-EFG')).toBe(false)
    expect(recoveryComplete('ABCDEFGHJ')).toBe(false)
  })
})
