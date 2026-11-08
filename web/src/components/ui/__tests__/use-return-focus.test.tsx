import { describe, it, expect, vi } from 'vitest'
import type { FocusEvent } from 'react'
import { renderHook } from '@testing-library/react'

import { useReturnFocus } from '@/components/ui/shadcn/use-return-focus'

// The hook returns the two Radix auto-focus handlers; these tests call them the
// way Radix's FocusScope does (a cancelable Event, open first, close later).

function cancelable() {
  return new Event('focusScope.autoFocus', { cancelable: true })
}

function button(label: string) {
  const el = document.createElement('button')
  el.textContent = label
  document.body.appendChild(el)
  return el
}

describe('useReturnFocus', () => {
  it('focuses the element that had focus on open once the dialog closes', () => {
    const opener = button('opener')
    opener.focus()
    const { result } = renderHook(() => useReturnFocus())
    result.current.onOpenAutoFocus(cancelable())
    const elsewhere = button('elsewhere')
    elsewhere.focus()
    result.current.onCloseAutoFocus(cancelable())
    expect(opener).toHaveFocus()
    opener.remove()
    elsewhere.remove()
  })

  it('does not treat <body> as an opener', () => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    const { result } = renderHook(() => useReturnFocus())
    result.current.onOpenAutoFocus(cancelable())
    const other = button('other')
    other.focus()
    result.current.onCloseAutoFocus(cancelable())
    expect(other).toHaveFocus()
    other.remove()
  })

  it('runs the caller handlers, and the open one runs after the opener is recorded', () => {
    const opener = button('opener')
    opener.focus()
    const calls: string[] = []
    const { result } = renderHook(() =>
      useReturnFocus({
        onOpenAutoFocus: () => {
          // The caller moves focus into the dialog; the opener was recorded first.
          calls.push('open')
          button('field').focus()
        },
        onCloseAutoFocus: () => calls.push('close'),
      }),
    )
    result.current.onOpenAutoFocus(cancelable())
    result.current.onCloseAutoFocus(cancelable())
    expect(calls).toEqual(['open', 'close'])
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('leaves focus alone when the caller calls preventDefault on close', () => {
    const opener = button('opener')
    opener.focus()
    const { result } = renderHook(() =>
      useReturnFocus({ onCloseAutoFocus: (e) => e.preventDefault() }),
    )
    result.current.onOpenAutoFocus(cancelable())
    const elsewhere = button('elsewhere')
    elsewhere.focus()
    result.current.onCloseAutoFocus(cancelable())
    expect(opener).not.toHaveFocus()
    expect(elsewhere).toHaveFocus()
    opener.remove()
    elsewhere.remove()
  })

  it('is a no-op, not an error, when the opener left the document', () => {
    const opener = button('opener')
    opener.focus()
    const { result } = renderHook(() => useReturnFocus())
    result.current.onOpenAutoFocus(cancelable())
    opener.remove()
    expect(() => result.current.onCloseAutoFocus(cancelable())).not.toThrow()
    expect(document.body).toHaveFocus()
  })

  it('forgets the opener after a close, so a second close refocuses nothing', () => {
    const opener = button('opener')
    opener.focus()
    const { result } = renderHook(() => useReturnFocus())
    result.current.onOpenAutoFocus(cancelable())
    result.current.onCloseAutoFocus(cancelable())
    const elsewhere = button('elsewhere')
    elsewhere.focus()
    const focus = vi.spyOn(opener, 'focus')
    result.current.onCloseAutoFocus(cancelable())
    expect(focus).not.toHaveBeenCalled()
    expect(elsewhere).toHaveFocus()
    opener.remove()
    elsewhere.remove()
  })

  describe('onFocusCapture (a child with autoFocus: Radix never dispatches onOpenAutoFocus)', () => {
    function focusEvent(relatedTarget: Element | null, currentTarget: Element) {
      return { relatedTarget, currentTarget } as unknown as FocusEvent<HTMLElement>
    }

    it('takes the opener from the first focus that arrives from outside the dialog', () => {
      const opener = button('opener')
      const panel = document.createElement('div')
      document.body.appendChild(panel)
      const { result } = renderHook(() => useReturnFocus())
      result.current.onFocusCapture(focusEvent(opener, panel))
      const elsewhere = button('elsewhere')
      elsewhere.focus()
      result.current.onCloseAutoFocus(cancelable())
      expect(opener).toHaveFocus()
      opener.remove()
      elsewhere.remove()
      panel.remove()
    })

    it('ignores a focus that comes from inside the dialog, or from nowhere', () => {
      const panel = document.createElement('div')
      const inside = document.createElement('button')
      panel.appendChild(inside)
      document.body.appendChild(panel)
      const { result } = renderHook(() => useReturnFocus())
      result.current.onFocusCapture(focusEvent(inside, panel))
      const elsewhere = button('elsewhere')
      elsewhere.focus()
      result.current.onCloseAutoFocus(cancelable())
      expect(elsewhere).toHaveFocus()
      result.current.onFocusCapture(focusEvent(null, panel))
      result.current.onCloseAutoFocus(cancelable())
      expect(elsewhere).toHaveFocus()
      elsewhere.remove()
      panel.remove()
    })

    it('keeps the opener onOpenAutoFocus recorded; a later focus does not replace it', () => {
      const opener = button('opener')
      opener.focus()
      const panel = document.createElement('div')
      document.body.appendChild(panel)
      const { result } = renderHook(() => useReturnFocus())
      result.current.onOpenAutoFocus(cancelable())
      const other = button('other')
      result.current.onFocusCapture(focusEvent(other, panel))
      result.current.onCloseAutoFocus(cancelable())
      expect(opener).toHaveFocus()
      opener.remove()
      other.remove()
      panel.remove()
    })

    it('runs a caller onFocusCapture', () => {
      const onFocusCapture = vi.fn()
      const panel = document.createElement('div')
      const { result } = renderHook(() => useReturnFocus({ onFocusCapture }))
      const event = focusEvent(null, panel)
      result.current.onFocusCapture(event)
      expect(onFocusCapture).toHaveBeenCalledWith(event)
    })
  })
})
