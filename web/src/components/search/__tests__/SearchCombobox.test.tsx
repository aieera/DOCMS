import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

import { SearchCombobox } from '../SearchCombobox'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { isolate } from '@/lib/bidi'
import { getRecentSearches, recordRecentSearch } from '@/lib/recentSearches'
import { shortcutLabel } from '@/lib/platform'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { suggest } from '@/api/search'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/shadcn/dialog'
import { createSavedSearch, deleteSavedSearch, listSavedSearches, type SavedSearch } from '@/api/savedSearches'
import { notify } from '@/lib/notify'
import arCommon from '../../../../public/locales/ar/common.json'

const { navigateMock, routerState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  routerState: { pathname: '/' },
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigateMock,
  // app-sidebar (source of the Go to list) is imported for its data only.
  useRouterState: ({ select }: { select?: (s: { location: { pathname: string } }) => unknown } = {}) => {
    const state = { location: { pathname: routerState.pathname } }
    return select ? select(state) : state
  },
}))
vi.mock('@/api/search', () => ({ suggest: vi.fn() }))
vi.mock('@/api/savedSearches', () => ({
  listSavedSearches: vi.fn(),
  createSavedSearch: vi.fn(),
  deleteSavedSearch: vi.fn(),
  listSmartFolders: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const SAVED: SavedSearch[] = [
  { id: 's1', name: 'jasmin', query: 'jasmin', created_at: '2026-07-01', notify: false },
  { id: 's2', name: 'Q3 invoices', query: 'invoice after:2026-06', created_at: '2026-07-02', notify: true },
]
const EMPTY_SUGGEST = { documents: [], tags: [], people: [], recent: [] }
const FULL_SUGGEST = {
  documents: [
    { text: 'Acme MSA', document_id: 'd1', score: 12.4 },
    { text: 'Acme Invoice', document_id: 'd2', score: 8.1 },
  ],
  tags: [{ text: 'acme-billing', count: 7 }],
  people: [{ text: 'Alice Acme', count: 12 }],
  recent: [{ text: 'acme renewal' }],
}

function setRole(role: string) {
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x', role, tenant_id: 't-1', display_name: 'Amal Haddad' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
  })
}

// Something outside the field to click, tab to and press keys on. `bar()` is the whole
// tree, so a rerender keeps the field mounted (a different tree would remount it).
const bar = () => (
  <>
    <button type="button">Before</button>
    <SearchCombobox />
    <button type="button">After</button>
  </>
)
function renderBar() {
  return renderWithProviders(bar())
}

const input = () => screen.getByRole('combobox', { name: 'Search documents…' })
const dropdown = () => screen.queryByTestId('search-dropdown')
const options = () => screen.getAllByRole('option')
const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')

beforeEach(() => {
  navigateMock.mockReset()
  routerState.pathname = '/'
  window.localStorage.clear()
  useUIStore.setState({ commandPaletteOpen: false })
  setRole('owner')
  vi.mocked(suggest).mockReset().mockResolvedValue(EMPTY_SUGGEST)
  vi.mocked(listSavedSearches).mockReset().mockResolvedValue([])
  vi.mocked(createSavedSearch).mockReset().mockResolvedValue({} as SavedSearch)
  vi.mocked(deleteSavedSearch).mockReset().mockResolvedValue(undefined)
  vi.mocked(notify.success).mockReset()
  vi.mocked(notify.error).mockReset()
})

describe('the field', () => {
  it('is a real text field with a combobox role, named "Search documents…", closed at rest', () => {
    renderBar()
    const field = input()
    expect(field.tagName).toBe('INPUT')
    expect(field).toHaveAttribute('aria-autocomplete', 'list')
    expect(field).toHaveAttribute('aria-expanded', 'false')
    expect(field).toHaveAttribute('placeholder', 'Search documents…')
    expect(dropdown()).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
    // A field, not a dialog: nothing modal anywhere.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sits in an outline box with the shortcut hint at its end, LTR and hidden from assistive technology', () => {
    renderBar()
    const bar = screen.getByTestId('header-search-bar')
    expect(bar).toContainElement(input())
    expect(bar).toHaveClass('border', 'border-input', 'bg-outline-bg', 'shadow-xs', 'ps-3', 'wide:pe-1.5')
    const kbd = bar.querySelector('kbd') as HTMLElement
    expect(kbd).toHaveTextContent(shortcutLabel('K'))
    expect(kbd).toHaveAttribute('aria-hidden', 'true')
    expect(kbd).toHaveAttribute('dir', 'ltr')
    expect(kbd).toHaveClass('hidden', 'wide:inline-flex')
    expect(bar.lastElementChild).toBe(kbd)
    const icon = bar.querySelector('svg') as SVGElement
    expect(icon).toHaveClass('lucide-search', 'text-muted-foreground', 'rtl:-scale-x-100')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
  })

  it('is 200px wide from the wide breakpoint and 260px from 1280px, and exists only while in use below it', () => {
    renderBar()
    const wrap = screen.getByTestId('header-search')
    expect(wrap).toHaveClass('hidden', 'wide:flex', 'wide:w-[200px]', 'xl:w-[260px]', 'wide:relative')
    expect(wrap).not.toHaveClass('absolute')
  })

  it('types with an auto direction, but inherits the page direction while empty so the placeholder keeps its side', async () => {
    renderBar()
    const user = userEvent.setup()
    expect(input()).not.toHaveAttribute('dir')
    await user.type(input(), 'عقد')
    expect(input()).toHaveAttribute('dir', 'auto')
    await user.clear(input())
    expect(input()).not.toHaveAttribute('dir')
  })
})

describe('opening', () => {
  it('opens under the field when it is clicked: expanded, a listbox it controls, no dialog, no backdrop', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    expect(input()).toHaveAttribute('aria-expanded', 'true')
    const list = await screen.findByRole('listbox')
    expect(input()).toHaveAttribute('aria-controls', list.id)
    expect(dropdown()).toContainElement(list)
    expect(input()).toHaveFocus()
    // Not modal: no dialog, nothing aria-hidden, the page behind it stays reachable.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('[aria-modal="true"], [data-radix-focus-guard], [data-aria-hidden]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Before' })).toBeVisible()
    expect(document.body).not.toHaveAttribute('data-scroll-locked')
  })

  it('opens when it receives focus by keyboard', async () => {
    renderBar()
    const user = userEvent.setup()
    screen.getByRole('button', { name: 'Before' }).focus()
    await user.tab()
    // The compact icon button is the first tab stop; the field is the one after it.
    if (document.activeElement !== input()) await user.tab()
    expect(input()).toHaveFocus()
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('is a floating panel under the field: aligned to its start edge, not clipped, above the page', async () => {
    renderBar()
    await userEvent.setup().click(input())
    const panel = await screen.findByTestId('search-dropdown')
    expect(panel).toHaveClass('absolute', 'top-full', 'z-10', 'bg-popover', 'text-popover-foreground', 'shadow-lg')
    // From the wide breakpoint: the start edge of the field, at least its width, up to 560px.
    expect(panel).toHaveClass('wide:start-0', 'wide:min-w-full', 'wide:w-[min(560px,calc(100%_+_290px))]', 'wide:border')
    expect(panel.className).not.toMatch(/\b(left|right|ml|mr|pl|pr)-\d|\bleft-|\bright-/)
    expect(panel).not.toHaveClass('fixed')
    // Its own scroll, so a long list never grows the header.
    const list = within(panel).getByTestId('search-dropdown-list')
    expect(list).toHaveClass('overflow-y-auto', 'wide:max-h-96')
    // A scrolling box is a tab stop in current Chromium unless it says otherwise: Tab from the
    // field must leave (and close the dropdown), not land on the list.
    expect(list).toHaveAttribute('tabindex', '-1')
    expect(panel.querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])')).toHaveLength(0)
  })

  it('keeps the page interactive: a button outside takes a click while the dropdown is open', async () => {
    const onClick = vi.fn()
    renderWithProviders(
      <>
        <button type="button" onClick={onClick}>Elsewhere</button>
        <SearchCombobox />
      </>,
    )
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(dropdown()).toBeNull()
  })

  it('has no second search field: the bar is the only text input', async () => {
    renderBar()
    await userEvent.setup().click(input())
    await screen.findByRole('listbox')
    expect(document.querySelectorAll('input')).toHaveLength(1)
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
  })

  it('fetches nothing while closed', async () => {
    renderBar()
    await act(async () => {})
    expect(listSavedSearches).not.toHaveBeenCalled()
    expect(suggest).not.toHaveBeenCalled()
  })
})

describe('empty field: what the dropdown lists', () => {
  it('lists Go to for an owner, with the highlight on the first row and a link to saved searches last', async () => {
    renderBar()
    await userEvent.setup().click(input())
    const nav = await screen.findByTestId('suggest-group-nav')
    expect(within(nav).getByText('Go to')).toBeInTheDocument()
    for (const name of ['Dashboard', 'Workspaces', 'Shared with me', 'Reports', 'Admin']) {
      expect(within(nav).getByRole('option', { name })).toBeInTheDocument()
    }
    expect(selected()).toBe(within(nav).getByRole('option', { name: 'Dashboard' }))
    const manage = screen.getByTestId('palette-manage-saved')
    expect(manage).toHaveTextContent('Manage saved searches')
    expect(options()[options().length - 1]).toBe(manage)
    expect(screen.queryByTestId('suggest-group-documents')).toBeNull()
    expect(suggest).not.toHaveBeenCalled()
  })

  it('filters Go to by role: a member has no Admin or Reports', async () => {
    setRole('member')
    renderBar()
    await userEvent.setup().click(input())
    const nav = await screen.findByTestId('suggest-group-nav')
    expect(within(nav).getByRole('option', { name: 'Workspaces' })).toBeInTheDocument()
    expect(within(nav).queryByRole('option', { name: 'Admin' })).toBeNull()
    expect(within(nav).queryByRole('option', { name: 'Reports' })).toBeNull()
  })

  it('puts recent searches first, then saved searches, then Go to, and highlights the first recent', async () => {
    recordRecentSearch('supplier NDA')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderBar()
    await userEvent.setup().click(input())
    await screen.findByTestId('palette-saved-s1')
    const groups = ['palette-group-recent', 'palette-group-saved', 'suggest-group-nav'].map((id) => screen.getByTestId(id))
    expect(groups[0].compareDocumentPosition(groups[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(groups[1].compareDocumentPosition(groups[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await waitFor(() => expect(selected()).toBe(screen.getByTestId('palette-recent-supplier NDA')))
  })

  it('omits the Recent group when there is nothing recent', async () => {
    renderBar()
    await userEvent.setup().click(input())
    await screen.findByTestId('suggest-group-nav')
    expect(screen.queryByTestId('palette-group-recent')).toBeNull()
  })

  it('a recent search runs /search?q=, records itself and is kept in the list of recents', async () => {
    recordRecentSearch('supplier NDA')
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.click(await screen.findByTestId('palette-recent-supplier NDA'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'supplier NDA' } })
    expect(getRecentSearches()).toEqual(['supplier NDA'])
  })

  it('Save and Remove act on a recent search without leaving the dropdown', async () => {
    recordRecentSearch('supplier NDA')
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.click(await screen.findByTestId('palette-recent-save-supplier NDA'))
    expect(createSavedSearch).toHaveBeenCalledWith({ name: 'supplier NDA', query: 'supplier NDA' })
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Search saved'))
    expect(dropdown()).not.toBeNull()
    await user.click(screen.getByTestId('palette-recent-remove-supplier NDA'))
    expect(getRecentSearches()).toEqual([])
    expect(screen.queryByTestId('palette-recent-supplier NDA')).toBeNull()
    expect(input()).toHaveFocus()
  })

  it('a saved search runs its query; removing one deletes it by id', async () => {
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.click(await screen.findByTestId('palette-saved-s2'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'invoice after:2026-06' } })
    await user.click(input())
    await user.click(await screen.findByTestId('palette-saved-remove-s1'))
    expect(deleteSavedSearch).toHaveBeenCalledWith('s1')
  })

  it('a Go to row navigates there, closes the dropdown and clears the text', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.click(await screen.findByTestId('palette-nav-/workspaces'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/workspaces' })
    expect(dropdown()).toBeNull()
    expect(input()).toHaveAttribute('aria-expanded', 'false')
  })

  it('"Manage saved searches" goes to /saved-searches', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.click(await screen.findByRole('option', { name: 'Manage saved searches' }))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/saved-searches' })
    expect(dropdown()).toBeNull()
  })
})

describe('typed field: what the dropdown lists', () => {
  it('puts "Search all documents for …" first and highlighted, and runs it on Enter', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.type(input(), 'pricing')
    const all = await screen.findByRole('option', { name: `Search all documents for “${isolate('pricing')}”` })
    expect(options()[0]).toBe(all)
    await waitFor(() => expect(selected()).toBe(all))
    expect(screen.queryByTestId('suggest-group-nav')).toBeNull()
    expect(screen.queryByTestId('palette-manage-saved')).toBeNull()
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'pricing' } })
    expect(getRecentSearches()).toEqual(['pricing'])
  })

  it('fetches five suggestions from two characters and renders Recent, Documents, Tags and People in that order', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), 'ac')
    await screen.findByTestId('suggest-group-people')
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(suggest).toHaveBeenCalledWith('ac', 5, expect.anything())
    const order = ['palette-search-all', 'suggest-group-recent', 'suggest-group-documents', 'suggest-group-tags', 'suggest-group-people']
    const nodes = order.map((id) => screen.getByTestId(id))
    for (let i = 0; i < nodes.length - 1; i++) {
      expect(nodes[i].compareDocumentPosition(nodes[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.getByTestId('suggest-tag-acme-billing')).toHaveTextContent('7 documents')
    expect(screen.getByTestId('suggest-person-Alice Acme')).toHaveTextContent('12 documents')
    expect(screen.getByTestId('suggest-doc-d1')).toHaveTextContent('Acme MSA')
  })

  it('does not fetch suggestions for one character', async () => {
    renderBar()
    await userEvent.setup().type(input(), 'a')
    await new Promise((r) => setTimeout(r, 300))
    expect(suggest).not.toHaveBeenCalled()
  })

  it('a document row searches its title; a tag row applies the tag; a person row filters by author', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), 'acm')
    await user.click(await screen.findByTestId('suggest-doc-d1'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: 'Acme MSA' } })
    await user.type(input(), 'acm')
    await user.click(await screen.findByTestId('suggest-tag-acme-billing'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: '', tag: ['acme-billing'] } })
    await user.type(input(), 'acm')
    await user.click(await screen.findByTestId('suggest-person-Alice Acme'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: '', author: ['Alice Acme'] } })
  })

  it('says "No matches" only once the lookup has settled empty', async () => {
    renderBar()
    await userEvent.setup().type(input(), 'zzz')
    expect(screen.queryByText(/No matches for/)).toBeNull()
    expect(await screen.findByText(`No matches for “${isolate('zzz')}”`)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('No matches for')
  })

  it('shows user values in a bdi so they hug the row icon in either script, file names kept left to right', async () => {
    vi.mocked(suggest).mockResolvedValue({
      ...EMPTY_SUGGEST,
      documents: [{ text: 'عقد المورد report_2026.pdf', document_id: 'd9', score: 1 }],
    })
    renderBar()
    await userEvent.setup().type(input(), 'عق')
    const row = await screen.findByTestId('suggest-doc-d9')
    const bdi = row.querySelector('bdi') as HTMLElement
    expect(bdi).not.toBeNull()
    expect(bdi.querySelector('bdi[dir="ltr"]')).toHaveTextContent('report_2026.pdf')
  })
})

