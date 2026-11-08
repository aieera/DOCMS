import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ColumnDef } from '@tanstack/react-table'
import type { ReactNode } from 'react'

import { DataTable, type DataTableProps, type DataTableRowProps } from '@/components/ui/DataTable'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// The explorer extensions of DataTable (spec 6.8): frame, row override, roving
// focus, virtual rows and container breakpoints. The look/selection/sort/state
// behaviour is covered by DataTable.test.tsx.

interface Item {
  id: string
  name: string
  size: number
}

const DATA: Item[] = [
  { id: 'a', name: 'Contract A', size: 30 },
  { id: 'b', name: 'Brief B', size: 10 },
  { id: 'c', name: 'Zeta C', size: 20 },
]

function makeItems(n: number): Item[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    name: `Doc ${String(i).padStart(3, '0')}`,
    size: i,
  }))
}

const COLUMNS: ColumnDef<Item, unknown>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'size', header: 'Size', meta: { align: 'end', width: '120px' } },
]

type Props = Partial<DataTableProps<Item>>

function table(props: Props = {}) {
  return (
    <DataTable<Item>
      aria-label="Items"
      columns={COLUMNS}
      data={DATA}
      getRowId={(r) => r.id}
      {...props}
    />
  )
}

function renderTable(props: Props = {}) {
  return render(table(props))
}

// The body's <tr>s in DOM order, spacers included.
function bodyRows(): HTMLTableRowElement[] {
  const el = document.querySelector('table') as HTMLTableElement
  return Array.from(el.tBodies[0].rows)
}

// Only the rows that stand for data (the aria-hidden spacers are left out).
function dataRows(): HTMLTableRowElement[] {
  return bodyRows().filter((r) => r.getAttribute('aria-hidden') !== 'true')
}

function spacers(): HTMLTableRowElement[] {
  return bodyRows().filter((r) => r.getAttribute('aria-hidden') === 'true')
}

function withSelection(selected: string[], onChange = vi.fn()): Props {
  return { selection: { selected: new Set(selected), rowLabel: (r) => r.name, onChange } }
}

// jsdom has no layout, so the scroller measures 0px and the virtualizer would
// render no rows. @tanstack/virtual-core 3.19 reads the scroller's
// clientWidth/clientHeight (older versions read getBoundingClientRect), so both
// are faked at 800x420.
function mockViewport(width = 800, height = 420) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  })
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width)
}

// The scroll wrapper is the table's parent.
function scroller(): HTMLElement {
  return (document.querySelector('table') as HTMLTableElement).parentElement as HTMLElement
}

