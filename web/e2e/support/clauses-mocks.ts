// Mocked clause service for journey 63 (the page's reads and changes) and the fixtures it serves.
// `mockApp` signs the user in and installs the catch-all first; these routes then outrank it.

import type { Page } from '@playwright/test'

import { json } from './list-pages-mocks'

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const INDEMNITY = uuid(1)
export const LIABILITY = uuid(2)
export const GOVERNING = uuid(3)
export const LONG_NAME = 'Mutual indemnification for third-party intellectual property claims arising under this agreement and its schedules'
export const ARABIC_NAME = 'بند السرية المتبادلة'
export const LONG_ARABIC_NAME = 'بند طويل عن عدم المنافسة بين الطرفين في هذا العقد وما يتصل به من ملاحق وجداول وأحكام أخرى تتجاوز عرض الصف كله'

export type ClauseRow = {
  id: string; name: string; body_text: string; jurisdiction: string; tags: string[]; version: number
  approved_at?: string; created_by: string; created_at: string; updated_at: string
}

export const row = (id: string, name: string, over: Partial<ClauseRow> = {}): ClauseRow => ({
  id, name, body_text: `${name}: the standard wording of this clause.`, jurisdiction: 'EU', tags: [], version: 1,
  created_by: 'u-1', created_at: '2026-10-01T09:00:00Z', updated_at: '2026-10-05T09:00:00Z', ...over,
})

export const APPROVED = { approved_at: '2026-10-06T09:00:00Z' }

export function seed(): ClauseRow[] {
  return [
    row(INDEMNITY, 'Indemnification', { jurisdiction: 'US-CA', tags: ['liability'], version: 3, ...APPROVED }),
    row(LIABILITY, 'Limitation of liability', { jurisdiction: 'US-CA', tags: ['liability'] }),
    row(GOVERNING, 'Governing law', { jurisdiction: 'EU', tags: ['boilerplate'], ...APPROVED }),
    row(uuid(4), 'Force majeure', { jurisdiction: '', tags: ['boilerplate'] }),
  ]
}

/**
 * `GET /clauses` as `clauses_handler.go` answers it, measured on a real Postgres: `jurisdiction` and
 * `tag` match the stored value exactly (case and spaces count), an empty one is no filter, `q` is
 * whole words over name, wording and tags (never the jurisdiction), all of them ANDed; `total` follows
 * the filters, and a `limit` that is absent or over 200 means 50. Rows keep the order they were given.
 */
function listAnswer(rows: ClauseRow[], url: string) {
  const params = new URL(url).searchParams
  const jurisdiction = params.get('jurisdiction') ?? ''
  const tag = params.get('tag') ?? ''
  const terms = (params.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const limit = Number(params.get('limit') ?? 0)
  const matched = rows.filter((c) => {
    if (jurisdiction && c.jurisdiction !== jurisdiction) return false
    if (tag && !c.tags.includes(tag)) return false
    const words = `${c.name} ${c.body_text} ${c.tags.join(' ')}`.toLowerCase().split(/[^\p{L}\p{N}]+/u)
    return terms.every((term) => words.includes(term))
  })
  return { clauses: matched.slice(0, limit <= 0 || limit > 200 ? 50 : limit), total: matched.length }
}

/** The clause service over `clauses`, stateful: approve, revoke and delete show in the next read. */
export async function mockClauses(page: Page, clauses: ClauseRow[] = seed()) {
  const list = [...clauses]
  const deleted: string[] = []
  const reads: string[] = [] // each list read's query string, as sent
  const answer = (id: string | undefined) => list.find((c) => c.id === id)
  const idIn = (url: string) => new URL(url).pathname.split('/')[4]

  await page.route('**/api/v1/clauses**', (r) => {
    reads.push(new URL(r.request().url()).search)
    return r.fulfill(json(listAnswer(list, r.request().url())))
  })
  await page.route('**/api/v1/clauses/*', (r) => {
    const id = idIn(r.request().url())
    const found = answer(id)
    if (!found) return r.fulfill(json({ error: 'not found' }, 404))
    if (r.request().method() === 'DELETE') {
      deleted.push(id)
      list.splice(list.indexOf(found), 1)
      return r.fulfill({ status: 204 })
    }
    return r.fulfill(json(found))
  })
  await page.route('**/api/v1/clauses/*/approve', (r) => {
    const found = answer(idIn(r.request().url()))
    if (!found) return r.fulfill(json({ error: 'not found' }, 404))
    if (r.request().method() === 'DELETE') delete found.approved_at
    else found.approved_at = '2026-11-01T09:00:00Z'
    return r.fulfill({ status: 204 })
  })
  await page.route('**/api/v1/clauses/*/variations', (r) => r.fulfill(json({ variations: [], total_documents: 0, documents: [] })))
  return { deleted, reads }
}