describe('keyboard', () => {
  it('ArrowDown and ArrowUp move the highlight and aria-activedescendant follows it; Enter runs the row', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('suggest-group-nav')
    const first = selected()!
    expect(first).toBe(screen.getByTestId('palette-nav-/'))
    expect(input()).toHaveAttribute('aria-activedescendant', first.id)
    await user.keyboard('{ArrowDown}')
    const second = selected()!
    expect(second).toBe(screen.getByTestId('palette-nav-/workspaces'))
    expect(input()).toHaveAttribute('aria-activedescendant', second.id)
    await user.keyboard('{ArrowDown}{ArrowUp}')
    expect(selected()).toBe(second)
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/workspaces' })
  })

  it('every option has a unique value, so the arrows visit each one once', async () => {
    recordRecentSearch('supplier NDA')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('palette-saved-s1')
    const values = options().map((o) => o.getAttribute('data-value'))
    expect(new Set(values).size).toBe(values.length)
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(selected()).toBe(screen.getByTestId('palette-recent-remove-supplier NDA'))
  })

  it('a recent search holding quotes and brackets opens and runs without breaking the list', async () => {
    recordRecentSearch('title:"annual [report]"')
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('suggest-group-nav')
    await waitFor(() => expect(selected()).toBe(screen.getByTestId('palette-recent-title:"annual [report]"')))
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'title:"annual [report]"' } })
  })

  it('Escape closes the dropdown and keeps focus in the field; Escape again leaves the field', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    await user.keyboard('{Escape}')
    expect(dropdown()).toBeNull()
    expect(input()).toHaveFocus()
    expect(input()).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{Escape}')
    expect(input()).not.toHaveFocus()
  })

  it('Escape keeps the typed text', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), 'pricing')
    await user.keyboard('{Escape}')
    expect(input()).toHaveValue('pricing')
    expect(dropdown()).toBeNull()
  })

  it('Tab closes the dropdown and moves on (below wide, to the close button in the same row)', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    await user.tab()
    expect(dropdown()).toBeNull()
    expect(input()).not.toHaveFocus()
  })

  it('Shift+Tab closes it too', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    await user.tab({ shift: true })
    expect(dropdown()).toBeNull()
  })

  it('ArrowDown reopens a dropdown closed with Escape', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.keyboard('{Escape}')
    expect(dropdown()).toBeNull()
    await user.keyboard('{ArrowDown}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(input()).toHaveAttribute('aria-expanded', 'true')
  })

  it('typing reopens a dropdown closed with Escape', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.keyboard('{Escape}')
    await user.keyboard('a')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('clicking the field again reopens it', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.keyboard('{Escape}')
    await user.click(input())
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('Enter with typed text and nothing highlighted (closed with Escape) searches the text', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), '  pricing  ')
    await user.keyboard('{Escape}')
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'pricing' } })
    expect(getRecentSearches()).toEqual(['pricing'])
  })

  it('Enter on an empty, closed field does nothing', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.keyboard('{Escape}{Enter}')
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('Home and End stay with the caret: they neither move the highlight nor are swallowed', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('suggest-group-nav')
    const before = selected()
    const keydown = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      input().dispatchEvent(event)
      return event
    }
    expect(keydown('End').defaultPrevented).toBe(false)
    expect(keydown('Home').defaultPrevented).toBe(false)
    expect(selected()).toBe(before)
  })

  it('leaves Ctrl+N, Ctrl+P, Ctrl+J and Ctrl+K to the page: they do not move the highlight', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('suggest-group-nav')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    const third = selected()
    // Down-bindings (n, j) and up-bindings (p, k): each pair would move it by two rows.
    for (const key of ['n', 'j']) fireEvent.keyDown(input(), { key, ctrlKey: true })
    expect(selected()).toBe(third)
    for (const key of ['p', 'k']) fireEvent.keyDown(input(), { key, ctrlKey: true })
    expect(selected()).toBe(third)
  })

  it('whitespace-only text is an empty query: the Go to list, not "Search all"', async () => {
    renderBar()
    await userEvent.setup().type(input(), '   ')
    expect(await screen.findByTestId('suggest-group-nav')).toBeInTheDocument()
    expect(screen.queryByTestId('palette-search-all')).toBeNull()
  })
})