function scrollTo(top: number) {
  const wrapper = scroller()
  act(() => {
    wrapper.scrollTop = top
    fireEvent.scroll(wrapper)
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('<DataTable> frame', () => {
  it('draws the card chrome by default and with frame="card"', () => {
    renderTable({ frame: 'card' })
    expect(screen.getByTestId('data-table')).toHaveClass(
      'overflow-hidden',
      'rounded-[14px]',
      'border',
      'bg-card',
      'shadow-sm',
    )
  })

  it('frame="none" drops the border, radius, shadow and bg-card but keeps className and the test id', () => {
    renderTable({ frame: 'none', className: 'mt-4' })
    const frame = screen.getByTestId('data-table')
    expect(frame).not.toHaveClass('rounded-[14px]')
    expect(frame).not.toHaveClass('shadow-sm')
    expect(frame).not.toHaveClass('border')
    expect(frame).not.toHaveClass('bg-card')
    expect(frame).toHaveClass('mt-4')
    expect(frame).toContainElement(screen.getByRole('table'))
  })

  it('frame="none" keeps the scrolling wrapper and the sticky header', () => {
    renderTable({ frame: 'none', maxHeight: '300px', minWidth: 640 })
    expect(scroller()).toHaveClass('overflow-x-auto', 'overflow-y-auto')
    expect(scroller()).toHaveStyle({ maxHeight: '300px' })
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveClass('sticky', 'top-0', 'z-[2]')
  })

  it('frame="none" still draws the footer divider', () => {
    renderTable({ frame: 'none', footer: <button type="button">Load more</button> })
    const footer = screen.getByRole('button', { name: 'Load more' }).parentElement
    expect(footer).toHaveClass('border-t', 'px-4', 'py-3')
  })
})

describe('<DataTable> RowComponent', () => {
  function Custom({ row, index, selected, children, ...rest }: DataTableRowProps<Item>) {
    seen.push({ id: row.id, index, selected })
    return (
      <tr data-kind="custom" {...rest}>
        {children}
      </tr>
    )
  }
  let seen: Array<{ id: string; index: number; selected: boolean }> = []
  beforeEach(() => {
    seen = []
  })

  it('renders every row through the override and hands it row, index and selected', () => {
    renderTable({ RowComponent: Custom, ...withSelection(['b']) })
    const rows = dataRows()
    expect(rows).toHaveLength(3)
    for (const r of rows) expect(r).toHaveAttribute('data-kind', 'custom')
    const last = (id: string) => seen.filter((s) => s.id === id).pop()
    expect(last('a')).toEqual({ id: 'a', index: 0, selected: false })
    expect(last('b')).toEqual({ id: 'b', index: 1, selected: true })
    expect(last('c')).toEqual({ id: 'c', index: 2, selected: false })
  })

  it('index follows the display order after sorting', async () => {
    const user = userEvent.setup()
    renderTable({ RowComponent: Custom })
    // A numeric column sorts descending on its first click: 30, 20, 10.
    await user.click(screen.getByRole('button', { name: 'Size' }))
    const last = (id: string) => seen.filter((s) => s.id === id).pop()
    expect(last('a')?.index).toBe(0)
    expect(last('c')?.index).toBe(1)
    expect(last('b')?.index).toBe(2)
  })

  it('passes the row attributes it would put on its own <tr>', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    renderTable({
      RowComponent: Custom,
      ...withSelection(['b']),
      onRowClick,
      getRowTestId: (r) => `row-${r.id}`,
      rowClassName: (r) => (r.id === 'a' ? 'extra-a' : undefined),
    })
    const rowA = screen.getByTestId('row-a')
    // aria-selected survives the override (the selection is on).
    expect(rowA).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('row-b')).toHaveAttribute('aria-selected', 'true')
    // PF-11: the row class reaches the override, relative included.
    expect(rowA).toHaveClass('relative', 'border-b', 'extra-a')
    expect(screen.getByTestId('row-b')).toHaveClass('relative', 'bg-selected')
    await user.click(within(rowA).getByText('Contract A'))
    expect(onRowClick).toHaveBeenCalledWith(DATA[0])
  })

  it('the selection checkbox cell still renders inside an overridden row', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable({ RowComponent: Custom, ...withSelection([], onChange) })
    await user.click(screen.getByRole('checkbox', { name: /Select .*Brief B/ }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect([...onChange.mock.calls[0][0]]).toEqual(['b'])
  })

  it('passes the roving tab stop and the focus handler to the override under rowFocus', () => {
    const onActiveChange = vi.fn()
    renderTable({ RowComponent: Custom, rowFocus: { activeId: 'c', onActiveChange } })
    const rows = dataRows()
    expect(rows.map((r) => r.tabIndex)).toEqual([-1, -1, 0])
    fireEvent.focus(rows[0])
    expect(onActiveChange).toHaveBeenCalledWith('a')
  })
})

describe('<DataTable> rowFocus', () => {
  it('is a plain table without rowFocus', () => {
    renderTable()
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    expect(screen.queryByRole('gridcell')).not.toBeInTheDocument()
    for (const r of dataRows()) expect(r).not.toHaveAttribute('tabindex')
  })

  it('becomes a named grid with gridcells and column headers', () => {
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() } })
    const grid = screen.getByRole('grid', { name: 'Items' })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(within(grid).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Size'])
    expect(within(grid).getAllByRole('gridcell')).toHaveLength(6)
    expect(within(grid).getAllByRole('row')).toHaveLength(4)
  })

  it('gives the active row the only tab stop', () => {
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() } })
    const [a, b, c] = dataRows()
    expect(b.tabIndex).toBe(0)
    expect(a.tabIndex).toBe(-1)
    expect(c.tabIndex).toBe(-1)
  })

  it('falls back to the first row as the tab stop when no rendered row is active', () => {
    const { rerender } = renderTable({ rowFocus: { activeId: null, onActiveChange: vi.fn() } })
    expect(dataRows().map((r) => r.tabIndex)).toEqual([0, -1, -1])
    rerender(table({ rowFocus: { activeId: 'gone', onActiveChange: vi.fn() } }))
    expect(dataRows().map((r) => r.tabIndex)).toEqual([0, -1, -1])
  })

  it('moves the tab stop when the caller changes activeId', () => {
    const { rerender } = renderTable({ rowFocus: { activeId: 'a', onActiveChange: vi.fn() } })
    expect(dataRows().map((r) => r.tabIndex)).toEqual([0, -1, -1])
    rerender(table({ rowFocus: { activeId: 'c', onActiveChange: vi.fn() } }))
    expect(dataRows().map((r) => r.tabIndex)).toEqual([-1, -1, 0])
  })

  it('focusing a row reports its id', () => {
    const onActiveChange = vi.fn()
    renderTable({ rowFocus: { activeId: 'b', onActiveChange } })
    const [, , c] = dataRows()
    act(() => c.focus())
    expect(onActiveChange).toHaveBeenLastCalledWith('c')
  })

  it('focusing a control inside a row reports that row', () => {
    const onActiveChange = vi.fn()
    renderTable({
      rowFocus: { activeId: 'b', onActiveChange },
      columns: [
        {
          accessorKey: 'name',
          header: 'Name',
          cell: ({ row }) => <a href={`#${row.original.id}`}>{row.original.name}</a>,
        },
      ],
    })
    act(() => screen.getByRole('link', { name: 'Zeta C' }).focus())
    expect(onActiveChange).toHaveBeenLastCalledWith('c')
  })

  it('has no built-in arrow-key handling (the caller owns the keys)', async () => {
    const user = userEvent.setup()
    const onActiveChange = vi.fn()
    renderTable({ rowFocus: { activeId: 'b', onActiveChange } })
    act(() => dataRows()[1].focus())
    onActiveChange.mockClear()
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Home}{End}')
    expect(onActiveChange).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(dataRows()[1])
  })

  it('takes the row checkboxes out of the tab order but not the select-all box', () => {
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() }, ...withSelection([]) })
    for (const box of screen.getAllByRole('checkbox', { name: /^Select (?!all)/ })) {
      expect(box).toHaveAttribute('tabindex', '-1')
    }
    expect(screen.getByRole('checkbox', { name: 'Select all' })).not.toHaveAttribute('tabindex', '-1')
  })

  it('leaves the row checkboxes tabbable without rowFocus', () => {
    renderTable(withSelection([]))
    for (const box of screen.getAllByRole('checkbox')) {
      expect(box).not.toHaveAttribute('tabindex', '-1')
    }
  })

  it('tabbing visits the header controls, then the active row only, and skips the row checkboxes', async () => {
    const user = userEvent.setup()
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() }, ...withSelection([]) })
    await user.tab()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Name' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Size' })).toHaveFocus()
    await user.tab()
    expect(dataRows()[1]).toHaveFocus()
    await user.tab()
    expect(document.body).toHaveFocus()
  })

  it('draws a focus ring inside focusable rows: a named group on the row, inset shadows on the cells', () => {
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() } })
    for (const r of dataRows()) {
      expect(r).toHaveClass('group/row', 'focus-visible:outline-none')
      const [first, last] = [r.cells[0], r.cells[1]]
      // top and bottom on every cell
      expect(first.className).toContain('inset_0_2px_0_0_var(--ring)')
      expect(first.className).toContain('inset_0_-2px_0_0_var(--ring)')
      // first: the inline-start edge (left in LTR, right under rtl:); last: the inline-end edge
      expect(first).toHaveClass('group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]')
      expect(first).toHaveClass('rtl:group-focus-visible/row:shadow-[inset_-2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]')
      expect(last).toHaveClass('group-focus-visible/row:shadow-[inset_-2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]')
      expect(last).toHaveClass('rtl:group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]')
    }
  })

  it('puts the start edge of the ring on the selection cell and only top and bottom on the middle cells', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'size', header: 'Size' },
      { id: 'kind', header: 'Kind', cell: () => 'k' },
    ]
    renderTable({ columns, rowFocus: { activeId: 'b', onActiveChange: vi.fn() }, ...withSelection([]) })
    const row = dataRows()[0]
    expect(row.cells[0].className).toContain('group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring)')
    expect(row.cells[1].className).toContain(
      'group-focus-visible/row:shadow-[inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]',
    )
    expect(row.cells[1].className).not.toContain('rtl:')
    expect(row.cells[2].className).toContain('group-focus-visible/row:shadow-[inset_0_2px_0_0_var(--ring)')
    expect(row.cells[2].className).not.toContain('inset_2px_0_0_0')
    expect(row.cells[3].className).toContain('group-focus-visible/row:shadow-[inset_-2px_0_0_0_var(--ring)')
  })

  it('draws no ring and no row group without rowFocus', () => {
    renderTable(withSelection([]))
    for (const r of dataRows()) {
      expect(r).not.toHaveClass('group/row')
      for (const c of Array.from(r.cells)) expect(c.className).not.toContain('--ring')
    }
  })

  it('keeps aria-selected on rows in grid mode', () => {
    renderTable({ rowFocus: { activeId: 'b', onActiveChange: vi.fn() }, ...withSelection(['c']) })
    expect(dataRows().map((r) => r.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
  })
})

