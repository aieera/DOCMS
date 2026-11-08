// Mocked backend for the Reports page (journey 64, and the gates and screenshots that show it): the
// facets the Overview reads and the analytics API the Custom report reads, on top of the shell's
// `mockApp`.

import type { Page } from '@playwright/test'

import { json, mockApp, type Role } from './list-pages-mocks'

// The activity chart plots the last 12 calendar months, so the dates follow the clock.
export function monthStart(monthsBack: number): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1)).toISOString()
}

export const CLASSES = { columns: ['document_class', 'count'], rows: [['contract', 42], ['invoice', 17]] }

/** Four months with documents in them, the busiest holding `peak`. */
const sparse = (peak: number) => [
  { value: monthStart(8), count: 11 },
  { value: monthStart(3), count: 9 },
  { value: monthStart(1), count: peak },
  { value: monthStart(0), count: 6 },
]

/** Every one of the 12 months past 1,000, so each bar has neighbours for its label to collide with. */
const dense = () => Array.from({ length: 12 }, (_, i) => ({ value: monthStart(i), count: 1100 + i * 137 }))

/** `/workspaces` answering with these, for a journey about the names or the number of them. */
export async function mockWorkspaceList(page: Page, workspaces: Array<{ name: string; document_count: string }>) {
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({
    workspaces: workspaces.map((w, i) => ({
      id: `ws-${i}`, member_count: '1', shared_with_count: '0', created_at: '2026-09-01T09:00:00Z', ...w,
    })),
  })))
}

/**
 * The app as `role`, with facets for the Overview and the analytics API for the builder. `peak` is
 * the busiest month's document count (the gates and screenshots raise it past 1,000 to show a compact
 * axis label), or 'dense' for a library past 1,000 every month.
 */
export async function mockReports(page: Page, role: Role, peak: number | 'dense' = 14) {
  await mockApp(page, role)
  await page.route('**/api/v1/search', (r) => r.fulfill(json({
    results: [], total_count: 47, latency_ms: 5, search_mode: 'lexical',
    facets: {
      created_at: peak === 'dense' ? dense() : sparse(peak),
      lifecycle_state: [{ value: 'active', count: 30 }, { value: 'draft', count: 12 }, { value: 'in_review', count: 5 }],
      doc_type: [{ value: 'application/pdf', count: 32 }, { value: 'text/plain', count: 15 }],
      author: [{ value: 'Alice Admin', count: 25 }, { value: 'Bob Member', count: 22 }],
    },
  })))
  await page.route('**/api/v1/analytics/datasets', (r) => r.fulfill(json({
    datasets: [{ name: 'documents', dimensions: ['document_class', 'doc_type', 'created_month'], measures: ['count'] }],
  })))
  await page.route('**/api/v1/analytics/reports', (r) => r.fulfill(json({ reports: [] })))
  await page.route('**/api/v1/analytics/query', (r) => r.fulfill(json(CLASSES)))
}
