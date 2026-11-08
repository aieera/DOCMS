// The sign-in MFA calls that wait on SMTP or Twilio (the starts) and the session check stop after
// 20 s (server review C4): the server sets no deadline on either sender. The verifies get no bound:
// one that times out here may still have signed in on the server.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../client'
import {
  MFA_START_TIMEOUT_MS, listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP,
  verifyEmailOTP, verifyPushChallenge, verifySMSOTP,
} from '../mfa'

afterEach(() => vi.restoreAllMocks())

function spyPost() {
  return vi.spyOn(api, 'post').mockResolvedValue({ data: { methods: [], challenge_id: 'ch-1', user: {} } })
}

describe('MFA sign-in call bounds', () => {
  it.each([
    ['/auth/mfa/methods', () => listEnrolledMethodsByMFASession('tok')],
    ['/auth/mfa/email/start', () => startEmailOTP('tok')],
    ['/auth/mfa/sms/start', () => startSMSOTP('tok')],
    ['/auth/mfa/push/start', () => startPushChallenge('tok')],
  ] as const)('%s stops waiting after 20 s, silently', async (path, call) => {
    const post = spyPost()
    await call()
    expect(MFA_START_TIMEOUT_MS).toBe(20_000)
    expect(post).toHaveBeenCalledWith(path, { mfa_session_token: 'tok' }, { suppressErrorToast: true, timeout: 20_000 })
  })

  it.each([
    ['/auth/mfa/email/verify', () => verifyEmailOTP('tok', '123456')],
    ['/auth/mfa/sms/verify', () => verifySMSOTP('tok', '123456')],
    ['/auth/mfa/push/verify', () => verifyPushChallenge('tok', 'ch-1', 'ack')],
  ] as const)('%s has no bound of its own', async (path, call) => {
    const post = spyPost()
    await call()
    expect(post.mock.calls[0][0]).toBe(path)
    expect(post.mock.calls[0][2]).toEqual({ suppressErrorToast: true })
  })
})
