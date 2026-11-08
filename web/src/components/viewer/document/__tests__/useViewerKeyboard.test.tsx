import { useRef } from 'react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'

import { typeCapsOf } from '../typeCaps'
import { useViewerKeyboard } from '../useViewerKeyboard'
import { renderInViewer } from './viewerTestUtils'

function setScroll(el: HTMLElement, v: { scrollTop?: number; clientHeight?: number; scrollHeight?: number }) {
  for (const [key, value] of Object.entries(v)) {
    Object.defineProperty(el, key, { value, configurable: true, writable: true })
  }
}

/**
 * The viewer's regions the hook looks at: a root holding a thumbnail rail, the scrollable canvas,
 * a toolbar button, a text field and a code editor.
 */
function Harness({
  onEscape = () => false,
  pageCount = 4,
  onTurn,
  layerOpen,
  hostAside = false,
}: {
  onEscape?: () => boolean
  pageCount?: number
  onTurn?(edge: 'start' | 'end'): void
  layerOpen?: boolean
  /** The viewer sits inside somebody else's <aside> (a host panel), above its root. */
  hostAside?: boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const thumbsRef = useRef<HTMLElement>(null)
  useViewerKeyboard({ rootRef, canvasRef, thumbsRef, pageCount, onEscape, onTurn, layerOpen })
  const viewer = (
    <div ref={rootRef} data-testid="root">
      <nav ref={thumbsRef} aria-label="Pages">
        <button type="button" data-testid="thumb">
          1
        </button>
      </nav>
      <button type="button" data-testid="toolbar-button">
        Zoom
      </button>
      <div ref={canvasRef} data-testid="canvas" tabIndex={0} />
      <input data-testid="field" aria-label="Field" />
      <textarea data-testid="area" aria-label="Area" />
      <div contentEditable suppressContentEditableWarning data-testid="editable" />
      <div className="cm-editor">
        <span data-testid="cm-child" />
      </div>
      <aside aria-label="Inspector">
        <button type="button" data-testid="inspector-button">
          Tab
        </button>
      </aside>
      <div role="menu">
        <button type="button" data-testid="menu-item" role="menuitem">
          Item
        </button>
      </div>
      <div data-radix-popper-content-wrapper="">
        <button type="button" data-testid="popper-item">
          Item
        </button>
      </div>
    </div>
  )
  return hostAside ? <aside aria-label="Host panel">{viewer}</aside> : viewer
}

const canvas = () => screen.getByTestId('canvas')

describe('useViewerKeyboard paging', () => {
  it('turns the page with PageDown only once the canvas is scrolled to its end', () => {
    const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
    setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })

    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    expect(set).toHaveBeenCalledWith({ page: 3 })

    set.mockClear()
    setScroll(canvas(), { scrollTop: 0 })
    const event = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
    canvas().dispatchEvent(event)
    expect(set).not.toHaveBeenCalled()
    // Native scroll is left alone.
    expect(event.defaultPrevented).toBe(false)
  })

  it('counts a canvas within a pixel of its end as at the end', () => {
    const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
    setScroll(canvas(), { scrollTop: 399, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    expect(set).toHaveBeenCalledWith({ page: 3 })
  })

  it('turns the page back with PageUp only once the canvas is scrolled to its start', () => {
    const { set } = renderInViewer(<Harness />, { state: { page: 3 } })
    setScroll(canvas(), { scrollTop: 120, clientHeight: 600, scrollHeight: 1000 })

    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    expect(set).not.toHaveBeenCalled()

    setScroll(canvas(), { scrollTop: 0 })
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    expect(set).toHaveBeenCalledWith({ page: 2 })
  })

  it('starts the new page at its top, so the next PageDown does not skip it', () => {
    renderInViewer(<Harness />, { state: { page: 2 } })
    setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })

    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    expect(canvas().scrollTop).toBe(0)
  })

  it('hands the landing to onTurn when given one: the top after PageDown, the end after PageUp', () => {
    const onTurn = vi.fn()
    const { set } = renderInViewer(<Harness onTurn={onTurn} />, { state: { page: 2 } })
    setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    expect(set).toHaveBeenLastCalledWith({ page: 3 })
    expect(onTurn).toHaveBeenLastCalledWith('start')
    // The caller scrolls once the new page is drawn; the hook leaves the old page's position alone.
    expect(canvas().scrollTop).toBe(400)

    setScroll(canvas(), { scrollTop: 0 })
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    expect(set).toHaveBeenLastCalledWith({ page: 1 })
    expect(onTurn).toHaveBeenLastCalledWith('end')
  })

  it('stops at the first and last page', () => {
    const last = renderInViewer(<Harness />, { state: { page: 4 } })
    setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    expect(last.set).not.toHaveBeenCalled()
    last.unmount()

    const first = renderInViewer(<Harness />, { state: { page: 1 } })
    setScroll(canvas(), { scrollTop: 0, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    expect(first.set).not.toHaveBeenCalled()
  })

  // A-M8: after the pager's Next or a click on a thumbnail, focus sits on that button.
  describe('from anywhere in the viewer but its inspector', () => {
    it.each([
      ['the toolbar', 'toolbar-button'],
      ['a thumbnail', 'thumb'],
    ])('turns the page with PageDown and PageUp from %s, once the canvas is at its end or start', (_label, id) => {
      const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
      const target = screen.getByTestId(id)

      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      target.dispatchEvent(down)
      expect(set).toHaveBeenLastCalledWith({ page: 3 })
      expect(down.defaultPrevented).toBe(true)

      setScroll(canvas(), { scrollTop: 0 })
      fireEvent.keyDown(target, { key: 'PageUp' })
      expect(set).toHaveBeenLastCalledWith({ page: 1 })
    })

    it('turns the page with nothing focused (the key lands on the body)', () => {
      const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      fireEvent.keyDown(document.body, { key: 'PageDown' })
      expect(set).toHaveBeenLastCalledWith({ page: 3 })
    })

    it('hands the landing to onTurn, as from the canvas', () => {
      const onTurn = vi.fn()
      renderInViewer(<Harness onTurn={onTurn} />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'PageDown' })
      expect(onTurn).toHaveBeenLastCalledWith('start')
    })

    it('scrolls the canvas a screenful first, as PageDown does from inside it, and does not turn the page yet', () => {
      const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 100, clientHeight: 600, scrollHeight: 2000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      screen.getByTestId('toolbar-button').dispatchEvent(down)
      expect(canvas().scrollTop).toBe(100 + 525)
      expect(down.defaultPrevented).toBe(true)
      expect(set).not.toHaveBeenCalled()

      const up = new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })
      screen.getByTestId('toolbar-button').dispatchEvent(up)
      expect(canvas().scrollTop).toBe(100)
      expect(up.defaultPrevented).toBe(true)
      expect(set).not.toHaveBeenCalled()
    })

    it('leaves the key to the browser when the canvas itself has the focus and is not at an edge', () => {
      renderInViewer(<Harness />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 100, clientHeight: 600, scrollHeight: 2000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      canvas().dispatchEvent(down)
      expect(down.defaultPrevented).toBe(false)
      expect(canvas().scrollTop).toBe(100)
    })

    it('stops at the first and last page, leaving the key alone', () => {
      const { set } = renderInViewer(<Harness />, { state: { page: 4 } })
      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      screen.getByTestId('toolbar-button').dispatchEvent(down)
      expect(set).not.toHaveBeenCalled()
      expect(down.defaultPrevented).toBe(false)
    })

    it('leaves the keys of the inspector to the inspector, which scrolls on its own', () => {
      const { set } = renderInViewer(<Harness />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      screen.getByTestId('inspector-button').dispatchEvent(down)
      fireEvent.keyDown(screen.getByTestId('inspector-button'), { key: 'PageUp' })
      expect(set).not.toHaveBeenCalled()
      expect(down.defaultPrevented).toBe(false)
    })

    // Only the viewer's own <aside> (its inspector) scrolls by itself. One above the viewer, in a
    // host panel, says nothing about a key pressed on the toolbar (final re-review A, out of scope 2).
    it('does not count an <aside> around the viewer as the inspector', () => {
      const { set } = renderInViewer(<Harness hostAside />, { state: { page: 2 } })
      setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
      const down = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true })
      screen.getByTestId('toolbar-button').dispatchEvent(down)
      expect(set).toHaveBeenCalledWith({ page: 3 })

      // The viewer's own inspector is still left alone, host panel or not.
      set.mockClear()
      screen.getByTestId('inspector-button').dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))
      expect(set).not.toHaveBeenCalled()
    })

    it('does nothing for a type without pages', () => {
      const { set } = renderInViewer(<Harness />, { caps: typeCapsOf('image/png'), state: { page: 1 } })
      fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'PageDown' })
      expect(set).not.toHaveBeenCalled()
    })
  })

  it('goes to the first and last page with Home and End from the canvas or the thumbnails', () => {
    const { set } = renderInViewer(<Harness />, { state: { page: 2 } })

    fireEvent.keyDown(canvas(), { key: 'End' })
    expect(set).toHaveBeenLastCalledWith({ page: 4 })
    fireEvent.keyDown(canvas(), { key: 'Home' })
    expect(set).toHaveBeenLastCalledWith({ page: 1 })

    set.mockClear()
    fireEvent.keyDown(screen.getByTestId('thumb'), { key: 'End' })
    expect(set).toHaveBeenLastCalledWith({ page: 4 })
    fireEvent.keyDown(screen.getByTestId('thumb'), { key: 'Home' })
    expect(set).toHaveBeenLastCalledWith({ page: 1 })

    set.mockClear()
    fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'End' })
    expect(set).not.toHaveBeenCalled()
  })

  it('does not set the page it is already on', () => {
    const { set } = renderInViewer(<Harness />, { state: { page: 4 } })
    fireEvent.keyDown(canvas(), { key: 'End' })
    expect(set).not.toHaveBeenCalled()
  })

  it('counts a requested page past the end as the last page, as the toolbar does', () => {
    // ?page=99 on a 5-page document: the toolbar shows page 5, and PageUp goes to 4.
    const up = renderInViewer(<Harness pageCount={5} />, { state: { page: 99 } })
    setScroll(canvas(), { scrollTop: 0, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageUp' })
    expect(up.set).toHaveBeenCalledWith({ page: 4 })
    up.unmount()

    const down = renderInViewer(<Harness pageCount={5} />, { state: { page: 99 } })
    setScroll(canvas(), { scrollTop: 400, clientHeight: 600, scrollHeight: 1000 })
    fireEvent.keyDown(canvas(), { key: 'PageDown' })
    fireEvent.keyDown(canvas(), { key: 'End' })
    expect(down.set).not.toHaveBeenCalled()
    fireEvent.keyDown(canvas(), { key: 'Home' })
    expect(down.set).toHaveBeenCalledWith({ page: 1 })
  })

  it('has no pages to go to for a type without them', () => {
    const { set } = renderInViewer(<Harness />, { caps: typeCapsOf('image/png'), state: { page: 1 } })
    fireEvent.keyDown(canvas(), { key: 'End' })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('useViewerKeyboard zoom', () => {
  it('zooms in with + or = and out with -', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })

    fireEvent.keyDown(canvas(), { key: '+' })
    expect(set).toHaveBeenLastCalledWith({ zoom: 125 })
    fireEvent.keyDown(canvas(), { key: '=' })
    expect(set).toHaveBeenLastCalledWith({ zoom: 125 })
    fireEvent.keyDown(canvas(), { key: '-' })
    expect(set).toHaveBeenLastCalledWith({ zoom: 75 })
  })

  it('goes back to 100 with 0', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 150 } })
    fireEvent.keyDown(canvas(), { key: '0' })
    expect(set).toHaveBeenCalledWith({ zoom: 100 })
  })

  it('claims the zoom keys it answers, and only those', () => {
    renderInViewer(<Harness />, { state: { zoom: 100 } })
    const answered = new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true })
    canvas().dispatchEvent(answered)
    expect(answered.defaultPrevented).toBe(true)
    const other = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    canvas().dispatchEvent(other)
    expect(other.defaultPrevented).toBe(false)
  })

  it('works from anywhere in the viewer, the toolbar and the thumbnails included', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: '+' })
    fireEvent.keyDown(screen.getByTestId('thumb'), { key: '-' })
    expect(set).toHaveBeenCalledTimes(2)
  })

  it('leaves Ctrl and Cmd chords to the browser', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    fireEvent.keyDown(canvas(), { key: '+', ctrlKey: true })
    fireEvent.keyDown(canvas(), { key: '-', metaKey: true })
    fireEvent.keyDown(canvas(), { key: '0', ctrlKey: true })
    fireEvent.keyDown(canvas(), { key: '=', altKey: true })
    expect(set).not.toHaveBeenCalled()
  })

  it('does nothing past the ends of the range', () => {
    const max = renderInViewer(<Harness />, { state: { zoom: 200 } })
    fireEvent.keyDown(canvas(), { key: '+' })
    expect(max.set).not.toHaveBeenCalled()
    max.unmount()

    const min = renderInViewer(<Harness />, { state: { zoom: 50 } })
    fireEvent.keyDown(canvas(), { key: '-' })
    expect(min.set).not.toHaveBeenCalled()
  })

  it('does not zoom the page in Text mode, or a type that cannot zoom', () => {
    const text = renderInViewer(<Harness />, { state: { mode: 'text', zoom: 100 } })
    fireEvent.keyDown(canvas(), { key: '+' })
    expect(text.set).not.toHaveBeenCalled()
    text.unmount()

    const video = renderInViewer(<Harness />, { caps: typeCapsOf('video/mp4') })
    fireEvent.keyDown(canvas(), { key: '+' })
    expect(video.set).not.toHaveBeenCalled()
  })

  it('zooms an image, which has zoom but no pages', () => {
    const { set } = renderInViewer(<Harness />, { caps: typeCapsOf('image/png'), state: { zoom: 100 } })
    fireEvent.keyDown(canvas(), { key: '+' })
    expect(set).toHaveBeenCalledWith({ zoom: 125 })
  })
})