describe('after a row is chosen', () => {
  it('clears the text, closes the dropdown and keeps focus in the field', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), 'pricing')
    await user.click(await screen.findByTestId('palette-search-all'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'pricing' } })
    expect(input()).toHaveValue('')
    expect(dropdown()).toBeNull()
    expect(input()).toHaveFocus()
    // And it is usable again at once: typing reopens it.
    await user.keyboard('a')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('starts the next opening from the top of a fresh list', async () => {
    recordRecentSearch('supplier NDA')
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByTestId('palette-recent-supplier NDA')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    await user.keyboard('{Escape}')
    await user.keyboard('{ArrowDown}')
    await waitFor(() => expect(selected()).toBe(screen.getByTestId('palette-recent-supplier NDA')))
  })
})

describe('closing', () => {
  it('closes on a click outside, without taking it from the page', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    await user.click(document.body)
    expect(dropdown()).toBeNull()
  })

  it('stays open while the pointer works the list: pressing a row does not take focus from the field', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    const row = await screen.findByTestId('palette-nav-/workspaces')
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    row.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(input()).toHaveFocus()
    expect(dropdown()).not.toBeNull()
  })

  it('a click on the icon in the field still puts the caret in the field', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-bar').querySelector('svg') as SVGElement)
    expect(input()).toHaveFocus()
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('closes when the route changes', async () => {
    const { rerender, client } = renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    routerState.pathname = '/workspaces'
    rerender(<QueryClientProvider client={client}>{bar()}</QueryClientProvider>)
    await waitFor(() => expect(dropdown()).toBeNull())
    // The field itself stayed where it was.
    expect(input()).toHaveFocus()
  })

  it('closes when a dialog opens and takes focus', async () => {
    function Page() {
      return (
        <>
          <SearchCombobox />
          <Dialog open>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Delete it?</DialogTitle>
              <button type="button">Inside</button>
            </DialogContent>
          </Dialog>
        </>
      )
    }
    const { rerender, client } = renderWithProviders(<SearchCombobox />)
    const user = userEvent.setup()
    await user.click(input())
    await screen.findByRole('listbox')
    rerender(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    )
    await screen.findByRole('dialog', { name: 'Delete it?' })
    await waitFor(() => expect(dropdown()).toBeNull())
  })
})

