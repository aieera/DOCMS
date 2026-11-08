import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ColumnDef, SortingState } from '@tanstack/react-table'

import { DataTable, type DataTableProps } from '@/components/ui/DataTable'
import { isolate } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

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

const COLUMNS: ColumnDef<Item, unknown>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'size', header: 'Size', meta: { align: 'end', width: '120px' } },
]

type Props = Partial<DataTableProps<Item>>

function renderTable(props: Props = {}) {
  return render(
    <DataTable<Item>
      aria-label="Items"
      columns={COLUMNS}
      data={DATA}
      getRowId={(r) => r.id}
      {...props}
    />,
  )
}

// The body's <tr>s in DOM order (the header row is not among them).
function bodyRows(): HTMLTableRowElement[] {
  const table = screen.getByRole('table') as HTMLTableElement
  return Array.from(table.tBodies[0].rows)
}

function names(): string[] {
  return bodyRows().map((r) => r.cells[0].textContent ?? '')
}

function withSelection(selected: string[], onChange = vi.fn()): Props {
  return {
    selection: {
      selected: new Set(selected),
      rowLabel: (r) => r.name,
      onChange,
    },
  }
}

describe('<DataTable> look', () => {
  it('is a 14px-radius card frame carrying the data-table test id', () => {
    renderTable()
    const frame = screen.getByTestId('data-table')
    expect(frame).toHaveClass('overflow-hidden', 'rounded-[14px]', 'border', 'bg-card', 'shadow-sm')
    expect(frame).toContainElement(screen.getByRole('table'))
  })

  it('merges className onto the frame and lets the caller override the test id', () => {
    renderTable({ className: 'mt-4', 'data-testid': 'trash-table' })
    const frame = screen.getByTestId('trash-table')
    expect(frame).toHaveClass('mt-4', 'rounded-[14px]')
    expect(screen.queryByTestId('data-table')).not.toBeInTheDocument()
  })

  it('names the table and carries an sr-only caption', () => {
    renderTable({ caption: 'All items' })
    const table = screen.getByRole('table', { name: 'Items' })
    const caption = table.querySelector('caption')
    expect(caption).toHaveTextContent('All items')
    expect(caption).toHaveClass('sr-only')
  })

  it('draws a quiet header band: bg-table-head, border-b, 12px medium muted start-aligned, no uppercase', () => {
    renderTable()
    const headerRow = screen.getAllByRole('row')[0]
    expect(headerRow).toHaveClass('bg-table-head', 'border-b')
    const th = screen.getByRole('columnheader', { name: 'Name' })
    expect(th).toHaveClass('text-xs', 'font-medium', 'text-muted-foreground', 'text-start')
    expect(th).not.toHaveClass('uppercase')
  })

  it('pads cells px-2 with 16px edges: first ps-4, last pe-4', () => {
    renderTable()
    const [first, last] = bodyRows()[0].cells
    expect(first).toHaveClass('px-2', 'ps-4')
    expect(first).not.toHaveClass('pe-4')
    expect(last).toHaveClass('px-2', 'pe-4')
    expect(last).not.toHaveClass('ps-4')
    const [firstTh, lastTh] = screen.getAllByRole('columnheader')
    expect(firstTh).toHaveClass('px-2', 'ps-4')
    expect(lastTh).toHaveClass('px-2', 'pe-4')
  })

  it('rows are bordered, hoverable and positioned for a stretched row link; the last has no border', () => {
    renderTable()
    for (const row of bodyRows()) {
      expect(row).toHaveClass('relative', 'border-b', 'last:border-b-0', 'hover:bg-muted/60')
    }
  })

  it('meta.align "end" end-aligns numbers with tabular figures; meta.width sets the column width', () => {
    renderTable()
    const sizeTh = screen.getByRole('columnheader', { name: 'Size' })
    expect(sizeTh).toHaveClass('text-end')
    expect(sizeTh).toHaveStyle({ width: '120px' })
    const sizeCell = bodyRows()[0].cells[1]
    expect(sizeCell).toHaveClass('text-end', 'tabular-nums')
    expect(sizeCell).toHaveStyle({ width: '120px' })
    expect(bodyRows()[0].cells[0]).not.toHaveClass('text-end')
  })

  it('meta.hideBelow drops the column below the shell or wide breakpoint, header and cells alike', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      { accessorKey: 'name', header: 'Name' },
      { accessorKey: 'size', header: 'Size', meta: { hideBelow: 'wide' } },
      { id: 'tag', header: 'Tag', cell: () => 'x', meta: { hideBelow: 'shell' } },
    ]
    renderTable({ columns })
    const size = screen.getByRole('columnheader', { name: 'Size', hidden: true })
    expect(size).toHaveClass('hidden', 'wide:table-cell')
    expect(bodyRows()[0].cells[1]).toHaveClass('hidden', 'wide:table-cell')
    const tag = screen.getByRole('columnheader', { name: 'Tag', hidden: true })
    expect(tag).toHaveClass('hidden', 'shell:table-cell')
    expect(bodyRows()[0].cells[2]).toHaveClass('hidden', 'shell:table-cell')
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveClass('hidden')
  })

  it('meta.headerSrOnly keeps the header text for screen readers only', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      ...COLUMNS,
      { id: 'actions', header: 'Actions', cell: () => <button type="button">Go</button>, meta: { headerSrOnly: true } },
    ]
    renderTable({ columns })
    expect(screen.getByText('Actions')).toHaveClass('sr-only')
    expect(screen.getByText('Name')).not.toHaveClass('sr-only')
  })

  it('minWidth sets the table min-width', () => {
    renderTable({ minWidth: 640 })
    expect(screen.getByRole('table')).toHaveStyle({ minWidth: '640px' })
  })

  it('rowClassName adds a class per row', () => {
    renderTable({ rowClassName: (r) => (r.id === 'b' ? 'opacity-60' : undefined) })
    const rows = bodyRows()
    expect(rows[1]).toHaveClass('opacity-60')
    expect(rows[0]).not.toHaveClass('opacity-60')
  })
})

