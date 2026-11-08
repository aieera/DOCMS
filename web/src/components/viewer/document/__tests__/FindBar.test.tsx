import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { createRef, type ReactElement } from 'react'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { FindBar, type FindResult } from '../FindBar'
import type { FindSource } from '../useDocumentFind'
import { PdfContext } from '../pdfHooks'

const TEXT: FindSource = { kind: 'text', pages: ['one two one', 'two'] }
const field = () => screen.getByRole('searchbox', { name: 'Find in document' })

function setup(over: Partial<Parameters<typeof FindBar>[0]> = {}) {
  const onNavigate = vi.fn()
  const onClose = vi.fn()
  const ui = (props: Partial<Parameters<typeof FindBar>[0]> = {}): ReactElement => (
    <QueryClientProvider client={new QueryClient()}>
      <FindBar source={TEXT} flavour="find" onNavigate={onNavigate} onClose={onClose} {...over} {...props} />
    </QueryClientProvider>
  )
  return { ...render(ui()), onNavigate, onClose, ui }
}

// The newest result the bar reported (never the `null` of unmounting here).
const lastResult = (fn: { mock: { calls: Array<[FindResult | null]> } }) => fn.mock.calls[fn.mock.calls.length - 1][0]!

const found = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.type(field(), text)
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('FindBar', () => {
  it('counts the matches, goes to the first, and steps through them with Enter and Shift+Enter', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup()
    await found(user, 'two')
    expect(await screen.findByText('1 of 2')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 1, start: 4, end: 7 })
    await user.keyboard('{Enter}')
    expect(screen.getByText('2 of 2')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 2, start: 0, end: 3 })
    await user.keyboard('{Enter}')
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(screen.getByText('2 of 2')).toBeInTheDocument()
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 1, start: 4, end: 7 })
  })

  it('steps with the Previous and Next buttons, and goes to the match again when it is the only one', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup({ source: { kind: 'text', pages: ['one two'] } })
    await found(user, 'two')
    await screen.findByText('1 of 1')
    expect(onNavigate).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(screen.getByText('1 of 1')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('button', { name: 'Previous match' }))
    expect(onNavigate).toHaveBeenCalledTimes(3)
  })

  it('goes to the first match of a new query', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup()
    await found(user, 'two')
    await screen.findByText('1 of 2')
    await user.keyboard('{Enter}')
    await user.clear(field())
    await found(user, 'one')
    await screen.findByText('1 of 2')
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 1, start: 0, end: 3 })
  })

  it('says there are no matches, and has nowhere to step to', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup()
    await found(user, 'zzz')
    expect(await screen.findByText('0 matches')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous match' })).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(onNavigate).not.toHaveBeenCalled()
  })

  // The matches can vanish with the query unchanged: the source changes under a live search (a copy
  // switch to Watermarked, Preview to Text mode while OCR loads). The position goes with them (final
  // re-review A-N2): no "1 of 0", and nowhere to step to.
  it.each([
    ['a source with no match', { kind: 'text', pages: ['nothing here'] } as FindSource],
    ['no source at all', null],
  ])('forgets its position when the source changes to %s under the same query', async (_name, next) => {
    const user = userEvent.setup()
    const { onNavigate, rerender, ui } = setup()
    await found(user, 'two')
    expect(await screen.findByText('1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next match' })).toBeEnabled()
    onNavigate.mockClear()

    rerender(ui({ source: next }))
    const live = screen.getByTestId('find-status')
    expect(live).not.toHaveTextContent(/of 0/)
    expect(live).not.toHaveTextContent(/^\d+ of /)
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous match' })).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('starts afresh from the page when the matches come back after they vanished', async () => {
    const user = userEvent.setup()
    const spread: FindSource = { kind: 'text', pages: ['x', 'two', 'x', 'two'] }
    const { rerender, ui, onNavigate } = setup({ source: spread, page: 1 })
    await found(user, 'two')
    await screen.findByText('1 of 2')
    await user.keyboard('{Enter}')
    expect(screen.getByText('2 of 2')).toBeInTheDocument()

    rerender(ui({ source: null, page: 1 }))
    onNavigate.mockClear()
    rerender(ui({ source: spread, page: 1 }))
    // Not the stale "2 of 2": the bar chose the first match on or after page 1, as for any new search.
    expect(await screen.findByText('1 of 2')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 2, start: 0, end: 3 })
  })

  it('says nothing before a query, or for one that is only spaces', async () => {
    const user = userEvent.setup()
    setup()
    const live = screen.getByTestId('find-status')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live).toBeEmptyDOMElement()
    await found(user, '   ')
    await new Promise((r) => setTimeout(r, 300))
    expect(live).toBeEmptyDOMElement()
  })

  it('announces the position in a polite live region', async () => {
    const user = userEvent.setup()
    setup()
    await found(user, 'two')
    const live = screen.getByTestId('find-status')
    expect(await within(live).findByText('1 of 2')).toBeInTheDocument()
    expect(live).toHaveAttribute('aria-live', 'polite')
  })

  it('prints a capped count as 1,000+, isolated so the plus sign stays with the digits', async () => {
    const user = userEvent.setup()
    setup({ source: { kind: 'text', pages: ['a'.repeat(1500)] } })
    await found(user, 'a')
    const live = screen.getByTestId('find-status')
    await within(live).findByText(/^1 of /)
    expect(live.textContent).toBe('1 of \u20661,000+\u2069')
  })

  it('closes from the button', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()
    await user.click(screen.getByRole('button', { name: 'Close find' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('starts with the field focused, and hands the field to the caller', () => {
    const inputRef = createRef<HTMLInputElement>()
    setup({ inputRef })
    expect(field()).toHaveFocus()
    expect(inputRef.current).toBe(field())
  })

  it('also fills a callback ref, and lets go of it on unmount', () => {
    const inputRef = vi.fn()
    const { unmount } = setup({ inputRef })
    expect(inputRef).toHaveBeenLastCalledWith(field())
    unmount()
    expect(inputRef).toHaveBeenLastCalledWith(null)
  })

  it('clears the field on the first Escape, and closes on the Escape after it', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()
    await found(user, 'two')
    await screen.findByText('1 of 2')
    await user.keyboard('{Escape}')
    expect(field()).toHaveValue('')
    expect(onClose).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape from the empty field before anything else on the page hears it', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()
    const reached = vi.fn()
    // A dialog around the viewer (Quick look) listens on the document in the capture phase.
    document.addEventListener('keydown', reached, true)
    await user.keyboard('{Escape}')
    document.removeEventListener('keydown', reached, true)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(reached).not.toHaveBeenCalled()
  })

  it('leaves Escape alone when the field is not the focus', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('ignores Enter while a composition is open', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup()
    await found(user, 'two')
    await screen.findByText('1 of 2')
    onNavigate.mockClear()
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    })
    expect(onNavigate).not.toHaveBeenCalled()
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
  })

  it('explains that a source it cannot highlight only turns the page', () => {
    setup({ source: { kind: 'ocr', pages: ['one'], navOnly: true } })
    expect(screen.getByText('Highlights show in the original copy and in Text mode')).toBeInTheDocument()
  })

  it.each<FindSource>([
    TEXT,
    { kind: 'ocr', pages: ['one'], navOnly: false },
    { kind: 'ocr-raw', pages: ['one'] },
    { kind: 'pdf', versionId: 'v1' },
  ])('says nothing about highlights for a $kind source that can show them', (source) => {
    setup({ source })
    expect(screen.queryByText(/Highlights show/)).toBeNull()
  })

  it('offers to mark the matches when redacting, and hands them over', async () => {
    const user = userEvent.setup()
    const onMark = vi.fn()
    setup({ flavour: 'redact', onMark })
    await found(user, 'two')
    await user.click(await screen.findByRole('button', { name: 'Mark 2' }))
    expect(onMark).toHaveBeenCalledWith([
      { page: 1, start: 4, end: 7 },
      { page: 2, start: 0, end: 3 },
    ])
  })

  it('counts a capped list as 1,000+ on the Mark button too, and hands over only the first 1000', async () => {
    const user = userEvent.setup()
    const onMark = vi.fn()
    setup({ flavour: 'redact', onMark, source: { kind: 'text', pages: ['a'.repeat(1500)] } })
    await found(user, 'a')
    await user.click(await screen.findByRole('button', { name: /^Mark .*1,000\+/ }))
    expect(onMark).toHaveBeenCalledTimes(1)
    expect(onMark.mock.calls[0][0]).toHaveLength(1000)
  })

  it('has nothing to mark before there is a match, and no Mark button when only finding', async () => {
    const user = userEvent.setup()
    const { unmount } = setup({ flavour: 'redact', onMark: vi.fn() })
    expect(screen.getByRole('button', { name: 'Mark 0' })).toBeDisabled()
    unmount()
    setup()
    await found(user, 'two')
    await screen.findByText('1 of 2')
    expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull()
  })

  it('says it is searching while it has no source yet (OCR still loading), not that there are no matches', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup({ source: null })
    await found(user, 'two')
    expect(await screen.findByText('Searching…')).toBeInTheDocument()
    expect(screen.queryByText('0 matches')).toBeNull()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('says it is searching while the PDF text is still being read, and shows the matches so far', async () => {
    const user = userEvent.setup()
    // Ten pages are read in the first tick; the eleventh never comes.
    const pdf = {
      numPages: 11,
      getPage: async (n: number) => ({
        getTextContent: () => (n < 11 ? Promise.resolve({ items: [{ str: n === 1 ? 'one two' : 'x', hasEOL: false }] }) : new Promise(() => {})),
      }),
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PdfContext.Provider value={{ pdf: pdf as never, numPages: 11, status: 'ready', versionId: 'v1' }}>
          <FindBar source={{ kind: 'pdf', versionId: 'v1' }} flavour="find" onNavigate={vi.fn()} onClose={vi.fn()} />
        </PdfContext.Provider>
      </QueryClientProvider>,
    )
    await found(user, 'zzz')
    expect(await screen.findByText('Searching…')).toBeInTheDocument()
    await user.clear(field())
    await found(user, 'two')
    expect(await screen.findByText('1 of 1')).toBeInTheDocument()
  })

  it('hands over a new current match each time it goes to one, even the one it is on, and the same one otherwise', async () => {
    const user = userEvent.setup()
    const onResult = vi.fn<(r: FindResult | null) => void>()
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <FindBar source={{ kind: 'text', pages: ['one two'] }} flavour="find" onNavigate={vi.fn()} onClose={vi.fn()} onResult={onResult} />
      </QueryClientProvider>,
    )
    await found(user, 'two')
    await screen.findByText('1 of 1')
    const first = lastResult(onResult).current
    const calls = onResult.mock.calls.length
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    const again = lastResult(onResult).current
    expect(again).toEqual(first)
    expect(again).not.toBe(first)
    // nothing else makes a new one
    const stable = onResult.mock.calls.length
    expect(stable).toBeGreaterThan(calls)
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <FindBar source={{ kind: 'text', pages: ['one two'] }} flavour="find" onNavigate={vi.fn()} onClose={vi.fn()} onResult={onResult} />
      </QueryClientProvider>,
    )
    expect(lastResult(onResult).current).toBe(again)
  })

  it('reports what it found to the caller, and that it is gone when it closes', async () => {
    const user = userEvent.setup()
    const onResult = vi.fn<(r: FindResult | null) => void>()
    const { unmount } = setup({ onResult })
    await found(user, 'two')
    await screen.findByText('1 of 2')
    const last = lastResult(onResult)
    expect(last.query).toBe('two')
    expect(last.matches).toHaveLength(2)
    expect(last.current).toEqual({ page: 1, start: 4, end: 7 })
    await user.keyboard('{Enter}')
    expect(lastResult(onResult).current).toEqual({ page: 2, start: 0, end: 3 })
    unmount()
    expect(onResult).toHaveBeenLastCalledWith(null)
  })
})