describe('<DataTable> virtualize', () => {
  beforeEach(() => {
    mockViewport()
  })

  const VIRTUAL = { threshold: 200, rowHeight: 42 }

  it('renders only a window of the rows, with an aria-hidden spacer for each side that has rows beyond it', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    const rows = dataRows()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(40)
    expect(rows[0].cells[0]).toHaveTextContent('Doc 000')
    // viewport 420 / 42 = 10 rows, plus the default overscan of 10, from the top.
    expect(rows).toHaveLength(20)
    // At the top there is nothing above: only the bottom spacer.
    expect(spacers()).toHaveLength(1)
    expect(bodyRows()[0]).toBe(rows[0])
    expect(bodyRows()[bodyRows().length - 1]).toBe(spacers()[0])
    scrollTo(4200)
    expect(spacers()).toHaveLength(2)
    expect(bodyRows()[0]).toBe(spacers()[0])
    expect(bodyRows()[bodyRows().length - 1]).toBe(spacers()[1])
  })

  it('sizes the spacers so the scroll height is the full list', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    const [bottom] = spacers()
    const rendered = dataRows().length
    expect(bottom.cells[0]).toHaveStyle({ height: `${(500 - rendered) * 42}px` })
    expect(bottom.cells[0]).toHaveAttribute('colspan', '2')
    scrollTo(10080)
    const [top, bottom2] = spacers()
    const height = (el: HTMLTableRowElement) => Number.parseFloat(el.cells[0].style.height)
    expect(height(top) + dataRows().length * 42 + height(bottom2)).toBe(500 * 42)
    expect(top.cells[0]).toHaveAttribute('colspan', '2')
  })

  it('scrolled to the end there is no bottom spacer, so the last row is the tbody\'s last child', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    scrollTo(500 * 42 - 420)
    const last = dataRows()[dataRows().length - 1]
    expect(last.cells[0]).toHaveTextContent('Doc 499')
    expect(spacers()).toHaveLength(1) // the top one
    const tbody = (document.querySelector('table') as HTMLTableElement).tBodies[0]
    expect(tbody.lastElementChild).toBe(last)
    expect(last).toHaveClass('last:border-b-0')
    // and a row in the middle of the window is not last, so it keeps its divider
    expect(dataRows()[0]).not.toBe(tbody.lastElementChild)
  })

  it('numbers the table and the rows for assistive technology', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '501')
    expect(screen.getAllByRole('row')[0]).toHaveAttribute('aria-rowindex', '1')
    const rows = dataRows()
    expect(rows[0]).toHaveAttribute('aria-rowindex', '2')
    expect(rows[1]).toHaveAttribute('aria-rowindex', '3')
  })

  it('renders every row when the count does not exceed the threshold', () => {
    renderTable({ data: makeItems(100), virtualize: VIRTUAL, maxHeight: '420px' })
    expect(dataRows()).toHaveLength(100)
    expect(spacers()).toHaveLength(0)
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-rowcount')
    expect(dataRows()[0]).not.toHaveAttribute('aria-rowindex')
  })

  it('does not virtualise at exactly the threshold', () => {
    renderTable({ data: makeItems(200), virtualize: VIRTUAL, maxHeight: '420px' })
    expect(dataRows()).toHaveLength(200)
    expect(spacers()).toHaveLength(0)
  })

  it('virtualises at threshold + 1', () => {
    renderTable({ data: makeItems(201), virtualize: VIRTUAL, maxHeight: '420px' })
    expect(dataRows().length).toBeLessThan(40)
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '202')
  })

  it('starts and stops windowing as the data crosses the threshold', () => {
    const props = { virtualize: VIRTUAL, maxHeight: '420px' }
    const { rerender } = renderTable({ ...props, data: makeItems(100) })
    expect(dataRows()).toHaveLength(100)
    rerender(table({ ...props, data: makeItems(500) }))
    expect(dataRows()).toHaveLength(20)
    expect(screen.getByRole('table')).toHaveAttribute('aria-rowcount', '501')
    rerender(table({ ...props, data: makeItems(100) }))
    expect(dataRows()).toHaveLength(100)
    expect(spacers()).toHaveLength(0)
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-rowcount')
  })

  it('renders every row when virtualize is set without maxHeight (nothing scrolls inside the table)', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL })
    expect(dataRows()).toHaveLength(500)
    expect(spacers()).toHaveLength(0)
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-rowcount')
  })

  it('honours a custom overscan', () => {
    renderTable({
      data: makeItems(500),
      virtualize: { ...VIRTUAL, overscan: 2 },
      maxHeight: '420px',
    })
    // 10 rows in view + 2 overscan below.
    expect(dataRows()).toHaveLength(12)
  })

  it('pins every row to the declared rowHeight', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    for (const r of dataRows()) expect(r).toHaveStyle({ height: '42px' })
  })

  it('keeps the sticky header', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveClass('sticky', 'top-0')
    expect(scroller()).toHaveClass('overflow-y-auto')
    expect(scroller()).toHaveStyle({ maxHeight: '420px' })
  })

  it('spacer rows are not interactive, relative, or focusable', () => {
    renderTable({
      data: makeItems(500),
      virtualize: VIRTUAL,
      maxHeight: '420px',
      rowFocus: { activeId: 'r0', onActiveChange: vi.fn() },
      onRowClick: vi.fn(),
    })
    scrollTo(4200) // both spacers
    expect(spacers()).toHaveLength(2)
    for (const s of spacers()) {
      expect(s).not.toHaveClass('relative')
      expect(s).not.toHaveAttribute('tabindex')
      expect(s).not.toHaveClass('cursor-pointer')
    }
  })

  it('moves the window when the wrapper scrolls', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    scrollTo(4200) // row 100
    const rows = dataRows()
    expect(rows.length).toBeLessThan(40)
    const first = Number(rows[0].getAttribute('aria-rowindex')) - 2
    expect(first).toBeGreaterThan(80)
    expect(first).toBeLessThanOrEqual(100)
    expect(rows[0].cells[0]).toHaveTextContent(`Doc ${String(first).padStart(3, '0')}`)
    const [top, bottom] = spacers()
    expect(top.cells[0]).toHaveStyle({ height: `${first * 42}px` })
    const last = first + rows.length
    expect(bottom.cells[0]).toHaveStyle({ height: `${(500 - last) * 42}px` })
  })

  it('windows over the sorted rows', async () => {
    const user = userEvent.setup()
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px' })
    await user.click(screen.getByRole('button', { name: 'Size' })) // descending first
    expect(dataRows()[0].cells[0]).toHaveTextContent('Doc 499')
    expect(dataRows()[0]).toHaveAttribute('aria-rowindex', '2')
  })

  it('shows skeletons, not a window, while loading', () => {
    renderTable({ data: makeItems(500), virtualize: VIRTUAL, maxHeight: '420px', isLoading: true })
    expect(bodyRows()).toHaveLength(5)
    expect(spacers()).toHaveLength(0)
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-rowcount')
  })

  it('works with a RowComponent and row focus on the windowed rows', () => {
    function Custom({ row, index, selected, children, ...rest }: DataTableRowProps<Item>) {
      void row
      void index
      void selected
      return (
        <tr data-kind="custom" {...rest}>
          {children}
        </tr>
      )
    }
    renderTable({
      data: makeItems(500),
      virtualize: VIRTUAL,
      maxHeight: '420px',
      RowComponent: Custom,
      rowFocus: { activeId: 'r3', onActiveChange: vi.fn() },
    })
    const rows = dataRows()
    expect(rows.every((r) => r.getAttribute('data-kind') === 'custom')).toBe(true)
    expect(rows[0]).toHaveAttribute('aria-rowindex', '2')
    expect(rows.map((r) => r.tabIndex).filter((t) => t === 0)).toHaveLength(1)
    expect(rows[3].tabIndex).toBe(0)
  })

  it('falls back to the first row in view as the tab stop when the active row is outside the window', () => {
    renderTable({
      data: makeItems(500),
      virtualize: VIRTUAL,
      maxHeight: '420px',
      rowFocus: { activeId: 'r400', onActiveChange: vi.fn() },
    })
    // At the top the first row in view is the first row painted.
    let rows = dataRows()
    expect(rows[0].tabIndex).toBe(0)
    expect(rows.filter((r) => r.tabIndex === 0)).toHaveLength(1)
    // Scrolled to row 100 the window starts at the overscan (row 90); the tab stop is the row in view.
    scrollTo(4200)
    rows = dataRows()
    expect(rows[0].cells[0]).toHaveTextContent('Doc 090')
    const stops = rows.filter((r) => r.tabIndex === 0)
    expect(stops).toHaveLength(1)
    expect(stops[0].cells[0]).toHaveTextContent('Doc 100')
  })

  it('keeps the active row as the tab stop wherever it is in the window', () => {
    renderTable({
      data: makeItems(500),
      virtualize: VIRTUAL,
      maxHeight: '420px',
      rowFocus: { activeId: 'r95', onActiveChange: vi.fn() },
    })
    scrollTo(4200)
    const stops = dataRows().filter((r) => r.tabIndex === 0)
    expect(stops).toHaveLength(1)
    expect(stops[0].cells[0]).toHaveTextContent('Doc 095')
  })

  it('PF-12: "Select all" selects every row of data, not the window', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable({
      data: makeItems(500),
      virtualize: VIRTUAL,
      maxHeight: '420px',
      ...withSelection([], onChange),
    })
    expect(dataRows().length).toBeLessThan(40)
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0] as Set<string>
    expect(next).toBeInstanceOf(Set)
    expect(next.size).toBe(500)
    expect(next.has('r0')).toBe(true)
    expect(next.has('r499')).toBe(true)
  })

  it('PF-12: the select-all box is checked once all 500 rows are selected, mixed for a window-sized subset', () => {
    const items = makeItems(500)
    const all = items.map((i) => i.id)
    const { rerender } = renderTable({
      data: items,
      virtualize: VIRTUAL,
      maxHeight: '420px',
      ...withSelection(all),
    })
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeChecked()
    // Every rendered row selected, the rest not: still a partial selection.
    rerender(
      table({
        data: items,
        virtualize: VIRTUAL,
        maxHeight: '420px',
        ...withSelection(all.slice(0, 20)),
      }),
    )
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'mixed')
  })
})

