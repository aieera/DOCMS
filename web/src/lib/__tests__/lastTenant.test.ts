import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import { getLastTenant, LAST_TENANT_KEY, resolveInitialTenant, setLastTenant } from '../lastTenant'
import { tenantFromSearch, tenantHint, TENANT_SLUG_RE } from '../tenantHint'

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const throwOn = (method: 'getItem' | 'setItem') =>
  vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new DOMException('denied', 'SecurityError')
  })

describe('TENANT_SLUG_RE (PF-16: the one slug pattern)', () => {
  it.each(['acme', 'a', 'Acme-2', 'a.b', 'a_b', '0x', 'a'.repeat(63)])('accepts %s', (slug) => {
    expect(TENANT_SLUG_RE.test(slug)).toBe(true)
    expect(tenantHint(slug)).toBe(slug)
  })

  it.each(['', '.a', '-a', '_a', 'a b', 'a/b', '../x', '<x>', 'a\n', 'مؤسسة', 'a'.repeat(64)])('refuses %j', (slug) => {
    expect(TENANT_SLUG_RE.test(slug)).toBe(false)
    expect(tenantHint(slug)).toBeUndefined()
  })

  it('tenantHint refuses anything that is not a string', () => {
    expect(tenantHint(42)).toBeUndefined()
    expect(tenantHint(undefined)).toBeUndefined()
  })
})

// The router JSON-parses search values: `?tenant=2024` reaches validateSearch as the number 2024.
describe('tenantFromSearch', () => {
  it('reads an integer back as its digits, then applies the slug rule', () => {
    expect(tenantFromSearch(2024)).toBe('2024')
    expect(tenantFromSearch(0)).toBe('0')
    expect(tenantFromSearch(-5)).toBeUndefined() // "-5" starts with a symbol
  })

  it('drops every other non-string, a number that does not round-trip included', () => {
    expect(tenantFromSearch(1.5)).toBeUndefined()
    expect(tenantFromSearch(2 ** 60)).toBeUndefined()
    expect(tenantFromSearch(true)).toBeUndefined()
    expect(tenantFromSearch(null)).toBeUndefined()
    expect(tenantFromSearch(['acme'])).toBeUndefined()
  })

  it('treats a string as tenantHint does', () => {
    expect(tenantFromSearch('globex')).toBe('globex')
    expect(tenantFromSearch('a b')).toBeUndefined()
  })
})

describe('last tenant storage', () => {
  it('uses the one agreed key', () => {
    expect(LAST_TENANT_KEY).toBe('sedoc.lastTenant')
  })

  it('reads back what was written', () => {
    setLastTenant('globex')
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
    expect(getLastTenant()).toBe('globex')
  })

  it('ignores a stored value that is not a slug', () => {
    localStorage.setItem(LAST_TENANT_KEY, '<x>')
    expect(getLastTenant()).toBeNull()
  })

  it.each(['<x>', '', '   ', '../x', 'a b'])('writes nothing for %j, leaving the stored tenant alone', (bad) => {
    setLastTenant('acme')
    setLastTenant(bad)
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('acme')
  })

  it('stores a slug without the spaces the server forgives', () => {
    setLastTenant(' acme ')
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('acme')
  })

  it('survives storage that throws', () => {
    throwOn('getItem')
    throwOn('setItem')
    expect(getLastTenant()).toBeNull()
    expect(() => setLastTenant('globex')).not.toThrow()
  })
})

describe('resolveInitialTenant', () => {
  it('prefers the link over everything', () => {
    setLastTenant('acme')
    expect(resolveInitialTenant('globex', 'initech')).toEqual({ slug: 'globex', source: 'query' })
  })

  it.each([['../x'], ['a'.repeat(64)], [''], [42]])('ignores the query %j and falls back to the stored tenant', (query) => {
    setLastTenant('acme')
    expect(resolveInitialTenant(query, 'initech')).toEqual({ slug: 'acme', source: 'last' })
  })

  it('falls back to the configured tenant when storage throws', () => {
    throwOn('getItem')
    expect(resolveInitialTenant(undefined, 'acme')).toEqual({ slug: 'acme', source: 'default' })
  })

  it('ignores a stored value that is not a slug', () => {
    localStorage.setItem(LAST_TENANT_KEY, '<x>')
    expect(resolveInitialTenant(undefined, 'acme')).toEqual({ slug: 'acme', source: 'default' })
  })

  it('validates the configured tenant too', () => {
    expect(resolveInitialTenant(undefined, 'not a slug')).toEqual({ slug: '', source: 'none' })
  })

  it('reads VITE_DEFAULT_TENANT by default', () => {
    vi.stubEnv('VITE_DEFAULT_TENANT', 'configured')
    expect(resolveInitialTenant(undefined)).toEqual({ slug: 'configured', source: 'default' })
  })

  it('is empty when nothing is known', () => {
    // web/.env.local may set a default for local dev (spec SP6 3): this case is the deployment without one.
    vi.stubEnv('VITE_DEFAULT_TENANT', '')
    expect(resolveInitialTenant(undefined)).toEqual({ slug: '', source: 'none' })
  })
})
