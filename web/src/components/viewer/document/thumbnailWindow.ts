// Which thumbnails of the rail are drawn (spec §7.7 and §14). A 300-page scan has 300 buttons but
// only a handful of pictures: those within four of what is on screen, two being fetched at a time,
// and a picture more than 20 thumbnails off screen is let go. The rules are pure functions over a
// small window value (`nextWindow`, `settled`); `useThumbWindow` is the React side.
import { useCallback, useEffect, useState, type RefObject } from 'react'

/** Thumbnails drawn beyond the visible ones, each side. */
export const THUMB_AHEAD = 4
/** A thumbnail this many pages or fewer from the visible ones keeps its picture; further ones lose it. */
export const THUMB_KEEP = 20
/** Pictures being fetched or rendered at once. */
export const THUMB_PARALLEL = 2
/** A picture that has neither loaded nor failed after this long stops holding its place in the queue. */
export const THUMB_STUCK_MS = 10_000

export interface ThumbRange {
  first: number
  last: number
}

export interface ThumbWindow {
  /** What the pictures belong to; another source (a new version, a swapped document) starts afresh. */
  key: unknown
  /** The pages drawn (loading or done). */
  started: ReadonlySet<number>
  /** The started pages that have not yet loaded, rendered or failed. */
  loading: ReadonlySet<number>
}

const NONE: ReadonlySet<number> = new Set()

export function emptyWindow(key: unknown): ThumbWindow {
  return { key, started: NONE, loading: NONE }
}

/**
 * The window after the visible pages become `range`: pictures too far away are let go, and free
 * slots go to the nearest undrawn pages: the visible ones first, then outwards, a page ahead before one the
 * same distance behind. The same object comes back when nothing changed.
 */
export function nextWindow(
  current: ThumbWindow,
  key: unknown,
  range: ThumbRange | null,
  pageCount: number,
): ThumbWindow {
  const base = Object.is(current.key, key) ? current : emptyWindow(key)
  if (!range || pageCount < 1) return base

  let started = base.started
  let loading = base.loading
  const keepFrom = range.first - THUMB_KEEP
  const keepTo = range.last + THUMB_KEEP
  const far = [...started].filter((n) => n < keepFrom || n > keepTo)
  if (far.length > 0) {
    const nextStarted = new Set(started)
    const nextLoading = new Set(loading)
    for (const n of far) {
      nextStarted.delete(n)
      nextLoading.delete(n)
    }
    started = nextStarted
    loading = nextLoading
  }

  const free = THUMB_PARALLEL - loading.size
  if (free > 0) {
    const distance = (n: number) => (n < range.first ? range.first - n + 0.5 : n > range.last ? n - range.last : 0)
    const wanted: number[] = []
    const to = Math.min(pageCount, range.last + THUMB_AHEAD)
    for (let n = Math.max(1, range.first - THUMB_AHEAD); n <= to; n += 1) {
      if (!started.has(n)) wanted.push(n)
    }
    wanted.sort((a, b) => distance(a) - distance(b) || a - b)
    const admit = wanted.slice(0, free)
    if (admit.length > 0) {
      const nextStarted = new Set(started)
      const nextLoading = new Set(loading)
      for (const n of admit) {
        nextStarted.add(n)
        nextLoading.add(n)
      }
      started = nextStarted
      loading = nextLoading
    }
  }

  return started === base.started && loading === base.loading ? base : { key, started, loading }
}

/** `page` has loaded, rendered or failed: its place in the queue is free. */
export function settled(current: ThumbWindow, key: unknown, page: number): ThumbWindow {
  if (!Object.is(current.key, key) || !current.loading.has(page)) return current
  const loading = new Set(current.loading)
  loading.delete(page)
  return { ...current, loading }
}

function rangeOf(pages: ReadonlySet<number>): ThumbRange | null {
  if (pages.size === 0) return null
  let first = Infinity
  let last = -Infinity
  for (const n of pages) {
    if (n < first) first = n
    if (n > last) last = n
  }
  return { first, last }
}

export interface ThumbWindowOptions {
  /** The rail's `nav`: its page buttons (`data-page`) are what is observed. */
  navRef: RefObject<HTMLElement | null>
  /** The current page, drawn when the scroll cannot be observed or nothing is on screen. */
  page: number
  pageCount: number
  /** False while there is nothing to draw from (the PDF is still loading): nothing is started. */
  ready: boolean
  /** What the pictures belong to; see `ThumbWindow.key`. */
  sourceKey: unknown
}

/** The pages to draw, and `settle(page)` for each picture to call once it has loaded, rendered or failed. */
export function useThumbWindow({ navRef, page, pageCount, ready, sourceKey }: ThumbWindowOptions) {
  const [visible, setVisible] = useState<ThumbRange | null>(null)
  const [stored, setStored] = useState<ThumbWindow>(() => emptyWindow(sourceKey))

  // The pages on screen, as the browser reports them. Without an IntersectionObserver (an old
  // webview, a test) the rail draws around the current page instead.
  useEffect(() => {
    const nav = navRef.current
    if (!nav || typeof IntersectionObserver === 'undefined') return
    const onScreen = new Set<number>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const n = Number((entry.target as HTMLElement).dataset.page)
        if (entry.isIntersecting) onScreen.add(n)
        else onScreen.delete(n)
      }
      const next = rangeOf(onScreen)
      setVisible((prev) => (prev?.first === next?.first && prev?.last === next?.last ? prev : next))
    })
    nav.querySelectorAll<HTMLElement>('[data-page]').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [navRef, pageCount])

  const range = ready ? (visible ?? { first: page, last: page }) : null
  // Derived state: the window follows the range, in the same render (React runs this component
  // again at once, so there is no frame with the old window). It settles in one more pass.
  const shown = nextWindow(stored, sourceKey, range, pageCount)
  if (shown !== stored) setStored(shown)

  const settle = useCallback(
    (n: number) => setStored((w) => settled(w, sourceKey, n)),
    [sourceKey],
  )

  // A picture that never reports back must not hold its place for ever.
  const { loading } = shown
  useEffect(() => {
    if (loading.size === 0) return
    const id = setTimeout(() => {
      setStored((w) => {
        let next = w
        for (const n of loading) next = settled(next, sourceKey, n)
        return next
      })
    }, THUMB_STUCK_MS)
    return () => clearTimeout(id)
  }, [loading, sourceKey])

  return { started: shown.started, settle }
}
