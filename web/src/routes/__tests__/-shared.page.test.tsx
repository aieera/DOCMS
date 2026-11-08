// The Shared with me page, composed: header, partial-failure banner, toolbar (type
// segments, filter, "Shared by" select, summary), the flat table and the People card.
// `useSharedItems` is mocked at the module boundary (its own tests pin the sources); the
// page's job is what to draw for each state it reports and how the three filters (tab,
// query, person) combine. The router `Link` is a plain anchor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../public/locales/ar/common.json'
import type { SharedItemsResult } from '@/hooks/useSharedItems'
import { useSharedItems } from '@/hooks/useSharedItems'
import { isolate } from '@/lib/bidi'
import type { SharedItem } from '@/lib/sharedItems'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    search,
    ...rest
  }: {
    children?: React.ReactNode
    to?: string
    params?: Record<string, string>
    search?: Record<string, string>
  } & Record<string, unknown>) => (
    <a
      data-to={to}
      data-params={params ? JSON.stringify(params) : undefined}
      data-search={search ? JSON.stringify(search) : undefined}
      href="#"
      {...rest}
    >
      {children}
    </a>
  ),
  // The route file registers itself on import; hand back its options so the test can
  // render `component` without the generated route tree.
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
}))

vi.mock('@/hooks/useSharedItems', () => ({ useSharedItems: vi.fn() }))

import { Route } from '../_authenticated/shared-with-me'

const Page = (Route as unknown as { component: () => React.ReactNode }).component
const mockHook = vi.mocked(useSharedItems)

const retry = vi.fn()

const doc = (id: string, name: string, by: [string, string] | null, over: Partial<SharedItem> = {}): SharedItem => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name,
  mime: 'application/pdf',
  workspaceId: 'ws-1',
  workspaceName: 'Procurement',
  sharedById: by?.[0],
  sharedByName: by?.[1],
  access: 'view',
  via: 'user',
  sharedAt: '2026-10-24T09:00:00Z',
  sizeBytes: 2048,
  ...over,
})

const folder = (id: string, name: string, workspaceName: string, over: Partial<SharedItem> = {}): SharedItem => ({
  key: `folder:${id}`,
  kind: 'folder',
  id,
  name,
  workspaceId: 'ws-2',
  workspaceName,
  via: 'user',
  sharedAt: '2026-10-15T09:00:00Z',
  ...over,
})

const PRIYA: [string, string] = ['u-pn', 'Priya Nair']
const OMAR: [string, string] = ['u-oh', 'Omar Haddad']

// Priya shared two documents and Omar one; two folders (no sharer). Five items in all.
const ITEMS: SharedItem[] = [
  doc('d1', 'Vendor onboarding checklist.pdf', PRIYA, { access: 'edit' }),
  doc('d2', 'Budget forecast Q4.xlsx', OMAR, { workspaceName: 'Finance 2026', sharedAt: '2026-10-19T09:00:00Z' }),
  doc('d3', 'Brand guidelines v2.docx', PRIYA, { workspaceName: 'Marketing', sharedAt: '2026-10-11T09:00:00Z' }),
  folder('f1', 'Contracts 2026', 'Legal'),
  folder('f2', 'Archive', 'Procurement', { via: 'group', sharedAt: '2026-10-01T09:00:00Z' }),
]

function state(over: Partial<SharedItemsResult> = {}): SharedItemsResult {
  const docsFailed = over.docsFailed ?? false
  const foldersFailed = over.foldersFailed ?? false
  return {
    items: ITEMS,
    counts: { documents: 3, folders: 2 },
    capped: false,
    isLoading: false,
    docsFailed,
    foldersFailed,
    bothFailed: docsFailed && foldersFailed,
    retry,
    ...over,
  }
}

function renderPage(over: Partial<SharedItemsResult> = {}) {
  mockHook.mockReturnValue(state(over))
  return renderWithProviders(<Page />)
}

// A sharer's People-card button: the name is bidi-isolated (it is user text in an aria-label).
const person = (name: string, count: number) => `${isolate(name)}, ${count}`

const rowIds = () =>
  screen.queryAllByTestId(/^shared-(doc|folder)-/).map((el) => el.getAttribute('data-testid')!.replace('shared-', ''))
