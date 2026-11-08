import { useCallback, useEffect, useRef, useState } from 'react'

import { useSingleFlight } from '@/hooks/useSingleFlight'

interface AttemptGuardOptions {
  /** The clock, injected by the sign-in tests. */
  now?: () => number
  /** When a wait ends: the caller takes down the sentence that explained it. */
  onWaitEnd?: () => void
}

/**
 * The one-attempt guard of every signed-out page (sign-in, invite, forgot, reset): at most one request
 * out, and none while a 429's `Retry-After` runs (one rule for every auth page, it protects the lockout
 * counter). The wait is state and its timer an effect, so it ends on its own and goes with the page,
 * even when the 429 lands after the page has gone. `retryAfterSeconds` keeps the seconds inside what a
 * timer can hold.
 */
export function useAttemptGuard({ now = Date.now, onWaitEnd }: AttemptGuardOptions = {}) {
  const flight = useSingleFlight()
  const [pending, setPending] = useState(false)
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null)
  // The ref answers `start` at once; the state redraws the buttons.
  const blocked = useRef(false)
  const waitEnd = useRef(onWaitEnd)
  useEffect(() => {
    waitEnd.current = onWaitEnd
  })
  // The wait as the 429 gave it, for the timer the hold starts: the clock has moved on by the time the
  // effect runs. A timer set again later (a new clock) waits for what is left.
  const heldFor = useRef<number | null>(null)

  useEffect(() => {
    if (blockedUntil === null) return undefined
    const ms = heldFor.current ?? Math.max(0, blockedUntil - now())
    heldFor.current = null
    const timer = window.setTimeout(() => {
      blocked.current = false
      setBlockedUntil(null)
      waitEnd.current?.()
    }, ms)
    return () => window.clearTimeout(timer)
  }, [blockedUntil, now])

  /** Claims the attempt; false while one runs or a wait does. */
  const start = useCallback((): boolean => {
    if (blocked.current || !flight.start()) return false
    setPending(true)
    return true
  }, [flight])
  const end = useCallback((): void => {
    flight.done()
    setPending(false)
  }, [flight])
  /** A 429: nothing goes for `seconds`. */
  const hold = useCallback(
    (seconds: number): void => {
      blocked.current = true
      heldFor.current = seconds * 1000
      setBlockedUntil(now() + seconds * 1000)
    },
    [now],
  )

  // `blockedUntil`: when the wait ends, or null while there is none.
  return { pending, blockedUntil, start, end, hold }
}