// A-M9: a reader on page 50 who looks for a word is taken to the next one, not back to page 3.
describe('FindBar, where a new query starts (A-M9)', () => {
  // matches: page 1 (one), page 3 (two), page 5 (one)
  const SPREAD: FindSource = { kind: 'text', pages: ['x two', 'y', 'two two', 'z', 'two'] }

  it.each([
    [1, '1 of 4', { page: 1, start: 2, end: 5 }],
    [3, '2 of 4', { page: 3, start: 0, end: 3 }],
    [4, '4 of 4', { page: 5, start: 0, end: 3 }],
    [5, '4 of 4', { page: 5, start: 0, end: 3 }],
  ])('on page %i it goes to %s', async (page, position, match) => {
    const user = userEvent.setup()
    const { onNavigate } = setup({ source: SPREAD, page })
    await found(user, 'two')
    expect(await screen.findByText(position)).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith(match)
  })

  it('wraps to the first match when none is at or after the page', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup({ source: SPREAD, page: 6 })
    await found(user, 'two')
    expect(await screen.findByText('1 of 4')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenLastCalledWith({ page: 1, start: 2, end: 5 })
  })

  it('starts at the first match without a page', async () => {
    const user = userEvent.setup()
    setup({ source: SPREAD })
    await found(user, 'two')
    expect(await screen.findByText('1 of 4')).toBeInTheDocument()
  })

  it('does not move when the page changes after the bar has chosen: stepping and paging are the reader\'s', async () => {
    const user = userEvent.setup()
    const { onNavigate, rerender, ui } = setup({ source: SPREAD, page: 3 })
    await found(user, 'two')
    await screen.findByText('2 of 4')
    const calls = onNavigate.mock.calls.length
    rerender(ui({ page: 1 }))
    rerender(ui({ page: 5 }))
    expect(screen.getByText('2 of 4')).toBeInTheDocument()
    expect(onNavigate).toHaveBeenCalledTimes(calls)
  })

  it('starts the next query from the page the reader is on by then', async () => {
    const user = userEvent.setup()
    const { rerender, ui } = setup({ source: SPREAD, page: 1 })
    await found(user, 'two')
    await screen.findByText('1 of 4')
    rerender(ui({ page: 4 }))
    await user.clear(field())
    await found(user, 'y') // only on page 2: nothing at or after page 4, so it wraps
    expect(await screen.findByText('1 of 1')).toBeInTheDocument()
    await user.clear(field())
    await found(user, 'two')
    expect(await screen.findByText('4 of 4')).toBeInTheDocument()
  })

  it('waits for a match at or after the page while the PDF is still being read, then wraps if there is none', async () => {
    const user = userEvent.setup()
    const idle: Array<() => void> = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb))
    vi.stubGlobal('cancelIdleCallback', () => {})
    try {
      const onNavigate = vi.fn()
      // 12 pages, read 10 at a time; "two" is on pages 3 and 11.
      const pdf = {
        numPages: 12,
        getPage: async (n: number) => ({
          getTextContent: async () => ({ items: [{ str: n === 3 || n === 11 ? 'one two' : 'x', hasEOL: false }] }),
        }),
      }
      const state = { pdf: pdf as never, numPages: 12, status: 'ready' as const, versionId: 'v1' }
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PdfContext.Provider value={state}>
            <FindBar source={{ kind: 'pdf', versionId: 'v1' }} flavour="find" page={8} onNavigate={onNavigate} onClose={vi.fn()} />
          </PdfContext.Provider>
        </QueryClientProvider>,
      )
      await found(user, 'two')
      await act(async () => idle.shift()!()) // pages 1-10: page 3 only
      // A match before page 8 is not where the reader is going: the bar does not choose, nor move.
      expect(onNavigate).not.toHaveBeenCalled()
      expect(await screen.findByText('Searching…')).toBeInTheDocument()
      await act(async () => idle.shift()!()) // pages 11-12: page 11
      expect(await screen.findByText('2 of 2')).toBeInTheDocument()
      expect(onNavigate).toHaveBeenLastCalledWith({ page: 11, start: 4, end: 7 })
    } finally {
      // Unmounting cancels the idle callbacks, so it has to happen while the stubs are still there.
      cleanup()
      vi.unstubAllGlobals()
    }
  })

  it('goes to the first match when the PDF has been read to the end and nothing is at or after the page', async () => {
    const user = userEvent.setup()
    const idle: Array<() => void> = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb))
    vi.stubGlobal('cancelIdleCallback', () => {})
    try {
      const onNavigate = vi.fn()
      const pdf = {
        numPages: 4,
        getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: n === 2 ? 'one two' : 'x', hasEOL: false }] }) }),
      }
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PdfContext.Provider value={{ pdf: pdf as never, numPages: 4, status: 'ready', versionId: 'v1' }}>
            <FindBar source={{ kind: 'pdf', versionId: 'v1' }} flavour="find" page={4} onNavigate={onNavigate} onClose={vi.fn()} />
          </PdfContext.Provider>
        </QueryClientProvider>,
      )
      await found(user, 'two')
      await act(async () => idle.shift()!())
      expect(await screen.findByText('1 of 1')).toBeInTheDocument()
      expect(onNavigate).toHaveBeenLastCalledWith({ page: 2, start: 4, end: 7 })
    } finally {
      // Unmounting cancels the idle callbacks, so it has to happen while the stubs are still there.
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})

