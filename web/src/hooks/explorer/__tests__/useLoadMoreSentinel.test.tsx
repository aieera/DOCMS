import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FakeIntersectionObserver } from '@/test/fakeIntersectionObserver'

import { scrollParent, useLoadMoreSentinel } from '../useLoadMoreSentinel'

beforeEach(() => FakeIntersectionObserver.install())
afterEach(() => FakeIntersectionObserver.uninstall())

function Probe({ enabled = true, onLoad = () => {}, marginPx = 840, scrollStyle = 'overflow-y:auto' }: { enabled?: boolean; onLoad?: () => void; marginPx?: number; scrollStyle?: string }) {
  const ref = useLoadMoreSentinel({ enabled, onLoad, marginPx })
  return (
    <div data-testid="scroller" style={Object.fromEntries(scrollStyle.split(';').filter(Boolean).map((d) => d.split(':')))}>
      <div>
        <div ref={ref} data-testid="sentinel" />
      </div>
    </div>
  )
}

const live = () => FakeIntersectionObserver.live

describe('useLoadMoreSentinel', () => {
  it('observes the sentinel against its nearest scrolling ancestor, with the margin below', () => {
    const { getByTestId } = render(<Probe />)
    const [observer] = live()
    expect(live()).toHaveLength(1)
    expect(observer.options?.root).toBe(getByTestId('scroller'))
    expect(observer.options?.rootMargin).toBe('0px 0px 840px 0px')
    expect(observer.observed).toEqual([getByTestId('sentinel')])
  })

  it('takes the margin it is given', () => {
    render(<Probe marginPx={300} />)
    expect(live()[0].options?.rootMargin).toBe('0px 0px 300px 0px')
  })

  it('treats overflow-y:scroll as a scroller too', () => {
    const { getByTestId } = render(<Probe scrollStyle="overflow-y:scroll" />)
    expect(live()[0].options?.root).toBe(getByTestId('scroller'))
  })

  it('has the viewport as its root when no ancestor scrolls', () => {
    render(<Probe scrollStyle="overflow-y:visible" />)
    expect(live()[0].options?.root).toBeNull()
  })

  it('calls onLoad once for an intersecting report, and not for one that is not', () => {
    const onLoad = vi.fn()
    render(<Probe onLoad={onLoad} />)
    live()[0].fire(false)
    expect(onLoad).not.toHaveBeenCalled()
    live()[0].fire(true)
    expect(onLoad).toHaveBeenCalledTimes(1)
  })

  it('constructs no observer while it is not enabled', () => {
    render(<Probe enabled={false} />)
    expect(FakeIntersectionObserver.instances).toHaveLength(0)
  })

  it('starts observing when it becomes enabled and stops when it is not', () => {
    const { rerender } = render(<Probe enabled={false} />)
    expect(FakeIntersectionObserver.instances).toHaveLength(0)
    rerender(<Probe enabled />)
    expect(live()).toHaveLength(1)
    rerender(<Probe enabled={false} />)
    expect(live()).toHaveLength(0)
  })

  it('calls the latest onLoad without building a new observer', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Probe onLoad={first} />)
    rerender(<Probe onLoad={second} />)
    expect(FakeIntersectionObserver.instances).toHaveLength(1)
    live()[0].fire(true)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('disconnects when the sentinel goes away', () => {
    const { unmount } = render(<Probe />)
    unmount()
    expect(live()).toHaveLength(0)
  })

  it('does nothing where there is no IntersectionObserver', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('IntersectionObserver', undefined)
    expect(() => render(<Probe />)).not.toThrow()
  })
})

describe('scrollParent', () => {
  it('is the nearest ancestor that scrolls vertically, not the element itself', () => {
    const { getByTestId } = render(
      <div data-testid="outer" style={{ overflowY: 'auto' }}>
        <div data-testid="inner" style={{ overflowY: 'scroll' }}>
          <span data-testid="leaf" style={{ overflowY: 'auto' }} />
        </div>
      </div>,
    )
    expect(scrollParent(getByTestId('leaf'))).toBe(getByTestId('inner'))
    expect(scrollParent(getByTestId('inner'))).toBe(getByTestId('outer'))
    expect(scrollParent(getByTestId('outer'))).toBeNull()
  })
})