describe('<DataTable> hideBelowContainer', () => {
  const COLUMNS_BC: ColumnDef<Item, unknown>[] = [
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'size', header: 'Size', meta: { hideBelowContainer: 640 } },
  ]

  function styleText(): string {
    return Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n')
  }

  it('tags the cells with data-col and emits a container query for the column', () => {
    renderTable({ columns: COLUMNS_BC })
    expect(screen.getByRole('columnheader', { name: 'Size' })).toHaveAttribute('data-col', 'size')
    for (const r of dataRows()) {
      expect(r.cells[1]).toHaveAttribute('data-col', 'size')
      expect(r.cells[0]).toHaveAttribute('data-col', 'name')
    }
    const css = styleText()
    expect(css).toContain('@container')
    expect(css).toContain('(max-width: 639.98px)')
    expect(css).toContain('[data-col="size"]')
    expect(css).toContain('display: none')
    expect(css).not.toContain('[data-col="name"]')
  })

  it('turns the scroll wrapper into a named inline-size container', () => {
    renderTable({ columns: COLUMNS_BC })
    const wrapper = scroller()
    expect(wrapper).toHaveClass('[container-type:inline-size]')
    const queryName = /@container (dt-[A-Za-z0-9]+) /.exec(styleText())?.[1]
    expect(queryName).toBeTruthy()
    expect(wrapper.style.containerName).toBe(queryName)
  })

  it('emits one rule per such column, each at its own width', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'size', header: 'Size', meta: { hideBelowContainer: 640 } },
      { id: 'extra', header: 'Extra', cell: () => 'x', meta: { hideBelowContainer: 900 } },
    ]
    renderTable({ columns })
    const css = styleText()
    expect(css.match(/@container/g)).toHaveLength(2)
    expect(css).toContain('(max-width: 639.98px)')
    expect(css).toContain('(max-width: 899.98px)')
    expect(css).toContain('[data-col="extra"]')
  })

  it('gives each table its own container name', () => {
    render(
      <>
        {table({ columns: COLUMNS_BC, 'data-testid': 'one' })}
        {table({ columns: COLUMNS_BC, 'data-testid': 'two' })}
      </>,
    )
    const names = Array.from(styleText().matchAll(/@container (dt-[A-Za-z0-9]+) /g)).map((m) => m[1])
    expect(names).toHaveLength(2)
    expect(names[0]).not.toBe(names[1])
    const wrappers = Array.from(document.querySelectorAll<HTMLElement>('table')).map((t) => t.parentElement!)
    expect(wrappers.map((w) => w.style.containerName).sort()).toEqual([...names].sort())
  })

  it('adds no container, style or width query to a table without such a column', () => {
    renderTable()
    expect(scroller()).not.toHaveClass('[container-type:inline-size]')
    expect(document.querySelector('style')).toBeNull()
  })

  it('tags skeleton cells too, so a loading table narrows with its header', () => {
    renderTable({ columns: COLUMNS_BC, isLoading: true })
    for (const r of bodyRows()) expect(r.cells[1]).toHaveAttribute('data-col', 'size')
  })

  it('combines with the viewport hideBelow on the same column', () => {
    renderTable({
      columns: [
        { accessorKey: 'name', header: 'Name' },
        { accessorKey: 'size', header: 'Size', meta: { hideBelow: 'wide', hideBelowContainer: 700 } },
      ],
    })
    const th = screen.getByRole('columnheader', { name: 'Size' })
    expect(th).toHaveClass('hidden', 'wide:table-cell')
    expect(th).toHaveAttribute('data-col', 'size')
  })

  it('escapes a quote or backslash in a column id so the rule stays well-formed', () => {
    renderTable({
      columns: [
        { accessorKey: 'name', header: 'Name' },
        { id: 'we"ird\\id', header: 'Odd', cell: () => 'x', meta: { hideBelowContainer: 500 } },
      ],
    })
    expect(styleText()).toContain('[data-col="we\\"ird\\\\id"]')
  })

  it('writes newline characters in a column id as hex escapes, so the id cannot end the selector', () => {
    renderTable({
      columns: [
        { accessorKey: 'name', header: 'Name' },
        { id: 'a\nb\rc\fd', header: 'Odd', cell: () => 'x', meta: { hideBelowContainer: 500 } },
      ],
    })
    const css = styleText()
    expect(css).toContain('[data-col="a\\a b\\d c\\c d"]')
    // one rule, no raw line break inside the selector
    expect(css).not.toMatch(/data-col="[^"]*[\n\r\f]/)
    expect(css.match(/@container/g)).toHaveLength(1)
  })
})

