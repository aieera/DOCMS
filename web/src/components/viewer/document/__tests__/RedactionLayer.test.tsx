// The overlay of Redaction mode (Task 13): pending regions and candidates over the page, the remove
// buttons beside them (outside the aria-hidden drawing), and the draw tool.
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RedactionCandidate } from '@/api/redaction'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { RedactionLayer, type RedactionLayerProps } from '../RedactionLayer'
import type { DraftRegion } from '../useRedactionDraft'

const LETTER = { width: 612, height: 792 }

const region = (over: Partial<DraftRegion> = {}): DraftRegion => ({
  id: 'r1',
  page: 1,
  box: { x: 0.1, y: 0.25, w: 0.5, h: 0.05 },
  source: 'draw',
  ...over,
})

const candidate = (over: Partial<RedactionCandidate> = {}): RedactionCandidate => ({
  id: 'c1',
  document_id: 'd1',
  version_id: 'v1',
  source: 'ner',
  entity_type: 'national_id',
  entity_value: '123-45-6789',
  // 0-based page, PDF points from the top-left (the word-box frame).
  rectangles: [{ page: 0, x0: 61.2, y0: 79.2, x1: 367.2, y1: 158.4 }],
  page_number: 1,
  status: 'pending',
  created_at: '2026-04-01T00:00:00Z',
  ...over,
})

function renderLayer(over: Partial<RedactionLayerProps> = {}) {
  const props: RedactionLayerProps = {
    page: 1,
    regions: [],
    candidates: [],
    size: LETTER,
    drawing: false,
    onDraw: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  }
  return { ...render(<div style={{ position: 'relative' }}><RedactionLayer {...props} /></div>), props }
}

function placeSurface(rect: { left: number; top: number; width: number; height: number }) {
  const surface = screen.getByTestId('redaction-surface')
  surface.getBoundingClientRect = () =>
    ({ ...rect, x: rect.left, y: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, toJSON: () => ({}) }) as DOMRect
  return surface
}

function drag(surface: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: from[0], clientY: from[1] })
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: to[0], clientY: to[1] })
  fireEvent.pointerUp(surface, { pointerId: 1, clientX: to[0], clientY: to[1] })
}

const boxes = () => screen.queryAllByTestId('redaction-box')

afterEach(() => {
  Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true })
})

describe('<RedactionLayer> boxes', () => {
  it('draws a pending region in page space, from the top-left, as percentages', () => {
    renderLayer({ regions: [region()] })
    const [box] = boxes()
    expect(box).toHaveAttribute('data-kind', 'pending')
    expect(box.style.left).toBe('10%')
    expect(box.style.top).toBe('25%')
    expect(box.style.width).toBe('50%')
    expect(box.style.height).toBe('5%')
    expect(box).toHaveTextContent('Pending')
    // Page space: the layer never mirrors.
    expect(screen.getByTestId('redaction-layer')).toHaveAttribute('dir', 'ltr')
  })

  it('draws only the regions of its own page', () => {
    renderLayer({ page: 2, regions: [region({ id: 'a', page: 1 }), region({ id: 'b', page: 2 }), region({ id: 'c', page: 3 })] })
    expect(boxes()).toHaveLength(1)
  })

  it('places a candidate rectangle by its 0-based page: page 0 is the first page', () => {
    const { unmount } = renderLayer({ page: 1, candidates: [candidate()] })
    const [box] = boxes()
    expect(box).toHaveAttribute('data-kind', 'pending')
    expect(parseFloat(box.style.left)).toBeCloseTo(10, 9)
    expect(parseFloat(box.style.top)).toBeCloseTo(10, 9)
    expect(parseFloat(box.style.width)).toBeCloseTo(50, 9)
    expect(parseFloat(box.style.height)).toBeCloseTo(10, 9)
    unmount()

    renderLayer({ page: 2, candidates: [candidate()] })
    expect(boxes()).toHaveLength(0)
  })

  it('draws approved candidates solid, and leaves rejected and applied ones out', () => {
    renderLayer({
      candidates: [
        candidate({ id: 'a', status: 'approved' }),
        candidate({ id: 'b', status: 'rejected' }),
        candidate({ id: 'c', status: 'applied' }),
      ],
    })
    expect(boxes()).toHaveLength(1)
    expect(boxes()[0]).toHaveAttribute('data-kind', 'approved')
    expect(boxes()[0]).not.toHaveTextContent('Pending')
  })
})

