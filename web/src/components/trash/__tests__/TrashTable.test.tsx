// TrashTable - the one selectable table of everything the viewer can restore.
//
// What these pin (spec 7.5, 7.6):
//  - columns Name / Deleted by / Deleted / actions, row ids = TrashRow.key,
//  - the name is plain text; the workspace in the meta line is the link
//    (PF-15), and the location degrades to the workspace, then to "-",
//  - folder cohorts say how many documents come back, or that they are empty,
//  - legal-hold, cleared-by-user and private-folder markers,
//  - a selection (select-all goes indeterminate; names "Select <name>"),
//  - Load more in the footer,
//  - and that the cells are NOT remounted when the page re-renders with a new
//    location resolver / handlers (an unstable column set would drop focus and
//    close an open kebab on every refetch).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import userEvent from '@testing-library/user-event'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
      {children}
    </a>
  ),
}))

import arCommon from '../../../../public/locales/ar/common.json'
import { TrashTable } from '@/components/trash/TrashTable'
import type { TrashLocation } from '@/hooks/useTrash'
import { isolate } from '@/lib/bidi'
import { formatDate, formatFileSize } from '@/lib/formatters'
import type { TrashRow } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const ME = 'user-me'

beforeEach(() => {
  useAuthStore.setState({
    user: { id: ME, email: 'me@example.com', display_name: 'Maya Admin', role: 'admin', tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })
})

const docRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name: `Report ${id}.pdf`,
  mime: 'application/pdf',
  workspaceId: 'ws-1',
  sizeBytes: 2048,
  deletedBy: 'Amanda Anderson',
  deletedAt: '2026-08-01T10:00:00Z',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const folderRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `folder:${id}`,
  kind: 'folder',
  id,
  name: `Folder ${id}`,
  workspaceId: 'ws-1',
  cohortDocs: 3,
  deletedAt: '2026-08-02T10:00:00Z',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const makeHandlers = () => ({ restore: vi.fn(), requestDelete: vi.fn(), requestRemove: vi.fn() })

const legal: TrashLocation = { workspaceName: 'Legal', folderName: 'Contracts' }

type Props = React.ComponentProps<typeof TrashTable>
const baseProps = (over: Partial<Props> = {}): Props => ({
  rows: [docRow('d1'), docRow('d2')],
  canManage: false,
  selected: new Set<string>(),
  onSelectedChange: vi.fn(),
  handlers: makeHandlers(),
  hasNextPage: false,
  loadingMore: false,
  onLoadMore: vi.fn(),
  emptyState: <span>Nothing here</span>,
  isLoading: false,
  locationOf: () => legal,
  ...over,
})

const renderTable = (over: Partial<Props> = {}) => {
  const props = baseProps(over)
  return { props, ...render(<TrashTable {...props} />) }
}

describe('<TrashTable> structure', () => {
  it('has the columns Name, Deleted by, Deleted and an actions column named for assistive tech', () => {
    renderTable()
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())
    expect(heads).toEqual(['', 'Name', 'Deleted by', 'Deleted', 'Actions'])
  })

  it('keeps the Name column its 240px minimum: the member table is 720px wide, the admin one 750px (spec 7.2)', () => {
    const { unmount } = renderTable({ canManage: false })
    expect(screen.getByRole('table')).toHaveStyle({ minWidth: '720px' })
    unmount()
    renderTable({ canManage: true })
    // select 44 + Name 240 + Deleted by 170 + Deleted 120 + actions 176 (the admin's wider cell)
    expect(screen.getByRole('table')).toHaveStyle({ minWidth: '750px' })
  })

  it('keeps the actions header’s hidden text inside a positioned, clipped box (it must not stretch the page sideways at 390px)', () => {
    renderTable()
    const header = screen.getByRole('columnheader', { name: 'Actions' })
    const hidden = within(header).getByText('Actions')
    expect(hidden).toHaveClass('sr-only')
    expect(hidden.parentElement).toHaveClass('relative', 'overflow-hidden')
    expect(header.contains(hidden.parentElement)).toBe(true)
  })

  it('keys each row by TrashRow.key and gives it the id the journeys use', () => {
    renderTable({
      canManage: true,
      rows: [docRow('d1'), folderRow('f1')],
    })
    expect(screen.getByTestId('trash-row-d1')).toBeInTheDocument()
    expect(screen.getByTestId('trash-folder-row-f1')).toBeInTheDocument()
    expect(screen.queryByTestId('my-trash-row-d1')).toBeNull()
  })

  it('uses my-trash-row-<id> for a member’s documents', () => {
    renderTable({ canManage: false })
    expect(screen.getByTestId('my-trash-row-d1')).toBeInTheDocument()
    expect(screen.queryByTestId('trash-row-d1')).toBeNull()
  })

  it('renders the name as plain text under dir=auto: it is not a link to anywhere', () => {
    renderTable()
    const row = screen.getByTestId('my-trash-row-d1')
    const name = within(row).getByText('Report d1.pdf')
    expect(name).toHaveAttribute('dir', 'auto')
    expect(name.closest('a')).toBeNull()
    expect(within(row).queryByRole('link', { name: 'Report d1.pdf' })).toBeNull()
  })

  it('shows the deleted date through formatDate', () => {
    renderTable()
    const row = screen.getByTestId('my-trash-row-d1')
    expect(within(row).getByText(formatDate('2026-08-01T10:00:00Z'))).toBeInTheDocument()
  })

  it('shows an em dash for a row with no deletion date', () => {
    renderTable({ rows: [docRow('d1', { deletedAt: undefined })] })
    const cells = within(screen.getByTestId('my-trash-row-d1')).getAllByRole('cell')
    expect(cells.some((c) => c.textContent === '—')).toBe(true)
  })

  it('renders the emptyState node when there are no rows', () => {
    renderTable({ rows: [] })
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })

  it('shows five skeleton rows, busy, while loading', () => {
    renderTable({ isLoading: true, rows: [] })
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getAllByRole('row')).toHaveLength(1 + 5)
  })
})