describe('<DataTable> density and scrolling', () => {
  it('comfortable (default) rows are 60px with a 40px header', () => {
    renderTable()
    for (const row of bodyRows()) expect(row).toHaveClass('h-[60px]')
    expect(screen.getAllByRole('row')[0]).toHaveClass('h-10')
  })

  it('regular rows are 52px with a 40px header', () => {
    renderTable({ density: 'regular' })
    for (const row of bodyRows()) expect(row).toHaveClass('h-[52px]')
    expect(screen.getAllByRole('row')[0]).toHaveClass('h-10')
  })

  it('compact rows are 42px with a 36px header', () => {
    renderTable({ density: 'compact' })
    for (const row of bodyRows()) expect(row).toHaveClass('h-[42px]')
    expect(screen.getAllByRole('row')[0]).toHaveClass('h-9')
  })

  it('without maxHeight the wrapper scrolls sideways only and the header is not sticky', () => {
    renderTable()
    const wrapper = screen.getByRole('table').parentElement as HTMLElement
    expect(wrapper).toHaveClass('overflow-x-auto')
    expect(wrapper).not.toHaveClass('overflow-y-auto')
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveClass('sticky')
  })

  it('maxHeight makes the wrapper scroll both ways and sticks every header cell', () => {
    renderTable({ maxHeight: '300px' })
    const wrapper = screen.getByRole('table').parentElement as HTMLElement
    expect(wrapper).toHaveClass('overflow-x-auto', 'overflow-y-auto')
    expect(wrapper).toHaveStyle({ maxHeight: '300px' })
    for (const th of screen.getAllByRole('columnheader')) {
      expect(th).toHaveClass('sticky', 'top-0', 'z-[2]', 'bg-table-head')
    }
  })

  // `headerSrOnly` paints an absolutely positioned `sr-only` span. Its containing block must be the
  // scroll wrapper: with none inside the table, the span is placed against an ancestor OUTSIDE the
  // scroller, so in the last column of a table wider than its card it sticks out past the page edge
  // and the whole page scrolls sideways (Workspaces list view at 390px).
  it('the scroll wrapper is positioned, so a screen-reader-only header stays inside the scroller', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      { accessorKey: 'name', header: 'Name' },
      { id: 'actions', header: 'Actions', meta: { headerSrOnly: true }, cell: () => <button>Go</button> },
    ]
    renderTable({ columns })
    const wrapper = screen.getByRole('table').parentElement as HTMLElement
    expect(wrapper).toHaveClass('relative')
    const label = within(wrapper).getByText('Actions')
    expect(label).toHaveClass('sr-only')
    expect(wrapper.contains(label)).toBe(true)
  })

  it('the positioned wrapper still scrolls only sideways, or both ways with maxHeight', () => {
    const { unmount } = renderTable()
    expect(screen.getByRole('table').parentElement).toHaveClass('relative', 'overflow-x-auto')
    unmount()
    renderTable({ maxHeight: '300px' })
    expect(screen.getByRole('table').parentElement).toHaveClass('relative', 'overflow-x-auto', 'overflow-y-auto')
  })

  it('a sticky header keeps its divider as a shadow on the cells, since a row border would scroll away', () => {
    renderTable({ maxHeight: '300px' })
    expect(screen.getAllByRole('row')[0]).not.toHaveClass('border-b')
    for (const th of screen.getAllByRole('columnheader')) {
      expect(th).toHaveClass('shadow-[inset_0_-1px_0_var(--border)]')
    }
  })

  it('the selection header cell sticks with the others', () => {
    renderTable({ maxHeight: '300px', ...withSelection([]) })
    const headers = screen.getAllByRole('columnheader')
    expect(headers).toHaveLength(3)
    for (const th of headers) expect(th).toHaveClass('sticky', 'top-0', 'z-[2]')
  })
})

