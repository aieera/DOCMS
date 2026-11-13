// The one "refused because held" rule (B-M8) and the localized message for it (B-M4): decided by
// the body, in both wire shapes, never by the status alone (the licence gate also answers 423).
import i18n from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'
import { heldKind, heldMessage, isHeldRefusal, lifecycleErrorMessage, redactionErrorMessage, refusalMessage } from '../refusals'

const failure = (status: number, data: unknown) => ({ isAxiosError: true, response: { status, data } })

const HOLD_423 = failure(423, { type: 'LEGAL_HOLD', message: 'document is under legal hold' })
const RECORD_423 = failure(423, { type: 'RECORD_DECLARED', message: 'document is a declared record; immutable until disposition' })
const WORM_423 = failure(423, { type: 'WORM_LOCKED', message: 'document is WORM-locked until its retention date' })
const HOLD_400 = failure(400, { code: 9, message: 'document is under legal hold' })
const RECORD_400 = failure(400, { code: 9, message: 'RECORD_DECLARED: document is a declared record; immutable until disposition' })
const WORM_400 = failure(400, { code: 9, message: 'document is WORM-locked until its retention date' })
const LICENCE_423 = failure(423, { error: { code: 'license_locked', message: 'License expired: writes are disabled' } })

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('heldKind / isHeldRefusal', () => {
  it('reads the REST envelope’s type', () => {
    expect(heldKind(HOLD_423)).toBe('legal_hold')
    expect(heldKind(RECORD_423)).toBe('record')
    expect(heldKind(WORM_423)).toBe('worm')
  })

  it('reads the grpc-gateway message, whatever the status', () => {
    expect(heldKind(HOLD_400)).toBe('legal_hold')
    expect(heldKind(RECORD_400)).toBe('record')
    expect(heldKind(WORM_400)).toBe('worm')
    expect(heldKind(failure(423, { error: 'Document is under legal hold' }))).toBe('legal_hold')
  })

  it('is not fooled by the licence gate’s 423, a plain 423, or anything that is not a response', () => {
    expect(heldKind(LICENCE_423)).toBeNull()
    expect(heldKind(failure(423, {}))).toBeNull()
    expect(heldKind(failure(409, { type: 'CONFLICT', message: 'conflict' }))).toBeNull()
    expect(heldKind(new Error('Network Error'))).toBeNull()
    expect(heldKind(undefined)).toBeNull()
    expect(isHeldRefusal(LICENCE_423)).toBe(false)
    expect(isHeldRefusal(WORM_423)).toBe(true)
  })
})

describe('heldMessage / refusalMessage', () => {
  it('says each refusal in the user’s language', async () => {
    expect(heldMessage(HOLD_423)).toBe('This document is under legal hold.')
    expect(heldMessage(RECORD_423)).toBe("This document is a declared record. It can't change until its disposition.")
    expect(heldMessage(WORM_400)).toBe('This document is WORM-locked until its retention date.')
    i18n.addResourceBundle('ar', 'common', arCommon)
    await i18n.changeLanguage('ar')
    expect(heldMessage(HOLD_400)).toBe(arCommon.errors.legal_hold)
    expect(heldMessage(RECORD_423)).toBe(arCommon.errors.record_declared)
    expect(heldMessage(WORM_423)).toBe(arCommon.errors.worm_locked)
  })

  it('gives anything else the server’s reason, else the fallback', () => {
    expect(refusalMessage(RECORD_423, 'fallback')).toBe("This document is a declared record. It can't change until its disposition.")
    expect(refusalMessage(LICENCE_423, 'fallback')).toMatch(/License expired/)
    expect(refusalMessage(failure(500, { error: 'boom' }), 'fallback')).toBe('Boom')
    expect(refusalMessage(failure(502, ''), 'fallback')).toBe('fallback')
    expect(refusalMessage(new Error('x'), 'fallback')).toBe('fallback')
  })
})

// Hand-back decision 4: while an approval workflow run is deciding a document, the server refuses a
// direct approve or reject with 409 WORKFLOW_ACTIVE. The viewer's Withdraw is one such call, and the
// message must point to the approval task, not read the 409 as "upload a file first".
describe('lifecycleErrorMessage while a workflow decides', () => {
  const REST = failure(409, { type: 'WORKFLOW_ACTIVE', message: 'an approval workflow is running for this document' })
  const GATEWAY = failure(409, {
    code: 10,
    message: 'an approval workflow is running for this document: its approvers decide it from their approval task',
  })

  it('points to the approval task, on either route and in either language', async () => {
    const en = 'An approval workflow is running for this document. Its approvers decide it from their approval task, on the Workflow tab or in My tasks.'
    expect(lifecycleErrorMessage(REST, 'fallback')).toBe(en)
    expect(lifecycleErrorMessage(GATEWAY, 'fallback')).toBe(en)
    i18n.addResourceBundle('ar', 'common', arCommon)
    await i18n.changeLanguage('ar')
    expect(lifecycleErrorMessage(REST, 'fallback')).toBe(arCommon.errors.workflow_active)
  })

  it('still reads any other 409 as before', () => {
    expect(lifecycleErrorMessage(failure(409, { type: 'CONFLICT', message: 'conflict' }), 'fallback')).toBe(
      'Upload a file before submitting it for approval.',
    )
  })
})

describe('lifecycleErrorMessage / redactionErrorMessage', () => {
  it('localize a record or a WORM lock as well as a hold', () => {
    expect(lifecycleErrorMessage(RECORD_400, 'fallback')).toBe("This document is a declared record. It can't change until its disposition.")
    expect(redactionErrorMessage(WORM_423, 'fallback')).toBe('This document is WORM-locked until its retention date.')
    expect(redactionErrorMessage(HOLD_400, 'fallback')).toBe('This document is under legal hold.')
  })

  it('redaction reads a vanished document or version as its own conflict, on either route', () => {
    const sentence = 'This document or its version changed. Reload it, then try again.'
    const rest = failure(400, { type: 'INVALID_REFERENCE', message: 'referenced item does not exist' })
    const gateway = failure(400, { code: 3, message: 'INVALID_REFERENCE: referenced item does not exist' })
    expect(redactionErrorMessage(rest, 'fallback')).toBe(sentence)
    expect(redactionErrorMessage(gateway, 'fallback')).toBe(sentence)
  })

  it('read a 409 each their own way', () => {
    const conflict = failure(409, { type: 'CONFLICT', message: 'conflict' })
    expect(lifecycleErrorMessage(conflict, 'fallback')).toBe('Upload a file before submitting it for approval.')
    expect(redactionErrorMessage(conflict, 'fallback')).toBe('This document or its version changed. Reload it, then try again.')
  })
})