describe('shortcuts', () => {
  it('Ctrl+K focuses the field, selects its text and opens the dropdown', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.type(input(), 'pricing')
    await user.keyboard('{Escape}')
    screen.getByRole('button', { name: 'After' }).focus()
    await user.keyboard('{Control>}k{/Control}')
    expect(input()).toHaveFocus()
    expect((input() as HTMLInputElement).selectionStart).toBe(0)
    expect((input() as HTMLInputElement).selectionEnd).toBe('pricing'.length)
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('Cmd+K does the same', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(input()).toHaveFocus()
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('Ctrl+K again keeps it open (it focuses, it does not toggle)', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.keyboard('{Control>}k{/Control}')
    await screen.findByRole('listbox')
    await user.keyboard('{Control>}k{/Control}')
    expect(dropdown()).not.toBeNull()
    expect(input()).toHaveFocus()
  })

  it('Ctrl+K on a non-Latin layout, where the K key reports another letter', async () => {
    renderBar()
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyK', ctrlKey: true })
    expect(input()).toHaveFocus()
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('claims the key so the browser keeps its own shortcut out', () => {
    renderBar()
    const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves Ctrl+Alt+K (AltGr+K) alone', () => {
    renderBar()
    const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(input()).not.toHaveFocus()
  })

  it('"/" focuses the field when nothing is being typed in', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.keyboard('/')
    expect(input()).toHaveFocus()
    expect(input()).toHaveValue('')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('"/" typed in another field stays there', async () => {
    renderWithProviders(
      <>
        <input aria-label="Other" />
        <SearchCombobox />
      </>,
    )
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Other'), '/')
    expect(screen.getByLabelText('Other')).toHaveValue('/')
    expect(screen.getByLabelText('Other')).toHaveFocus()
  })

  it('"/" typed in the field itself is text', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(input())
    await user.keyboard('a/b')
    expect(input()).toHaveValue('a/b')
  })

  it('ignores both shortcuts while a modal dialog holds the page', async () => {
    renderWithProviders(
      <>
        <SearchCombobox />
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Delete it?</DialogTitle>
            <button type="button">Inside</button>
          </DialogContent>
        </Dialog>
      </>,
    )
    await screen.findByRole('dialog', { name: 'Delete it?' })
    const inside = screen.getByRole('button', { name: 'Inside' })
    inside.focus()
    fireEvent.keyDown(inside, { key: 'k', ctrlKey: true })
    fireEvent.keyDown(inside, { key: '/' })
    // (A modal makes the page behind it aria-hidden, which role queries skip: look in the DOM.)
    expect(document.querySelector('[data-testid="search-dropdown"]')).toBeNull()
    expect(document.querySelector('[data-testid="header-search-input"]')).not.toHaveFocus()
    expect(inside).toHaveFocus()
    // It never opened, not even for a moment before the dialog took focus back.
    await act(async () => {})
    expect(listSavedSearches).not.toHaveBeenCalled()
  })

  it('does not touch the palette flag in the UI store', async () => {
    renderBar()
    await userEvent.setup().keyboard('{Control>}k{/Control}')
    await screen.findByRole('listbox')
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('removes its window listener on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    try {
      const { unmount } = renderBar()
      const added = add.mock.calls.filter(([type]) => type === 'keydown').map(([, handler]) => handler)
      expect(added.length).toBeGreaterThan(0)
      unmount()
      for (const handler of added) expect(remove).toHaveBeenCalledWith('keydown', handler)
    } finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })
})

// Below the wide breakpoint the field is not in the header: an icon button is. Pressing
// it turns the header row into the field. (jsdom loads no stylesheet, so what is shown
// at which width is asserted through the classes, as the topbar suite does.)
describe('below the wide breakpoint', () => {
  it('has a 36px icon button with the same name, closed at rest', () => {
    renderBar()
    const open = screen.getByTestId('header-search-open')
    expect(open).toBe(screen.getByRole('button', { name: 'Search documents…' }))
    expect(open).toHaveClass('h-9', 'w-9', 'wide:hidden')
    expect(open).toHaveAttribute('aria-expanded', 'false')
    expect(open.querySelector('svg')).toHaveClass('lucide-search', 'text-muted-foreground')
  })

  it('pressing it lays the field over the header row at full width, focused, with the dropdown open under it', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-open'))
    const wrap = screen.getByTestId('header-search')
    expect(wrap).toHaveClass('absolute', 'inset-0', 'z-10', 'flex', 'bg-background', 'px-4', 'shell:px-6')
    expect(wrap).toHaveClass('wide:relative', 'wide:w-[200px]')
    expect(wrap).not.toHaveClass('hidden')
    expect(input()).toHaveFocus()
    expect(screen.getByTestId('header-search-open')).toHaveAttribute('aria-expanded', 'true')
    const panel = await screen.findByTestId('search-dropdown')
    expect(panel).toHaveClass('inset-x-0', 'top-full')
    expect(wrap).toContainElement(panel)
    // The list may use the viewport under the header.
    expect(screen.getByTestId('search-dropdown-list')).toHaveClass('max-h-[calc(100dvh-5rem)]')
  })

  it('has a close button that puts the header back and returns focus to the icon button', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-open'))
    await screen.findByRole('listbox')
    const close = screen.getByTestId('header-search-close')
    expect(close).toBe(screen.getByRole('button', { name: 'Close' }))
    expect(close).toHaveClass('wide:hidden')
    await user.click(close)
    expect(screen.getByTestId('header-search')).toHaveClass('hidden')
    expect(dropdown()).toBeNull()
    expect(screen.getByTestId('header-search-open')).toHaveFocus()
    expect(screen.getByTestId('header-search-open')).toHaveAttribute('aria-expanded', 'false')
  })

  it('Escape closes the dropdown, a second Escape puts the header back', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-open'))
    await screen.findByRole('listbox')
    await user.keyboard('{Escape}')
    expect(dropdown()).toBeNull()
    expect(screen.getByTestId('header-search')).toHaveClass('absolute')
    await user.keyboard('{Escape}')
    expect(screen.getByTestId('header-search')).toHaveClass('hidden')
  })

  it('Ctrl+K opens it there too', async () => {
    renderBar()
    await userEvent.setup().keyboard('{Control>}k{/Control}')
    expect(screen.getByTestId('header-search')).toHaveClass('absolute')
    expect(input()).toHaveFocus()
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
  })

  it('choosing a row puts the header back', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-open'))
    await user.click(await screen.findByTestId('palette-nav-/workspaces'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/workspaces' })
    expect(screen.getByTestId('header-search')).toHaveClass('hidden')
  })

  it('Enter on the close button closes the field and does not run a row', async () => {
    renderBar()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('header-search-open'))
    await screen.findByRole('listbox')
    screen.getByTestId('header-search-close').focus()
    await user.keyboard('{Enter}')
    expect(navigateMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('header-search')).toHaveClass('hidden')
  })
})