describe('<DataTable> sorting', () => {
  it('sorts a sortable header client-side: ascending, then descending, then off', async () => {
    const user = userEvent.setup()
    renderTable()
    expect(names()).toEqual(['Contract A', 'Brief B', 'Zeta C'])
    const th = screen.getByRole('columnheader', { name: 'Name' })
    expect(th).not.toHaveAttribute('aria-sort')

    await user.click(within(th).getByRole('button', { name: 'Name' }))
    expect(th).toHaveAttribute('aria-sort', 'ascending')
    expect(names()).toEqual(['Brief B', 'Contract A', 'Zeta C'])

    await user.click(within(th).getByRole('button', { name: 'Name' }))
    expect(th).toHaveAttribute('aria-sort', 'descending')
    expect(names()).toEqual(['Zeta C', 'Contract A', 'Brief B'])

    await user.click(within(th).getByRole('button', { name: 'Name' }))
    expect(th).not.toHaveAttribute('aria-sort')
    expect(names()).toEqual(['Contract A', 'Brief B', 'Zeta C'])
  })

  it('a sortable header is a 12px medium button with a 4px gap; the sorted one reads foreground with a 12px arrow after the label', async () => {
    const user = userEvent.setup()
    renderTable()
    const button = screen.getByRole('button', { name: 'Name' })
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveClass('gap-1', 'text-xs', 'font-medium')
    expect(button).not.toHaveClass('text-foreground')
    // Unsorted: ArrowUpDown, shown on hover or focus only.
    const idle = button.querySelector('svg')
    expect(idle).toHaveClass('lucide-arrow-up-down', 'h-3', 'w-3', 'opacity-0', 'group-hover:opacity-100')
    expect(idle).toHaveAttribute('aria-hidden', 'true')

    await user.click(button)
    expect(button).toHaveClass('text-foreground')
    const up = button.querySelector('svg')
    expect(up).toHaveClass('lucide-arrow-up', 'h-3', 'w-3')
    expect(up).not.toHaveClass('opacity-0')
    expect(button.lastElementChild).toBe(up)

    await user.click(button)
    expect(button.querySelector('svg')).toHaveClass('lucide-arrow-down')
  })

  // QA #18: the sort button was its 12px text tall, a target under 24px.
  it('a sortable header\'s button is at least 24px each way', () => {
    renderTable()
    expect(screen.getByRole('button', { name: 'Name' })).toHaveClass('min-h-6', 'min-w-6')
  })

  it('a column that cannot sort has no button', () => {
    renderTable({
      columns: [{ accessorKey: 'name', header: 'Name', enableSorting: false }, COLUMNS[1]],
    })
    const th = screen.getByRole('columnheader', { name: 'Name' })
    expect(within(th).queryByRole('button')).not.toBeInTheDocument()
  })

  it('controlled sorting with manualSorting leaves data in the caller order and reports the change', async () => {
    const user = userEvent.setup()
    const onSortingChange = vi.fn()
    const { rerender } = renderTable({ sorting: [], onSortingChange, manualSorting: true })
    await user.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSortingChange).toHaveBeenCalledTimes(1)
    expect(onSortingChange).toHaveBeenCalledWith([{ id: 'name', desc: false }])
    // The caller did not apply it: nothing moved, nothing marked.
    expect(names()).toEqual(['Contract A', 'Brief B', 'Zeta C'])
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort')

    // The caller applies it (server sorted and re-sent the rows in its own order).
    rerender(
      <DataTable<Item>
        aria-label="Items"
        columns={COLUMNS}
        data={[DATA[1], DATA[0], DATA[2]]}
        getRowId={(r) => r.id}
        sorting={[{ id: 'name', desc: false }]}
        onSortingChange={onSortingChange}
        manualSorting
      />,
    )
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending')
    expect(names()).toEqual(['Brief B', 'Contract A', 'Zeta C'])
  })

  it('controlled sorting without manualSorting sorts client-side by the given state', () => {
    const sorting: SortingState = [{ id: 'size', desc: true }]
    renderTable({ sorting, onSortingChange: vi.fn() })
    expect(names()).toEqual(['Contract A', 'Zeta C', 'Brief B'])
    expect(screen.getByRole('columnheader', { name: 'Size' })).toHaveAttribute('aria-sort', 'descending')
  })

  it('uncontrolled sorting also reports the new state to onSortingChange', async () => {
    const user = userEvent.setup()
    const onSortingChange = vi.fn()
    renderTable({ onSortingChange })
    await user.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSortingChange).toHaveBeenLastCalledWith([{ id: 'name', desc: false }])
    expect(names()).toEqual(['Brief B', 'Contract A', 'Zeta C'])
  })
})

