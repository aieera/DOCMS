import { describe, it, expect } from 'vitest'
import type { LoginSearch } from '@/components/auth/signInTypes'
import { Route } from '../login'

const validate = (Route.options as unknown as {
  validateSearch: (s: Record<string, unknown>) => LoginSearch
}).validateSearch

// L-12: the login route validates ?redirect= to a relative path only.
describe('login ?redirect= (L-12)', () => {
  it('keeps a relative redirect', () => {
    expect(validate({ redirect: '/protected/c-1?lt=x' })).toEqual({ redirect: '/protected/c-1?lt=x' })
  })

  it('drops an off-site redirect', () => {
    expect(validate({ redirect: 'https://evil.example' })).toEqual({ redirect: undefined })
    expect(validate({ redirect: '//evil.example' })).toEqual({ redirect: undefined })
  })
})

// PF-16: a link can only name a tenant by a slug-shaped value, and can only ask for the two single
// sign-on kinds the sign-in page offers. Anything else is dropped here, before any component reads it.
describe('login ?tenant= and ?sso= (PF-16)', () => {
  it('keeps a slug-shaped tenant with a known sso kind', () => {
    expect(validate({ tenant: 'globex', sso: 'oidc' })).toEqual({ tenant: 'globex', sso: 'oidc' })
    expect(validate({ tenant: 'globex', sso: 'saml' }).sso).toBe('saml')
  })

  it('drops a tenant that is not a slug, and an unknown sso kind', () => {
    const v = validate({ tenant: '<x>', sso: 'ldap' })
    expect(v.tenant).toBeUndefined()
    expect(v.sso).toBeUndefined()
  })

  it('drops values that are not strings, and a slug that is too long or starts with a symbol', () => {
    expect(validate({ tenant: ['globex'], sso: ['oidc'] })).toEqual({})
    expect(validate({ tenant: 'a'.repeat(64) }).tenant).toBeUndefined()
    expect(validate({ tenant: '-globex' }).tenant).toBeUndefined()
    expect(validate({ tenant: 'a'.repeat(63) }).tenant).toBe('a'.repeat(63))
  })

  it('does not accept sso under another casing or with padding', () => {
    expect(validate({ sso: 'OIDC' }).sso).toBeUndefined()
    expect(validate({ sso: ' saml' }).sso).toBeUndefined()
  })

  it('keeps redirect, tenant and sso independently', () => {
    expect(validate({ redirect: 'https://evil.example', tenant: 'globex', sso: 'oidc' })).toEqual({
      tenant: 'globex',
      sso: 'oidc',
    })
    expect(validate({ redirect: '/documents', tenant: '<x>' })).toEqual({ redirect: '/documents' })
  })
})
