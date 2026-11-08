import { api } from './client'
import { csrfHeaders } from '@/lib/csrf'

export interface Citation {
  chunk_index: number
  text: string
  page?: number
  start_char?: number
  end_char?: number
  similarity_score: number
  document_id: string
  document_title?: string
  version_id: string
  /** 1-based join key: `[2]` in the answer maps to the citation whose
   *  marker is 2. Prefer this over array position — the answer's
   *  numbering is the server's, not ours. */
  marker?: number
  /** Needed to build the document link. Absent for chunks embedded
   *  before the field existed; those chips stay unlinked. */
  workspace_id?: string | null
  section_path?: string | null
}

export interface QAMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations: Citation[]
  model_used: string
  tokens_used: number
  created_at: string
}

export type QAScope = 'document' | 'workspace' | 'global'

export interface QAConversation {
  id: string
  title: string
  scope?: QAScope
  workspace_id?: string | null
  created_at: string
  updated_at: string
}

/**
 * Counts the service adds to an answer (QA #2, fix/qa-b2): the documents the reader can read in the
 * asked scope, and how many of them have no searchable text (still processing, failed, or nothing
 * to extract), so the answer could not draw on them. null when the service could not count them;
 * absent from an older service. Not stored with the conversation.
 */
export interface QAScopeCounts {
  documents_in_scope?: number | null
  not_indexed_count?: number | null
}

/** A count from QAScopeCounts as a positive number, or undefined (null, absent, 0, junk). */
export function positiveCount(n: number | string | null | undefined): number | undefined {
  const v = typeof n === 'string' ? Number(n) : n
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
}

/**
 * What the service is doing before there is text to show. `preparing` comes only from a process
 * whose models are still loading (the first question after a restart can take a minute).
 */
export type QAStage = 'preparing' | 'searching' | 'writing'

export type QAStreamEvent =
  | { type: 'conversation'; conversation_id: string }
  | { type: 'status'; stage: QAStage }
  | { type: 'citations'; citations: Citation[] }
  | { type: 'chunk'; text: string }
  | ({ type: 'done'; full_text: string; citations: Citation[]; model: string; input_tokens: number; output_tokens: number; cost_usd: number; elapsed_ms: number } & QAScopeCounts)
  | { type: 'error'; message: string }

/**
 * A question that could not be asked or whose stream could not be read. `status` is the HTTP status
 * of a refused request, or 0 for a stream that was closed on this side. `retryAfterSeconds` is the
 * server's `Retry-After` when it sent a plain number of seconds (a 429). `kind: 'stalled'` marks the
 * idle watchdog's close. The Ask page maps these to one inline message (lib/askErrors).
 */
export class QAStreamError extends Error {
  status: number
  retryAfterSeconds?: number
  kind?: 'stalled'

  constructor(message: string, status: number, opts?: { retryAfterSeconds?: number; kind?: 'stalled' }) {
    super(message)
    this.name = 'QAStreamError'
    this.status = status
    this.retryAfterSeconds = opts?.retryAfterSeconds
    this.kind = opts?.kind
  }
}

/** The longest wait the page will quote; anything above is a server asking for more than a reader would wait. */
const MAX_RETRY_AFTER_SECONDS = 3600

/**
 * `Retry-After` as seconds, only when it is a plain positive integer. The header may also carry an
 * HTTP date, and a zero, negative or fractional number says nothing a reader could act on, so
 * those give undefined and the page tells the reader to wait a moment.
 */
function parseRetryAfter(header: string | null): number | undefined {
  if (header === null || !/^\d+$/.test(header)) return undefined
  const seconds = Number(header)
  return seconds > 0 ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS) : undefined
}

interface AskParams {
  question: string
  // document scope needs documentId; workspace/global set scope (+ workspaceId).
  documentId?: string
  scope?: QAScope
  workspaceId?: string
  conversationId?: string
  model?: string
  signal?: AbortSignal
  onEvent: (event: QAStreamEvent) => void
}

