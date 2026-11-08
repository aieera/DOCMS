// `next`, but the value from an earlier render for as long as `same` says nothing has changed: the
// "adjust state while rendering" pattern, for a value that is rebuilt every render and has to keep
// its identity (a result handed to a parent's state, a function react-pdf redraws a layer for).
import { useState } from 'react'

export function useKept<T>(next: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(next)
  if (kept === next || same(kept, next)) return kept
  setKept(next)
  return next
}
