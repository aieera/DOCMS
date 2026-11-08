import { describe, it, expect, beforeAll } from 'vitest'
import i18n from 'i18next'

import enCommon from '../../../public/locales/en/common.json'
import arCommon from '../../../public/locales/ar/common.json'
import enDocuments from '../../../public/locales/en/documents.json'
import arDocuments from '../../../public/locales/ar/documents.json'
import enAuth from '../../../public/locales/en/auth.json'
import arAuth from '../../../public/locales/ar/auth.json'
import { isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'

// SP2 plural strings (spec §5.8 to §8.8) and SP3's `explorer.*` (PF-17): English
// carries `_one`/`_other`, Arabic all six CLDR forms. A missing Arabic form is
// not a type error and not a parity failure (catalogue-parity strips the
// suffix), it just prints the key for that count, so this test reads the forms
// themselves. SP3 later tasks add their namespaces here (`browse`); its final wave adds
// `documents` (the share toast counts people) and `upload`. SP5 adds the three knowledge pages
// (`ask`, `clauses`, `reports`) once, so no later task has to touch this list (PF-16).
const NAMESPACES = [
  'workspaces', 'tasks', 'trash', 'shared', 'people', 'explorer', 'tags', 'documents', 'upload',
  'ask', 'clauses', 'reports',
] as const

const AR_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const
const EN_FORMS = ['one', 'other'] as const
const PLURAL_SUFFIX = new RegExp(`_(${AR_FORMS.join('|')})$`)

// Single-string keys whose names happen to end in a CLDR category. The spec
// names them (§7.8) and nothing reads them as a plural: `restored_one` is
// "Restored “{{name}}”" for exactly one item and `purged_many` is the
// "Permanently deleted X of Y" summary. They are not pairs.
const LITERAL_KEYS = new Set(['trash.restored_one', 'trash.purged_many'])

type Catalogue = Record<string, unknown>

/**
 * Plural groups of one namespace, at any depth: base path -> the forms present (e.g. 'n_items' ->
 * ['one', 'other'], or 'move.title' for `explorer.move.title_one`). The SP2 namespaces are flat;
 * `explorer` groups its keys (`move`, `toast`, ...), and its plurals sit one level down.
 */
function pluralGroups(catalogue: Catalogue, ns: string): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  const walk = (node: Record<string, unknown>, path: string) => {
    for (const [key, value] of Object.entries(node)) {
      const full = path ? `${path}.${key}` : key
      if (value !== null && typeof value === 'object') {
        walk(value as Record<string, unknown>, full)
        continue
      }
      if (LITERAL_KEYS.has(`${ns}.${full}`)) continue
      const m = PLURAL_SUFFIX.exec(key)
      if (!m) continue
      const base = full.slice(0, -m[0].length)
      groups.set(base, [...(groups.get(base) ?? []), m[1]])
    }
  }
  walk((catalogue[ns] ?? {}) as Record<string, unknown>, '')
  return groups
}

/** `ns.base: missing zero, two` for every plural group that lacks a required form. */
function incompletePlurals(catalogue: Catalogue, namespaces: readonly string[], forms: readonly string[]): string[] {
  return namespaces.flatMap((ns) =>
    [...pluralGroups(catalogue, ns)].flatMap(([base, present]) => {
      const missing = forms.filter((f) => !present.includes(f))
      return missing.length ? [`${ns}.${base}: missing ${missing.join(', ')}`] : []
    }),
  )
}

/** English plural bases that Arabic does not carry as a plural at all. */
function pluralsMissingInArabic(en: Catalogue, ar: Catalogue, namespaces: readonly string[]): string[] {
  return namespaces.flatMap((ns) => {
    const arBases = pluralGroups(ar, ns)
    return [...pluralGroups(en, ns).keys()].filter((b) => !arBases.has(b)).map((b) => `${ns}.${b}`)
  })
}

