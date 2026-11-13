import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { CommandPalette } from '../CommandPalette'
import { isEditableTarget } from '@/hooks/useSearchShortcut'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { isolate } from '@/lib/bidi'
import { getRecentSearches, recordRecentSearch } from '@/lib/recentSearches'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { suggest } from '@/api/search'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/shadcn/dialog'
import { createSavedSearch, deleteSavedSearch, listSavedSearches, type SavedSearch } from '@/api/savedSearches'
import { notify } from '@/lib/notify'
import arCommon from '../../../../public/locales/ar/common.json'

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigateMock,
  // app-sidebar (source of the Go to list) is imported for its data only.
  useRouterState: () => '/',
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

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

function setRole(role: string) {
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x', role, tenant_id: 't-1', display_name: 'Amal Haddad' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
  })
}

function opener() {
  return screen.getByRole('button', { name: 'Open palette' })
}

// The palette is opened by the header trigger in the app; here a plain button
// stands in so focus return has an opener to go back to.
function renderPalette(extra?: React.ReactNode) {
  return renderWithProviders(
    <>
      <button type="button" onClick={() => useUIStore.getState().setCommandPaletteOpen(true)}>Open palette</button>
      {extra}
      <CommandPalette />
    </>,
  )
}

async function openPalette(user = userEvent.setup()) {
  await user.click(opener())
  await screen.findByTestId('command-palette')
  return user
}

const options = () => screen.getAllByRole('option')
const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')

