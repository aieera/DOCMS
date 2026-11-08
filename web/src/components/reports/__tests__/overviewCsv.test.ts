// buildOverviewCsv (SP5 Task 13): the Overview as one long-form file, `section,label,value`. Tenant
// text (workspace names, authors) is data, so what leaves the browser is serialised by `toCSV`,
// which defuses formulas; Arabic survives, and the saved file starts with a UTF-8 mark.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toCSV } from '@/api/analytics'
import type { Slice } from '@/components/dashboard/metrics'
import { downloadCsv } from '@/lib/download'
import { buildOverviewCsv } from '../overviewCsv'
import { monthPoints, overviewOf, workspace } from './overviewFixtures'

vi.mock('@/api/documents', () => ({ getVersions: vi.fn(), getDownloadURL: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }))

const slice = (key: string, label: string, value: number): Slice => ({ key, label, value, share: 0 })
// The gateway sends int64 counts as JSON strings; the type says number.
const ws = (id: string, name: string, count: number | string) =>
  workspace({ id, name, document_count: count as number })

const full = () => overviewOf({
  range: '6m',
  activity: monthPoints('2026-10', [0, 2, 0, 5, 1, 3]),
  fileTypes: [slice('application/pdf', 'PDF', 7), slice('image/png', 'PNG', 4)],
  contributors: [slice('amal@example.com', 'amal@example.com', 9)],
  workspaces: [ws('a', 'Contracts', '4'), ws('b', 'Legal', 12)],
  kpis: { documents: 16, workspaces: 2, shared: 1, private: 1, drafts: 3, inReview: 2 },
})

