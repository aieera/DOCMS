import { describe, expect, it } from 'vitest'
import i18n from 'i18next'

import arDocuments from '../../../../../public/locales/ar/documents.json'
import {
  VIEWER_MODE_LABEL,
  VIEWER_TAB_LABEL,
  VIEWER_TABS,
  clampPage,
  parseViewerSearch,
  type ViewerMode,
} from '../viewerSearch'

describe('parseViewerSearch', () => {
  it('keeps every valid key, with page as a whole number', () => {
    expect(parseViewerSearch({ page: '3', mode: 'text', copy: 'original', tab: 'analysis', doctype: 'note' })).toEqual({
      page: 3,
      mode: 'text',
      copy: 'original',
      tab: 'analysis',
      doctype: 'note',
    })
  })

  it('accepts a numeric page as well as a string', () => {
    expect(parseViewerSearch({ page: 4 })).toEqual({ page: 4 })
  })

  it('floors a fractional page', () => {
    expect(parseViewerSearch({ page: '2.7' })).toEqual({ page: 2 })
  })

  it.each([['0'], [0], ['-3'], [0.5], ['abc'], [''], ['Infinity'], [NaN], [undefined], [null], [['3']], [{ a: 1 }], [true]])(
    'drops a page of %j',
    (page) => {
      expect(parseViewerSearch({ page })).toEqual({})
    },
  )

  it('drops invalid values and unknown keys', () => {
    expect(parseViewerSearch({ page: '-3', mode: 'draw', copy: 'x', tab: 'qa', panel: 'info' })).toEqual({})
  })

  it.each(['preview', 'text', 'redact'] as ViewerMode[])('keeps mode %s', (mode) => {
    expect(parseViewerSearch({ mode })).toEqual({ mode })
  })

  it.each(['original', 'watermarked'])('keeps copy %s', (copy) => {
    expect(parseViewerSearch({ copy })).toEqual({ copy })
  })

  it.each([...VIEWER_TABS])('keeps tab %s', (tab) => {
    expect(parseViewerSearch({ tab })).toEqual({ tab })
  })

  it.each(['note', 'wiki'])('keeps doctype %s', (doctype) => {
    expect(parseViewerSearch({ doctype })).toEqual({ doctype })
  })

  it('drops a doctype that is neither note nor wiki', () => {
    expect(parseViewerSearch({ doctype: 'file' })).toEqual({})
    expect(parseViewerSearch({ doctype: 'other' })).toEqual({})
  })

  it('treats a missing search as empty', () => {
    expect(parseViewerSearch({})).toEqual({})
  })

  // Ported from the document route's tab-search test (PF-8). The route kept `?tab=` as given, so
  // the explorer's "Ask about this file" link (`tab=analysis`) works; the parser now knows the
  // eight tabs and drops anything else, including the old route's free-form strings.
  describe('the explorer link and the retired route passthrough', () => {
    it('keeps the tab the explorer sends', () => {
      expect(parseViewerSearch({ tab: 'analysis' })).toEqual({ tab: 'analysis' })
    })

    it.each([[''], [undefined], [3], [null], [['analysis']], [{ a: 1 }]])('drops a tab of %j', (tab) => {
      expect(parseViewerSearch({ tab })).toEqual({})
    })

    it('drops a tab the viewer does not have (the route passed any string through)', () => {
      expect(parseViewerSearch({ tab: 'text' })).toEqual({})
    })

    it('keeps page and doctype beside the tab, as the route did', () => {
      expect(parseViewerSearch({ page: '4', doctype: 'note', tab: 'activity' })).toEqual({
        page: 4,
        doctype: 'note',
        tab: 'activity',
      })
      expect(parseViewerSearch({ page: 0, doctype: 'other' })).toEqual({})
    })
  })
})

describe('clampPage', () => {
  it('keeps a page inside the document', () => {
    expect(clampPage(3, 4)).toBe(3)
  })

  it('clamps a page past the end to the last page', () => {
    expect(clampPage(9, 4)).toBe(4)
  })

  it('opens page 1 without a page', () => {
    expect(clampPage(undefined, 4)).toBe(1)
  })

  it('clamps a page below 1 to page 1', () => {
    expect(clampPage(-2, 4)).toBe(1)
    expect(clampPage(0, 4)).toBe(1)
  })

  it('trusts the page while the count is unknown', () => {
    expect(clampPage(3, null)).toBe(3)
    expect(clampPage(undefined, null)).toBe(1)
    expect(clampPage(-2, null)).toBe(1)
  })

  it('trusts the page while the count is not a finite number, as it does for null', () => {
    expect(clampPage(3, NaN)).toBe(3)
    expect(clampPage(3, Infinity)).toBe(3)
    expect(clampPage(-2, NaN)).toBe(1)
    expect(clampPage(undefined, NaN)).toBe(1)
  })

  it('never goes below 1 for an empty document', () => {
    expect(clampPage(5, 0)).toBe(1)
  })
})

describe('VIEWER_TABS', () => {
  it('lists the eight tabs in inspector order', () => {
    expect(VIEWER_TABS).toEqual([
      'overview',
      'analysis',
      'compliance',
      'activity',
      'entities',
      'relationships',
      'workflow',
      'signatures',
    ])
  })
})

// Every key is read as a literal (PF-4): the maps hold the keys, so a component never builds
// `viewer.tab.${value}` and the unused-key guard can see each one.
describe('VIEWER_TAB_LABEL and VIEWER_MODE_LABEL', () => {
  it('map every tab and mode to a documents key that exists in English', () => {
    for (const tab of VIEWER_TABS) {
      expect(VIEWER_TAB_LABEL[tab]).toBe(`viewer.tab.${tab}`)
      expect(i18n.t(VIEWER_TAB_LABEL[tab], { ns: 'documents' })).not.toBe(VIEWER_TAB_LABEL[tab])
    }
    for (const mode of ['preview', 'text', 'redact'] as const) {
      expect(VIEWER_MODE_LABEL[mode]).toBe(`viewer.mode.${mode}`)
      expect(i18n.t(VIEWER_MODE_LABEL[mode], { ns: 'documents' })).not.toBe(VIEWER_MODE_LABEL[mode])
    }
  })

  it('print the spec copy in English', () => {
    const tabs = VIEWER_TABS.map((tab) => i18n.t(VIEWER_TAB_LABEL[tab], { ns: 'documents' }))
    expect(tabs).toEqual([
      'Overview',
      'Analysis',
      'Compliance',
      'Activity',
      'Entities',
      'Relationships',
      'Workflow',
      'Signatures',
    ])
    expect(i18n.t(VIEWER_MODE_LABEL.preview, { ns: 'documents' })).toBe('Preview')
    expect(i18n.t(VIEWER_MODE_LABEL.text, { ns: 'documents' })).toBe('Text')
    expect(i18n.t(VIEWER_MODE_LABEL.redact, { ns: 'documents' })).toBe('Redaction')
  })

  it('print the spec copy in Arabic', () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    const ar = (key: string) => i18n.t(key, { ns: 'documents', lng: 'ar' })
    expect(VIEWER_TABS.map((tab) => ar(VIEWER_TAB_LABEL[tab]))).toEqual([
      'نظرة عامة',
      'التحليل',
      'الامتثال',
      'النشاط',
      'الكيانات',
      'العلاقات',
      'سير العمل',
      'التوقيعات',
    ])
    expect(ar(VIEWER_MODE_LABEL.preview)).toBe('معاينة')
    expect(ar(VIEWER_MODE_LABEL.text)).toBe('النص')
    expect(ar(VIEWER_MODE_LABEL.redact)).toBe('التنقيح')
  })
})