describe('<TrashTable> meta line and location', () => {
  it('leaves room for the workspace link’s focus halo inside the truncating box (it must not be clipped)', () => {
    renderTable()
    const row = screen.getByTestId('my-trash-row-d1')
    const link = within(row).getByRole('link', { name: 'Legal' })
    const box = link.closest('.truncate') as HTMLElement
    expect(box).not.toBeNull()
    // The halo is 4px past the link, and an Arabic font's inline box is taller than the 16px
    // line; overflow:hidden clips at the padding edge, so the box pads by 6px and takes the
    // same back with a negative margin, which leaves the layout untouched.
    expect(box).toHaveClass('-my-1.5', 'py-1.5')
    // The padding must not catch the pointer meant for the name above; the link opts back in.
    expect(box).toHaveClass('pointer-events-none')
    expect(link).toHaveClass('pointer-events-auto')
  })

  it('never prints the placeholder it splits the sentence at', () => {
    renderTable({ rows: [docRow('d1'), folderRow('f1'), folderRow('f2', { cohortDocs: 0 })] })
    for (const row of screen.getAllByRole('row').slice(1)) {
      expect(row.textContent ?? '').not.toMatch(/[\uE000-\uF8FF]/)
    }
  })

  it('says where a document comes from: the workspace is the link, the folder follows, then the size', () => {
    renderTable()
    const row = screen.getByTestId('my-trash-row-d1')
    const link = within(row).getByRole('link', { name: 'Legal' })
    expect(link).toHaveAttribute('href', '/workspaces/ws-1')
    expect(within(row).getAllByRole('link')).toHaveLength(1)
    expect(row.textContent).toContain(`From Legal › Contracts · ${formatFileSize(2048)}`)
  })

  it('degrades to the workspace alone, then to an em dash with no link', () => {
    renderTable({
      rows: [docRow('d1'), docRow('d2')],
      locationOf: (r) => (r.id === 'd1' ? { workspaceName: 'Legal' } : {}),
    })
    const first = screen.getByTestId('my-trash-row-d1')
    expect(first.textContent).toContain(`From Legal · ${formatFileSize(2048)}`)
    expect(first.textContent).not.toContain('›')

    const second = screen.getByTestId('my-trash-row-d2')
    expect(second.textContent).toContain(`From — · ${formatFileSize(2048)}`)
    expect(within(second).queryByRole('link')).toBeNull()
  })

  it('says how many documents a folder cohort brings back', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { cohortDocs: 3 })], locationOf: () => ({ workspaceName: 'Legal' }) })
    expect(screen.getByTestId('trash-folder-row-f1').textContent).toContain('From Legal · 3 documents')
  })

  it('says one document in the singular', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { cohortDocs: 1 })], locationOf: () => ({ workspaceName: 'Legal' }) })
    expect(screen.getByTestId('trash-folder-row-f1').textContent).toContain('From Legal · 1 document')
    expect(screen.getByTestId('trash-folder-row-f1').textContent).not.toContain('1 documents')
  })

  it('says "Empty folder" for a cohort with no documents', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { cohortDocs: 0 })], locationOf: () => ({ workspaceName: 'Legal' }) })
    expect(screen.getByTestId('trash-folder-row-f1').textContent).toContain('From Legal · Empty folder')
  })

  it('links a folder cohort’s workspace too', () => {
    renderTable({ canManage: true, rows: [folderRow('f1')], locationOf: () => ({ workspaceName: 'Legal' }) })
    expect(within(screen.getByTestId('trash-folder-row-f1')).getByRole('link', { name: 'Legal' })).toHaveAttribute(
      'href',
      '/workspaces/ws-1',
    )
  })

  it('calls the resolver with the row, so the page can fall back per kind', () => {
    const locationOf = vi.fn(() => legal)
    const rows = [docRow('d1')]
    renderTable({ rows, locationOf })
    expect(locationOf).toHaveBeenCalledWith(rows[0])
  })
})

