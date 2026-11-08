import { describe, it, expect, afterAll } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'

import { sortWorkspaces } from '../workspaceSort'
import arCommon from '../../../public/locales/ar/common.json'

type W = { id: string; name: string; document_count: number | string; created_at: string }
const ws = (id: string, name: string, docs: number | string, created: string): W =>
  ({ id, name, document_count: docs, created_at: created })
const ids = (list: { id: string }[]) => list.map((w) => w.id)

const A = ws('a', 'Alpha', 5, '2026-01-01T00:00:00Z')
const B = ws('b', 'Bravo', 2, '2026-03-01T00:00:00Z')
const C = ws('c', 'Charlie', 9, '2026-02-01T00:00:00Z')

describe('sortWorkspaces', () => {
  it('newest puts the latest created_at first, oldest the reverse', () => {
    expect(ids(sortWorkspaces([A, B, C] as never, 'newest'))).toEqual(['b', 'c', 'a'])
    expect(ids(sortWorkspaces([B, C, A] as never, 'oldest'))).toEqual(['a', 'c', 'b'])
  })

  it('docs compares counts as numbers, not strings ("10" before "9")', () => {
    const nine = ws('nine', 'Nine', '9', '2026-01-01T00:00:00Z')
    const ten = ws('ten', 'Ten', '10', '2026-01-02T00:00:00Z')
    expect(ids(sortWorkspaces([nine, ten] as never, 'docs'))).toEqual(['ten', 'nine'])
  })

  it('ties fall back to the newer created_at first', () => {
    const old = ws('old', 'Same', 3, '2026-01-01T00:00:00Z')
    const fresh = ws('fresh', 'Same', 3, '2026-05-01T00:00:00Z')
    expect(ids(sortWorkspaces([old, fresh] as never, 'docs'))).toEqual(['fresh', 'old'])
    expect(ids(sortWorkspaces([old, fresh] as never, 'name'))).toEqual(['fresh', 'old'])
  })

  it('name sorts accented Latin names with their base letters', () => {
    const list = [
      ws('z', 'Zebra', 0, '2026-01-01T00:00:00Z'),
      ws('ae', 'Äpfel', 0, '2026-01-01T00:00:00Z'),
      ws('ap', 'Apfel', 0, '2026-01-01T00:00:00Z'),
      ws('b', 'Banane', 0, '2026-01-01T00:00:00Z'),
    ]
    // A code-point sort would put Äpfel after Zebra.
    expect(ids(sortWorkspaces(list as never, 'name'))).toEqual(['ap', 'ae', 'b', 'z'])
  })

  it('returns a new array and leaves the input alone', () => {
    const input = [A, B, C]
    const out = sortWorkspaces(input as never, 'newest')
    expect(out).not.toBe(input)
    expect(ids(input)).toEqual(['a', 'b', 'c'])
  })

  describe('under Arabic', () => {
    afterAll(async () => {
      await act(async () => { await i18n.changeLanguage('en') })
    })

    it('name collates Arabic names in alphabet order', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => { await i18n.changeLanguage('ar') })
      const list = [
        ws('y', 'ياسمين', 0, '2026-01-01T00:00:00Z'),
        ws('b', 'بيان', 0, '2026-01-01T00:00:00Z'),
        ws('a', 'أحمد', 0, '2026-01-01T00:00:00Z'),
      ]
      expect(ids(sortWorkspaces(list as never, 'name'))).toEqual(['a', 'b', 'y'])
    })
  })
})
