// The viewer's keyboard model (spec §12): paging, zoom and Escape from anywhere in the viewer
// (PageDown and PageUp are the canvas's alone inside the inspector, which scrolls on its own).
//
// One `keydown` listener on the document, so it also hears a key pressed with nothing focused (the
// target is then the body). It answers only keys aimed at the viewer: from inside its root or from
// the body. A key typed into a field, a code editor or a menu or select belongs to that widget, and
// so does one in a dialog opened over the viewer. The exception is the dialog that holds the viewer
// itself (Quick look is the viewer inside a dialog): its keys are the viewer's.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

import { stepZoom } from './useViewerState'
import { resolveMode } from './typeCaps'
import { useViewer } from './ViewerContext'
import { clampPage } from './viewerSearch'

export interface ViewerKeyboardOptions {
  /** The viewer's root: keys pressed outside it (the app shell, say) are not the viewer's. */
  rootRef: RefObject<HTMLElement | null>
  /**
   * The scrolling region of the page or text; PageUp and PageDown read its scroll position, and
   * scroll it themselves when the focus is on a button beside it.
   */
  canvasRef: RefObject<HTMLElement | null>
  /** The thumbnail rail; Home and End from inside it go to the first and last page. */
  thumbsRef: RefObject<HTMLElement | null>
  pageCount: number
  /**
   * Closes the innermost thing the viewer has open (find, a draw tool). True when it closed
   * something, which claims the key; false leaves it to the browser.
   */
  onEscape(): boolean
  /**
   * PageDown or PageUp turned the page: where the new page should be scrolled to (`start` after
   * PageDown, `end` after PageUp, so reading backwards shows the end of the previous page). The
   * caller scrolls once the new page is drawn. Without it, the canvas goes to its top at once.
   */
  onTurn?(edge: 'start' | 'end'): void
  /**
   * The viewer has a layer of its own open (a find bar, the draw tool). Escape then goes to
   * `onEscape` before anything around the viewer hears it: a dialog holding the viewer (Quick look)
   * listens on the document in the capture phase and would close itself over the open layer.
   */
  layerOpen?: boolean
}

// Where typing happens: a key here is a character for the widget, not a command for the viewer.
const TYPING =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], .cm-editor'
// Radix layers that take the keyboard while they are open.
const LAYERS = '[role="menu"], [data-radix-popper-content-wrapper]'
const DIALOGS = '[role="dialog"], [role="alertdialog"]'
// The inspector (an <aside>) scrolls by itself: PageDown there is its own.
const OWN_SCROLL = 'aside'

/** Whether `target` is in an <aside> of the viewer's own; one around the viewer's root (a host panel) is not. */
function inOwnScroll(target: Element, root: HTMLElement): boolean {
  const aside = target.closest(OWN_SCROLL)
  return aside !== null && aside !== root && root.contains(aside)
}
// What the browser's PageDown scrolls: about this share of the view.
const PAGE_SHARE = 0.875

/** Whether a key pressed at `target` is the viewer's to answer. */
function isViewerKey(target: Element, root: HTMLElement): boolean {
  const inViewer = root.contains(target) || target === document.body || target === document.documentElement
  if (!inViewer) return false
  if (target.closest(TYPING) || target.closest(LAYERS)) return false
  // A dialog holding the viewer is the viewer's own frame; any other dialog is somebody else's.
  const dialog = target.closest(DIALOGS)
  return dialog === null || dialog.contains(root)
}

export function useViewerKeyboard({
  rootRef,
  canvasRef,
  thumbsRef,
  pageCount,
  onEscape,
  onTurn,
  layerOpen = false,
}: ViewerKeyboardOptions): void {
  const { state, caps } = useViewer()
  const { zoom, set } = state
  // The page the toolbar shows: a link past the end counts as the last page.
  const page = clampPage(state.page, pageCount)
  const mode = resolveMode(state.mode, caps)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current
      const target = event.target instanceof Element ? event.target : document.body
      if (!root || !isViewerKey(target, root)) return

      if (event.key === 'Escape') {
        // A layer that already took this Escape (a Radix overlay closing) has used it up.
        if (event.defaultPrevented) return
        if (onEscape()) event.preventDefault()
        return
      }
      // Chords belong to the browser: Ctrl/⌘ with + and - zoom the whole page, and AltGr is Ctrl+Alt.
      if (event.ctrlKey || event.metaKey || event.altKey) return

      const canvas = canvasRef.current
      const inCanvas = canvas !== null && canvas.contains(target)
      const goTo = (next: number) => {
        event.preventDefault()
        if (next !== page) set({ page: next })
      }

      switch (event.key) {
        case 'PageDown':
        case 'PageUp': {
          if (!caps.pages || !canvas) return
          if (!inCanvas && inOwnScroll(target, root)) return
          const down = event.key === 'PageDown'
          // Until the page is scrolled to its end (start), PageDown (PageUp) is a scroll.
          const atEdge = down ? canvas.scrollTop + canvas.clientHeight >= canvas.scrollHeight - 1 : canvas.scrollTop <= 0
          if (!atEdge) {
            // From inside the canvas that is the browser's own. From a button beside it (the pager,
            // a thumbnail) or with nothing focused, the browser would scroll something else: do it
            // here, so the key behaves the same wherever the focus was left.
            if (!inCanvas) {
              event.preventDefault()
              canvas.scrollTop += (down ? 1 : -1) * Math.round(canvas.clientHeight * PAGE_SHARE)
            }
            return
          }
          const next = down ? page + 1 : page - 1
          if (next < 1 || next > pageCount) return
          goTo(next)
          // The new page starts at its top; left where it was, the next PageDown would skip it.
          if (onTurn) onTurn(down ? 'start' : 'end')
          else canvas.scrollTop = 0
          return
        }
        case 'Home':
        case 'End': {
          const inThumbs = thumbsRef.current?.contains(target) ?? false
          if (!caps.pages || pageCount < 1 || !(inCanvas || inThumbs)) return
          goTo(event.key === 'Home' ? 1 : pageCount)
          return
        }
        case '+':
        case '=':
        case '-':
        case '0': {
          // Zoom is a property of the page view; Text mode shows no page to zoom.
          if (!caps.zoom || mode === 'text') return
          event.preventDefault()
          const next = event.key === '0' ? 100 : stepZoom(zoom, event.key === '-' ? -1 : 1)
          if (next !== zoom) set({ zoom: next })
          return
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [rootRef, canvasRef, thumbsRef, pageCount, onEscape, onTurn, caps, mode, page, zoom, set])

  // While a layer of the viewer's is open, its Escape comes first (window, capture phase: before a
  // dialog's document listener). A key the layer used is stopped there; one it did not use (nothing
  // was closed) goes on to the dialog and to the listener above as usual.
  const escapeRef = useRef(onEscape)
  useLayoutEffect(() => {
    escapeRef.current = onEscape
  })
  useEffect(() => {
    if (!layerOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      const root = rootRef.current
      const target = event.target instanceof Element ? event.target : document.body
      if (!root || !isViewerKey(target, root)) return
      if (!escapeRef.current()) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [layerOpen, rootRef])
}