describe('buildOverviewCsv', () => {
  it('has the columns section, label, value', () => {
    expect(buildOverviewCsv(full()).columns).toEqual(['section', 'label', 'value'])
    expect(toCSV(buildOverviewCsv(full())).split('\r\n')[0]).toBe('section,label,value')
  })

  it('writes the four KPI rows first, then months, workspaces, file types and contributors', () => {
    expect(buildOverviewCsv(full()).rows).toEqual([
      ['kpi', 'documents', 16],
      ['kpi', 'workspaces', 2],
      ['kpi', 'drafts', 3],
      ['kpi', 'awaiting_approval', 2],
      ['documents_added', '2026-05', 0],
      ['documents_added', '2026-06', 2],
      ['documents_added', '2026-07', 0],
      ['documents_added', '2026-08', 5],
      ['documents_added', '2026-09', 1],
      ['documents_added', '2026-10', 3],
      ['workspace', 'Contracts', 4],
      ['workspace', 'Legal', 12],
      ['file_type', 'PDF', 7],
      ['file_type', 'PNG', 4],
      ['contributor', 'amal@example.com', 9],
    ])
  })

  it('labels months yyyy-mm from the points it is given, which are already the selected range', () => {
    const rows = buildOverviewCsv(overviewOf({ range: 'ytd', activity: monthPoints('2026-02', [1, 2]) })).rows
    expect(rows.filter((r) => r[0] === 'documents_added')).toEqual([
      ['documents_added', '2026-01', 1],
      ['documents_added', '2026-02', 2],
    ])
  })

  it('writes a workspace count that arrived as a string as a number', () => {
    const row = buildOverviewCsv(full()).rows.find((r) => r[1] === 'Contracts')!
    expect(row[2]).toBe(4)
  })

  it('leaves the value empty for a workspace count that is not a number, never NaN', () => {
    const csv = toCSV(buildOverviewCsv(overviewOf({ workspaces: [ws('a', 'Odd', 'many')] })))
    expect(csv).toContain('workspace,Odd,')
    expect(csv).not.toMatch(/NaN|undefined|Infinity/)
  })

  describe('formula injection (a name that starts = + - @ is text, not a formula)', () => {
    const names = ['=HYPERLINK("x")', '+1', '-1', '@a', '\tcmd', '=1+1']
    const csv = toCSV(buildOverviewCsv(overviewOf({
      workspaces: names.map((n, i) => ws(`w${i}`, n, 3)),
      contributors: [slice('x', '=SUM(A1)', 2)],
      fileTypes: [slice('y', '@type', 1)],
    })))

    it.each([
      ['=HYPERLINK("x")', `workspace,"'=HYPERLINK(""x"")",3`],
      ['+1', `workspace,'+1,3`],
      ['-1', `workspace,'-1,3`],
      ['@a', `workspace,'@a,3`],
      ['=1+1', `workspace,'=1+1,3`],
    ])('prefixes a workspace named %s with a quote', (_name, line) => {
      expect(csv.split('\r\n')).toContain(line)
    })

    it('prefixes a leading tab, and the file-type and contributor labels too', () => {
      expect(csv).toContain(`workspace,'\tcmd,3`)
      expect(csv.split('\r\n')).toContain(`contributor,'=SUM(A1),2`)
      expect(csv.split('\r\n')).toContain(`file_type,'@type,1`)
    })

    it('leaves the numbers as numbers: a count is never prefixed', () => {
      const lines = toCSV(buildOverviewCsv(full())).split('\r\n')
      expect(lines).toContain('kpi,documents,16')
      expect(lines.filter((l) => /^[a-z_]+,[^,]+,'/.test(l))).toEqual([])
    })
  })

  it('keeps Arabic names whole and quotes the one with a comma', () => {
    const csv = toCSV(buildOverviewCsv(overviewOf({
      workspaces: [ws('a', 'العقود', 3), ws('b', 'عقود, 2026', 1)],
      contributors: [slice('c', 'أمل', 2)],
    })))
    const lines = csv.split('\r\n')
    expect(lines).toContain('workspace,العقود,3')
    expect(lines).toContain('workspace,"عقود, 2026",1')
    expect(lines).toContain('contributor,أمل,2')
  })

  describe('a list cut to its top entries (the "Other" row of the Breakdown card)', () => {
    const top = [1, 2, 3, 4, 5].map((n) => slice(`t${n}`, `Type ${n}`, 10 - n))

    it('closes the file types at their total', () => {
      const rows = buildOverviewCsv(overviewOf({ fileTypes: top, fileTypesTotal: 60 })).rows.filter((r) => r[0] === 'file_type')
      expect(rows).toHaveLength(6)
      expect(rows[5]).toEqual(['file_type', 'other', 25])
      expect(rows.reduce((sum, r) => sum + Number(r[2]), 0)).toBe(60)
    })

    it('closes the contributors at theirs', () => {
      const rows = buildOverviewCsv(overviewOf({ contributors: top, contributorsTotal: 55 })).rows.filter((r) => r[0] === 'contributor')
      expect(rows[5]).toEqual(['contributor', 'other', 20])
    })

    it('adds no row when the list is the whole of it', () => {
      const rows = buildOverviewCsv(overviewOf({ fileTypes: top, fileTypesTotal: 35 })).rows
      expect(rows.filter((r) => r[1] === 'other')).toEqual([])
    })
  })

  describe('a source that is out', () => {
    const FACET_NOTES = [
      ['note', 'drafts', 'unavailable'],
      ['note', 'awaiting_approval', 'unavailable'],
      ['note', 'documents_added', 'unavailable'],
      ['note', 'file_type', 'unavailable'],
      ['note', 'contributor', 'unavailable'],
    ]

    it('drops the rows the facets feed when they are unavailable, says so first, and keeps the workspace rows', () => {
      const rows = buildOverviewCsv({ ...full(), unavailable: true }).rows
      expect(rows).toEqual([
        ...FACET_NOTES,
        ['kpi', 'documents', 16],
        ['kpi', 'workspaces', 2],
        ['workspace', 'Contracts', 4],
        ['workspace', 'Legal', 12],
      ])
    })

    it('drops them, and says so, when the facets failed to load', () => {
      const rows = buildOverviewCsv({ ...full(), error: { facets: true, workspaces: false } }).rows
      expect(rows.slice(0, 5)).toEqual(FACET_NOTES)
      expect(rows.slice(5).map((r) => r[0])).toEqual(['kpi', 'kpi', 'workspace', 'workspace'])
    })

    it('drops the workspace rows, and says so, when the workspaces failed, and keeps the facet rows', () => {
      const rows = buildOverviewCsv({
        ...full(),
        workspaces: [],
        error: { facets: false, workspaces: true },
        kpis: { drafts: 3, inReview: 2 },
      }).rows
      expect(rows.map((r) => `${r[0]}:${r[1]}`)).toEqual([
        'note:documents', 'note:workspaces', 'note:workspace',
        'kpi:drafts', 'kpi:awaiting_approval',
        'documents_added:2026-05', 'documents_added:2026-06', 'documents_added:2026-07',
        'documents_added:2026-08', 'documents_added:2026-09', 'documents_added:2026-10',
        'file_type:PDF', 'file_type:PNG', 'contributor:amal@example.com',
      ])
    })

    it('notes a KPI whose figure is unknown (undefined), never a blank or a 0', () => {
      const rows = buildOverviewCsv(overviewOf({ kpis: { documents: undefined, workspaces: 3, drafts: 1, inReview: 0 } })).rows
      expect(rows).toEqual([
        ['note', 'documents', 'unavailable'],
        ['kpi', 'workspaces', 3],
        ['kpi', 'drafts', 1],
        ['kpi', 'awaiting_approval', 0],
      ])
    })

    it('has no rows at all with both sources out: a file of notes is nothing to save', () => {
      const rows = buildOverviewCsv({ ...full(), error: { facets: true, workspaces: true } }).rows
      expect(rows).toEqual([])
    })
  })

  it('writes a brand-new tenant as zeros, with no NaN and nothing else', () => {
    const csv = toCSV(buildOverviewCsv(overviewOf()))
    expect(csv).toBe(
      'section,label,value\r\nkpi,documents,0\r\nkpi,workspaces,0\r\nkpi,drafts,0\r\nkpi,awaiting_approval,0',
    )
  })
})

describe('the saved file', () => {
  const blobs: Blob[] = []
  beforeEach(() => {
    blobs.length = 0
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b)
      return 'blob:test/1'
    })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** Raw bytes: `Blob.text()` and `readAsText` drop a leading mark. */
  const bytes = (b: Blob) =>
    new Promise<Uint8Array>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer))
      r.onerror = () => reject(r.error)
      r.readAsArrayBuffer(b)
    })

  it('starts with the UTF-8 mark and carries Arabic as UTF-8, with formulas defused', async () => {
    const text = toCSV(buildOverviewCsv(overviewOf({ workspaces: [ws('a', 'العقود', 3), ws('b', '=2+2', 1)] })))
    downloadCsv('sedoc-overview-12m-2026-10-15.csv', text)
    const data = await bytes(blobs[0])
    expect(Array.from(data.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    const body = new TextDecoder().decode(data.slice(3))
    expect(body).toContain('workspace,العقود,3')
    expect(body).toContain(`workspace,'=2+2,1`)
  })
})