/**
 * Open the SSE Q&A stream. Returns once the stream completes (or aborts).
 * Caller drives state via onEvent. Errors during the request itself are
 * thrown; per-event errors arrive as type='error' through onEvent.
 */
export async function streamQA(params: AskParams): Promise<void> {
  const { documentId, question, scope, workspaceId, conversationId, model, signal, onEvent } = params
  const baseURL = api.defaults.baseURL ?? '/api/v1'
  // DEC-3/DEC-4: identity rides the dms_session cookie
  // (credentials: 'include'); no client identity headers.
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    ...csrfHeaders(),
  }
  const resp = await fetch(`${baseURL}/intelligence/qa`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      question,
      scope: scope ?? 'document',
      document_id: documentId,
      workspace_id: workspaceId,
      conversation_id: conversationId,
      model,
    }),
    signal,
  })
  if (!resp.ok || !resp.body) {
    throw new QAStreamError(`qa stream failed: ${resp.status}`, resp.status, {
      retryAfterSeconds: parseRetryAfter(resp.headers.get('Retry-After')),
    })
  }
  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  // Idle watchdog: if the socket dies without an EOF (proxy drop,
  // backend restart mid-stream), reader.read() waits forever, the
  // caller's `streaming` flag never clears, and the chat silently
  // swallows every later question until a page reload. The server
  // sends a keep-alive comment through any silent gap, so a long one
  // means the stream is dead — abort it so the caller's error path
  // runs and the UI recovers.
  const IDLE_TIMEOUT_MS = 90_000
  const readWithIdleTimeout = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reader.cancel().catch(() => {})
            reject(new QAStreamError('The answer stream went quiet for 90s and was closed. Try asking again.', 0, { kind: 'stalled' }))
          }, IDLE_TIMEOUT_MS)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  while (true) {
    const { value, done } = await readWithIdleTimeout()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    // Parse SSE events terminated by `\n\n`.
    let idx
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const dataLine = block.split('\n').find((l) => l.startsWith('data: '))
      if (!dataLine) continue
      try {
        const evt = JSON.parse(dataLine.slice(6)) as QAStreamEvent
        onEvent(evt)
      } catch {
        // ignore malformed event line
      }
    }
  }
}

export async function askQASync(params: {
  question: string
  documentId?: string
  scope?: QAScope
  workspaceId?: string
  conversationId?: string
  model?: string
}) {
  const { data } = await api.post<{
    conversation_id: string
    answer: string
    citations: Citation[]
    model: string
    output_tokens: number
  } & QAScopeCounts>('/intelligence/qa/sync', {
    question: params.question,
    scope: params.scope ?? 'document',
    document_id: params.documentId,
    workspace_id: params.workspaceId,
    conversation_id: params.conversationId,
    model: params.model,
  })
  return data
}

// Per-document history (existing DocQAChat path).
export async function getQAHistory(documentId: string, conversationId?: string) {
  const { data } = await api.get<{
    conversations: QAConversation[]
    messages?: QAMessage[]
  }>(`/intelligence/qa/history/${documentId}`, {
    params: conversationId ? { conversation_id: conversationId } : undefined,
  })
  return data
}

// Cross-document Ask history. No scope → every workspace + global chat for the
// user (the Ask page's history sidebar). Pass conversationId to also load that
// thread's messages.
// `suppressErrorToast` (client-side only; the request is unchanged): the Ask page reports a history
// list or conversation that failed to load itself, once, so the client's generic toast would be a
// second message for it.
export async function getAskHistory(
  params?: {
    scope?: 'workspace' | 'global'
    workspaceId?: string
    conversationId?: string
  },
  opts?: { suppressErrorToast?: boolean },
) {
  const { data } = await api.get<{
    conversations: QAConversation[]
    messages?: QAMessage[]
  }>('/intelligence/qa/history', {
    params: {
      scope: params?.scope,
      workspace_id: params?.workspaceId,
      conversation_id: params?.conversationId,
    },
    ...opts,
  })
  return data
}
