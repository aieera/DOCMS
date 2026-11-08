import type { Citation, QAStage } from '@/api/doc-qa'
import type { AskErrorKind } from '@/lib/askErrors'

/** One turn of the Ask conversation. */
export interface UIMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  pending?: boolean
  /** What the service last said it is doing, until the first text. */
  stage?: QAStage
  /**
   * Documents in the asked scope that have no searchable text, so the answer could not draw on
   * them (the `done` event's `not_indexed_count`). Not stored with the conversation: a reloaded
   * answer has none.
   */
  notSearched?: number
  /** Why the answer failed. Any text that arrived first stays, with the error after it. */
  error?: AskErrorKind
  /** Seconds the server asked the reader to wait; only with `error: 'rate_limited'`. */
  waitSeconds?: number
  /** The question this answer was for, so Try again can ask it again. */
  question?: string
}