beforeEach(() => {
  navigateMock.mockReset()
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

describe('isEditableTarget', () => {
  it('is true for inputs, textareas, selects, contenteditable nodes, CodeMirror and dialogs', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const cm = document.createElement('div')
    cm.className = 'cm-editor'
    const cmChild = document.createElement('span')
    cm.appendChild(cmChild)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const dialogChild = document.createElement('button')
    dialog.appendChild(dialogChild)
    const combobox = document.createElement('div')
    combobox.setAttribute('role', 'combobox')
    const listbox = document.createElement('ul')
    listbox.setAttribute('role', 'listbox')
    const option = document.createElement('li')
    listbox.appendChild(option)
    // ConfirmDialog and TypedConfirmDialog render role="alertdialog"; a menu's
    // typeahead takes printable keys, "/" included.
    const alertDialog = document.createElement('div')
    alertDialog.setAttribute('role', 'alertdialog')
    const alertButton = document.createElement('button')
    alertDialog.appendChild(alertButton)
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const menuItem = document.createElement('div')
    menuItem.setAttribute('role', 'menuitem')
    menu.appendChild(menuItem)

    for (const el of [input, textarea, select, editable, cmChild, dialogChild, combobox, option, alertButton, menuItem]) {
      expect(isEditableTarget(el)).toBe(true)
    }
  })

  it('is false for the body, a plain button and null', () => {
    expect(isEditableTarget(document.body)).toBe(false)
    expect(isEditableTarget(document.createElement('button'))).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})

describe('opening and closing', () => {
  it('opens when the store opens it, and renders nothing while closed', () => {
    renderPalette()
    expect(screen.queryByTestId('command-palette')).toBeNull()
    act(() => useUIStore.getState().toggleCommandPalette())
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()
  })

  it('opens from the opener, focuses its input and is a labelled dialog', async () => {
    renderPalette()
    await openPalette()
    const dialog = screen.getByRole('dialog', { name: 'Search and go to' })
    expect(dialog).toBe(screen.getByTestId('command-palette'))
    expect(screen.getByTestId('command-palette-input')).toHaveFocus()
    expect(screen.getByTestId('command-palette-input')).toHaveAttribute('placeholder', 'Search documents, tags, people…')
    expect(dialog).not.toHaveAttribute('aria-describedby')
  })

  it('types with an auto direction, but inherits the page direction while empty so the placeholder keeps its side', async () => {
    renderPalette()
    const user = await openPalette()
    const input = screen.getByTestId('command-palette-input')
    expect(input).not.toHaveAttribute('dir')
    await user.type(input, 'عق')
    expect(input).toHaveAttribute('dir', 'auto')
    await user.clear(input)
    expect(input).not.toHaveAttribute('dir')
  })

  it('shows user values in a bdi so they hug the row icon in either script', async () => {
    recordRecentSearch('عقد')
    renderPalette()
    await openPalette()
    const run = screen.getByTestId('palette-recent-عقد')
    expect(run.querySelector('bdi')).toHaveTextContent('عقد')
  })

  it('has the specified frame: centred without a horizontal translate, 560px from the shell breakpoint', async () => {
    renderPalette()
    await openPalette()
    const dialog = screen.getByTestId('command-palette')
    expect(dialog).toHaveClass(
      'fixed', 'inset-x-4', 'top-4', 'z-50', 'mx-auto', 'overflow-hidden', 'rounded-[14px]', 'border',
      'bg-popover', 'shadow-lg', 'shell:inset-x-0', 'shell:top-[15vh]', 'shell:w-[560px]',
      'max-w-[calc(100vw-32px)]',
    )
    expect(dialog.className).not.toMatch(/translate-x/)
    expect(dialog.className).not.toMatch(/\b(left|right)-|\bs?[mp][lr]-/)
    expect(document.querySelector('[data-state="open"].bg-black\\/50')).not.toBeNull()
    expect(screen.getByTestId('command-palette-list')).toHaveClass('max-h-96', 'overflow-y-auto', 'p-2')
  })

  it('Ctrl+K on the body opens it and a second Ctrl+K closes it', async () => {
    renderPalette()
    const user = userEvent.setup()
    await user.keyboard('{Control>}k{/Control}')
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
    await user.keyboard('{Control>}k{/Control}')
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
  })

  it('Cmd+K opens it too', async () => {
    renderPalette()
    await userEvent.setup().keyboard('{Meta>}k{/Meta}')
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
  })

  it('Ctrl+K also works on a non-Latin layout, where the K key reports another letter', async () => {
    renderPalette()
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyK', ctrlKey: true })
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
  })

  it('leaves Ctrl plus another Latin letter on the physical K key alone (Dvorak)', () => {
    renderPalette()
    fireEvent.keyDown(document.body, { key: 'v', code: 'KeyK', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', ctrlKey: true })
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })

  it('Ctrl+K opens it from inside an input and claims the key', async () => {
    renderPalette(<input aria-label="Elsewhere" />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('textbox', { name: 'Elsewhere' }))
    await user.keyboard('{Control>}k{/Control}')
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()

    const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('"/" on the body opens it and claims the key', async () => {
    renderPalette()
    const event = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    act(() => { document.body.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
  })

  it('"/" typed in an input does not open it and the input gets the character', async () => {
    renderPalette(<input aria-label="Elsewhere" />)
    const user = userEvent.setup()
    const input = screen.getByRole('textbox', { name: 'Elsewhere' })
    await user.click(input)
    await user.keyboard('/')
    expect(input).toHaveValue('/')
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })

  it('"/" with a modifier does not open it', () => {
    renderPalette()
    fireEvent.keyDown(document.body, { key: '/', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: '/', metaKey: true })
    fireEvent.keyDown(document.body, { key: '/', altKey: true })
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })

  it('"/" does not open it from a button inside an alert dialog or from a menu item', async () => {
    renderPalette(
      <>
        <div role="alertdialog" aria-label="Confirm"><button type="button">Delete</button></div>
        <div role="menu" aria-label="Actions"><button type="button" role="menuitem">Rename</button></div>
      </>,
    )
    const user = userEvent.setup()
    screen.getByRole('button', { name: 'Delete' }).focus()
    await user.keyboard('/')
    screen.getByRole('menuitem', { name: 'Rename' }).focus()
    await user.keyboard('/')
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  describe('chord guards', () => {
    const dispatch = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      act(() => { document.body.dispatchEvent(event) })
      return event
    }

    it('Ctrl+Alt+K (AltGr+K on a Windows layout that types a letter there) is left alone', () => {
      renderPalette()
      const event = dispatch({ key: 'ł', code: 'KeyK', ctrlKey: true, altKey: true })
      const latin = dispatch({ key: 'k', ctrlKey: true, altKey: true })
      expect(event.defaultPrevented).toBe(false)
      expect(latin.defaultPrevented).toBe(false)
      expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    })

    it('Cmd+Alt+K is left alone too', () => {
      renderPalette()
      expect(dispatch({ key: 'k', metaKey: true, altKey: true }).defaultPrevented).toBe(false)
      expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    })

    it('a held Ctrl+K (auto-repeat) is claimed but does not toggle', async () => {
      renderPalette()
      const first = dispatch({ key: 'k', ctrlKey: true })
      expect(first.defaultPrevented).toBe(true)
      expect(useUIStore.getState().commandPaletteOpen).toBe(true)
      await screen.findByTestId('command-palette')

      const repeat = dispatch({ key: 'k', ctrlKey: true, repeat: true })
      expect(repeat.defaultPrevented).toBe(true)
      expect(useUIStore.getState().commandPaletteOpen).toBe(true)
      dispatch({ key: 'k', ctrlKey: true, repeat: true })
      expect(useUIStore.getState().commandPaletteOpen).toBe(true)
    })

    it('a repeated Ctrl+K does not open a closed palette', () => {
      renderPalette()
      expect(dispatch({ key: 'k', ctrlKey: true, repeat: true }).defaultPrevented).toBe(true)
      expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    })
  })

  it('removes its window listener on unmount', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    try {
      const { unmount } = renderPalette()
      const added = add.mock.calls.filter(([type]) => type === 'keydown').map(([, handler]) => handler)
      expect(added.length).toBeGreaterThan(0)
      unmount()
      for (const handler of added) expect(remove).toHaveBeenCalledWith('keydown', handler)
      fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
      expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    } finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it('Ctrl+K while a dialog is open stacks the palette over it, and Esc returns focus inside that dialog', async () => {
    renderWithProviders(
      <>
        <Dialog open onOpenChange={() => {}}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Rename file</DialogTitle>
            <button type="button">Inner</button>
          </DialogContent>
        </Dialog>
        <CommandPalette />
      </>,
    )
    const dialog = screen.getByRole('dialog', { name: 'Rename file' })
    const inner = screen.getByRole('button', { name: 'Inner' })
    await waitFor(() => expect(inner).toHaveFocus())

    const user = userEvent.setup()
    await user.keyboard('{Control>}k{/Control}')
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('command-palette-input')).toHaveFocus())
    // Both dialogs are mounted: the palette stacks, it does not replace.
    expect(dialog).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(dialog).toBeInTheDocument()
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement))
    expect(inner).toHaveFocus()
  })

  it('Esc closes it and focus returns to the button that opened it', async () => {
    renderPalette()
    const button = opener()
    const user = await openPalette()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    await waitFor(() => expect(button).toHaveFocus())
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('closes on the first Esc even when Radix has not registered its dismissable layer yet', async () => {
    // Radix adds its Escape listener to the document (capture) a render after
    // it focuses the input; an Escape in that gap used to be dropped. Withhold
    // that listener entirely: the palette must still close by itself.
    const original = document.addEventListener.bind(document)
    const spy = vi.spyOn(document, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === 'keydown' && typeof options === 'object' && options?.capture) return
        original(type, listener, options)
      },
    )
    try {
      renderPalette()
      const button = opener()
      const user = await openPalette()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
      await waitFor(() => expect(button).toHaveFocus())
    } finally {
      spy.mockRestore()
    }
  })

  it('clearing the query by closing and reopening starts empty', async () => {
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    await user.click(opener())
    expect(await screen.findByTestId('command-palette-input')).toHaveValue('')
  })

  it('shows the key hints, and the manage link only without a query', async () => {
    renderPalette()
    const user = await openPalette()
    const dialog = screen.getByTestId('command-palette')
    expect(within(dialog).getByText('Navigate')).toBeInTheDocument()
    expect(within(dialog).getByText('Select')).toBeInTheDocument()
    expect(within(dialog).getByText('Close')).toBeInTheDocument()
    for (const key of ['↑↓', '↵', 'Esc']) {
      const kbd = within(dialog).getByText(key)
      expect(kbd.tagName).toBe('KBD')
      expect(kbd).toHaveAttribute('dir', 'ltr')
    }
    // The way to the saved-searches page is the list's last option (arrow keys reach it).
    expect(screen.getByTestId('palette-manage-saved')).toHaveTextContent('Manage saved searches')
    expect(screen.getByTestId('palette-manage-saved')).toHaveAttribute('role', 'option')
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    expect(screen.queryByTestId('palette-manage-saved')).toBeNull()
  })
})

describe('empty query', () => {
  it('lists a recent search with run, Save and Remove as three options', async () => {
    recordRecentSearch('contract')
    renderPalette()
    await openPalette()
    const group = screen.getByTestId('palette-group-recent')
    expect(within(group).getByText('Recent searches')).toBeInTheDocument()
    expect(within(group).getByTestId('palette-recent-contract')).toHaveTextContent('contract')
    expect(within(group).getByRole('option', { name: 'Save search ' + isolate('contract') })).toBe(
      within(group).getByTestId('palette-recent-save-contract'),
    )
    expect(within(group).getByRole('option', { name: 'Remove ' + isolate('contract') + ' from recent searches' })).toBe(
      within(group).getByTestId('palette-recent-remove-contract'),
    )
    // The three options share one grid row (deviation 12).
    const row = screen.getByTestId('palette-recent-contract').parentElement as HTMLElement
    expect(row).toHaveClass('grid', 'grid-cols-[1fr_auto_auto]')
    expect(row.children).toHaveLength(3)
  })

  it('has no nested interactive controls inside an option', async () => {
    recordRecentSearch('contract')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderPalette()
    await openPalette()
    await screen.findByTestId('palette-saved-s1')
    for (const option of options()) {
      expect(option.querySelector('button, a, input, [role="button"], [tabindex]')).toBeNull()
    }
  })

  it('running a recent search records it and goes to /search?q=', async () => {
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByTestId('palette-recent-contract'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'contract' } })
    expect(getRecentSearches()).toEqual(['contract'])
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
  })

  it('Save stores the recent search as a saved search and says so', async () => {
    recordRecentSearch('contract')
    vi.mocked(listSavedSearches)
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 's9', name: 'contract', query: 'contract', created_at: '2026-07-03' }])
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByRole('option', { name: 'Save search ' + isolate('contract') }))
    await waitFor(() => expect(createSavedSearch).toHaveBeenCalledWith({ name: 'contract', query: 'contract' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Search saved'))
    expect(navigateMock).not.toHaveBeenCalled()
    // The saved search moves out of Recent and into Saved.
    await screen.findByTestId('palette-saved-s9')
    expect(screen.queryByTestId('palette-recent-contract')).toBeNull()
    expect(screen.queryByTestId('palette-group-recent')).toBeNull()
  })

  it('Save that fails says so and keeps the recent search', async () => {
    recordRecentSearch('contract')
    vi.mocked(createSavedSearch).mockRejectedValue(new Error('boom'))
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByTestId('palette-recent-save-contract'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not save search'))
    expect(notify.success).not.toHaveBeenCalled()
    expect(screen.getByTestId('palette-recent-contract')).toBeInTheDocument()
  })

  it('Remove drops the row and the stored recent search', async () => {
    recordRecentSearch('gdpr policy')
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByRole('option', { name: 'Remove ' + isolate('contract') + ' from recent searches' }))
    expect(screen.queryByTestId('palette-recent-contract')).toBeNull()
    expect(screen.getByTestId('palette-recent-gdpr policy')).toBeInTheDocument()
    expect(getRecentSearches()).toEqual(['gdpr policy'])
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('hides a recent search that is already saved', async () => {
    recordRecentSearch('jasmin')
    recordRecentSearch('contract')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderPalette()
    await openPalette()
    await screen.findByTestId('palette-saved-s1')
    expect(screen.getByTestId('palette-recent-contract')).toBeInTheDocument()
    expect(screen.queryByTestId('palette-recent-jasmin')).toBeNull()
  })

  it('omits the Recent group when there is nothing recent', async () => {
    renderPalette()
    await openPalette()
    expect(screen.queryByTestId('palette-group-recent')).toBeNull()
    expect(screen.queryByTestId('palette-group-saved')).toBeNull()
  })

  it('lists saved searches; one runs /search?q= with its query', async () => {
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderPalette()
    const user = await openPalette()
    const group = await screen.findByTestId('palette-group-saved')
    expect(within(group).getByText('Saved searches')).toBeInTheDocument()
    expect(within(group).getByTestId('palette-saved-s2')).toHaveTextContent('Q3 invoices')
    expect(within(group).getByTestId('palette-saved-s2')).toHaveTextContent('invoice after:2026-06')
    await user.click(within(group).getByTestId('palette-saved-s2'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'invoice after:2026-06' } })
  })

  it('removing a saved search deletes it by id without running it', async () => {
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderPalette()
    const user = await openPalette()
    await user.click(await screen.findByRole('option', { name: 'Remove ' + isolate('jasmin') + ' from saved searches' }))
    await waitFor(() => expect(deleteSavedSearch).toHaveBeenCalledWith('s1'))
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('a failed removal of a saved search says so', async () => {
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    vi.mocked(deleteSavedSearch).mockRejectedValue(new Error('boom'))
    renderPalette()
    const user = await openPalette()
    await user.click(await screen.findByTestId('palette-saved-remove-s1'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not remove saved search'))
  })

  it('lists Go to for a member without Admin or Reports', async () => {
    setRole('member')
    renderPalette()
    await openPalette()
    const nav = screen.getByTestId('suggest-group-nav')
    expect(within(nav).getByText('Go to')).toBeInTheDocument()
    expect(within(nav).getByRole('option', { name: 'Workspaces' })).toBe(within(nav).getByTestId('palette-nav-/workspaces'))
    expect(within(nav).getByRole('option', { name: 'Tasks' })).toBeInTheDocument()
    expect(within(nav).queryByRole('option', { name: 'Admin' })).toBeNull()
    expect(within(nav).queryByRole('option', { name: 'Reports' })).toBeNull()
  })

  it('lists Go to for an owner with Admin and Reports', async () => {
    setRole('owner')
    renderPalette()
    await openPalette()
    const nav = screen.getByTestId('suggest-group-nav')
    expect(within(nav).getByRole('option', { name: 'Admin' })).toBeInTheDocument()
    expect(within(nav).getByRole('option', { name: 'Reports' })).toBeInTheDocument()
  })

  it('a Go to option navigates there and closes the palette', async () => {
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByTestId('palette-nav-/workspaces'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/workspaces' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
  })

  it('"Manage saved searches" closes the palette and goes to /saved-searches', async () => {
    renderPalette()
    const user = await openPalette()
    await user.click(screen.getByRole('option', { name: 'Manage saved searches' }))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/saved-searches' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
  })

  it('does not call the suggest endpoint', async () => {
    renderPalette()
    await openPalette()
    expect(suggest).not.toHaveBeenCalled()
  })
})

describe('recent searches wait for the saved list', () => {
  it('draws no recents until the saved list has settled, so a saved one never flashes', async () => {
    const pending = deferred<SavedSearch[]>()
    vi.mocked(listSavedSearches).mockReturnValue(pending.promise)
    recordRecentSearch('jasmin')
    recordRecentSearch('contract')
    renderPalette()
    await openPalette()
    expect(screen.queryByTestId('palette-group-recent')).toBeNull()
    expect(screen.queryByTestId('palette-recent-jasmin')).toBeNull()
    expect(screen.getByTestId('suggest-group-nav')).toBeInTheDocument()

    await act(async () => { pending.resolve(SAVED) })
    const group = await screen.findByTestId('palette-group-recent')
    // "jasmin" is saved: it was never drawn as a recent.
    expect(within(group).queryByTestId('palette-recent-jasmin')).toBeNull()
    expect(within(group).getByTestId('palette-recent-contract')).toBeInTheDocument()
    expect(screen.getByTestId('palette-saved-s1')).toBeInTheDocument()
  })

  it('puts the highlight back on the first option when the list settles above it', async () => {
    const pending = deferred<SavedSearch[]>()
    vi.mocked(listSavedSearches).mockReturnValue(pending.promise)
    recordRecentSearch('contract')
    renderPalette()
    await openPalette()
    // Cold open: only Go to is there, and its first row is highlighted.
    expect(selected()).toBe(screen.getByTestId('palette-nav-/'))

    await act(async () => { pending.resolve([]) })
    await screen.findByTestId('palette-recent-contract')
    await waitFor(() => expect(selected()).toBe(screen.getByTestId('palette-recent-contract')))
  })

  it('does not take the highlight back from a user who has already moved it', async () => {
    const pending = deferred<SavedSearch[]>()
    vi.mocked(listSavedSearches).mockReturnValue(pending.promise)
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.keyboard('{ArrowDown}')
    expect(selected()).toBe(screen.getByTestId('palette-nav-/workspaces'))

    await act(async () => { pending.resolve([]) })
    await screen.findByTestId('palette-recent-contract')
    expect(selected()).toBe(screen.getByTestId('palette-nav-/workspaces'))
  })

  it('shows the recents when the saved list fails to load', async () => {
    vi.mocked(listSavedSearches).mockRejectedValue(new Error('boom'))
    recordRecentSearch('contract')
    renderPalette()
    await openPalette()
    expect(await screen.findByTestId('palette-recent-contract')).toBeInTheDocument()
    expect(screen.queryByTestId('palette-group-saved')).toBeNull()
  })

  it('draws the recents at once when the saved list is already cached', async () => {
    recordRecentSearch('contract')
    const { client } = renderPalette()
    client.setQueryData(['saved-searches'], SAVED)
    act(() => useUIStore.getState().setCommandPaletteOpen(true))
    await screen.findByTestId('command-palette')
    expect(screen.getByTestId('palette-recent-contract')).toBeInTheDocument()
    expect(selected()).toBe(screen.getByTestId('palette-recent-contract'))
  })
})

describe('keyboard operation (cmdk arrow navigation + Enter)', () => {
  it('Enter on the highlighted run option runs the first recent search', async () => {
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    expect(selected()).toBe(screen.getByTestId('palette-recent-contract'))
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'contract' } })
  })

  it('ArrowDown then Enter reaches Save; one more reaches Remove', async () => {
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.keyboard('{ArrowDown}')
    expect(selected()).toBe(screen.getByTestId('palette-recent-save-contract'))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(createSavedSearch).toHaveBeenCalledWith({ name: 'contract', query: 'contract' }))
  })

  it('Enter on Remove drops the recent search', async () => {
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(selected()).toBe(screen.getByTestId('palette-recent-remove-contract'))
    await user.keyboard('{Enter}')
    expect(screen.queryByTestId('palette-recent-contract')).toBeNull()
    expect(getRecentSearches()).toEqual([])
  })

  it('reaches a saved search and its Remove with the arrow keys', async () => {
    const { client } = renderPalette()
    // Cached, so the saved group is there from the first render and the first
    // highlighted option is the first saved search.
    // (The test client has gcTime 0, so open in the same tick as the seed.)
    client.setQueryData(['saved-searches'], SAVED)
    act(() => useUIStore.getState().setCommandPaletteOpen(true))
    await screen.findByTestId('command-palette')
    const user = userEvent.setup()
    expect(selected()).toBe(screen.getByTestId('palette-saved-s1'))
    await user.keyboard('{ArrowDown}')
    expect(selected()).toBe(screen.getByTestId('palette-saved-remove-s1'))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(deleteSavedSearch).toHaveBeenCalledWith('s1'))
  })

  it('every option has a unique value, so the arrows visit each one once', async () => {
    recordRecentSearch('Contract')
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    const values = options().map((o) => o.getAttribute('data-value'))
    expect(new Set(values).size).toBe(values.length)

    const visited: Element[] = []
    for (let i = 0; i < options().length; i++) {
      visited.push(selected() as Element)
      await user.keyboard('{ArrowDown}')
    }
    expect(new Set(visited).size).toBe(options().length)
    expect(visited.every(Boolean)).toBe(true)
  })

  it('a recent search containing quotes and brackets opens and runs without breaking cmdk', async () => {
    const tricky = 'title:"annual report" [draft]'
    recordRecentSearch(tricky)
    renderPalette()
    const user = await openPalette()
    expect(screen.getByTestId('command-palette-input')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: tricky } })
  })
})

describe('with a query', () => {
  it('puts "Search all documents for …" first and runs it on Enter', async () => {
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    const first = options()[0]
    expect(first).toBe(screen.getByTestId('palette-search-all'))
    expect(first).toHaveAccessibleName('Search all documents for “' + isolate('acm') + '”')
    expect(selected()).toBe(first)
    // The empty-query groups are gone.
    expect(screen.queryByTestId('suggest-group-nav')).toBeNull()
    expect(screen.queryByTestId('palette-group-recent')).toBeNull()

    await user.keyboard('{Enter}')
    expect(getRecentSearches()).toEqual(['acm'])
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'acm' } })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
  })

  it('searches the trimmed query', async () => {
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), '  master agreement  {Enter}')
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: 'master agreement' } })
    expect(getRecentSearches()).toEqual(['master agreement'])
  })

  it('does not fetch suggestions for one character', async () => {
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'a')
    await waitFor(() => expect(screen.getByTestId('palette-search-all')).toBeInTheDocument())
    expect(suggest).not.toHaveBeenCalled()
  })

  it('fetches five suggestions from two characters and renders the four groups', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')

    const recent = await screen.findByTestId('suggest-group-recent')
    expect(suggest).toHaveBeenLastCalledWith('acm', 5, expect.any(AbortSignal))
    expect(within(recent).getByText('Recent')).toBeInTheDocument()
    expect(within(recent).getByTestId('suggest-recent-acme renewal')).toHaveTextContent('acme renewal')
    expect(within(screen.getByTestId('suggest-group-documents')).getByText('Documents')).toBeInTheDocument()
    expect(screen.getByTestId('suggest-doc-d1')).toHaveTextContent('Acme MSA')
    expect(screen.getByTestId('suggest-doc-d2')).toHaveTextContent('Acme Invoice')
    expect(within(screen.getByTestId('suggest-group-tags')).getByText('Tags')).toBeInTheDocument()
    expect(screen.getByTestId('suggest-tag-acme-billing')).toHaveTextContent('7 documents')
    expect(within(screen.getByTestId('suggest-group-people')).getByText('People')).toBeInTheDocument()
    // People rows carry counts exactly as Tags do (controller ruling PF-6).
    expect(screen.getByTestId('suggest-person-Alice Acme')).toHaveTextContent('12 documents')
    // The "Search all" option stays first and selected.
    expect(options()[0]).toBe(screen.getByTestId('palette-search-all'))
    expect(selected()).toBe(options()[0])
  })

  it('uses the singular for one document', async () => {
    vi.mocked(suggest).mockResolvedValue({ ...EMPTY_SUGGEST, tags: [{ text: 'solo', count: 1 }] })
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'so')
    expect(await screen.findByTestId('suggest-tag-solo')).toHaveTextContent('1 document')
    expect(screen.getByTestId('suggest-tag-solo')).not.toHaveTextContent('1 documents')
  })

  it('a tag suggestion navigates to /search with the tag applied', async () => {
    vi.mocked(suggest).mockResolvedValue({ ...EMPTY_SUGGEST, tags: [{ text: 'urgent', count: 5 }] })
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'urg')
    await user.click(await screen.findByTestId('suggest-tag-urgent'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/search', search: { q: '', tag: ['urgent'] } })
  })

  it('a person suggestion filters by author, a document suggestion searches its title', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    await user.click(await screen.findByTestId('suggest-person-Alice Acme'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: '', author: ['Alice Acme'] } })

    await user.click(opener())
    await user.type(await screen.findByTestId('command-palette-input'), 'acm')
    await user.click(await screen.findByTestId('suggest-doc-d1'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: 'Acme MSA' } })

    await user.click(opener())
    await user.type(await screen.findByTestId('command-palette-input'), 'acm')
    await user.click(await screen.findByTestId('suggest-recent-acme renewal'))
    expect(navigateMock).toHaveBeenLastCalledWith({ to: '/search', search: { q: 'acme renewal' } })
  })

  it('treats whitespace-only input as an empty query', async () => {
    recordRecentSearch('contract')
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), '   ')
    expect(screen.queryByTestId('palette-search-all')).toBeNull()
    expect(screen.getByTestId('palette-group-recent')).toBeInTheDocument()
    expect(screen.getByTestId('suggest-group-nav')).toBeInTheDocument()
    expect(screen.getByTestId('palette-manage-saved')).toBeInTheDocument()
    expect(suggest).not.toHaveBeenCalled()
  })

  it('shows "No matches" only once the fetch has settled empty', async () => {
    const pending = deferred<typeof EMPTY_SUGGEST>()
    vi.mocked(suggest).mockReturnValue(pending.promise)
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'zzz')
    await waitFor(() => expect(suggest).toHaveBeenCalled())
    expect(screen.queryByText(/No matches/)).toBeNull()

    await act(async () => { pending.resolve(EMPTY_SUGGEST) })
    expect(await screen.findByText(/No matches for/)).toHaveTextContent('No matches for “' + isolate('zzz') + '”')
    expect(screen.getByTestId('palette-search-all')).toBeInTheDocument()
  })

  it('does not say "No matches" when the lookup failed', async () => {
    vi.mocked(suggest).mockRejectedValue(new Error('boom'))
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'zzz')
    await waitFor(() => expect(suggest).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(/No matches/)).toBeNull()
  })

  it('does not say "No matches" while there are suggestions', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    await screen.findByTestId('suggest-group-tags')
    expect(screen.queryByText(/No matches/)).toBeNull()
  })
})