describe('<TrashTable> markers', () => {
  it('flags a legal hold with the lifecycle badge', () => {
    renderTable({ rows: [docRow('d1', { legalHold: true }), docRow('d2')] })
    const held = within(screen.getByTestId('my-trash-row-d1')).getByTestId('lifecycle-badge')
    expect(held).toHaveTextContent('Legal hold')
    expect(held).toHaveAttribute('data-state', 'legal_hold')
    expect(within(screen.getByTestId('my-trash-row-d2')).queryByTestId('lifecycle-badge')).toBeNull()
  })

  // QA #15: "Cleared by user" did not say what had been cleared, or from where. The badge now says
  // the document left the deleter's own trash; the hint says it can still be restored from here.
  const CLEARED_LABEL = 'Removed from their trash'
  const CLEARED_HINT =
    'The person who deleted this removed it from their own trash and may think it is gone. It is not: you can still restore it here, or delete it for good.'

  it('flags a document its deleter cleared, with a plain label and the hint as its description', () => {
    renderTable({ canManage: true, rows: [docRow('d1', { userCleared: true })] })
    const badge = within(screen.getByTestId('trash-row-d1')).getByTestId('trash-cleared-badge')
    expect(badge).toHaveTextContent(CLEARED_LABEL)
    expect(screen.queryByText('Cleared by user')).toBeNull()
    const describedBy = badge.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)).toHaveTextContent(CLEARED_HINT)
  })

  // The old `title` only showed on a mouse hover; a keyboard user and a touch user never saw it.
  it('shows the hint as a tooltip on keyboard focus, not as a title attribute', async () => {
    const user = userEvent.setup()
    renderTable({ canManage: true, rows: [docRow('d1', { userCleared: true })] })
    const badge = within(screen.getByTestId('trash-row-d1')).getByTestId('trash-cleared-badge')
    expect(badge).not.toHaveAttribute('title')
    const trigger = badge.closest('[tabindex="0"]') as HTMLElement
    expect(trigger).not.toBeNull()
    expect(screen.queryByRole('tooltip')).toBeNull()

    trigger.focus()
    expect(trigger).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(CLEARED_HINT)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })

  it('shows no cleared badge on an ordinary row', () => {
    renderTable({ canManage: true })
    expect(screen.queryByText(CLEARED_LABEL)).toBeNull()
    expect(screen.queryByTestId('trash-cleared-badge')).toBeNull()
  })

  it('names the 12px lock of a private folder', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { isPrivate: true }), folderRow('f2')] })
    const lock = within(screen.getByTestId('trash-folder-row-f1')).getByRole('img', { name: 'Private' })
    expect(lock.querySelector('svg')).toHaveClass('h-3', 'w-3')
    expect(lock.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(within(screen.getByTestId('trash-folder-row-f2')).queryByRole('img', { name: 'Private' })).toBeNull()
  })
})