const search = () => screen.getByRole('searchbox', { name: 'Filter shared items' })
const summary = () => screen.getByTestId('result-summary')
const personCard = () => screen.getByRole('region', { name: 'People' })

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('shared with me page: the frame', () => {
  it('has one h1 and its one-sentence lead, and no header actions', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Shared with me' })).toBeInTheDocument()
    expect(screen.getByText('Documents and folders other people have shared with you.')).toBeInTheDocument()
    // The invitation banner and the row menu wait for their backend (BB-206, BB-207).
    expect(screen.queryByText(/invitation/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument()
  })

  it('lists every item newest first as one table', () => {
    renderPage()
    expect(screen.getByTestId('shared-with-me-list')).toBeInTheDocument()
    expect(rowIds()).toEqual(['doc-d1', 'doc-d2', 'doc-d3', 'folder-f1', 'folder-f2'])
  })
})

describe('shared with me page: type segments', () => {
  it('offers All, Documents and Folders with their unfiltered counts', () => {
    renderPage()
    const segments = screen.getByRole('group', { name: 'Shared item type' })
    expect(within(segments).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'All, 5',
      'Documents, 3',
      'Folders, 2',
    ])
    expect(screen.getByRole('button', { name: 'All, 5' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('Documents shows only documents, Folders only folders, and All brings them back', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: 'Documents, 3' }))
    expect(rowIds()).toEqual(['doc-d1', 'doc-d2', 'doc-d3'])
    await userEvent.click(screen.getByRole('button', { name: 'Folders, 2' }))
    expect(rowIds()).toEqual(['folder-f1', 'folder-f2'])
    await userEvent.click(screen.getByRole('button', { name: 'All, 5' }))
    expect(rowIds()).toHaveLength(5)
  })

  it('keeps the counts unfiltered while a query narrows the rows', async () => {
    renderPage()
    await userEvent.type(search(), 'budget')
    expect(rowIds()).toEqual(['doc-d2'])
    expect(screen.getByRole('button', { name: 'All, 5' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Documents, 3' })).toBeInTheDocument()
  })

  it('leaves a count out while its source has not loaded, never printing 0', () => {
    renderPage({
      items: [folder('f1', 'Contracts 2026', 'Legal')],
      counts: { documents: undefined, folders: 1 },
      isLoading: true,
    })
    const segments = screen.getByRole('group', { name: 'Shared item type' })
    expect(within(segments).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All',
      'Documents',
      'Folders1',
    ])
    expect(within(segments).getByRole('button', { name: 'Folders, 1' })).toBeInTheDocument()
  })

  it('counts a source that loaded empty as 0', () => {
    renderPage({ items: [folder('f1', 'Contracts 2026', 'Legal')], counts: { documents: 0, folders: 1 } })
    expect(screen.getByRole('button', { name: 'Documents, 0' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All, 1' })).toBeInTheDocument()
  })
})

describe('shared with me page: the filter', () => {
  it('matches the name, case-insensitively, and ignores surrounding spaces', async () => {
    renderPage()
    await userEvent.type(search(), '  BRAND  ')
    expect(rowIds()).toEqual(['doc-d3'])
  })

  it('matches the workspace name too (a folder\'s and a document\'s)', async () => {
    renderPage()
    await userEvent.type(search(), 'legal')
    expect(rowIds()).toEqual(['folder-f1'])
    await userEvent.clear(search())
    await userEvent.type(search(), 'procurement')
    expect(rowIds()).toEqual(['doc-d1', 'folder-f2'])
  })

  it('Esc clears a non-empty field and shows every row again', async () => {
    renderPage()
    await userEvent.type(search(), 'budget')
    expect(rowIds()).toEqual(['doc-d2'])
    await userEvent.keyboard('{Escape}')
    expect(search()).toHaveValue('')
    expect(rowIds()).toHaveLength(5)
  })

  it('names the field and says what it filters by', () => {
    renderPage()
    expect(search()).toHaveAttribute('placeholder', 'Filter by name or workspace…')
  })
})

describe('shared with me page: the person filter', () => {
  it('lists the sharers with their counts, most items first', () => {
    renderPage()
    const buttons = within(personCard()).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Everyone, 5',
      person('Priya Nair', 2),
      person('Omar Haddad', 1),
    ])
  })

  it('breaks a tie in the count by name', () => {
    renderPage({
      items: [
        doc('d1', 'One.pdf', ['u-z', 'Zoe Adams']),
        doc('d2', 'Two.pdf', ['u-a', 'Ada Lovelace']),
        doc('d3', 'Three.pdf', ['u-e', 'Émile Zola']),
      ],
      counts: { documents: 3, folders: 0 },
    })
    expect(within(personCard()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Everyone, 3',
      person('Ada Lovelace', 1),
      person('Émile Zola', 1),
      person('Zoe Adams', 1),
    ])
  })

  it('counts each sharer once however many documents they shared, and ignores an unnamed sharer', () => {
    renderPage({
      items: [
        doc('d1', 'One.pdf', PRIYA),
        doc('d2', 'Two.pdf', PRIYA),
        doc('d3', 'Three.pdf', ['u-gone', ''], { sharedByName: undefined }),
        folder('f1', 'Contracts 2026', 'Legal'),
      ],
      counts: { documents: 3, folders: 1 },
    })
    expect(within(personCard()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Everyone, 4',
      person('Priya Nair', 2),
    ])
  })

  it('choosing a person in the card keeps only their documents and hides folder rows', async () => {
    renderPage()
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Priya Nair', 2) }))
    expect(rowIds()).toEqual(['doc-d1', 'doc-d3'])
    expect(within(personCard()).getByRole('button', { name: person('Priya Nair', 2) })).toHaveAttribute('aria-pressed', 'true')
  })

  it('choosing a person in the "Shared by" select drives the same rows', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('combobox', { name: 'Shared by' }))
    await userEvent.click(await screen.findByRole('option', { name: /Omar Haddad/ }))
    expect(rowIds()).toEqual(['doc-d2'])
    // One state: the card follows the select.
    expect(within(personCard()).getByRole('button', { name: person('Omar Haddad', 1) })).toHaveAttribute('aria-pressed', 'true')
  })

  it('the select follows the card: both read the one person', async () => {
    renderPage()
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Omar Haddad', 1) }))
    expect(screen.getByRole('combobox', { name: 'Shared by' })).toHaveTextContent('Omar Haddad')
  })

  it('offers Everyone first in the select, then each sharer', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('combobox', { name: 'Shared by' }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Everyone 5', 'Priya Nair 2', 'Omar Haddad 1'])
  })

  it('combines with the type segment and the query', async () => {
    renderPage()
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Priya Nair', 2) }))
    await userEvent.type(search(), 'brand')
    expect(rowIds()).toEqual(['doc-d3'])
    await userEvent.click(screen.getByRole('button', { name: 'Folders, 2' }))
    expect(rowIds()).toEqual([]) // a person filter hides folder rows
  })

  it('draws neither the card nor the select when no sharer can be named', () => {
    renderPage({
      items: [doc('d1', 'One.pdf', null, { sharedByName: undefined }), folder('f1', 'Contracts 2026', 'Legal')],
      counts: { documents: 1, folders: 1 },
    })
    expect(screen.queryByRole('region', { name: 'People' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Shared by' })).not.toBeInTheDocument()
    expect(rowIds()).toHaveLength(2)
  })

  it('falls back to everyone when the chosen person is no longer among the sharers', async () => {
    const { rerender, client } = renderPage()
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Omar Haddad', 1) }))
    expect(rowIds()).toEqual(['doc-d2'])
    mockHook.mockReturnValue(state({ items: ITEMS.filter((i) => i.sharedById !== 'u-oh') }))
    rerender(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    )
    expect(rowIds()).toEqual(['doc-d1', 'doc-d3', 'folder-f1', 'folder-f2'])
    expect(within(personCard()).getByRole('button', { name: 'Everyone, 4' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('shared with me page: the summary and Clear filters', () => {
  it('counts the items, singular and plural', () => {
    const { unmount } = renderPage()
    expect(summary()).toHaveTextContent('5 items')
    unmount()
    renderPage({ items: [folder('f1', 'Contracts 2026', 'Legal')], counts: { documents: 0, folders: 1 } })
    expect(summary()).toHaveTextContent('1 item')
  })

  it('says "Showing N of M items" once filtered, and offers Clear filters', async () => {
    renderPage()
    expect(within(summary()).queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Documents, 3' }))
    expect(summary()).toHaveTextContent('Showing 3 of 5 items')
    expect(within(summary()).getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })

  it('prints big totals with grouping', () => {
    const many = Array.from({ length: 1200 }, (_, i) => folder(`f${i}`, `Folder ${i}`, 'Legal'))
    renderPage({ items: many, counts: { documents: 0, folders: 1200 } })
    expect(summary()).toHaveTextContent('1,200 items')
    // 1,200 rows render: well past the 5 s default under a parallel full run.
  }, 30_000)

  it('Clear filters resets the tab, the query and the person, and focuses the search field', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: 'Documents, 3' }))
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Priya Nair', 2) }))
    await userEvent.type(search(), 'brand')
    expect(rowIds()).toEqual(['doc-d3'])

    await userEvent.click(within(summary()).getByRole('button', { name: 'Clear filters' }))

    expect(rowIds()).toHaveLength(5)
    expect(search()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'All, 5' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(personCard()).getByRole('button', { name: 'Everyone, 5' })).toHaveAttribute('aria-pressed', 'true')
    expect(search()).toHaveFocus()
  })

  it('shows "Showing the 50 most recent documents" when the cap was hit, in place of the count', () => {
    renderPage({ capped: true })
    expect(summary()).toHaveTextContent('Showing the 50 most recent documents')
    expect(summary()).not.toHaveTextContent('5 items')
  })

  it('keeps Clear filters beside the capped line once filtered', async () => {
    renderPage({ capped: true })
    await userEvent.type(search(), 'budget')
    expect(summary()).toHaveTextContent('Showing the 50 most recent documents')
    expect(within(summary()).getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })
})

describe('shared with me page: states', () => {
  it('draws five skeleton rows, marked busy, while nothing has arrived, with no empty state', () => {
    renderPage({ items: [], counts: {}, isLoading: true })
    const table = within(screen.getByTestId('shared-with-me-list')).getByRole('table')
    expect(table).toHaveAttribute('aria-busy', 'true')
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 5)
    expect(screen.queryByText('Nothing shared yet')).not.toBeInTheDocument()
    expect(screen.queryByTestId('result-summary')).not.toBeInTheDocument()
    // The toolbar is already there to type into.
    expect(search()).toBeInTheDocument()
  })

  it('shows the rows that have arrived while the other source is still loading', () => {
    renderPage({
      items: [folder('f1', 'Contracts 2026', 'Legal')],
      counts: { documents: undefined, folders: 1 },
      isLoading: true,
    })
    const table = within(screen.getByTestId('shared-with-me-list')).getByRole('table')
    expect(table).not.toHaveAttribute('aria-busy')
    expect(rowIds()).toEqual(['folder-f1'])
    expect(screen.queryByText('Nothing shared yet')).not.toBeInTheDocument()
    expect(screen.queryByTestId('result-summary')).not.toBeInTheDocument() // the count is not final
  })

  it('both sources failing → the error state with Retry, and no table', async () => {
    renderPage({ items: [], counts: {}, docsFailed: true, foldersFailed: true })
    expect(screen.getByText('Could not load shared items.')).toBeInTheDocument()
    expect(screen.queryByTestId('shared-with-me-list')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument() // the banner is for ONE source
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('documents failing → an alert banner with Retry, and the folder rows still render', async () => {
    renderPage({
      items: ITEMS.filter((i) => i.kind === 'folder'),
      counts: { documents: undefined, folders: 2 },
      docsFailed: true,
    })
    const banner = screen.getByRole('alert')
    expect(banner).toHaveTextContent('Some shared documents could not be loaded.')
    expect(rowIds()).toEqual(['folder-f1', 'folder-f2'])
    await userEvent.click(within(banner).getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('folders failing → the folders banner, and the document rows still render', () => {
    renderPage({
      items: ITEMS.filter((i) => i.kind === 'document'),
      counts: { documents: 3, folders: undefined },
      foldersFailed: true,
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Some shared folders could not be loaded.')
    expect(rowIds()).toEqual(['doc-d1', 'doc-d2', 'doc-d3'])
  })

  it('draws no banner when nothing failed', () => {
    renderPage()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('true empty: "Nothing shared yet" instead of the table and the filters', () => {
    renderPage({ items: [], counts: { documents: 0, folders: 0 } })
    const empty = screen.getByTestId('shared-empty')
    expect(within(empty).getByRole('heading', { level: 2, name: 'Nothing shared yet' })).toBeInTheDocument()
    expect(
      within(empty).getByText('Documents and folders shared with you, directly or through a group, appear here.'),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('shared-with-me-list')).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('no match: the plain empty block with a Clear filters button, and the segments stay', async () => {
    renderPage()
    await userEvent.type(search(), 'zzz-no-such-thing')
    const none = screen.getByTestId('shared-no-match')
    expect(within(none).getByRole('heading', { level: 2, name: 'Nothing matches these filters' })).toBeInTheDocument()
    expect(within(none).getByText('Try another name, or show items from everyone.')).toBeInTheDocument()
    expect(screen.getByTestId('shared-with-me-list')).toContainElement(none)
    await userEvent.click(within(none).getByRole('button', { name: 'Clear filters' }))
    expect(rowIds()).toHaveLength(5)
    expect(search()).toHaveFocus()
  })

  it('a person filter with no rows left is a no-match too, not an empty page', async () => {
    renderPage()
    await userEvent.click(within(personCard()).getByRole('button', { name: person('Omar Haddad', 1) }))
    await userEvent.click(screen.getByRole('button', { name: 'Folders, 2' }))
    expect(screen.getByTestId('shared-no-match')).toBeInTheDocument()
    expect(screen.queryByTestId('shared-empty')).not.toBeInTheDocument()
  })

  // An empty list from the source that DID answer says nothing about the one that did not:
  // "Nothing shared yet" would be a claim the page cannot make. It is an error, with Retry.
  it('documents failed and folders came back empty → the error state, not "Nothing shared yet"', async () => {
    renderPage({ items: [], counts: { documents: undefined, folders: 0 }, docsFailed: true })
    expect(screen.getByText('Could not load shared items.')).toBeInTheDocument()
    expect(screen.queryByTestId('shared-empty')).not.toBeInTheDocument()
    expect(screen.queryByText('Nothing shared yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument() // no banner on top of the error state
    expect(screen.queryByTestId('shared-with-me-list')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('folders failed and documents came back empty → the error state too', () => {
    renderPage({ items: [], counts: { documents: 0, folders: undefined }, foldersFailed: true })
    expect(screen.getByText('Could not load shared items.')).toBeInTheDocument()
    expect(screen.queryByTestId('shared-empty')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a source failed and the other is still loading, with nothing arrived → skeletons and the banner, not the error', () => {
    renderPage({ items: [], counts: {}, isLoading: true, docsFailed: true })
    const table = within(screen.getByTestId('shared-with-me-list')).getByRole('table')
    expect(table).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Some shared documents could not be loaded.')
  })

  // A background refetch (window focus) can fail for both sources while the rows from the last
  // good load are kept. Those rows are still the best answer: they stay, with a banner.
  it('both refetches failing while rows are cached keeps the rows, under a banner with Retry', async () => {
    renderPage({ docsFailed: true, foldersFailed: true })
    expect(rowIds()).toHaveLength(5)
    expect(screen.getByTestId('shared-with-me-list')).toBeInTheDocument()
    const banner = screen.getByRole('alert')
    expect(banner).toHaveTextContent('Could not load shared items.')
    await userEvent.click(within(banner).getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('shared with me page: Arabic', () => {
  it('reads the title, the segments, the summary and the banner in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    renderPage({ docsFailed: true })
    expect(screen.getByRole('heading', { level: 1, name: 'تمت مشاركته معي' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'نوع العناصر المشتركة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الكل، 5' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر تحميل بعض المستندات المشتركة.')
    expect(screen.getByRole('searchbox', { name: 'تصفية العناصر المشتركة' })).toBeInTheDocument()
    await waitFor(() => expect(summary()).toHaveTextContent('5'))
  })
})

describe.each(AXE_MODES)('shared with me page: axe (%s)', (mode) => {
  it('has no violations (table, People card, "Shared by" select and the partial banner)', async () => {
    mockHook.mockReturnValue(state({ foldersFailed: true, items: ITEMS.filter((i) => i.kind === 'document') }))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no violations (loading)', async () => {
    mockHook.mockReturnValue(state({ items: [], counts: {}, isLoading: true }))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no violations (both sources failed)', async () => {
    mockHook.mockReturnValue(state({ items: [], counts: {}, docsFailed: true, foldersFailed: true }))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no violations (true empty)', async () => {
    mockHook.mockReturnValue(state({ items: [], counts: { documents: 0, folders: 0 } }))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no violations (no match)', async () => {
    mockHook.mockReturnValue(state())
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await userEvent.type(search(), 'zzz-no-such-thing')
    expect(screen.getByTestId('shared-no-match')).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('has no violations (the "Shared by" select open)', async () => {
    mockHook.mockReturnValue(state())
    renderWithProviders(inMode(<Page />, mode))
    await userEvent.click(screen.getByRole('combobox', { name: 'Shared by' }))
    await screen.findByRole('listbox')
    // The listbox renders in a portal on document.body, outside the mode wrapper.
    await expectNoAxeViolations(document.body)
  })
})