// Fake setTimeout/clearTimeout only: promises and MutationObserver stay real, and
// React Query's notifier (a 0ms timeout) is advanced by flush().
describe('suggest requests while typing', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
  afterEach(() => { vi.useRealTimers() })

  // Separate act scopes: React applies a state change made by a timer when its
  // scope ends, so the debounce fires in the first, the request starts in the
  // second, and its result reaches the screen through React Query's 0ms
  // notifier in the third.
  const flush = async (ms = 0) => {
    for (const step of [ms, 0, 0]) {
      await act(async () => { await vi.advanceTimersByTimeAsync(step) })
    }
  }
  const type = (value: string) =>
    fireEvent.change(screen.getByTestId('command-palette-input'), { target: { value } })

  async function openWithFakeTimers() {
    renderPalette()
    act(() => useUIStore.getState().setCommandPaletteOpen(true))
    await flush()
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()
  }

  it('fires one request, for the final term, when "contract" is typed quickly', async () => {
    await openWithFakeTimers()
    for (const value of ['co', 'con', 'cont', 'contr', 'contra', 'contrac', 'contract']) {
      type(value)
      await flush(40)
    }
    expect(suggest).not.toHaveBeenCalled()
    await flush(200)
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(suggest).toHaveBeenCalledWith('contract', 5, expect.any(AbortSignal))
  })

  it('does not request anything until the typing pauses', async () => {
    await openWithFakeTimers()
    type('acm')
    await flush(100)
    expect(suggest).not.toHaveBeenCalled()
    await flush(100)
    expect(suggest).toHaveBeenCalledTimes(1)
  })

  it('keeps the previous groups on screen while the next term loads', async () => {
    const next = deferred<typeof FULL_SUGGEST>()
    vi.mocked(suggest).mockResolvedValueOnce(FULL_SUGGEST).mockReturnValueOnce(next.promise)
    await openWithFakeTimers()

    type('acm')
    await flush(200)
    expect(screen.getByTestId('suggest-group-tags')).toBeInTheDocument()

    type('acme')
    await flush(200)
    expect(suggest).toHaveBeenCalledTimes(2)
    expect(suggest).toHaveBeenLastCalledWith('acme', 5, expect.any(AbortSignal))
    // The next term is in flight: the old groups have not blinked out, and the
    // "Search all" option already names the new term.
    expect(screen.getByTestId('suggest-group-tags')).toBeInTheDocument()
    expect(screen.getByTestId('suggest-tag-acme-billing')).toBeInTheDocument()
    expect(screen.getByTestId('palette-search-all')).toHaveAccessibleName('Search all documents for “' + isolate('acme') + '”')
    expect(screen.queryByText(/No matches/)).toBeNull()

    await act(async () => { next.resolve({ ...EMPTY_SUGGEST, tags: [{ text: 'acme-legal', count: 3 }] }) })
    await flush()
    expect(screen.getByTestId('suggest-tag-acme-legal')).toBeInTheDocument()
    expect(screen.queryByTestId('suggest-tag-acme-billing')).toBeNull()
  })

  it('does not say "No matches" for a term whose request has not even started', async () => {
    await openWithFakeTimers()
    type('zzz')
    await flush(200)
    expect(screen.getByText(/No matches for/)).toBeInTheDocument()
    type('zzzx')
    expect(screen.queryByText(/No matches/)).toBeNull()
    await flush(200)
    expect(screen.getByText(/No matches for/)).toHaveTextContent(isolate('zzzx'))
  })

  it('drops the groups once the term falls below two characters', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    await openWithFakeTimers()
    type('acm')
    await flush(200)
    expect(screen.getByTestId('suggest-group-tags')).toBeInTheDocument()
    type('a')
    expect(screen.queryByTestId('suggest-group-tags')).toBeNull()
    await flush(200)
    expect(screen.queryByTestId('suggest-group-tags')).toBeNull()
    expect(suggest).toHaveBeenCalledTimes(1)
  })

  it('aborts the superseded request when the term changes', async () => {
    vi.mocked(suggest).mockReturnValue(new Promise(() => {}))
    await openWithFakeTimers()
    type('ac')
    await flush(200)
    const first = vi.mocked(suggest).mock.calls[0][2] as AbortSignal
    expect(first.aborted).toBe(false)

    type('acm')
    await flush(200)
    expect(suggest).toHaveBeenCalledTimes(2)
    expect(first.aborted).toBe(true)
    expect((vi.mocked(suggest).mock.calls[1][2] as AbortSignal).aborted).toBe(false)
  })
})

