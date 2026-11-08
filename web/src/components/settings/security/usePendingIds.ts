import { useMemo, useRef, useState } from 'react'

/**
 * The rows of a Security list whose request is out: `running` answers at once (a second press on the
 * same row sends nothing), `pending` redraws the row's spinner. Each row's control stays enabled while
 * it waits, so it keeps the focus.
 */
export function usePendingIds<K>() {
  const running = useRef(new Set<K>())
  const [pending, setPending] = useState<ReadonlySet<K>>(() => new Set())
  const rows = useMemo(
    () => ({
      /** True while `id`'s request is out. */
      isRunning: (id: K) => running.current.has(id),
      /** Every id whose request is out, as of now (not as of the last render). */
      running: (): ReadonlySet<K> => running.current,
      set: (id: K, on: boolean) => {
        if (on) running.current.add(id)
        else running.current.delete(id)
        setPending(new Set(running.current))
      },
    }),
    [],
  )
  return { pending, ...rows }
}
