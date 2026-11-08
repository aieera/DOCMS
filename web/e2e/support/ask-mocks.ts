// Mocked backend for the Ask page (journey 62), on top of the shell's `mockApp`: the facets the
// suggestions read, one long conversation, and an answer as an SSE body.

import type { Page } from '@playwright/test'

import { json, mockApp } from './list-pages-mocks'

export const LONG_CONV = { id: 'c-long', title: 'Contract renewals', scope: 'global', workspace_id: null,
  created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:30:00Z' }

/** Twenty turns, long enough to overflow the thread at any desktop height. */
function longMessages() {
  return Array.from({ length: 20 }, (_, i) => ({
    id: `msg-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: i % 2 === 0
      ? `Question ${i / 2 + 1}: what does the renewal clause say?`
      : `Answer ${(i + 1) / 2}. The agreement renews every year unless either party gives notice. `.repeat(3),
    citations: [],
    model_used: 'm', tokens_used: 1, created_at: '2026-11-01T09:00:00Z',
  }))
}

export async function mockAsk(page: Page) {
  await mockApp(page, 'owner')
  await page.route('**/api/v1/search', (r) => r.fulfill(json({
    results: [], total_count: '4',
    facets: { classification: [{ value: 'contract', count: 3 }], doc_type: [{ value: 'application/pdf', count: 4 }] },
  })))
  await page.route('**/api/v1/intelligence/qa/history**', (r) => {
    const conv = new URL(r.request().url()).searchParams.get('conversation_id')
    return r.fulfill(json(conv ? { conversations: [LONG_CONV], messages: longMessages() } : { conversations: [LONG_CONV] }))
  })
  await page.route('**/api/v1/intelligence/qa', (r) => {
    const text = 'The newest answer: the agreement renews on 1 March [1].'
    const citation = { marker: 1, document_id: 'd-1', document_title: 'Vendor Agreement.pdf', version_id: 'v-1',
      workspace_id: 'ws-1', page: 2, chunk_index: 0, text: '', similarity_score: 0.9 }
    const frames = [
      { type: 'conversation', conversation_id: 'c-long' },
      { type: 'citations', citations: [citation] },
      { type: 'chunk', text },
      { type: 'done', full_text: text, citations: [citation], model: 'm', input_tokens: 1, output_tokens: 1,
        cost_usd: 0, elapsed_ms: 1, documents_in_scope: 4, not_indexed_count: 1 },
    ]
    return r.fulfill({ status: 200, contentType: 'text/event-stream',
      body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') })
  })
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

/** One conversation from just now and one from yesterday, beside LONG_CONV from days ago. */
export async function mockThreeConversations(page: Page) {
  const list = [
    { ...LONG_CONV, id: 'c-now', title: 'Gifts over 100 EUR', updated_at: new Date().toISOString() },
    { ...LONG_CONV, id: 'c-day', title: 'Holiday policy', updated_at: hoursAgo(24) },
    LONG_CONV,
  ]
  await page.route('**/api/v1/intelligence/qa/history**', (r) => {
    const conv = new URL(r.request().url()).searchParams.get('conversation_id')
    return r.fulfill(json(conv
      ? { conversations: list, messages: longMessages().slice(0, 2) }
      : { conversations: list }))
  })
}

// ---- Rich conversations, for the accessibility gate and the screenshots --------------------------

const SOURCES = [
  { marker: 1, document_id: 'd-1', document_title: 'Vendor Agreement.pdf', version_id: 'v-1', workspace_id: 'ws-1',
    page: 2, chunk_index: 0, text: '', similarity_score: 0.9, section_path: 'Term / Renewal' },
  { marker: 2, document_id: 'd-2', document_title: 'Master Services Agreement.pdf', version_id: 'v-2', workspace_id: 'ws-1',
    page: 7, chunk_index: 3, text: '', similarity_score: 0.8, section_path: 'Termination' },
]

/** Eight columns: wider than the thread at every width, so its scroll box is real wherever it is scanned. */
const ANSWER_TABLE = [
  '| Agreement | Counterparty | Start | End | Renewal | Notice | Owner | Status |',
  '|---|---|---|---|---|---|---|---|',
  '| Vendor | Northwind | 2024-01-01 | 2026-12-31 | Automatic | 60 | Procurement | Active |',
  '| Services | Contoso | 2023-06-15 | 2027-06-14 | Manual | 90 | Operations | Expiring |',
].join('\n')

/** An English answer with a list, a table, a code block and two cited sources. */
export const ENGLISH_ANSWER = [
  'The Vendor Agreement renews automatically on **1 March** each year [1]. Notice must be given in writing before then [1][2].',
  '',
  '- Vendor Agreement: 60 days [1]',
  '- Master Services Agreement: 90 days [2]',
  '',
  ANSWER_TABLE,
  '',
  'The notice clause reads:',
  '',
  '```',
  'Either party may end this agreement by written notice',
  'given at least sixty (60) days before the renewal date.',
  '```',
].join('\n')

export const ARABIC_QUESTION = 'ما مدة الإشعار المطلوبة في اتفاقية المورد؟'
export const ARABIC_ANSWER = 'مدة الإشعار المطلوبة ستون يومًا قبل تاريخ التجديد، ويجب أن يكون الإشعار كتابيًا [1].'

const stamp = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

/** One conversation per kind of title: English, Arabic (mixed-script beside an English UI) and a workspace one. */
export const RICH_CONV = { ...LONG_CONV, id: 'c-rich', title: 'Contract renewals', updated_at: stamp(1) }
export const ARABIC_CONV = { ...LONG_CONV, id: 'c-ar', title: 'مدة الإشعار في اتفاقية المورد', updated_at: stamp(30) }
export const WORKSPACE_CONV = { ...LONG_CONV, id: 'c-ws', title: 'Notice periods', scope: 'workspace', workspace_id: 'ws-1', updated_at: stamp(80) }

function richMessages() {
  const m = (id: string, role: 'user' | 'assistant', content: string, citations: typeof SOURCES = []) =>
    ({ id, role, content, citations, model_used: 'm', tokens_used: 1, created_at: stamp(1) })
  return [
    m('r-1', 'user', 'When do the vendor contracts renew, and what notice is needed?'),
    m('r-2', 'assistant', ENGLISH_ANSWER, SOURCES),
    m('r-3', 'user', ARABIC_QUESTION),
    m('r-4', 'assistant', ARABIC_ANSWER, SOURCES.slice(0, 1)),
  ]
}

/**
 * `mockAsk`, with a history of three conversations (`RICH_CONV` opens with an English answer that has
 * a list, a table, a code block and two source chips, then an Arabic question and answer).
 */
export async function mockAskRich(page: Page) {
  await mockAsk(page)
  const list = [RICH_CONV, ARABIC_CONV, WORKSPACE_CONV]
  await page.route('**/api/v1/intelligence/qa/history**', (r) => {
    const conv = new URL(r.request().url()).searchParams.get('conversation_id')
    return r.fulfill(json(conv ? { conversations: list, messages: richMessages() } : { conversations: list }))
  })
}

/** Answers every question with one SSE reply: `answer` cites `SOURCES`, and one document was not searched. */
export async function mockAskAnswers(page: Page, answerFor: (question: string) => string) {
  await page.route('**/api/v1/intelligence/qa', (r) => {
    const text = answerFor((r.request().postDataJSON() as { question?: string }).question ?? '')
    const frames = [
      { type: 'conversation', conversation_id: 'c-rich' },
      { type: 'citations', citations: SOURCES },
      { type: 'chunk', text },
      { type: 'done', full_text: text, citations: SOURCES, model: 'm', input_tokens: 1, output_tokens: 1,
        cost_usd: 0, elapsed_ms: 1, documents_in_scope: 4, not_indexed_count: 1 },
    ]
    return r.fulfill({ status: 200, contentType: 'text/event-stream',
      body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') })
  })
}
