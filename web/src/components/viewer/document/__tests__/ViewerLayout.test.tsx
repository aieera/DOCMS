// The measured layout (spec §4): the viewer's width comes from a ResizeObserver on its own root,
// not from the window, so the same viewer lays out right as a page and inside Quick look.

import { act, render, renderHook, screen } from '@testing-library/react'
import { StrictMode, useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useElementWidth } from '../ViewerLayout'
import { isManagerRole, useViewer } from '../ViewerContext'

// jsdom's ResizeObserver does nothing. This one lets the test fire entries at what is watched.
class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  observed: Element[] = []
  disconnected = false
  constructor(private callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this)
  }
  observe = (el: Element) => {
    this.observed.push(el)
  }
  unobserve = () => {}
  disconnect = () => {
    this.disconnected = true
  }
  fire(width: number) {
    const entries = this.observed.map((target) => ({ target, contentRect: { width, height: 100 } }))
    this.callback(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver)
  }
  static get live() {
    return FakeResizeObserver.all.filter((o) => !o.disconnected)
  }
}

/** Reports `width` for `el`, the way the browser does after layout. */
function fireResize(el: Element, width: number) {
  const observer = FakeResizeObserver.live.find((o) => o.observed.includes(el))
  if (!observer) throw new Error('nothing is watching that element')
  act(() => observer.fire(width))
}

beforeEach(() => {
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function Probe({ fallback }: { fallback?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const width = useElementWidth(ref, fallback)
  return (
    <div ref={ref} data-testid="probe">
      {width}
    </div>
  )
}
const probeWidth = () => Number(screen.getByTestId('probe').textContent)

describe('useElementWidth', () => {
  it('is the fallback (1440) until the first measurement, then the observed width', () => {
    render(<Probe />)
    expect(probeWidth()).toBe(1440)
    fireResize(screen.getByTestId('probe'), 800)
    expect(probeWidth()).toBe(800)
    fireResize(screen.getByTestId('probe'), 1181)
    expect(probeWidth()).toBe(1181)
  })

  it('takes the fallback from the caller', () => {
    render(<Probe fallback={1000} />)
    expect(probeWidth()).toBe(1000)
  })

  it('falls back again when the element reports no width (hidden, or not laid out)', () => {
    render(<Probe />)
    fireResize(screen.getByTestId('probe'), 700)
    expect(probeWidth()).toBe(700)
    fireResize(screen.getByTestId('probe'), 0)
    expect(probeWidth()).toBe(1440)
  })

  it('watches one element and stops when the component goes', () => {
    const { unmount } = render(<Probe />)
    expect(FakeResizeObserver.live).toHaveLength(1)
    unmount()
    expect(FakeResizeObserver.live).toHaveLength(0)
  })

  it('watches an element that mounts after the hook first ran', () => {
    function Late() {
      const ref = useRef<HTMLDivElement>(null)
      const [shown, setShown] = useState(false)
      const width = useElementWidth(ref)
      return (
        <>
          <button onClick={() => setShown(true)}>show</button>
          {shown ? (
            <div ref={ref} data-testid="late">
              {width}
            </div>
          ) : null}
        </>
      )
    }
    render(<Late />)
    expect(FakeResizeObserver.live).toHaveLength(0)
    act(() => screen.getByText('show').click())
    fireResize(screen.getByTestId('late'), 640)
    expect(screen.getByTestId('late')).toHaveTextContent('640')
  })

  it('keeps watching through the development double-run of effects (StrictMode)', () => {
    render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    )
    expect(FakeResizeObserver.live).toHaveLength(1)
    fireResize(screen.getByTestId('probe'), 910)
    expect(probeWidth()).toBe(910)
  })

  it('moves to a new element when the ref points at one', () => {
    function Swap() {
      const ref = useRef<HTMLDivElement>(null)
      const [key, setKey] = useState(1)
      const width = useElementWidth(ref)
      return (
        <>
          <button onClick={() => setKey(2)}>swap</button>
          <div key={key} ref={ref} data-testid="swap">
            {width}
          </div>
        </>
      )
    }
    render(<Swap />)
    const first = screen.getByTestId('swap')
    fireResize(first, 500)
    act(() => screen.getByText('swap').click())
    expect(screen.getByTestId('swap')).not.toBe(first)
    expect(FakeResizeObserver.live).toHaveLength(1)
    fireResize(screen.getByTestId('swap'), 720)
    expect(screen.getByTestId('swap')).toHaveTextContent('720')
  })

  it('does not watch when there is no ResizeObserver (old webviews)', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    render(<Probe />)
    expect(probeWidth()).toBe(1440)
  })
})

describe('useViewer', () => {
  it('throws outside a ViewerProvider', () => {
    // React logs the error it rethrows, and jsdom reports it as an uncaught window error.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const swallow = (event: ErrorEvent) => event.preventDefault()
    window.addEventListener('error', swallow)
    expect(() => renderHook(() => useViewer())).toThrow('useViewer must be used inside a ViewerProvider')
    window.removeEventListener('error', swallow)
    error.mockRestore()
  })
})

describe('isManagerRole', () => {
  it('is owner, admin and compliance_officer: the roles that manage a document today', () => {
    expect(isManagerRole('owner')).toBe(true)
    expect(isManagerRole('admin')).toBe(true)
    expect(isManagerRole('compliance_officer')).toBe(true)
  })

  it('is false for everyone else, and for no role', () => {
    expect(isManagerRole('member')).toBe(false)
    expect(isManagerRole('guest')).toBe(false)
    expect(isManagerRole('viewer')).toBe(false)
    expect(isManagerRole('')).toBe(false)
    expect(isManagerRole(null)).toBe(false)
    expect(isManagerRole(undefined)).toBe(false)
  })
})