describe('in Arabic', () => {
  it('translates the field, the groups and the plural counts; the panel keeps logical edges', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      vi.mocked(suggest).mockResolvedValue({
        ...EMPTY_SUGGEST,
        tags: [{ text: 'a', count: 2 }, { text: 'c', count: 5 }],
      })
      recordRecentSearch('عقد')
      renderBar()
      const user = userEvent.setup()
      const field = screen.getByRole('combobox', { name: arCommon.header.search_documents })
      expect(field).toHaveAttribute('placeholder', arCommon.header.search_documents)
      await user.click(field)
      expect(await screen.findByText(arCommon.palette.recent)).toBeInTheDocument()
      expect(screen.getByText(arCommon.palette.go_to)).toBeInTheDocument()
      expect(screen.getByTestId('palette-manage-saved')).toHaveTextContent(arCommon.palette.manage)
      expect(screen.getByTestId('search-dropdown')).toHaveClass('wide:start-0')
      expect(screen.getByRole('option', { name: arCommon.palette.save_recent.replace('{{q}}', isolate('عقد')) })).toBeInTheDocument()
      // The hint keeps its order whichever way the page runs.
      expect(screen.getByTestId('header-search-bar').querySelector('kbd')).toHaveAttribute('dir', 'ltr')

      await user.type(field, 'ab')
      expect(await screen.findByTestId('suggest-tag-a')).toHaveTextContent('مستندان')
      expect(screen.getByTestId('suggest-tag-c')).toHaveTextContent('5 مستندات')
      expect(screen.getByRole('button', { name: arCommon.actions.close })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe('accessibility', () => {
  it.each(AXE_MODES)('closed has no axe violations (%s)', async (mode) => {
    const { container } = renderWithProviders(inMode(<SearchCombobox />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('open with recents, saved searches and Go to has no axe violations (%s)', async (mode) => {
    recordRecentSearch('contract')
    recordRecentSearch('gdpr policy')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    const { container } = renderWithProviders(inMode(<SearchCombobox />, mode))
    await userEvent.setup().click(input())
    await screen.findByTestId('palette-saved-s1')
    await expectNoAxeViolations(container)
  })

  it('open with a query and suggestions has no axe violations', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    const { container } = renderBar()
    await userEvent.setup().type(input(), 'acm')
    await screen.findByTestId('suggest-group-people')
    await expectNoAxeViolations(container)
  })

  it('open with the no-match row has no axe violations', async () => {
    const { container } = renderBar()
    await userEvent.setup().type(input(), 'zzz')
    await screen.findByText(/No matches for/)
    await expectNoAxeViolations(container)
  })

  it('open below the wide breakpoint (the field over the header row) has no axe violations', async () => {
    const { container } = renderBar()
    await userEvent.setup().click(screen.getByTestId('header-search-open'))
    await screen.findByRole('listbox')
    await expectNoAxeViolations(container)
  })
})