describe('<RedactionLayer> removing a pending region', () => {
  it('offers a named button outside any aria-hidden ancestor, which removes that region', async () => {
    const user = userEvent.setup()
    const { props } = renderLayer({ regions: [region()] })
    const remove = screen.getByRole('button', { name: 'Remove pending redaction 1' })
    expect(remove.closest('[aria-hidden="true"]')).toBeNull()
    await user.click(remove)
    expect(props.onRemove).toHaveBeenCalledWith('r1')
  })

  it('numbers the buttons by the region’s place in the whole draft', () => {
    renderLayer({ page: 2, regions: [region({ id: 'a', page: 1 }), region({ id: 'b', page: 2 })] })
    expect(screen.getByRole('button', { name: 'Remove pending redaction 2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove pending redaction 1' })).not.toBeInTheDocument()
  })

  it('has no remove button for a candidate (the queue reviews those)', () => {
    renderLayer({ candidates: [candidate()] })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('<RedactionLayer> drawing', () => {
  it('turns a drag into a box, as a fraction of the page', () => {
    const { props } = renderLayer({ drawing: true })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    drag(surface, [100, 100], [600, 300])
    expect(props.onDraw).toHaveBeenCalledTimes(1)
    expect(props.onDraw).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 })
  })

  it('ignores a click and a drag thinner than 0.5% of the page', () => {
    const { props } = renderLayer({ drawing: true })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    drag(surface, [300, 300], [300, 300])
    drag(surface, [100, 100], [700, 104])
    drag(surface, [100, 100], [103, 600])
    expect(props.onDraw).not.toHaveBeenCalled()
  })

  it('keeps a small box, and a tight box over one line of text', () => {
    const { props } = renderLayer({ drawing: true })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    drag(surface, [100, 100], [120, 120])
    // 70 × 12 pt on Letter is 11.4% × 1.5% of the page.
    drag(surface, [100, 200], [214, 215])
    expect(props.onDraw).toHaveBeenCalledTimes(2)
    expect(vi.mocked(props.onDraw).mock.calls[0][0]).toEqual({ x: 0.1, y: 0.1, w: 0.02, h: 0.02 })
    expect(vi.mocked(props.onDraw).mock.calls[1][0]).toEqual({ x: 0.1, y: 0.2, w: 0.114, h: 0.015 })
  })

  it('drops a half-drawn box when the tool is turned off (Escape) or loses the pointer', () => {
    const { props, rerender } = renderLayer({ drawing: true })
    let surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 600, clientY: 300 })
    expect(screen.getByTestId('redaction-draft-box')).toBeInTheDocument()
    rerender(<div style={{ position: 'relative' }}><RedactionLayer {...props} drawing={false} /></div>)
    expect(screen.queryByTestId('redaction-draft-box')).not.toBeInTheDocument()

    rerender(<div style={{ position: 'relative' }}><RedactionLayer {...props} drawing /></div>)
    surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 600, clientY: 300 })
    fireEvent(surface, new Event('lostpointercapture', { bubbles: true }))
    expect(screen.queryByTestId('redaction-draft-box')).not.toBeInTheDocument()
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 600, clientY: 300 })
    expect(props.onDraw).not.toHaveBeenCalled()
  })

  it('gives the same box at any zoom and device pixel ratio (both are CSS pixels)', () => {
    const { props } = renderLayer({ drawing: true })
    // Zoom 100: the page is 560 px wide, here at (300, 120) on screen.
    let surface = placeSurface({ left: 300, top: 120, width: 560, height: 724.7058823529412 })
    drag(surface, [356, 120 + 72.47058823529412], [636, 120 + 217.41176470588235])
    // Zoom 200 on a device pixel ratio 2 screen, scrolled.
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true })
    surface = placeSurface({ left: 40, top: -800, width: 1120, height: 1449.4117647058824 })
    drag(surface, [152, -800 + 144.94117647058823], [712, -800 + 434.8235294117647])
    expect(props.onDraw).toHaveBeenCalledTimes(2)
    for (const [box] of vi.mocked(props.onDraw).mock.calls) {
      expect(box.x).toBeCloseTo(0.1, 12)
      expect(box.y).toBeCloseTo(0.1, 12)
      expect(box.w).toBeCloseTo(0.5, 12)
      expect(box.h).toBeCloseTo(0.2, 12)
    }
  })

  it('draws nothing and lets the page be read while the tool is off', () => {
    const { props } = renderLayer({ drawing: false })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    expect(surface.className).toContain('pointer-events-none')
    drag(surface, [100, 100], [600, 300])
    expect(props.onDraw).not.toHaveBeenCalled()
  })

  it('shows the box being drawn and drops it on a cancelled pointer', () => {
    const { props } = renderLayer({ drawing: true })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 600, clientY: 300 })
    expect(screen.getByTestId('redaction-draft-box')).toBeInTheDocument()
    fireEvent.pointerCancel(surface, { pointerId: 1 })
    expect(screen.queryByTestId('redaction-draft-box')).not.toBeInTheDocument()
    expect(props.onDraw).not.toHaveBeenCalled()
  })

  it('ignores a secondary button', () => {
    const { props } = renderLayer({ drawing: true })
    const surface = placeSurface({ left: 0, top: 0, width: 1000, height: 1000 })
    fireEvent.pointerDown(surface, { pointerId: 1, button: 2, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(surface, { pointerId: 1, button: 2, clientX: 600, clientY: 300 })
    expect(props.onDraw).not.toHaveBeenCalled()
  })
})

describe('<RedactionLayer> accessibility', () => {
  it('has no axe violations in light, dark and RTL with a pending region and candidates', async () => {
    for (const mode of AXE_MODES) {
      const r = render(
        inMode(
          <div style={{ position: 'relative' }}>
            <RedactionLayer
              page={1}
              regions={[region()]}
              candidates={[candidate(), candidate({ id: 'c2', status: 'approved' })]}
              size={LETTER}
              drawing
              onDraw={vi.fn()}
              onRemove={vi.fn()}
            />
          </div>,
          mode,
        ),
      )
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
