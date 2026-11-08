import { describe, it, expect } from 'vitest'

import enCommon from '../../../public/locales/en/common.json'
import arCommon from '../../../public/locales/ar/common.json'
import enDocuments from '../../../public/locales/en/documents.json'
import arDocuments from '../../../public/locales/ar/documents.json'
import enAuth from '../../../public/locales/en/auth.json'
import arAuth from '../../../public/locales/ar/auth.json'

// The en and ar `common` and `auth` catalogues must name the same strings. Plural keys
// differ by design (en ships `_one`/`_other`, ar the six CLDR forms), so they
// are compared by base key with the plural suffix stripped. A key added to
// one catalogue only renders the English fallback (or the raw key) to the
// other language's readers. `npm run i18n:check` points at a script that does
// not exist, so this test is the catalogue check.
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/

function leafKeys(node: unknown, prefix = ''): string[] {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return [prefix]
  return Object.entries(node as Record<string, unknown>)
    .flatMap(([k, v]) => leafKeys(v, prefix ? `${prefix}.${k}` : k))
}
const baseKeys = (catalogue: unknown) => new Set(leafKeys(catalogue).map((k) => k.replace(PLURAL_SUFFIX, '')))

// `common` is the shared words and the settings pages; `auth` is sign-in, MFA, invite, forgot and
// reset password (SP6). The size check differs: `common` is large enough to prove the walk reads
// nested keys, while `auth` only has to be non-empty.
describe.each([
  ['common', enCommon, arCommon, 1000],
  ['auth', enAuth, arAuth, 0],
] as const)('en/ar %s catalogue parity', (_name, enCat, arCat, minKeys) => {
  const en = baseKeys(enCat)
  const ar = baseKeys(arCat)

  it('has every en key in ar (plural suffixes stripped)', () => {
    expect([...en].filter((k) => !ar.has(k))).toEqual([])
  })

  it('has every ar key in en (plural suffixes stripped)', () => {
    expect([...ar].filter((k) => !en.has(k))).toEqual([])
  })

  it('is not vacuous', () => {
    expect(en.size).toBeGreaterThan(minKeys)
  })
})

it('collapses plural suffixes to one base key', () => {
  expect(baseKeys({ a: { b_one: '', b_other: '' }, c: '' })).toEqual(new Set(['a.b', 'c']))
})

// SP4 moved the document viewer's strings into the `documents` namespace (`viewer.*`), a bundle
// of its own that the `common` check above does not read.
describe('en/ar documents catalogue parity', () => {
  const en = baseKeys(enDocuments)
  const ar = baseKeys(arDocuments)

  it('has every en key in ar (plural suffixes stripped)', () => {
    expect([...en].filter((k) => !ar.has(k))).toEqual([])
  })

  it('has every ar key in en (plural suffixes stripped)', () => {
    expect([...ar].filter((k) => !en.has(k))).toEqual([])
  })

  it('is not vacuous', () => {
    expect(en.size).toBeGreaterThan(0)
  })
})

/**
 * Keys written twice in one object of a catalogue's raw text, as dotted paths. A JSON import (and
 * i18next) keeps only the last of them, silently, so this reads the text itself: a three-way merge
 * once produced duplicates that every other check passed.
 */
function duplicateKeys(text: string): string[] {
  const found: string[] = []
  const stack: { path: string; keys: Set<string> | null; last: string | null }[] = []
  const join = (path: string, key: string) => (path ? `${path}.${key}` : key)
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      let j = i + 1
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      const value = text.slice(i + 1, j)
      i = j + 1
      while (/\s/.test(text[i] ?? '')) i += 1
      const top = stack[stack.length - 1]
      if (text[i] === ':' && top?.keys) {
        if (top.keys.has(value)) found.push(join(top.path, value))
        top.keys.add(value)
        top.last = value
      }
    } else if (ch === '{' || ch === '[') {
      const top = stack[stack.length - 1]
      const path = top ? (top.keys && top.last !== null ? join(top.path, top.last) : top.path) : ''
      stack.push({ path, keys: ch === '{' ? new Set() : null, last: null })
      i += 1
    } else {
      if (ch === '}' || ch === ']') stack.pop()
      i += 1
    }
  }
  return found
}

describe('duplicate keys', () => {
  const raw = import.meta.glob('../../../public/locales/*/*.json', { query: '?raw', import: 'default', eager: true })

  it('finds a key written twice, at any depth, and only then', () => {
    expect(duplicateKeys('{"a": {"b": "1", "c": "x\\"y", "b": "2"}, "d": [{"e": 1}], "a2": {"b": ""}}')).toEqual(['a.b'])
    expect(duplicateKeys('{"on": "x", "off": "y", "settings": {"on": "z"}}')).toEqual([])
  })

  it('reads every catalogue', () => {
    expect(Object.keys(raw).length).toBeGreaterThanOrEqual(8)
  })

  it.each(Object.entries(raw))('has none in %s', (_path, text) => {
    expect(duplicateKeys(text as string)).toEqual([])
  })
})