describe('SP2 plural strings in the real catalogues', () => {
  it('has all six forms for every Arabic plural', () => {
    expect(incompletePlurals(arCommon, NAMESPACES, AR_FORMS)).toEqual([])
  })

  it('has _one and _other for every English plural', () => {
    expect(incompletePlurals(enCommon, NAMESPACES, EN_FORMS)).toEqual([])
  })

  it('carries every English plural as a plural in Arabic', () => {
    expect(pluralsMissingInArabic(enCommon, arCommon, NAMESPACES)).toEqual([])
  })

  it('is not vacuous: the SP2 namespaces hold plurals in both languages', () => {
    for (const cat of [enCommon, arCommon] as Catalogue[]) {
      for (const ns of ['workspaces', 'trash', 'explorer']) {
        expect(pluralGroups(cat, ns).size, ns).toBeGreaterThan(0)
      }
    }
    expect([...pluralGroups(arCommon, 'workspaces').get('n_workspaces') ?? []].sort()).toEqual([...AR_FORMS].sort())
    // ...and a nested one is read as a plural, not skipped as a section.
    expect([...pluralGroups(arCommon, 'explorer').get('move.title') ?? []].sort()).toEqual([...AR_FORMS].sort())
    expect([...pluralGroups(enCommon, 'explorer').get('toast.moved') ?? []].sort()).toEqual([...EN_FORMS].sort())
  })
})

// A count-bearing sentence that was a single string (so "1 folders", and an
// Arabic noun stuck in the accusative singular) before it became a plural group.
describe('trash.cleanup_desc agrees with its count', () => {
  // What the page passes: the formatted count, with its "+" isolated when the scan was cut short.
  const figureOf = (count: number) => isolateCount(formatNumber(count), count === 50)

  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  })

  it.each([
    [1, 'soft-deletes 1 folder that contains'],
    [2, 'soft-deletes 2 folders that contain'],
    [50, 'soft-deletes \u206650+\u2069 folders that contain'],
  ])('in English for %i', (count, expected) => {
    const text = i18n.t('trash.cleanup_desc', { count, figure: figureOf(count), plus: count === 50 ? '+' : '', lng: 'en' })
    expect(text).toContain(expected)
  })

  it.each([
    [0, 'حذف 0 مجلد لا يحتوي'],
    [1, 'حذف مجلد واحد لا يحتوي'],
    [2, 'حذف مجلدين لا يحتويان'],
    [3, 'حذف 3 مجلدات لا تحتوي'],
    [10, 'حذف 10 مجلدات لا تحتوي'],
    [11, 'حذف 11 مجلدًا لا يحتوي'],
    [50, 'حذف \u206650+\u2069 مجلدًا لا يحتوي'],
    [100, 'حذف 100 مجلد لا يحتوي'],
  ])('in Arabic for %i', (count, expected) => {
    const text = i18n.t('trash.cleanup_desc', { count, figure: figureOf(count), plus: count === 50 ? '+' : '', lng: 'ar' })
    expect(text).toContain(expected)
  })
})

// The strings SP3's move dialog prints for a count: every Arabic form says the right noun, and
// the figure is printed through formatNumber (`{{count, number}}`) wherever the form shows one.
describe('explorer move strings agree with their count', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('en', 'common', enCommon, true, true)
  })

  it.each([
    [1, 'Move 1 item', 'Moved 1 item'],
    [2, 'Move 2 items', 'Moved 2 items'],
    [1200, 'Move 1,200 items', 'Moved 1,200 items'],
  ])('in English for %i', (count, title, moved) => {
    expect(i18n.t('explorer.move.title', { count, lng: 'en' })).toBe(title)
    expect(i18n.t('explorer.toast.moved', { count, lng: 'en' })).toBe(moved)
  })

  it.each([
    [0, 'نقل 0 عنصر', 'تم نقل 0 عنصر'],
    [1, 'نقل عنصر واحد', 'تم نقل عنصر واحد'],
    [2, 'نقل عنصرين', 'تم نقل عنصرين'],
    [3, 'نقل 3 عناصر', 'تم نقل 3 عناصر'],
    [10, 'نقل 10 عناصر', 'تم نقل 10 عناصر'],
    [11, 'نقل 11 عنصرًا', 'تم نقل 11 عنصرًا'],
    [99, 'نقل 99 عنصرًا', 'تم نقل 99 عنصرًا'],
    [100, 'نقل 100 عنصر', 'تم نقل 100 عنصر'],
  ])('in Arabic for %i', (count, title, moved) => {
    expect(i18n.t('explorer.move.title', { count, lng: 'ar' })).toBe(title)
    expect(i18n.t('explorer.toast.moved', { count, lng: 'ar' })).toBe(moved)
  })

  it('prints the partial-move counts it is given, in both languages', () => {
    const counts = { ok: formatNumber(1), total: formatNumber(3), failed: formatNumber(2) }
    expect(i18n.t('explorer.toast.move_partial', { ...counts, lng: 'en' })).toBe('1 of 3 moved, 2 failed')
    expect(i18n.t('explorer.toast.move_partial', { ...counts, lng: 'ar' })).toBe('تم نقل 1 من 3، وتعذّر نقل 2')
  })
})

