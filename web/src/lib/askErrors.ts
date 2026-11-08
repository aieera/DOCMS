/**
 * What went wrong with a question, as one kind the Ask page words once, inline (SP5 Task 1).
 * `generation` is the page's own: it labels an SSE `error` event, which arrives as data and is not a
 * thrown error, so `classifyAskError` never returns it.
 */
export type AskErrorKind =
  | 'rate_limited'
  | 'session'
  | 'license'
  | 'forbidden'
  | 'server'
  | 'network'
  | 'stalled'
  | 'generation'
  | 'generic'

export interface ClassifiedAskError {
  kind: AskErrorKind
  /** Seconds the server asked the reader to wait; only on `rate_limited`, and only when it said how long. */
  waitSeconds?: number
}

/**
 * Maps whatever `streamQA` threw to a kind. A stream error is recognised by its numeric `status`
 * rather than by `instanceof QAStreamError`: the page tests mock `@/api/doc-qa` with only the
 * values the page imports, and a name missing from a vitest mock throws on access. A `TypeError`
 * is how `fetch` reports that the request never reached the server.
 */
export function classifyAskError(e: unknown): ClassifiedAskError {
  if (e instanceof Error && typeof (e as { status?: unknown }).status === 'number') {
    const { status, kind, retryAfterSeconds } = e as Error & {
      status: number
      kind?: unknown
      retryAfterSeconds?: unknown
    }
    if (kind === 'stalled') return { kind: 'stalled' }
    if (status === 429) {
      return typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
        ? { kind: 'rate_limited', waitSeconds: retryAfterSeconds }
        : { kind: 'rate_limited' }
    }
    if (status === 401) return { kind: 'session' }
    if (status === 402) return { kind: 'license' }
    if (status === 403) return { kind: 'forbidden' }
    if (status >= 500) return { kind: 'server' }
    return { kind: 'generic' }
  }
  if (e instanceof TypeError) return { kind: 'network' }
  return { kind: 'generic' }
}
