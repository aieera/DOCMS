// The viewer's measured layout (spec §4). Everything that depends on width reads the width of the
// viewer's own box, never the window's: the same viewer is a full page, a Quick look dialog and a
// narrow window, and the breakpoints must hold in all three.
import { useEffect, useRef, useState, type RefObject } from 'react'

/** The widths, in px, at which the layout changes: each is the largest width that still has the rule. */
export const BP = { presence: 1180, thumbs: 1100, labels: 1000, stack: 900, compact: 640 } as const

/**
 * The content width of `ref`'s element, kept up to date by a ResizeObserver. `fallback` stands in
 * until the first measurement, when the element reports no width (hidden, or not laid out) and
 * where there is no ResizeObserver — so a first render, a test and an old webview all get a wide,
 * complete layout instead of the narrowest one. An element that mounts after the hook first ran
 * (the viewer's body, once the document has loaded) is picked up on the next render.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>, fallback = 1440): number {
  const [measured, setMeasured] = useState(0)
  const watching = useRef<{ element: HTMLElement; observer: ResizeObserver } | null>(null)

  // After every render: watch whatever the ref holds now. Nothing happens while it is the same
  // element, so this costs a comparison; a different one (or none) swaps the observer.
  useEffect(() => {
    const element = ref.current
    if (watching.current?.element === element) return
    watching.current?.observer.disconnect()
    watching.current = null
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setMeasured(entry.contentRect.width)
    })
    observer.observe(element)
    watching.current = { element, observer }
  })

  // On unmount (and between a development double-run): let go, so the next run starts afresh.
  useEffect(
    () => () => {
      watching.current?.observer.disconnect()
      watching.current = null
    },
    [],
  )

  return measured > 0 ? measured : fallback
}