describe('<DataTable> selection without getRowId', () => {
  it('warns once in development that selection keys on the row index', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const props = { getRowId: undefined, ...withSelection([]) }
    const { rerender } = renderTable(props)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toMatch(/getRowId/)
    expect(String(warn.mock.calls[0][0])).toMatch(/row index/)
    rerender(table(props))
    rerender(table({ ...props, density: 'compact' }))
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when getRowId is passed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderTable(withSelection([]))
    expect(warn).not.toHaveBeenCalled()
  })

  it('stays quiet when there is no selection', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderTable({ getRowId: undefined })
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns once per component instance', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const props = { getRowId: undefined, ...withSelection([]) }
    render(
      <>
        {table(props)}
        {table(props)}
      </>,
    )
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('<DataTable> extensions accessibility', () => {
  it.each(AXE_MODES)('has no axe violations in %s for the grid (rowFocus + selection)', async (mode) => {
    const ui: ReactNode = table({
      caption: 'All items',
      rowFocus: { activeId: 'b', onActiveChange: vi.fn() },
      ...withSelection(['c']),
    })
    const { container } = render(inMode(<>{ui}</>, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations in %s for a virtualised table', async (mode) => {
    mockViewport()
    const ui: ReactNode = table({
      data: makeItems(500),
      virtualize: { threshold: 200, rowHeight: 42 },
      maxHeight: '420px',
      caption: 'All items',
      ...withSelection(['r1']),
    })
    const { container } = render(inMode(<>{ui}</>, mode))
    expect(dataRows().length).toBeLessThan(40)
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations in %s for a virtualised grid with an overridden row', async (mode) => {
    mockViewport()
    function Custom({ row, index, selected, children, ...rest }: DataTableRowProps<Item>) {
      void row
      void index
      void selected
      return <tr {...rest}>{children}</tr>
    }
    const ui: ReactNode = table({
      data: makeItems(500),
      virtualize: { threshold: 200, rowHeight: 42 },
      maxHeight: '420px',
      RowComponent: Custom,
      rowFocus: { activeId: 'r2', onActiveChange: vi.fn() },
      ...withSelection([]),
    })
    const { container } = render(inMode(<>{ui}</>, mode))
    await expectNoAxeViolations(container)
  })
})
