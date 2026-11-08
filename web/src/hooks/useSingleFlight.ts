import { useMemo, useRef } from 'react'

export type SingleFlight = {
  /** Claims the slot. False when a call is already in flight (do nothing); true when the caller may start one. */
  start: () => boolean
  /** Frees the slot. Pass it as the mutation's `onSettled`, so success and failure both free it. */
  done: () => void
}

/**
 * Keeps a button from sending the same request twice. `mutation.isPending` flips on react-query's
 * notify tick, so a second click in the same tick still sees "idle" and reaches the API; this
 * guard is a ref, set before the call starts. It matters most where each call has a side effect
 * (every PATCH to a clause bumps its version).
 */
export function useSingleFlight(): SingleFlight {
  const busy = useRef(false)
  return useMemo(
    () => ({
      start: () => {
        if (busy.current) return false
        busy.current = true
        return true
      },
      done: () => {
        busy.current = false
      },
    }),
    [],
  )
}