describe('<TrashTable> Deleted by', () => {
  it('shows a document’s deleter with an avatar', () => {
    renderTable()
    const row = screen.getByTestId('my-trash-row-d1')
    expect(within(row).getByText('Amanda Anderson')).toBeInTheDocument()
    // Decorative next to the name; aria-hidden by default.
    expect(row.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })

  it('shows an em dash for a document with no deleter', () => {
    renderTable({ rows: [docRow('d1', { deletedBy: undefined })] })
    const cells = within(screen.getByTestId('my-trash-row-d1')).getAllByRole('cell')
    expect(cells.some((c) => c.textContent === '—')).toBe(true)
  })

  it('names the viewer on a folder they deleted', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { deletedById: ME })] })
    expect(within(screen.getByTestId('trash-folder-row-f1')).getByText('Maya Admin')).toBeInTheDocument()
  })

  it('shows an em dash on a folder somebody else deleted (the listing carries an id only)', () => {
    renderTable({ canManage: true, rows: [folderRow('f1', { deletedById: 'user-other' })] })
    const row = screen.getByTestId('trash-folder-row-f1')
    expect(within(row).queryByText('Maya Admin')).toBeNull()
    expect(within(row).getAllByRole('cell').some((c) => c.textContent === '—')).toBe(true)
  })
})

describe('<TrashTable> selection', () => {
  it('names each row checkbox "Select <name>"', () => {
    renderTable()
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Report d1.pdf')}` })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Report d2.pdf')}` })).toBeInTheDocument()
  })

  it('checks the selected rows and makes select-all indeterminate with one of two selected', () => {
    renderTable({ selected: new Set(['doc:d1']) })
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Report d1.pdf')}` })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Report d2.pdf')}` })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'mixed')
  })

  it('checks select-all when every row is selected', () => {
    renderTable({ selected: new Set(['doc:d1', 'doc:d2']) })
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeChecked()
  })

  it('reports a row toggle as the next set of TrashRow keys', async () => {
    const user = userEvent.setup()
    const { props } = renderTable({ selected: new Set(['doc:d1']) })
    await user.click(screen.getByRole('checkbox', { name: `Select ${isolate('Report d2.pdf')}` }))
    const next = vi.mocked(props.onSelectedChange).mock.calls[0][0]
    expect([...next].sort()).toEqual(['doc:d1', 'doc:d2'])
  })

  it('select-all selects every rendered row, folders included', async () => {
    const user = userEvent.setup()
    const { props } = renderTable({ canManage: true, rows: [docRow('d1'), folderRow('f1')] })
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    const next = vi.mocked(props.onSelectedChange).mock.calls[0][0]
    expect([...next].sort()).toEqual(['doc:d1', 'folder:f1'])
  })
})

