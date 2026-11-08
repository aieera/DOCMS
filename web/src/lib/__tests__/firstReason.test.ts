import { describe, expect, it } from 'vitest'

import { firstReason } from '../firstReason'

const refusal = (message: string) => ({ response: { data: { message } } })

describe('firstReason', () => {
  it('is null until a call gives a reason', () => {
    const reason = firstReason()
    expect(reason.value).toBeNull()
    reason.note(new Error('network'))
    expect(reason.value).toBeNull()
  })

  it('keeps the reason of the first call that gave one', () => {
    const reason = firstReason()
    reason.note(new Error('network'))
    reason.note(refusal('Folder is on legal hold'))
    reason.note(refusal('a later refusal'))
    expect(reason.value).toBe('Folder is on legal hold')
  })
})