// The strings of SP3's command layer (spec §13): every Arabic form says the right noun and prints the
// figure through formatNumber, and the sentences that take pre-formatted counts print them as given.
describe('explorer command strings agree with their count', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('en', 'common', enCommon, true, true)
  })

  const t = (key: string, count: number, lng: 'en' | 'ar') => i18n.t(key, { count, lng })

  it.each([
    [1, 'Delete 1 item?', 'Moved 1 item to Trash', '1 selected item is under legal hold'],
    [2, 'Delete 2 items?', 'Moved 2 items to Trash', '2 selected items are under legal hold'],
    [1200, 'Delete 1,200 items?', 'Moved 1,200 items to Trash', '1,200 selected items are under legal hold'],
  ])('in English for %i', (count, title, deleted, hold) => {
    expect(t('explorer.delete.title', count, 'en')).toBe(title)
    expect(t('explorer.toast.deleted', count, 'en')).toBe(deleted)
    expect(t('explorer.block.legal_hold', count, 'en')).toBe(hold)
  })

  it.each([
    [0, 'حذف 0 عنصر؟', 'تم نقل 0 عنصر إلى المهملات', '0 عنصر محدد خاضع للحجز القانوني'],
    [1, 'حذف عنصر واحد؟', 'تم نقل عنصر واحد إلى المهملات', 'العنصر المحدد خاضع للحجز القانوني'],
    [2, 'حذف عنصرين؟', 'تم نقل عنصرين إلى المهملات', 'العنصران المحددان خاضعان للحجز القانوني'],
    [3, 'حذف 3 عناصر؟', 'تم نقل 3 عناصر إلى المهملات', '3 عناصر محددة خاضعة للحجز القانوني'],
    [10, 'حذف 10 عناصر؟', 'تم نقل 10 عناصر إلى المهملات', '10 عناصر محددة خاضعة للحجز القانوني'],
    [11, 'حذف 11 عنصرًا؟', 'تم نقل 11 عنصرًا إلى المهملات', '11 عنصرًا محددًا خاضعًا للحجز القانوني'],
    [99, 'حذف 99 عنصرًا؟', 'تم نقل 99 عنصرًا إلى المهملات', '99 عنصرًا محددًا خاضعًا للحجز القانوني'],
    [100, 'حذف 100 عنصر؟', 'تم نقل 100 عنصر إلى المهملات', '100 عنصر محدد خاضع للحجز القانوني'],
  ])('in Arabic for %i', (count, title, deleted, hold) => {
    expect(t('explorer.delete.title', count, 'ar')).toBe(title)
    expect(t('explorer.toast.deleted', count, 'ar')).toBe(deleted)
    expect(t('explorer.block.legal_hold', count, 'ar')).toBe(hold)
  })

  it.each([
    [1, 'Moving 1 item…', 'Started 1 download', 'Exported metadata for 1 file', "1 item couldn't be moved back"],
    [2, 'Moving 2 items…', 'Started 2 downloads', 'Exported metadata for 2 files', "2 items couldn't be moved back"],
  ])('the progress and result sentences, in English for %i', (count, moving, started, exported, undo) => {
    expect(t('explorer.toast.moving', count, 'en')).toBe(moving)
    expect(t('explorer.toast.downloads_started', count, 'en')).toBe(started)
    expect(t('explorer.toast.exported', count, 'en')).toBe(exported)
    expect(t('explorer.toast.undo_partial', count, 'en')).toBe(undo)
  })

  it.each([
    [1, 'جارٍ نقل عنصر واحد…', 'بدأ تنزيل ملف واحد', 'تم تصدير البيانات الوصفية لملف واحد', 'تعذّرت إعادة عنصر واحد إلى مكانه'],
    [2, 'جارٍ نقل عنصرين…', 'بدأ تنزيل ملفين', 'تم تصدير البيانات الوصفية لملفين', 'تعذّرت إعادة عنصرين إلى مكانهما'],
    [4, 'جارٍ نقل 4 عناصر…', 'بدأ تنزيل 4 ملفات', 'تم تصدير البيانات الوصفية لـ4 ملفات', 'تعذّرت إعادة 4 عناصر إلى أماكنها'],
    [11, 'جارٍ نقل 11 عنصرًا…', 'بدأ تنزيل 11 ملفًا', 'تم تصدير البيانات الوصفية لـ11 ملفًا', 'تعذّرت إعادة 11 عنصرًا إلى أماكنها'],
    [100, 'جارٍ نقل 100 عنصر…', 'بدأ تنزيل 100 ملف', 'تم تصدير البيانات الوصفية لـ100 ملف', 'تعذّرت إعادة 100 عنصر إلى مكانه'],
  ])('the progress and result sentences, in Arabic for %i', (count, moving, started, exported, undo) => {
    expect(t('explorer.toast.moving', count, 'ar')).toBe(moving)
    expect(t('explorer.toast.downloads_started', count, 'ar')).toBe(started)
    expect(t('explorer.toast.exported', count, 'ar')).toBe(exported)
    expect(t('explorer.toast.undo_partial', count, 'ar')).toBe(undo)
  })

  it('prints the pre-formatted counts it is given, in both languages', () => {
    const progress = { done: formatNumber(3), total: formatNumber(1200) }
    expect(i18n.t('explorer.toast.deleting', { ...progress, lng: 'en' })).toBe('Deleting 3 of 1,200…')
    expect(i18n.t('explorer.toast.deleting', { ...progress, lng: 'ar' })).toBe('جارٍ الحذف: 3 من 1,200…')
    expect(i18n.t('explorer.toast.downloading', { ...progress, lng: 'en' })).toBe('Preparing download 3 of 1,200…')
    expect(i18n.t('explorer.toast.downloading', { ...progress, lng: 'ar' })).toBe('جارٍ تجهيز التنزيل 3 من 1,200…')
    const counts = { ok: formatNumber(1), total: formatNumber(3), failed: formatNumber(2) }
    expect(i18n.t('explorer.toast.delete_partial', { ...counts, lng: 'en' })).toBe('1 of 3 deleted, 2 failed')
    expect(i18n.t('explorer.toast.delete_partial', { ...counts, lng: 'ar' })).toBe('تم حذف 1 من 3، وتعذّر حذف 2')
    expect(i18n.t('explorer.toast.download_partial', { ...counts, lng: 'en' })).toBe('1 of 3 downloads started, 2 failed')
    expect(i18n.t('explorer.toast.download_partial', { ...counts, lng: 'ar' })).toBe('بدأ تنزيل 1 من 3، وتعذّر تنزيل 2')
  })
})

