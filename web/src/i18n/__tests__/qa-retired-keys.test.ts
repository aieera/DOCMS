import { describe, expect, it } from 'vitest'

import enCommon from '../../../public/locales/en/common.json'
import arCommon from '../../../public/locales/ar/common.json'

// Keys the QA fix wave (2026-11-04) left without a reader (review seat Y M11): the Ask page's old
// fixed example questions and send hint (the suggestions now come from the reader's documents and
// one ComposerHint serves both composers), the dashboard card's own hint, and the Reports preset
// renamed to `preset_storage_by_format`. The unused-key checker (trash-keys.test.ts) reads the en
// catalogue, covers only some of these namespaces, and passes a key that comes back with a reader,
// so this pins them retired in both catalogues.
const RETIRED = [
  'ask.examples.q2',
  'ask.examples.q3',
  'ask.examples.q4',
  'ask.send_hint',
  'dashboard.ask.hint',
  'reports.preset_storage',
] as const

const has = (catalogue: unknown, path: string): boolean => {
  let node: unknown = catalogue
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object' || !(key in node)) return false
    node = (node as Record<string, unknown>)[key]
  }
  return true
}

describe('retired QA-wave keys', () => {
  it.each(RETIRED)('%s is gone from en and ar', (path) => {
    expect(has(enCommon, path)).toBe(false)
    expect(has(arCommon, path)).toBe(false)
  })

  it('keeps the keys that are still read beside them', () => {
    for (const path of ['ask.examples.q1', 'dashboard.ask.label', 'reports.preset_storage_by_format']) {
      expect(has(enCommon, path), path).toBe(true)
      expect(has(arCommon, path), path).toBe(true)
    }
  })
})
