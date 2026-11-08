import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

import { SAVED_DISMISS_MS, UnsavedChangesBar } from '@/components/shared/UnsavedChangesBar'

type Props = Parameters<typeof UnsavedChangesBar>[0]

function props(over: Partial<Props> = {}): Props {
  return { state: 'dirty', onSave: vi.fn(), onDiscard: vi.fn(), onDismiss: vi.fn(), ...over }
}

// jsdom emulates :focus-visible from the events it has seen (keydown, pointer), which is no basis for
// a timing test, so the query is answered by hand: true is a keyboard user, false is the focus a
// mouse click leaves on Dismiss, 'throws' is a browser without the pseudo-class. Chromium proves
// the real behaviour (see the task report). Restored after each test.
const realMatches = Element.prototype.matches
function answerFocusVisible(answer: boolean | 'throws') {
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, sel: string) {
    if (sel !== ':focus-visible') return realMatches.call(this, sel)
    if (answer === 'throws') throw new SyntaxError('unsupported')
    return answer
  })
}

describe('<UnsavedChangesBar> auto-dismiss', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('calls onDismiss once, after 6000 ms of saved', () => {
    const p = props({ state: 'saved' })
    render(<UnsavedChangesBar {...p} />)
    expect(SAVED_DISMISS_MS).toBe(6000)
    act(() => vi.advanceTimersByTime(5999))
    expect(p.onDismiss).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(p.onDismiss).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(60_000))
    expect(p.onDismiss).toHaveBeenCalledTimes(1)
  })

  it('is not restarted by a rerender with a new onDismiss, and calls the latest one', () => {
    const first = props({ state: 'saved' })
    const { rerender } = render(<UnsavedChangesBar {...first} />)
    act(() => vi.advanceTimersByTime(4000))
    const second = props({ state: 'saved' })
    rerender(<UnsavedChangesBar {...second} />)
    act(() => vi.advanceTimersByTime(2000))
    expect(first.onDismiss).not.toHaveBeenCalled()
    expect(second.onDismiss).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the next edit', 'dirty'],
    ['a hide', 'hidden'],
  ] as const)('does not fire after %s', (_name, next) => {
    const p = props({ state: 'saved' })
    const { rerender } = render(<UnsavedChangesBar {...p} />)
    act(() => vi.advanceTimersByTime(3000))
    rerender(<UnsavedChangesBar {...p} state={next} />)
    act(() => vi.advanceTimersByTime(10_000))
    expect(p.onDismiss).not.toHaveBeenCalled()
  })

  it('does not fire after an unmount', () => {
    const p = props({ state: 'saved' })
    const { unmount } = render(<UnsavedChangesBar {...p} />)
    act(() => vi.advanceTimersByTime(3000))
    unmount()
    act(() => vi.advanceTimersByTime(10_000))
    expect(p.onDismiss).not.toHaveBeenCalled()
  })

  // The bar with a control after it, so focus can leave. user-event cannot run under vitest's fake
  // timers here (Testing Library's async wrapper waits on a real setTimeout), so focus moves by
  // hand; jsdom sends focusin/focusout with relatedTarget.
  const tree = (p: Props) => (
    <>
      <UnsavedChangesBar {...p} />
      <button type="button">after</button>
    </>
  )
  const focus = (el: HTMLElement) => act(() => el.focus())
  const dismiss = () => screen.getByRole('button', { name: 'Dismiss' })
  const after = () => screen.getByRole('button', { name: 'after' })
  // Save focused, then the save succeeds: the bar hands focus to Dismiss.
  const saveThenSaved = (p: Props) => {
    const view = render(tree(p))
    focus(screen.getByTestId('unsaved-save'))
    view.rerender(tree({ ...p, state: 'saved' }))
    expect(dismiss()).toHaveFocus()
  }

  describe('while keyboard focus is inside the bar', () => {
    beforeEach(() => answerFocusVisible(true))

    it('waits, and counts a fresh 6000 ms from the moment focus leaves', () => {
      const p = props({ state: 'saved' })
      render(tree(p))
      focus(dismiss())
      act(() => vi.advanceTimersByTime(60_000))
      expect(p.onDismiss).not.toHaveBeenCalled()
      focus(after())
      act(() => vi.advanceTimersByTime(5999))
      expect(p.onDismiss).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(1))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })

    it('stops again when focus comes back, and restarts in full when it leaves again', () => {
      const p = props({ state: 'saved' })
      render(tree(p))
      focus(dismiss())
      focus(after())
      act(() => vi.advanceTimersByTime(4000))
      focus(dismiss())
      act(() => vi.advanceTimersByTime(60_000))
      expect(p.onDismiss).not.toHaveBeenCalled()
      focus(after())
      act(() => vi.advanceTimersByTime(5999))
      expect(p.onDismiss).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(1))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })

    it('pauses when a keyboard save handed focus to Dismiss', () => {
      const p = props()
      saveThenSaved(p)
      act(() => vi.advanceTimersByTime(60_000))
      expect(p.onDismiss).not.toHaveBeenCalled()
    })

    it('runs as usual when the user moved on to another control during the save', () => {
      const p = props()
      const { rerender } = render(tree(p))
      focus(screen.getByTestId('unsaved-save'))
      rerender(tree({ ...p, state: 'saving' }))
      focus(after()) // the user moved on before the save finished
      rerender(tree({ ...p, state: 'saved' }))
      act(() => vi.advanceTimersByTime(6000))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })

    it('does not pause for the pointer alone', () => {
      const p = props({ state: 'saved' })
      render(tree(p))
      fireEvent.mouseOver(dismiss())
      act(() => vi.advanceTimersByTime(6000))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })
  })

  describe('when the focus on the bar is not visible (a mouse click)', () => {
    beforeEach(() => answerFocusVisible(false))

    it('hides after 6000 ms although the handoff put focus on Dismiss', () => {
      const p = props()
      saveThenSaved(p)
      act(() => vi.advanceTimersByTime(5999))
      expect(p.onDismiss).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(1))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })

    it('does not stop a running countdown when focus lands on the bar', () => {
      const p = props({ state: 'saved' })
      render(tree(p))
      act(() => vi.advanceTimersByTime(4000))
      focus(dismiss())
      act(() => vi.advanceTimersByTime(2000))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })

    it('still starts a fresh 6000 ms if focus leaves the bar', () => {
      const p = props({ state: 'saved' })
      render(tree(p))
      focus(dismiss())
      focus(after())
      act(() => vi.advanceTimersByTime(5999))
      expect(p.onDismiss).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(1))
      expect(p.onDismiss).toHaveBeenCalledTimes(1)
    })
  })

  it('counts focus as keyboard when the browser has no :focus-visible', () => {
    answerFocusVisible('throws')
    const p = props()
    saveThenSaved(p)
    act(() => vi.advanceTimersByTime(60_000))
    expect(p.onDismiss).not.toHaveBeenCalled()
  })

  it('never starts a timer in the other states', () => {
    const p = props({ state: 'saving' })
    render(<UnsavedChangesBar {...p} />)
    act(() => vi.advanceTimersByTime(10_000))
    expect(p.onDismiss).not.toHaveBeenCalled()
  })
})