describe('<DataTable> selection', () => {
  it('adds a 44px selection column first, with a checkbox per row named "Select <name>"', () => {
    renderTable(withSelection([]))
    const headers = screen.getAllByRole('columnheader')
    expect(headers).toHaveLength(3)
    // 12 + a 24px control + 8 = 44: the 16px box sits 16px in, as before (QA #18).
    expect(headers[0]).toHaveClass('w-11', 'ps-3', 'pe-2')
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveClass('size-6')
    for (const item of DATA) expect(screen.getByRole('checkbox', { name: 'Select ' + isolate(item.name) })).toHaveClass('size-6')
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeInTheDocument()
    for (const item of DATA) {
      expect(screen.getByRole('checkbox', { name: 'Select ' + isolate(item.name) })).toBeInTheDocument()
    }
    expect(bodyRows()[0].cells).toHaveLength(3)
    expect(bodyRows()[0].cells[1]).toHaveClass('px-2')
    expect(bodyRows()[0].cells[1]).not.toHaveClass('ps-4')
  })

  it('has no selection column without the selection prop', () => {
    renderTable()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('columnheader')).toHaveLength(2)
  })

  it('"Select all" selects every row and reports shiftKey false', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection([], onChange))
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const [next, event] = onChange.mock.calls[0]
    expect(next).toEqual(new Set(['a', 'b', 'c']))
    expect(next).toBeInstanceOf(Set)
    expect(event).toEqual({ shiftKey: false })
  })

  it('"Select all" is checked once every row is selected, and clicking it clears the rows', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection(['a', 'b', 'c'], onChange))
    const all = screen.getByRole('checkbox', { name: 'Select all' })
    expect(all).toHaveAttribute('aria-checked', 'true')
    await user.click(all)
    expect(onChange.mock.calls[0][0]).toEqual(new Set())
  })

  it('"Select all" is mixed while some rows are selected; clicking it selects them all', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection(['b'], onChange))
    const all = screen.getByRole('checkbox', { name: 'Select all' })
    expect(all).toHaveAttribute('aria-checked', 'mixed')
    await user.click(all)
    expect(onChange.mock.calls[0][0]).toEqual(new Set(['a', 'b', 'c']))
  })

  it('"Select all" is unchecked when nothing is selected', () => {
    renderTable(withSelection([]))
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'false')
  })

  it('"Select all" covers every row of the table, whatever the sort order, and leaves ids it does not show alone', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable({ ...withSelection(['elsewhere'], onChange), sorting: [{ id: 'size', desc: false }] })
    // 'elsewhere' is selected but not a row here, so the header is not "all" yet.
    const all = screen.getByRole('checkbox', { name: 'Select all' })
    expect(all).toHaveAttribute('aria-checked', 'false')
    await user.click(all)
    expect(onChange.mock.calls[0][0]).toEqual(new Set(['elsewhere', 'a', 'b', 'c']))
  })

  it('clearing from "all selected" removes only the table rows from the set', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection(['elsewhere', 'a', 'b', 'c'], onChange))
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(onChange.mock.calls[0][0]).toEqual(new Set(['elsewhere']))
  })

  it('a row checkbox toggles just that row, adding to the current selection', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection(['b'], onChange))
    await user.click(screen.getByRole('checkbox', { name: 'Select ' + isolate('Contract A') }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const [next, event] = onChange.mock.calls[0]
    expect(next).toEqual(new Set(['b', 'a']))
    expect(event).toEqual({ id: 'a', shiftKey: false })
  })

  it('a selected row checkbox unticks that row', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection(['a', 'b'], onChange))
    const box = screen.getByRole('checkbox', { name: 'Select ' + isolate('Contract A') })
    expect(box).toHaveAttribute('aria-checked', 'true')
    await user.click(box)
    expect(onChange.mock.calls[0][0]).toEqual(new Set(['b']))
    expect(onChange.mock.calls[0][1]).toEqual({ id: 'a', shiftKey: false })
  })

  it('reports shiftKey: true for a shift-click so pages can range-select', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection([], onChange))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('checkbox', { name: 'Select ' + isolate('Zeta C') }))
    await user.keyboard('{/Shift}')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][1]).toEqual({ id: 'c', shiftKey: true })
  })

  it('Space on a focused row checkbox toggles it', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderTable(withSelection([], onChange))
    screen.getByRole('checkbox', { name: 'Select ' + isolate('Brief B') }).focus()
    await user.keyboard(' ')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0]).toEqual(new Set(['b']))
    expect(onChange.mock.calls[0][1]).toEqual({ id: 'b', shiftKey: false })
  })

  it('a selected row wears bg-selected and aria-selected="true"; the others say false', () => {
    renderTable(withSelection(['b']))
    const rows = bodyRows()
    expect(rows[1]).toHaveAttribute('aria-selected', 'true')
    expect(rows[1]).toHaveClass('bg-selected')
    expect(rows[0]).toHaveAttribute('aria-selected', 'false')
    expect(rows[0]).not.toHaveClass('bg-selected')
  })

  it('without selection no row says aria-selected', () => {
    renderTable()
    for (const row of bodyRows()) expect(row).not.toHaveAttribute('aria-selected')
  })

  it('row checkboxes sit above a stretched row link (relative z-[1])', () => {
    renderTable(withSelection([]))
    for (const item of DATA) {
      expect(screen.getByRole('checkbox', { name: 'Select ' + isolate(item.name) })).toHaveClass('relative', 'z-[1]')
    }
  })

  it('ticking a row checkbox does not fire onRowClick', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    renderTable({ ...withSelection([]), onRowClick })
    await user.click(screen.getByRole('checkbox', { name: 'Select ' + isolate('Brief B') }))
    expect(onRowClick).not.toHaveBeenCalled()
    await user.click(screen.getByText('Brief B'))
    expect(onRowClick).toHaveBeenCalledWith(DATA[1])
  })

  it('with no rows "Select all" is disabled', () => {
    renderTable({ ...withSelection([]), data: [] })
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeDisabled()
  })

  it('names the checkboxes in Arabic under ar', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderTable(withSelection([]))
      expect(screen.getByRole('checkbox', { name: 'تحديد الكل' })).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'تحديد ' + isolate('Brief B') })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe('<DataTable> states', () => {
  it('loading shows five skeleton rows at row height, marks the table busy and says nothing', () => {
    renderTable({ isLoading: true, data: [] })
    const table = screen.getByRole('table')
    expect(table).toHaveAttribute('aria-busy', 'true')
    const rows = bodyRows()
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(row).toHaveClass('h-[60px]')
      expect(row.cells).toHaveLength(2)
      expect(row.textContent).toBe('')
      expect(row.querySelector('.animate-pulse')).not.toBeNull()
    }
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument()
  })

  it('skeleton rows follow the density and the selection column', () => {
    renderTable({ isLoading: true, data: [], density: 'compact', ...withSelection([]) })
    const rows = bodyRows()
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(row).toHaveClass('h-[42px]')
      expect(row.cells).toHaveLength(3)
    }
  })

  it('loading wins over data: the skeleton replaces the rows', () => {
    renderTable({ isLoading: true })
    expect(bodyRows()).toHaveLength(5)
    expect(screen.queryByText('Contract A')).not.toBeInTheDocument()
  })

  it('is not busy when loaded', () => {
    renderTable()
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy')
  })

  it('empty shows "No results." in one full-width cell', () => {
    renderTable({ data: [] })
    const rows = bodyRows()
    expect(rows).toHaveLength(1)
    const cell = rows[0].cells[0]
    expect(cell).toHaveAttribute('colspan', '2')
    expect(cell).toHaveClass('px-4', 'py-8', 'text-center', 'text-muted-foreground')
    expect(cell).toHaveTextContent('No results.')
  })

  it('empty shows the caller emptyState node instead', () => {
    renderTable({ data: [], emptyState: <p>Nothing yet</p> })
    expect(screen.getByText('Nothing yet')).toBeInTheDocument()
    expect(screen.queryByText('No results.')).not.toBeInTheDocument()
  })

  it('empty spans the selection column too', () => {
    renderTable({ data: [], ...withSelection([]) })
    expect(bodyRows()[0].cells[0]).toHaveAttribute('colspan', '3')
  })

  it('error shows the caller node in the same full-width cell', () => {
    renderTable({ error: <p>Failed</p> })
    const rows = bodyRows()
    expect(rows).toHaveLength(1)
    expect(within(rows[0]).getByText('Failed')).toBeInTheDocument()
    expect(rows[0].cells[0]).toHaveClass('px-4', 'py-8', 'text-center', 'text-muted-foreground')
    expect(rows[0].cells[0]).toHaveAttribute('colspan', '2')
    expect(screen.queryByText('Contract A')).not.toBeInTheDocument()
  })

  it('error with no data shows the error, not "No results."', () => {
    renderTable({ data: [], error: <p>Failed</p> })
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.queryByText('No results.')).not.toBeInTheDocument()
  })
})

