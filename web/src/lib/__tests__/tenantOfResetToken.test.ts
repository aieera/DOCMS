import { describe, it, expect } from 'vitest'

import { tenantOfResetToken } from '../tenantHint'

const TENANT = '019a5c1e-0000-7000-8000-000000000002'
const SECRET = '8f3a'.repeat(16)

describe('tenantOfResetToken', () => {
  it('reads the tenant id before the dot of "<tenant_id>.<secret>"', () => {
    expect(tenantOfResetToken(`${TENANT}.${SECRET}`)).toBe(TENANT)
  })

  it('reads an upper-case id as it stands', () => {
    expect(tenantOfResetToken(`${TENANT.toUpperCase()}.${SECRET}`)).toBe(TENANT.toUpperCase())
  })

  it.each([
    ['an empty token', ''],
    ['a token with no dot: all of it would be the secret', SECRET],
    ['a prefix that is no uuid', `acme.${SECRET}`],
    ['a dot first', `.${SECRET}`],
    ['a uuid with something after it before the dot', `${TENANT}x.${SECRET}`],
  ])('gives null for %s, so nothing but a tenant id is ever sent', (_name, token) => {
    expect(tenantOfResetToken(token)).toBeNull()
  })
})