describe('<TrashTable> row actions', () => {
  it('gives an admin Restore and Delete forever on each row', () => {
    renderTable({ canManage: true })
    const row = screen.getByTestId('trash-row-d1')
    expect(within(row).getByTestId('trash-restore-d1')).toBeInTheDocument()
    expect(within(row).getByTestId('trash-purge-d1')).toBeInTheDocument()
  })

  it('gives a member Restore and Remove from my trash, and routes both to the handlers', async () => {
    const user = userEvent.setup()
    const handlers = makeHandlers()
    const rows = [docRow('d1', { mine: true })]
    renderTable({ handlers, rows })
    await user.click(screen.getByTestId('trash-restore-d1'))
    await user.click(screen.getByTestId('trash-remove-d1'))
    expect(handlers.restore).toHaveBeenCalledWith(rows[0])
    expect(handlers.requestRemove).toHaveBeenCalledWith(rows[0])
  })

  it('marks the buttons of the rows whose call runs aria-disabled, and only those (spec 7.7)', () => {
    renderTable({
      rows: [docRow('d1', { mine: true }), docRow('d2', { mine: true })],
      busyKeys: new Set(['doc:d1']),
    })
    expect(screen.getByTestId('trash-restore-d1')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('trash-remove-d1')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('trash-restore-d2')).not.toHaveAttribute('aria-disabled')
    expect(screen.getByTestId('trash-remove-d2')).not.toHaveAttribute('aria-disabled')
  })

  it('enables a row again when its key leaves the busy set, without remounting it', () => {
    const rows = [docRow('d1', { mine: true })]
    const props = baseProps({ rows, busyKeys: new Set(['doc:d1']) })
    const { rerender } = render(<TrashTable {...props} />)
    const restore = screen.getByTestId('trash-restore-d1')
    expect(restore).toHaveAttribute('aria-disabled', 'true')

    rerender(<TrashTable {...props} busyKeys={new Set()} />)
    expect(screen.getByTestId('trash-restore-d1')).toBe(restore)
    expect(restore).not.toHaveAttribute('aria-disabled')
  })

  it('keeps the visual reading order in the tab order: checkbox, location link, Restore, delete button, kebab', async () => {
    const user = userEvent.setup()
    renderTable({ canManage: true, rows: [docRow('d1', { mine: true })] })
    const row = screen.getByTestId('trash-row-d1')
    await user.tab() // select-all
    await user.tab()
    expect(within(row).getByRole('checkbox')).toHaveFocus()
    await user.tab()
    expect(within(row).getByRole('link', { name: 'Legal' })).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('trash-restore-d1')).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('trash-purge-d1')).toHaveFocus()
    await user.tab()
    expect(within(row).getByRole('button', { name: /more actions/i })).toHaveFocus()
  })
})

