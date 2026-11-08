import type { Citation } from '@/api/doc-qa'

/** One message of the conversation as the chat holds it while an answer streams in. */
export interface UIMessage {
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  pending?: boolean
  // The document has no searchable text yet, so the answer could not draw on it (the 'done'
  // event's not_indexed_count, QA #2). Not stored with the conversation.
  notSearched?: boolean
  // Filled from the SSE 'done' event so the bubble can show
  // tokens/cost/latency under the answer.
  usage?: {
    model: string
    input_tokens: number
    output_tokens: number
    cost_usd: number
    elapsed_ms: number
  }
}

/** Applies `fn` to the newest assistant message (the one the stream is filling); the rest is untouched. */
export function updateLastAssistant(
  msgs: UIMessage[],
  fn: (m: UIMessage) => UIMessage,
): UIMessage[] {
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === 'assistant') {
      const next = [...msgs]
      next[i] = fn(msgs[i])
      return next
    }
  }
  return msgs
}
