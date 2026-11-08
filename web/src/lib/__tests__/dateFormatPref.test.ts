// The per-device date format: kept in localStorage under one key, read once per page, and never
// worse than "automatic" when the storage is missing, throws or holds something else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The module caches the value it read, so each test loads a fresh copy.
async function load() {
  vi.resetModules()
  return import('@/lib/dateFormatPref')
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('getDateFormatPref', () => {
  it('is automatic when nothing is stored', async () => {
    const { getDateFormatPref } = await load()
    expect(getDateFormatPref()).toBe('auto')
  })

  it('reads each of the three values', async () => {
    for (const value of ['auto', 'dmy', 'iso'] as const) {
      window.localStorage.setItem('sedoc.dateFormat', value)
      const { getDateFormatPref } = await load()
      expect(getDateFormatPref()).toBe(value)
    }
  })

  it('is automatic when the stored value is not one of them', async () => {
    window.localStorage.setItem('sedoc.dateFormat', 'xyz')
    const { getDateFormatPref } = await load()
    expect(getDateFormatPref()).toBe('auto')
  })

  it('is automatic when reading the storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const { getDateFormatPref } = await load()
    expect(getDateFormatPref()).toBe('auto')
  })

  it('reads the storage once: a later call comes from the cache', async () => {
    window.localStorage.setItem('sedoc.dateFormat', 'dmy')
    const { getDateFormatPref } = await load()
    expect(getDateFormatPref()).toBe('dmy')
    const read = vi.spyOn(Storage.prototype, 'getItem')
    expect(getDateFormatPref()).toBe('dmy')
    expect(getDateFormatPref()).toBe('dmy')
    expect(read).not.toHaveBeenCalled()
  })

  it('picks up a change made in another tab', async () => {
    window.localStorage.setItem('sedoc.dateFormat', 'dmy')
    const { getDateFormatPref } = await load()
    expect(getDateFormatPref()).toBe('dmy')
    window.localStorage.setItem('sedoc.dateFormat', 'iso')
    window.dispatchEvent(new StorageEvent('storage', { key: 'sedoc.dateFormat', storageArea: window.sessionStorage }))
    expect(getDateFormatPref()).toBe('dmy')
    window.dispatchEvent(new StorageEvent('storage', { key: 'sedoc.dateFormat', storageArea: window.localStorage }))
    expect(getDateFormatPref()).toBe('iso')
  })
})

describe('setDateFormatPref', () => {
  it('stores the value and returns it from the next read', async () => {
    const { getDateFormatPref, setDateFormatPref } = await load()
    setDateFormatPref('iso')
    expect(getDateFormatPref()).toBe('iso')
    expect(window.localStorage.getItem('sedoc.dateFormat')).toBe('iso')
  })

  it('still applies for this page when writing the storage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const { getDateFormatPref, setDateFormatPref } = await load()
    expect(() => setDateFormatPref('iso')).not.toThrow()
    expect(getDateFormatPref()).toBe('iso')
  })
})
