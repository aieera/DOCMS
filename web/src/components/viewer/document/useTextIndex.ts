// A text source, folded for searching without holding the thread (A-M2). The first slice is folded
// while rendering, so a small text is searchable at once; a long one (a stored file can be 2 MiB, a
// scan has hundreds of pages) goes on one slice per idle tick, and what is folded so far is searchable
// at every tick.
import { useEffect, useMemo, useState } from 'react'

import { advanceFold, foldDone, foldSnapshot, FOLD_CHARS, startFold, type FoldJob, type Indexed } from './findText'
import { whenIdle } from './usePdfText'

const NONE: readonly Indexed[] = []

/**
 * The folded pages of `texts`, or none while `enabled` is false (nothing is folded before there is
 * something to search for). `texts` must be referentially stable: a new array starts the work over.
 * `folding` is true while more of it is to come.
 */
export function useTextIndex(texts: readonly string[] | null, enabled: boolean): { pages: readonly Indexed[]; folding: boolean } {
  const job = useMemo<FoldJob | null>(() => {
    if (!texts || !enabled) return null
    const started = startFold(texts)
    advanceFold(started, FOLD_CHARS)
    return started
  }, [texts, enabled])
  const first = useMemo(() => (job ? foldSnapshot(job) : NONE), [job])
  const [ticked, setTicked] = useState<{ job: FoldJob; pages: readonly Indexed[] } | null>(null)

  useEffect(() => {
    if (!job || foldDone(job)) return
    let cancel = () => {}
    const tick = () => {
      cancel = whenIdle(() => {
        advanceFold(job, FOLD_CHARS)
        setTicked({ job, pages: foldSnapshot(job) })
        if (!foldDone(job)) tick()
      })
    }
    tick()
    return () => cancel()
  }, [job])

  return { pages: ticked && ticked.job === job ? ticked.pages : first, folding: job !== null && !foldDone(job) }
}
