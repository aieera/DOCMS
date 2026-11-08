import { useCallback, useState } from 'react'

import { useSingleFlight } from '@/hooks/useSingleFlight'

/**
 * One call at a time, with its state for the screen. Deliberately not a react-query mutation: the
 * mutation cache would keep the TOTP secret, the codes and what the user typed (PF-27).
 *
 * `pending` must not disable the button that started the call: a focused button that goes disabled
 * drops focus. The ref in `useSingleFlight` is what stops a second press.
 */
export function useSingleCall() {
  const flight = useSingleFlight()
  const [pending, setPending] = useState(false)
  const run = useCallback(
    async (call: () => Promise<void>, onFailure: (err: unknown) => void) => {
      if (!flight.start()) return
      setPending(true)
      try {
        await call()
      } catch (err) {
        onFailure(err)
      } finally {
        flight.done()
        setPending(false)
      }
    },
    [flight],
  )
  return { pending, run }
}
