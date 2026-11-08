// Governed analytics query API + saved reports (ADR 0119).
import type { CallOptions } from './callOptions'
import { api } from './client'

export interface DatasetInfo {
  name: string
  dimensions: string[]
  measures: string[]
}

export interface AnalyticsQuery {
  dataset: string
  dimensions: string[]
  measures: string[]
  filters?: Record<string, string[]>
  time_range?: { from?: string; to?: string }
  limit?: number
}

export interface QueryResult {
  columns: string[]
  rows: unknown[][]
}

export interface SavedReport {
  id: string
  name: string
  description: string
  query: AnalyticsQuery
  chart_type: 'table' | 'bar' | 'line' | 'pie'
  schedule_enabled: boolean
  schedule_cron: string
  schedule_interval_minutes: number
  channels: string[]
  created_by: string
  created_at: string
  updated_at: string
  last_run_at?: string | null
}

// `suppressErrorToast` (client-side only; the request is unchanged) on the calls that take `opts`
// below: the report builder shows a failed read, run or change in its own way (an inline state, or
// one toast), so the client's generic toast would be a second message for the same failure. A call
// that passes no option sends what it always did.

export async function listDatasets(opts?: CallOptions): Promise<DatasetInfo[]> {
  const { data } = await api.get<{ datasets: DatasetInfo[] }>('/analytics/datasets', opts as Parameters<typeof api.get>[1])
  return data.datasets ?? []
}

export async function runQuery(q: AnalyticsQuery, opts?: CallOptions): Promise<QueryResult> {
  const { data } = await api.post<QueryResult>('/analytics/query', q, opts as Parameters<typeof api.post>[2])
  return data
}

export async function listReports(opts?: CallOptions): Promise<SavedReport[]> {
  const { data } = await api.get<{ reports: SavedReport[] }>('/analytics/reports', opts as Parameters<typeof api.get>[1])
  return data.reports ?? []
}

export interface SaveReportInput {
  name: string
  description?: string
  query: AnalyticsQuery
  chart_type: string
  schedule_enabled: boolean
  schedule_cron?: string
  schedule_interval_minutes?: number
  channels?: string[]
}

export async function createReport(input: SaveReportInput, opts?: CallOptions): Promise<SavedReport> {
  const { data } = await api.post<SavedReport>('/analytics/reports', input, opts as Parameters<typeof api.post>[2])
  return data
}

export async function updateReport(id: string, input: SaveReportInput, opts?: CallOptions): Promise<SavedReport> {
  const { data } = await api.put<SavedReport>(`/analytics/reports/${id}`, input, opts as Parameters<typeof api.put>[2])
  return data
}

export async function deleteReport(id: string, opts?: CallOptions): Promise<void> {
  await api.delete(`/analytics/reports/${id}`, opts as Parameters<typeof api.delete>[1])
}

export async function runReport(id: string): Promise<QueryResult> {
  const { data } = await api.post<QueryResult>(`/analytics/reports/${id}/run`)
  return data
}

/**
 * Client-side CSV from a query result (quotes escaped, CRLF rows).
 *
 * W-9: cells carry tenant data (titles, tags, names). A string starting
 * with = + - @ TAB or CR is evaluated as a formula by Excel/Sheets (CSV
 * injection), so it is prefixed with a single quote. Real numbers are
 * left as numbers.
 */
export function toCSV(result: QueryResult): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [result.columns.map(esc).join(',')]
  for (const row of result.rows) lines.push(row.map(esc).join(','))
  return lines.join('\r\n')
}