// SP4's document viewer strings live in `documents.json` under `viewer` (PF-4), a different file
// from the `documents` section of common.json checked above. Its plurals (presence, redaction,
// find, versions, ...) carry all six Arabic forms and `{{count, number}}` (PF-2).
/**
 * Paths of the plural leaves (`_one`, `_other`, ...) of one namespace that print a bare `{{count}}`
 * (spaces inside the braces included) instead of `{{count, number}}`. A plural that never shows its
 * count is fine; only the unformatted figure is reported (PF-2).
 */
function bareCountPlurals(catalogue: Catalogue, ns: string): string[] {
  const out: string[] = []
  const walk = (node: unknown, path: string) => {
    if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`)
    } else if (typeof node === 'string' && PLURAL_SUFFIX.test(path) && /\{\{\s*count\s*\}\}/.test(node)) {
      out.push(path)
    }
  }
  walk(catalogue[ns], ns)
  return out
}

// SP6 (PF-45). `auth` is a namespace file of its own, not a key of `common.json`, so listing it in
// NAMESPACES would read an empty object and pass; these wrap the bundle in the shape the helpers walk.
describe('auth.json plural strings', () => {
  const en: Catalogue = { auth: enAuth }
  const ar: Catalogue = { auth: arAuth }

  it('has all six forms for every Arabic plural', () => {
    expect(incompletePlurals(ar, ['auth'], AR_FORMS)).toEqual([])
  })

  it('has _one and _other for every English plural', () => {
    expect(incompletePlurals(en, ['auth'], EN_FORMS)).toEqual([])
  })

  it('carries every English plural as a plural in Arabic', () => {
    expect(pluralsMissingInArabic(en, ar, ['auth'])).toEqual([])
  })

  it('prints every plural count through formatNumber', () => {
    expect(bareCountPlurals(en, 'auth')).toEqual([])
    expect(bareCountPlurals(ar, 'auth')).toEqual([])
  })

  it('is not vacuous: error.rate_limited is read as a plural in both languages', () => {
    expect([...pluralGroups(ar, 'auth').get('error.rate_limited') ?? []].sort()).toEqual([...AR_FORMS].sort())
    expect([...pluralGroups(en, 'auth').get('error.rate_limited') ?? []].sort()).toEqual([...EN_FORMS].sort())
  })
})

describe('documents.json viewer plural strings', () => {
  it('has all six forms for every Arabic plural', () => {
    expect(incompletePlurals(arDocuments, ['viewer'], AR_FORMS)).toEqual([])
  })

  it('has _one and _other for every English plural', () => {
    expect(incompletePlurals(enDocuments, ['viewer'], EN_FORMS)).toEqual([])
  })

  it('carries every English plural as a plural in Arabic', () => {
    expect(pluralsMissingInArabic(enDocuments, arDocuments, ['viewer'])).toEqual([])
  })

  it('prints every plural count through formatNumber, and no plural takes a bare {{count}}', () => {
    expect(bareCountPlurals(enDocuments, 'viewer')).toEqual([])
    expect(bareCountPlurals(arDocuments, 'viewer')).toEqual([])
  })

  it('reports a plural with a bare count, spaced or not, and leaves {{count, number}} alone (red fixture)', () => {
    const fixture: Catalogue = {
      viewer: { x: { n_one: '{{count}} a', n_other: '{{count, number}} a', m_one: '{{ count }} b', m_other: '{{ count, number }} b', plain: '{{count}}' } },
    }
    expect(bareCountPlurals(fixture, 'viewer')).toEqual(['viewer.x.n_one', 'viewer.x.m_one'])
    expect(bareCountPlurals({ viewer: { x: { n_one: '{{count}} a', n_other: '{{count, number}} a' } } }, 'viewer')).toEqual(['viewer.x.n_one'])
  })

  it('is not vacuous: the bundle holds viewer keys, and a documents-shaped fixture is checked', () => {
    for (const cat of [enDocuments, arDocuments] as Catalogue[]) expect(Object.keys(cat.viewer as object).length).toBeGreaterThan(0)
    const broken: Catalogue = { viewer: { presence: { others_one: 'x', others_other: 'x' } } }
    expect(incompletePlurals(broken, ['viewer'], AR_FORMS)).toEqual(['viewer.presence.others: missing zero, two, few, many'])
    expect(incompletePlurals(broken, ['viewer'], EN_FORMS)).toEqual([])
  })
})

describe('the plural checker', () => {
  // A catalogue that breaks every rule: ar 'broken' lacks zero, two and few;
  // ar 'lone' has just a _one; en 'half' lacks _other; 'lost' is English
  // only; the two spec literals end in a category but are not plurals.
  const en: Catalogue = {
    trash: {
      whole_one: 'x',
      whole_other: 'x',
      broken_one: 'x',
      broken_other: 'x',
      half_one: 'x',
      lost_one: 'x',
      lost_other: 'x',
      restored_one: 'x',
      purged_many: 'x',
      summary_more: 'x',
    },
  }
  const ar: Catalogue = {
    trash: {
      whole_zero: 'x',
      whole_one: 'x',
      whole_two: 'x',
      whole_few: 'x',
      whole_many: 'x',
      whole_other: 'x',
      broken_one: 'x',
      broken_many: 'x',
      broken_other: 'x',
      lone_one: 'x',
      half_zero: 'x',
      half_one: 'x',
      half_two: 'x',
      half_few: 'x',
      half_many: 'x',
      half_other: 'x',
      restored_one: 'x',
      purged_many: 'x',
      summary_more: 'x',
    },
  }

  it('reports Arabic groups that lack forms (red fixture)', () => {
    expect(incompletePlurals(ar, ['trash'], AR_FORMS)).toEqual([
      'trash.broken: missing zero, two, few',
      'trash.lone: missing zero, two, few, many, other',
    ])
  })

  it('reports English groups that lack a form', () => {
    expect(incompletePlurals(en, ['trash'], EN_FORMS)).toEqual(['trash.half: missing other'])
  })

  it('reports an English plural that Arabic does not carry', () => {
    expect(pluralsMissingInArabic(en, ar, ['trash'])).toEqual(['trash.lost'])
  })

  it('does not read the spec literal keys or a suffix-less single form as plurals', () => {
    const groups = pluralGroups(ar, 'trash')
    expect([...groups.keys()]).not.toContain('restored')
    expect([...groups.keys()]).not.toContain('purged')
    expect([...groups.keys()]).not.toContain('summary_more')
  })

  it('passes a catalogue whose plurals are all complete', () => {
    const good: Catalogue = { trash: { a_zero: '', a_one: '', a_two: '', a_few: '', a_many: '', a_other: '' } }
    expect(incompletePlurals(good, ['trash'], AR_FORMS)).toEqual([])
  })

  describe('in a namespace that groups its keys', () => {
    const nestedAr: Catalogue = {
      explorer: {
        move: { title_one: 'x', title_other: 'x', root_disabled: 'x' },
        toast: { moved_zero: 'x', moved_one: 'x', moved_two: 'x', moved_few: 'x', moved_many: 'x', moved_other: 'x' },
      },
    }
    const nestedEn: Catalogue = {
      explorer: {
        move: { title_one: 'x', title_other: 'x', root_disabled: 'x' },
        toast: { moved_one: 'x', gone_one: 'x', gone_other: 'x' },
      },
    }

    it('finds a plural one section down, under its dotted path', () => {
      expect([...pluralGroups(nestedAr, 'explorer').keys()]).toEqual(['move.title', 'toast.moved'])
    })

    it('reports a nested Arabic group that lacks forms (red fixture)', () => {
      expect(incompletePlurals(nestedAr, ['explorer'], AR_FORMS)).toEqual(['explorer.move.title: missing zero, two, few, many'])
    })

    it('reports a nested English group that lacks a form', () => {
      expect(incompletePlurals(nestedEn, ['explorer'], EN_FORMS)).toEqual(['explorer.toast.moved: missing other'])
    })

    it('reports a nested English plural that Arabic does not carry', () => {
      expect(pluralsMissingInArabic(nestedEn, nestedAr, ['explorer'])).toEqual(['explorer.toast.gone'])
    })

    it('does not read a plain key of a section as a plural', () => {
      expect([...pluralGroups(nestedAr, 'explorer').keys()]).not.toContain('move.root_disabled')
    })
  })
})

// The drag overlay's "N items" (spec §9; shown for two or more, but every form must exist): the
// figure goes through formatNumber, and each Arabic form says the right noun.
describe('explorer drag count agrees with its count', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('en', 'common', enCommon, true, true)
  })

  it.each([
    [1, '1 item'],
    [2, '2 items'],
    [1200, '1,200 items'],
  ])('in English for %i', (count, text) => {
    expect(i18n.t('explorer.drag.count', { count, lng: 'en' })).toBe(text)
  })

  it.each([
    [0, '0 عنصر'],
    [1, 'عنصر واحد'],
    [2, 'عنصران'],
    [3, '3 عناصر'],
    [10, '10 عناصر'],
    [11, '11 عنصرًا'],
    [99, '99 عنصرًا'],
    [100, '100 عنصر'],
  ])('in Arabic for %i', (count, text) => {
    expect(i18n.t('explorer.drag.count', { count, lng: 'ar' })).toBe(text)
  })
})

// SP3's final wave: the dialogs and toasts of the explorer's main paths. Every Arabic form of the
// bulk-tag title and toasts says the right noun (documents), and the share toast says the right
// noun for people; the figure goes through formatNumber.
describe('bulk tag and share strings agree with their count', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('en', 'common', enCommon, true, true)
  })

  const t = (key: string, count: number, lng: 'en' | 'ar') => i18n.t(key, { count, lng })

  it.each([
    [1, 'Tag 1 document', 'Tagged 1 document', '1 could not be tagged', 'Shared with 1 person'],
    [2, 'Tag 2 documents', 'Tagged 2 documents', '2 could not be tagged', 'Shared with 2 people'],
    [1200, 'Tag 1,200 documents', 'Tagged 1,200 documents', '1,200 could not be tagged', 'Shared with 1,200 people'],
  ])('in English for %i', (count, title, tagged, failed, shared) => {
    expect(t('tags.bulk.title', count, 'en')).toBe(title)
    expect(t('tags.bulk.tagged', count, 'en')).toBe(tagged)
    expect(t('tags.bulk.failed', count, 'en')).toBe(failed)
    expect(t('documents.share.shared', count, 'en')).toBe(shared)
  })

  it.each([
    [0, 'وسم 0 مستند', 'تم وسم 0 مستند', 'تعذّر وسم 0 مستند', 'تمت المشاركة مع 0 شخص'],
    [1, 'وسم مستند واحد', 'تم وسم مستند واحد', 'تعذّر وسم مستند واحد', 'تمت المشاركة مع شخص واحد'],
    [2, 'وسم مستندين', 'تم وسم مستندين', 'تعذّر وسم مستندين', 'تمت المشاركة مع شخصين'],
    [3, 'وسم 3 مستندات', 'تم وسم 3 مستندات', 'تعذّر وسم 3 مستندات', 'تمت المشاركة مع 3 أشخاص'],
    [10, 'وسم 10 مستندات', 'تم وسم 10 مستندات', 'تعذّر وسم 10 مستندات', 'تمت المشاركة مع 10 أشخاص'],
    [11, 'وسم 11 مستندًا', 'تم وسم 11 مستندًا', 'تعذّر وسم 11 مستندًا', 'تمت المشاركة مع 11 شخصًا'],
    [99, 'وسم 99 مستندًا', 'تم وسم 99 مستندًا', 'تعذّر وسم 99 مستندًا', 'تمت المشاركة مع 99 شخصًا'],
    [100, 'وسم 100 مستند', 'تم وسم 100 مستند', 'تعذّر وسم 100 مستند', 'تمت المشاركة مع 100 شخص'],
  ])('in Arabic for %i', (count, title, tagged, failed, shared) => {
    expect(t('tags.bulk.title', count, 'ar')).toBe(title)
    expect(t('tags.bulk.tagged', count, 'ar')).toBe(tagged)
    expect(t('tags.bulk.failed', count, 'ar')).toBe(failed)
    expect(t('documents.share.shared', count, 'ar')).toBe(shared)
  })
})
