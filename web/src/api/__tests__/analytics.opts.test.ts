// The Reports builder reports a failed read, run or change itself, once (PF-17), so these calls take
// an additive client-side `suppressErrorToast`. The request is unchanged; a call that passes no
// option sends exactly what it always did.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import {
  createReport,
  deleteReport,
  listDatasets,
  listReports,
  runQuery,
  updateReport,
  type AnalyticsQuery,
  type SaveReportInput,
} from '@/api/analytics'

const SILENT = { suppressErrorToast: true }
const QUERY: AnalyticsQuery = { dataset: 'documents', dimensions: ['workspace'], measures: ['count'] }
const INPUT: SaveReportInput = { name: 'R', query: QUERY, chart_type: 'bar', schedule_enabled: false }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('api/analytics: suppressErrorToast', () => {
  it('listDatasets forwards the option and still unwraps the datasets', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { datasets: [{ name: 'documents' }] } })
    await expect(listDatasets(SILENT)).resolves.toEqual([{ name: 'documents' }])
    expect(get).toHaveBeenLastCalledWith('/analytics/datasets', SILENT)
    await listDatasets()
    expect(get).toHaveBeenLastCalledWith('/analytics/datasets', undefined)
  })

  it('listReports forwards the option and still unwraps the reports', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { reports: [{ id: 'r1' }] } })
    await expect(listReports(SILENT)).resolves.toEqual([{ id: 'r1' }])
    expect(get).toHaveBeenLastCalledWith('/analytics/reports', SILENT)
    await listReports()
    expect(get).toHaveBeenLastCalledWith('/analytics/reports', undefined)
  })

  it('runQuery posts the query unchanged and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { columns: [], rows: [] } })
    await runQuery(QUERY, SILENT)
    expect(post).toHaveBeenLastCalledWith('/analytics/query', QUERY, SILENT)
    await runQuery(QUERY)
    expect(post).toHaveBeenLastCalledWith('/analytics/query', QUERY, undefined)
  })

  it('createReport posts the input unchanged and forwards the option', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 'r1' } })
    await createReport(INPUT, SILENT)
    expect(post).toHaveBeenLastCalledWith('/analytics/reports', INPUT, SILENT)
    await createReport(INPUT)
    expect(post).toHaveBeenLastCalledWith('/analytics/reports', INPUT, undefined)
  })

  it('updateReport puts the input unchanged and forwards the option', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { id: 'r1' } })
    await updateReport('r1', INPUT, SILENT)
    expect(put).toHaveBeenLastCalledWith('/analytics/reports/r1', INPUT, SILENT)
    await updateReport('r1', INPUT)
    expect(put).toHaveBeenLastCalledWith('/analytics/reports/r1', INPUT, undefined)
  })

  it('deleteReport forwards the option in the request config', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: undefined })
    await deleteReport('r1', SILENT)
    expect(del).toHaveBeenLastCalledWith('/analytics/reports/r1', SILENT)
    await deleteReport('r1')
    expect(del).toHaveBeenLastCalledWith('/analytics/reports/r1', undefined)
  })
})