describe('<DataTable> toolbar, footer, row hooks', () => {
  it('renders the toolbar above the table inside the frame', () => {
    renderTable({ toolbar: <input aria-label="Filter" /> })
    const frame = screen.getByTestId('data-table')
    const filter = screen.getByRole('textbox', { name: 'Filter' })
    expect(frame).toContainElement(filter)
    expect(filter.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the footer inside the frame after the table, bordered and padded', () => {
    renderTable({ footer: <button type="button">Load more</button> })
    const frame = screen.getByTestId('data-table')
    const more = screen.getByRole('button', { name: 'Load more' })
    expect(frame).toContainElement(more)
    expect(more.parentElement).toHaveClass('border-t', 'px-4', 'py-3')
    expect(screen.getByRole('table').compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws no footer without the prop', () => {
    renderTable()
    expect(screen.getByTestId('data-table').querySelector('.border-t')).toBeNull()
  })

  it('getRowTestId names each row', () => {
    renderTable({ getRowTestId: (r) => 'trash-row-' + r.id })
    expect(bodyRows().map((r) => r.getAttribute('data-testid'))).toEqual([
      'trash-row-a',
      'trash-row-b',
      'trash-row-c',
    ])
  })

  it('rows carry no test id without getRowTestId', () => {
    renderTable()
    for (const row of bodyRows()) expect(row).not.toHaveAttribute('data-testid')
  })

  it('onRowClick fires with the row and makes the row a pointer target', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    renderTable({ onRowClick })
    expect(bodyRows()[0]).toHaveClass('cursor-pointer')
    await user.click(screen.getByText('Zeta C'))
    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick).toHaveBeenCalledWith(DATA[2])
  })

  it('rows are not pointer targets without onRowClick', () => {
    renderTable()
    expect(bodyRows()[0]).not.toHaveClass('cursor-pointer')
  })

  it('renders the cell renderer output', () => {
    const columns: ColumnDef<Item, unknown>[] = [
      { accessorKey: 'name', header: 'Name', cell: ({ row }) => <a href={`#${row.original.id}`}>{row.original.name}</a> },
    ]
    renderTable({ columns })
    expect(screen.getByRole('link', { name: 'Brief B' })).toHaveAttribute('href', '#b')
  })
})

describe('<DataTable> accessibility', () => {
  it.each(AXE_MODES)('has no axe violations in %s (selection on, one sorted column)', async (mode) => {
    const { container } = render(
      inMode(
        <DataTable<Item>
          aria-label="Items"
          caption="All items"
          columns={COLUMNS}
          data={DATA}
          getRowId={(r) => r.id}
          sorting={[{ id: 'name', desc: false }]}
          onSortingChange={() => {}}
          selection={{ selected: new Set(['b']), rowLabel: (r) => r.name, onChange: () => {} }}
          footer={<span>3 items</span>}
        />,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations in %s for the loading, empty and error states', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <DataTable<Item> aria-label="Loading" columns={COLUMNS} data={[]} isLoading />
          <DataTable<Item> aria-label="Empty" columns={COLUMNS} data={[]} />
          <DataTable<Item> aria-label="Failed" columns={COLUMNS} data={[]} error={<p>Failed</p>} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
