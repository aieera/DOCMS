import { describe, expect, it } from 'vitest'

import { authBody, axiosFailure } from '@/test/authFixtures'

import { outcomeUnknown, totpErrorKey, type TotpFlow } from '../totpErrors'

const FLOWS: TotpFlow[] = ['confirm', 'disable', 'disable_recovery', 'regenerate']

describe('totpErrorKey', () => {
  it('tells a replayed code from a wrong one where the server does: new codes (M-6)', () => {
    expect(totpErrorKey(axiosFailure(400, authBody.totpUsed), 'regenerate')).toBe('settings.recovery.code_used')
    expect(totpErrorKey(axiosFailure(400, authBody.totpInvalid), 'regenerate')).toBe('settings.recovery.code_invalid')
  })

  // acceptTOTP folds a replay into `invalid code`: no body can tell them apart on these two.
  it('covers both readings on confirm and turn-off, where the answer is the same', () => {
    expect(totpErrorKey(axiosFailure(400, authBody.totpInvalid), 'confirm')).toBe('settings.totp.code_refused')
    expect(totpErrorKey(axiosFailure(400, authBody.disableInvalid), 'disable')).toBe('settings.totp.code_refused')
  })

  it('names the recovery code when one was refused', () => {
    expect(totpErrorKey(axiosFailure(400, authBody.disableInvalid), 'disable_recovery')).toBe('settings.totp.recovery_invalid')
  })

  it('reads a 409 as two-step being off', () => {
    expect(totpErrorKey(axiosFailure(409, authBody.mfaNotOn), 'regenerate')).toBe('settings.recovery.mfa_off')
  })

  // Both limiters that can answer here: the Go one in text, Kong's in JSON.
  it.each(FLOWS)('says to wait on either 429 body: %s', (flow) => {
    expect(totpErrorKey(axiosFailure(429, authBody.ipLimited), flow)).toBe('settings.totp.too_many_tries')
    expect(totpErrorKey(axiosFailure(429, authBody.kongLimited), flow)).toBe('settings.totp.too_many_tries')
  })

  it.each(FLOWS)('never blames the code for anything else: %s', (flow) => {
    expect(totpErrorKey(axiosFailure(400, authBody.invalidBody), flow)).toBe('settings.totp.failed')
    expect(totpErrorKey(axiosFailure(401, authBody.unauthorized), flow)).toBe('settings.totp.failed')
    expect(totpErrorKey(axiosFailure(500, authBody.internal), flow)).toBe('settings.totp.failed')
  })

  // The server commits before it answers: a lost reply may have gone through (C I-1).
  it.each(FLOWS)('says it could not tell when no reply came, or a gateway\'s 502/503/504: %s', (flow) => {
    const unknown = `settings.totp.unknown_${flow}`
    expect(totpErrorKey(new Error('network'), flow)).toBe(unknown)
    expect(totpErrorKey(null, flow)).toBe(unknown)
    for (const status of [502, 503, 504]) expect(totpErrorKey(axiosFailure(status, 'upstream gone'), flow)).toBe(unknown)
  })
})

describe('outcomeUnknown', () => {
  it('is true only without a status of the server\'s own', () => {
    expect(outcomeUnknown(new Error('network'))).toBe(true)
    expect(outcomeUnknown(axiosFailure(504, ''))).toBe(true)
    expect(outcomeUnknown(axiosFailure(500, authBody.internal))).toBe(false)
    expect(outcomeUnknown(axiosFailure(409, authBody.mfaNotOn))).toBe(false)
  })
})