describe('useViewerKeyboard ignores keys meant for something else', () => {
  it.each([
    ['an input', 'field'],
    ['a textarea', 'area'],
    ['a code editor', 'cm-child'],
    ['a menu', 'menu-item'],
    ['a popover or select', 'popper-item'],
  ])('ignores %s', (_label, id) => {
    const { set } = renderInViewer(<Harness />, { state: { page: 2, zoom: 100 } })
    const target = screen.getByTestId(id)
    for (const key of ['-', '+', '0', 'Home', 'End', 'PageDown']) fireEvent.keyDown(target, { key })
    expect(set).not.toHaveBeenCalled()
  })

  it('ignores a contenteditable region', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    fireEvent.keyDown(screen.getByTestId('editable'), { key: '-' })
    expect(set).not.toHaveBeenCalled()
  })

  it('ignores a keystroke another handler has already claimed for Escape', () => {
    const onEscape = vi.fn(() => true)
    renderInViewer(<Harness onEscape={onEscape} />)
    const claim = (e: Event) => e.preventDefault()
    document.addEventListener('keydown', claim, true)
    try {
      fireEvent.keyDown(canvas(), { key: 'Escape' })
    } finally {
      document.removeEventListener('keydown', claim, true)
    }
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('ignores a key pressed outside the viewer', () => {
    const { set } = renderInViewer(
      <>
        <Harness />
        <button type="button" data-testid="shell-link">
          Shell
        </button>
      </>,
      { state: { zoom: 100 } },
    )
    fireEvent.keyDown(screen.getByTestId('shell-link'), { key: '+' })
    expect(set).not.toHaveBeenCalled()
  })

  it('answers a key when nothing has focus (the target is the body)', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    fireEvent.keyDown(document.body, { key: '+' })
    expect(set).toHaveBeenCalledWith({ zoom: 125 })
  })

  it('stops listening when the viewer unmounts', () => {
    const { set, unmount } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    unmount()
    fireEvent.keyDown(document.body, { key: '+' })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('useViewerKeyboard Escape', () => {
  it('hands Escape to the caller and claims the key when it closed something', () => {
    const onEscape = vi.fn(() => true)
    renderInViewer(<Harness onEscape={onEscape} />)

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    canvas().dispatchEvent(event)
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves Escape alone when there was nothing to close', () => {
    const onEscape = vi.fn(() => false)
    renderInViewer(<Harness onEscape={onEscape} />)

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    canvas().dispatchEvent(event)
    expect(onEscape).toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('useViewerKeyboard inside dialogs (controller ruling)', () => {
  it('works with the viewer itself inside a dialog (Quick look)', () => {
    const onEscape = vi.fn(() => false)
    const { set } = renderInViewer(
      <div role="dialog" aria-label="Quick look">
        <Harness onEscape={onEscape} />
      </div>,
      { state: { page: 2, zoom: 100 } },
    )

    fireEvent.keyDown(canvas(), { key: '+' })
    expect(set).toHaveBeenCalledWith({ zoom: 125 })
    fireEvent.keyDown(canvas(), { key: 'End' })
    expect(set).toHaveBeenCalledWith({ page: 4 })
    fireEvent.keyDown(canvas(), { key: 'Escape' })
    expect(onEscape).toHaveBeenCalled()
  })

  it('ignores an input in a second dialog opened over the viewer', () => {
    const { set } = renderInViewer(
      <>
        <div role="dialog" aria-label="Quick look">
          <Harness />
        </div>
        <div role="dialog" aria-label="Share">
          <input data-testid="share-field" aria-label="Email" />
          <button type="button" data-testid="share-button">
            Share
          </button>
        </div>
      </>,
      { state: { zoom: 100 } },
    )

    fireEvent.keyDown(screen.getByTestId('share-field'), { key: '-' })
    fireEvent.keyDown(screen.getByTestId('share-button'), { key: '+' })
    fireEvent.keyDown(screen.getByTestId('share-button'), { key: '0' })
    expect(set).not.toHaveBeenCalled()
  })

  it('ignores a dialog inside the viewer that does not contain it', () => {
    const { set } = renderInViewer(<Harness />, { state: { zoom: 100 } })
    const inner = document.createElement('div')
    inner.setAttribute('role', 'alertdialog')
    const button = document.createElement('button')
    inner.appendChild(button)
    screen.getByTestId('root').appendChild(inner)

    fireEvent.keyDown(button, { key: '+' })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('useViewerKeyboard Escape with a layer open (Quick look)', () => {
  // A Radix dialog listens for Escape on the document in the capture phase. The viewer's own layer
  // (a find bar, the draw tool) is the innermost thing open, so it must close first, and alone.
  function dialogEscapes() {
    const seen = vi.fn()
    document.addEventListener('keydown', seen, true)
    onTestFinished(() => document.removeEventListener('keydown', seen, true))
    return seen
  }

  it('takes Escape before a dialog around the viewer while a layer is open', () => {
    const onEscape = vi.fn(() => true)
    const dialog = dialogEscapes()
    renderInViewer(
      <div role="dialog" aria-label="Quick look">
        <Harness onEscape={onEscape} layerOpen />
      </div>,
    )
    fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(dialog).not.toHaveBeenCalled()
  })

  it('leaves Escape to the dialog when no layer is open, or when the layer had nothing to close', () => {
    const dialog = dialogEscapes()
    const closed = renderInViewer(
      <div role="dialog" aria-label="Quick look">
        <Harness onEscape={() => false} layerOpen />
      </div>,
    )
    fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'Escape' })
    expect(dialog).toHaveBeenCalledTimes(1)
    closed.unmount()

    renderInViewer(
      <div role="dialog" aria-label="Quick look">
        <Harness onEscape={() => true} />
      </div>,
    )
    fireEvent.keyDown(screen.getByTestId('toolbar-button'), { key: 'Escape' })
    expect(dialog).toHaveBeenCalledTimes(2)
  })

  it('leaves a field its own Escape', () => {
    const onEscape = vi.fn(() => true)
    const dialog = dialogEscapes()
    renderInViewer(
      <div role="dialog" aria-label="Quick look">
        <Harness onEscape={onEscape} layerOpen />
      </div>,
    )
    fireEvent.keyDown(screen.getByTestId('field'), { key: 'Escape' })
    expect(dialog).toHaveBeenCalledTimes(1)
  })
})
