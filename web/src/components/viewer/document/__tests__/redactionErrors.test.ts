// What a refused redaction says (fix round 1, M2): the lifecycle rules for a hold and the licence
// gate, decided by the body, but a 409 is about the document or its version, not "upload a file".
import { describe, expect, it } from 'vitest'

import { lifecycleErrorMessage, redactionErrorMessage } from '../submitState'

const failure = (status: number, data: unknown) => ({ isAxiosError: true, response: { status, data } })

describe('redactionErrorMessage', () => {
  it('says the document is held, from the body (423 LEGAL_HOLD, or a 400 that says so)', () => {
    expect(redactionErrorMessage(failure(423, { type: 'LEGAL_HOLD', message: 'document is under legal hold' }), 'fallback')).toBe(
      'This document is under legal hold.',
    )
    expect(redactionErrorMessage(failure(400, { code: 9, message: 'document is under legal hold' }), 'fallback')).toBe(
      'This document is under legal hold.',
    )
  })

  it('passes the licence gate’s own sentence through', () => {
    const text = redactionErrorMessage(failure(423, { error: { code: 'license_locked', message: 'License expired' } }), 'fallback')
    expect(text).toMatch(/License expired/)
  })

  it('reads a 409 as the document or version having changed, unlike Submit', () => {
    const conflict = failure(409, { type: 'CONFLICT', message: 'conflict' })
    expect(redactionErrorMessage(conflict, 'fallback')).toBe('This document or its version changed. Reload it, then try again.')
    expect(lifecycleErrorMessage(conflict, 'fallback')).not.toBe(redactionErrorMessage(conflict, 'fallback'))
  })

  it("gives anything else the server's reason, else the fallback", () => {
    expect(redactionErrorMessage(failure(500, { error: 'worker offline' }), 'fallback')).toBe('Worker offline')
    expect(redactionErrorMessage(failure(502, ''), 'fallback')).toBe('fallback')
    expect(redactionErrorMessage(new Error('boom'), 'fallback')).toBe('fallback')
  })
})