describe('in Arabic', () => {
  it('translates the frame, the groups and the plural counts', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      vi.mocked(suggest).mockResolvedValue({
        ...EMPTY_SUGGEST,
        tags: [{ text: 'a', count: 2 }, { text: 'b', count: 0 }, { text: 'c', count: 5 }, { text: 'd', count: 11 }],
      })
      recordRecentSearch('عقد')
      renderPalette()
      const user = userEvent.setup()
      await user.keyboard('{Control>}k{/Control}')
      const input = await screen.findByTestId('command-palette-input')
      expect(input).toHaveAttribute('placeholder', arCommon.palette.placeholder)
      expect(screen.getByRole('dialog', { name: arCommon.palette.title })).toBeInTheDocument()
      expect(screen.getByText(arCommon.palette.recent)).toBeInTheDocument()
      expect(screen.getByText(arCommon.palette.go_to)).toBeInTheDocument()
      expect(screen.getByTestId('palette-manage-saved')).toHaveTextContent(arCommon.palette.manage)
      expect(screen.getByRole('option', { name: arCommon.palette.save_recent.replace('{{q}}', isolate('عقد')) })).toBeInTheDocument()

      await user.type(input, 'ab')
      expect(await screen.findByTestId('suggest-tag-a')).toHaveTextContent('مستندان')
      expect(screen.getByTestId('suggest-tag-b')).toHaveTextContent('لا مستندات')
      expect(screen.getByTestId('suggest-tag-c')).toHaveTextContent('5 مستندات')
      expect(screen.getByTestId('suggest-tag-d')).toHaveTextContent('11 مستندًا')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe('accessibility', () => {
  it.each(AXE_MODES)('open palette with recents, saved searches and Go to has no axe violations (%s)', async (mode) => {
    recordRecentSearch('contract')
    recordRecentSearch('gdpr policy')
    vi.mocked(listSavedSearches).mockResolvedValue(SAVED)
    renderWithProviders(inMode(<CommandPalette />, mode))
    act(() => useUIStore.getState().setCommandPaletteOpen(true))
    await screen.findByTestId('palette-saved-s1')
    // The palette portals to <body>, outside the mode wrapper (harness limit):
    // axe runs on the whole document so the dialog itself is checked.
    await expectNoAxeViolations(document.body)
  })

  it('open palette with a query and suggestions has no axe violations', async () => {
    vi.mocked(suggest).mockResolvedValue(FULL_SUGGEST)
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'acm')
    await screen.findByTestId('suggest-group-people')
    await expectNoAxeViolations(document.body)
  })

  it('open palette with the no-match row has no axe violations', async () => {
    renderPalette()
    const user = await openPalette()
    await user.type(screen.getByTestId('command-palette-input'), 'zzz')
    await screen.findByText(/No matches for/)
    await expectNoAxeViolations(document.body)
  })
})