// A-M3: every idle tick of reading a long PDF used to hand the viewer a new result, and the whole
// viewer, the inspector included, drew again.
describe('FindBar, while a long PDF is read (A-M3)', () => {
  it('reports again only for a tick that changes what the viewer shows', async () => {
    const user = userEvent.setup()
    const idle: Array<() => void> = []
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb))
    vi.stubGlobal('cancelIdleCallback', () => {})
    try {
      const onResult = vi.fn<(r: FindResult | null) => void>()
      const pdf = {
        numPages: 35,
        getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: n === 1 || n === 32 ? 'one two' : 'x', hasEOL: false }] }) }),
      }
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PdfContext.Provider value={{ pdf: pdf as never, numPages: 35, status: 'ready', versionId: 'v1' }}>
            <FindBar source={{ kind: 'pdf', versionId: 'v1' }} flavour="find" onNavigate={vi.fn()} onClose={vi.fn()} onResult={onResult} />
          </PdfContext.Provider>
        </QueryClientProvider>,
      )
      await found(user, 'two')
      await act(async () => idle.shift()!()) // pages 1-10: page 1 matches
      await screen.findByText('1 of 1')
      const calls = onResult.mock.calls.length
      await act(async () => idle.shift()!()) // 11-20: nothing
      await act(async () => idle.shift()!()) // 21-30: nothing
      expect(onResult).toHaveBeenCalledTimes(calls)
      await act(async () => idle.shift()!()) // 31-35: page 32 matches, and the reading is over
      expect(await screen.findByText('1 of 2')).toBeInTheDocument()
      expect(onResult.mock.calls.length).toBeGreaterThan(calls)
      expect(lastResult(onResult).indexing).toBe(false)
    } finally {
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})

