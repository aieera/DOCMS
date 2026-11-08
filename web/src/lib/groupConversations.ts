/**
 * Splits the Ask history into the two groups the list shows. A conversation is "today" when it was
 * updated at or after the start of the reader's local calendar day. An empty or unparsable
 * `updated_at` (a conversation adopted a moment ago has none yet) is today, matching `askWhen`
 * reading "Just now". The server's order is kept inside each group.
 */
export function groupConversations<T extends { updated_at: string }>(
  list: T[],
  now: Date,
): { today: T[]; earlier: T[] } {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const today: T[] = []
  const earlier: T[] = []
  for (const item of list) {
    const at = item.updated_at ? new Date(item.updated_at).getTime() : NaN
    ;(Number.isFinite(at) && at < startOfToday ? earlier : today).push(item)
  }
  return { today, earlier }
}
