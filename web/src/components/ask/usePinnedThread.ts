import { useCallback, useLayoutEffect, useRef } from 'react'

// How close to the bottom (px) the thread counts as "at the newest message".
const PINNED_SLACK = 64

/**
 * Keeps a scrolling thread on its newest message (QA #7) while the reader is at the bottom: it then
 * follows new text as it streams in (`content` is what changes); scrolled further up, the reader
 * is left where they are. `pin()` re-attaches it (on send, on opening a conversation). The scroll
 * happens before paint, so a streamed line never flashes below the fold. With nothing to follow
 * (`content` is empty) the thread sits at its start, so the hero is not cut on a small phone.
 */
export function usePinnedThread(content: readonly unknown[] | null) {
  const ref = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (content?.length === 0) el.scrollTop = 0
    else if (pinned.current) el.scrollTop = el.scrollHeight
  }, [content])
  const onScroll = useCallback(() => {
    const el = ref.current
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_SLACK
  }, [])
  const pin = useCallback(() => {
    pinned.current = true
  }, [])
  return { ref, onScroll, pin }
}
