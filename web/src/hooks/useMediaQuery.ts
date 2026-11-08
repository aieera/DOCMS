import { useCallback, useSyncExternalStore } from 'react'

/** The phone layout (≤640px): the explorer's bar folds into "⋯" and its pane opens as a bottom sheet. */
export const COMPACT_QUERY = '(max-width: 640px)'

const supported = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'

/**
 * Whether a CSS media query matches, live. For the few layouts CSS alone cannot switch (a pane
 * that is a sheet on a phone and a column beside the list elsewhere); everything else stays a
 * Tailwind breakpoint. False where there is no `matchMedia`.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!supported()) return () => {}
      const mql = window.matchMedia(query)
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => supported() && window.matchMedia(query).matches,
    () => false,
  )
}