describe('<TrashTable> footer', () => {
  it('has no Load more on the last page', () => {
    renderTable({ hasNextPage: false })
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('offers Load more while there is another page', async () => {
    const user = userEvent.setup()
    const { props } = renderTable({ hasNextPage: true })
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(props.onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('says Loading… and cannot be pressed again while the next page loads', async () => {
    const user = userEvent.setup()
    const { props } = renderTable({ hasNextPage: true, loadingMore: true })
    const button = screen.getByRole('button', { name: 'Loading…' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(props.onLoadMore).not.toHaveBeenCalled()
  })
})

describe('<TrashTable> stays mounted across page re-renders', () => {
  it('keeps the same cells (and the focus in them) when the resolver and handlers are new objects', () => {
    const rows = [docRow('d1', { mine: true })]
    const props = baseProps({ rows })
    const { rerender } = render(<TrashTable {...props} />)

    const restore = screen.getByTestId('trash-restore-d1')
    restore.focus()
    expect(restore).toHaveFocus()

    // The page re-renders on every refetch with a fresh resolver and fresh handler objects.
    rerender(<TrashTable {...props} handlers={makeHandlers()} locationOf={() => ({ workspaceName: 'Legal' })} />)

    expect(screen.getByTestId('trash-restore-d1')).toBe(restore)
    expect(restore).toHaveFocus()
    // ...and the new resolver still reached the cell.
    expect(screen.getByTestId('my-trash-row-d1').textContent).toContain('From Legal ·')
  })

  it('does not close an open kebab when the page re-renders', async () => {
    const user = userEvent.setup()
    const rows = [docRow('d1', { mine: true })]
    const props = baseProps({ rows, canManage: true })
    const { rerender } = render(<TrashTable {...props} />)
    await user.click(screen.getByRole('button', { name: /more actions/i }))
    await screen.findByRole('menuitem', { name: 'Remove from my trash' })

    rerender(<TrashTable {...props} handlers={makeHandlers()} locationOf={() => legal} />)
    expect(screen.getByRole('menuitem', { name: 'Remove from my trash' })).toBeInTheDocument()
  })
})

describe('<TrashTable> in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('reads the columns, the meta lines and the cleared hint in Arabic', () => {
    renderTable({
      canManage: true,
      rows: [
        docRow('d1', { userCleared: true }),
        folderRow('f1', { cohortDocs: 3 }),
        folderRow('f2', { cohortDocs: 0 }),
      ],
    })
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual([
      '',
      'الاسم',
      'حذفه',
      'تاريخ الحذف',
      'الإجراءات',
    ])
    expect(screen.getByTestId('trash-row-d1').textContent).toContain(`من Legal › Contracts · ${formatFileSize(2048)}`)
    expect(screen.getByTestId('trash-folder-row-f1').textContent).toContain('من Legal › Contracts · 3 مستندات')
    expect(screen.getByTestId('trash-folder-row-f2').textContent).toContain('من Legal › Contracts · مجلد فارغ')
    expect(screen.getByText(arCommon.trash.cleared_badge)).toBeInTheDocument()
    expect(arCommon.trash.cleared_badge).not.toBe('مسحه المستخدم')
    // Review M8: the verb carries its object («أزاله ... حذفه»), as the English "removed it".
    const badge = within(screen.getByTestId('trash-row-d1')).getByTestId('trash-cleared-badge')
    expect(document.getElementById(badge.getAttribute('aria-describedby')!)).toHaveTextContent(
      'أزاله الشخص الذي حذفه من مهملاته الخاصة، وقد يظن أنه اختفى. لكنه لم يختفِ: يمكنك استعادته من هنا أو حذفه نهائيًا.',
    )
  })

  it('names the row buttons in Arabic around the isolated name', () => {
    renderTable({ canManage: true, rows: [docRow('d1')] })
    const name = isolate('Report d1.pdf')
    expect(screen.getByTestId('trash-restore-d1')).toHaveAccessibleName(`استعادة ${name}`)
    expect(screen.getByTestId('trash-purge-d1')).toHaveAccessibleName(`حذف ${name} نهائيًا`)
  })

  it('names the member’s trash button in Arabic without "نهائيًا"', () => {
    renderTable({ rows: [docRow('d1', { mine: true })] })
    const remove = screen.getByTestId('trash-remove-d1')
    expect(remove).toHaveAccessibleName(`إزالة ${isolate('Report d1.pdf')} من مهملاتي`)
    expect(remove.getAttribute('aria-label')).not.toMatch(/نهائ/)
  })
})

describe('<TrashTable> accessibility', () => {
  const rows = [
    docRow('d1', { legalHold: true, mine: true }),
    docRow('d2', { userCleared: true }),
    folderRow('f1', { isPrivate: true, deletedById: ME }),
    folderRow('f2', { cohortDocs: 0, restorable: false }),
  ]

  it.each(AXE_MODES)('has no axe violations with a selection (%s)', async (mode) => {
    const { container } = render(
      inMode(<TrashTable {...baseProps({ rows, canManage: true, selected: new Set(['doc:d1']) })} />, mode),
    )
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations as a member (%s)', async (mode) => {
    const { container } = render(inMode(<TrashTable {...baseProps({ rows: [docRow('d1', { mine: true })] })} />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations while loading (%s)', async (mode) => {
    const { container } = render(inMode(<TrashTable {...baseProps({ isLoading: true, rows: [] })} />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations with Load more (%s)', async (mode) => {
    const { container } = render(inMode(<TrashTable {...baseProps({ hasNextPage: true })} />, mode))
    await expectNoAxeViolations(container)
  })
})
