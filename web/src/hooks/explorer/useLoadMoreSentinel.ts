import { useCallback, useEffect, useRef, useState } from 'react'

// Infinite lists load the next page when their last row nears the bottom of the list. The sentinel
// is that row (or an element after the list), watched against the box that scrolls.

/**
 * The nearest ancestor of `el` that scrolls vertically (`overflow-y` of `auto` or `scroll`), else
 * `null`: the viewport. Never `el` itself.
 */
export function scrollParent(el: Element): Element | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return null
}

/**
 * Calls `onLoad` when the element given the returned ref comes within `marginPx` below the bottom of
 * its scroll container. No observer exists while `!enabled` (nothing more to load, or a page is on
 * its way), and a new one is built when the element, `enabled` or `marginPx` changes: an element that
 * is already in range when the observer starts reports at once, so a page that leaves the list short
 * of the bottom pulls the next one. Where there is no IntersectionObserver nothing happens (the
 * list's "Load more" button is the fallback).
 *
 * The ref is stable: put it on the element, and on none other (a ref given up by one element and
 * taken by another is how the sentinel moves to the new last row).
 */
export function useLoadMoreSentinel(opts: { enabled: boolean; onLoad: () => void; marginPx: number }): (el: Element | null) => void {
  const { enabled, onLoad, marginPx } = opts
  const [el, setEl] = useState<Element | null>(null)
  // The latest callback, so a new function every render does not rebuild the observer.
  const onLoadRef = useRef(onLoad)
  useEffect(() => {
    onLoadRef.current = onLoad
  })

  useEffect(() => {
    if (!enabled || !el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadRef.current()
      },
      { root: scrollParent(el), rootMargin: `0px 0px ${marginPx}px 0px` },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [el, enabled, marginPx])

  return useCallback((node: Element | null) => setEl(node), [])
}