// A-M4: a text that cannot be had is said so, not "Searching…" for ever.
describe('FindBar, a source that cannot be had (A-M4)', () => {
  it('says the text could not be loaded, before anything is typed, and finds nothing', async () => {
    const user = userEvent.setup()
    const { onNavigate } = setup({ source: { kind: 'unavailable' } })
    const live = screen.getByTestId('find-status')
    expect(live).toHaveTextContent("The document's text couldn't be loaded for search")
    await found(user, 'two')
    await new Promise((r) => setTimeout(r, 300))
    expect(live).toHaveTextContent("The document's text couldn't be loaded for search")
    expect(screen.queryByText('Searching…')).toBeNull()
    expect(screen.queryByText('0 matches')).toBeNull()
    expect(onNavigate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    setup({ source: { kind: 'unavailable' } })
    expect(screen.getByTestId('find-status')).toHaveTextContent('تعذّر تحميل نص المستند للبحث')
  })

  it('is still searching, not unavailable, while the text is on its way (no source yet)', async () => {
    const user = userEvent.setup()
    setup({ source: null })
    await found(user, 'two')
    expect(await screen.findByText('Searching…')).toBeInTheDocument()
    expect(screen.getByTestId('find-status')).not.toHaveTextContent("couldn't be loaded")
  })
})

describe('FindBar, Arabic', () => {
  it('reads in Arabic: names, position and the empty result', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    const user = userEvent.setup()
    setup({ flavour: 'redact', onMark: vi.fn() })
    const input = screen.getByRole('searchbox', { name: 'البحث في المستند' })
    await user.type(input, 'two')
    expect(await screen.findByText('1 من 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'النتيجة التالية' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'النتيجة السابقة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إغلاق البحث' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تحديد 2' })).toBeInTheDocument()
    await user.clear(input)
    await user.type(input, 'zzz')
    expect(await screen.findByText('لا نتائج')).toBeInTheDocument()
  })
})

describe('FindBar, accessibility', () => {
  it.each<[string, FindSource]>([
    ['with results', TEXT],
    ['with the note for a source it cannot highlight', { kind: 'ocr', pages: ['one two'], navOnly: true }],
  ])('has no violations in light, dark and RTL %s', async (_name, source) => {
    for (const mode of AXE_MODES) {
      const user = userEvent.setup()
      const r = render(
        inMode(
          <QueryClientProvider client={new QueryClient()}>
            <FindBar source={source} flavour="redact" onMark={vi.fn()} onNavigate={vi.fn()} onClose={vi.fn()} />
          </QueryClientProvider>,
          mode,
        ),
      )
      await user.type(screen.getByRole('searchbox', { name: 'Find in document' }), 'two')
      await screen.findByText(/^1 of /)
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
