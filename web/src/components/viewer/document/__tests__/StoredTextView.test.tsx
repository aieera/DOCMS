import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement, ReactNode } from 'react'

vi.mock('@/api/documents', () => ({
  getDownloadURL: vi.fn(async () => ({ url: 'https://files.test/signed', expires_at: '2099-01-01T00:00:00Z' })),
}))
vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))

import userEvent from '@testing-library/user-event'
import { getDownloadURL } from '@/api/documents'
import { saveVersionFile } from '@/lib/download'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { StoredTextView } from '../StoredTextView'

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

function view(over: Partial<Parameters<typeof StoredTextView>[0]> = {}): ReactElement {
  return <StoredTextView documentId="d1" versionId="v1" mime="text/plain" title="notes.txt" {...over} />
}

// The real download alias never returns file bytes: it answers with a JSON envelope {"url": ...}
// pointing at the same-origin decrypt-stream (envelope-encrypted blobs) or a presigned URL. A mock
// that returned the text itself is how QA SD-01 (text documents previewing as raw API JSON) slipped
// past the tests, so this one answers like the server.
function stubAliasFetch(fileText: string, contentType = 'text/plain') {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const u = String(input)
    if (u.endsWith('/download')) {
      return {
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ url: '/api/v1/documents/d1/versions/v1/decrypt-stream' }),
        text: async () => JSON.stringify({ url: '/api/v1/documents/d1/versions/v1/decrypt-stream' }),
      } as unknown as Response
    }
    if (u.endsWith('/decrypt-stream')) {
      return {
        ok: true,
        headers: new Headers({ 'content-type': contentType }),
        text: async () => fileText,
      } as unknown as Response
    }
    throw new Error(`unexpected fetch ${u}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.mocked(getDownloadURL).mockClear()
  vi.mocked(saveVersionFile).mockReset()
  vi.mocked(saveVersionFile).mockResolvedValue(undefined)
  stubAliasFetch('plain body')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('StoredTextView', () => {
  it('renders markdown inline', async () => {
    stubAliasFetch('# Heading\n\nBody', 'text/markdown')
    wrap(view({ mime: 'text/markdown', title: 'notes.md' }))
    expect(await screen.findByRole('heading', { name: 'Heading' })).toBeInTheDocument()
    expect(screen.getByText('Body')).toBeInTheDocument()
    expect(screen.getByTestId('preview-text')).toBeInTheDocument()
  })

  it('reads markdown from the file name when the type is generic', async () => {
    stubAliasFetch('# From the name')
    wrap(view({ mime: 'text/plain', title: 'README.MD' }))
    expect(await screen.findByRole('heading', { name: 'From the name' })).toBeInTheDocument()
  })

  it('follows the download alias to the file, and never prints the envelope (SD-01)', async () => {
    wrap(view())
    expect(await screen.findByText('plain body')).toBeInTheDocument()
    expect(screen.queryByText(/"url"/)).toBeNull()
    expect(screen.queryByText(/decrypt-stream/)).toBeNull()
  })

  it('shows plain text in a pre that sets its own direction', async () => {
    stubAliasFetch('مرحبا بالعالم')
    wrap(view())
    const text = await screen.findByText('مرحبا بالعالم')
    expect(text.tagName).toBe('PRE')
    expect(text).toHaveAttribute('dir', 'auto')
  })

  it('does not turn raw HTML in markdown into elements', async () => {
    stubAliasFetch('hello\n\n<img src=x onerror=alert(1)>\n\n<script>alert(2)</script>', 'text/markdown')
    const { container } = wrap(view({ mime: 'text/markdown', title: 'x.md' }))
    await screen.findByText('hello')
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })

  it('renders a markdown link with a javascript: address inert', async () => {
    stubAliasFetch('[click me](javascript:alert(1)) and [fine](https://example.test/a)', 'text/markdown')
    const { container } = wrap(view({ mime: 'text/markdown', title: 'x.md' }))
    await screen.findByText('click me')
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '')
    expect(hrefs.some((h) => /javascript:/i.test(h))).toBe(false)
    expect(hrefs).toContain('https://example.test/a')
  })

  it('asks for the signed URL only when it has a use for it', async () => {
    wrap(view())
    await screen.findByText('plain body')
    expect(getDownloadURL).not.toHaveBeenCalled()
  })

  // The whole file is saved through saveVersionFile, named by the title (final review A-I5): no
  // link to a cached signed URL, which expires and, for decrypt-stream, names no file.
  it('saves the whole file through saveVersionFile when the file is cut short', async () => {
    stubAliasFetch('x'.repeat(2 * 1024 * 1024 + 10))
    const user = userEvent.setup()
    const { container } = wrap(view())
    await user.click(await screen.findByRole('button', { name: 'Download the full file' }))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'notes.txt')
    expect(container.querySelectorAll('a[href]')).toHaveLength(0)
  })

  it('shows a loading state with the old id while the file is on its way', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    wrap(view())
    const loading = screen.getByTestId('preview-text-loading')
    expect(loading).toHaveAttribute('aria-busy', 'true')
    expect(loading).toHaveTextContent('Loading preview…')
  })

  it('cuts a file at 2 MiB and says so, with the way to the whole file', async () => {
    stubAliasFetch('x'.repeat(2 * 1024 * 1024 + 10))
    wrap(view())
    const pre = await screen.findByText(/^x+$/)
    expect(pre.textContent).toHaveLength(2 * 1024 * 1024)
    expect(screen.getByText(/Preview truncated at/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download the full file' })).toBeInTheDocument()
  })

  it('does not say it truncated a file that fits', async () => {
    wrap(view())
    await screen.findByText('plain body')
    expect(screen.queryByText(/Preview truncated/)).toBeNull()
  })

  it('falls back to the open and download actions when the file cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, headers: new Headers() }) as unknown as Response))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const user = userEvent.setup()
    const { container } = wrap(view())
    const card = await screen.findByTestId('preview-unavailable')
    expect(card).toHaveTextContent('The text preview couldn’t be displayed in the browser.')
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1')

    // Opened inside the click on the signed URL the view asked for, while it is fresh.
    await user.click(await screen.findByRole('button', { name: 'Open in new tab' }))
    expect(open).toHaveBeenCalledWith('https://files.test/signed', '_blank', 'noopener,noreferrer')
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'notes.txt')
    expect(container.querySelectorAll('a[href]')).toHaveLength(0)
  })

  it('falls back when the alias hands back no URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({}) }) as unknown as Response),
    )
    wrap(view())
    expect(await screen.findByTestId('preview-unavailable')).toBeInTheDocument()
  })

  // The loader follows the envelope with the same rules as the picture and video loaders
  // (resolveEnvelopeTarget), and reads no more of the file than it shows (final review A-M6).
  describe('following the envelope', () => {
    /** The alias answers with `envelope`; any other address answers `fileText`. */
    function stubEnvelope(envelope: Record<string, unknown>, fileText = 'from the store') {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (String(input).endsWith('/download')) {
          return new Response(JSON.stringify(envelope), { headers: { 'content-type': 'application/json; charset=utf-8' } })
        }
        return new Response(fileText, { headers: { 'content-type': 'text/plain' } })
      })
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }

    it('fetches a presigned object-store URL without the session cookie', async () => {
      const fetchMock = stubEnvelope({ url: 'https://bucket.test/obj?sig=1' })
      wrap(view())
      expect(await screen.findByText('from the store')).toBeInTheDocument()
      expect(fetchMock).toHaveBeenLastCalledWith('https://bucket.test/obj?sig=1', expect.objectContaining({ credentials: 'omit' }))
    })

    it('fetches the same-origin decrypt-stream route under /api/v1, with the cookie', async () => {
      const fetchMock = stubEnvelope({ url: '/api/v1/documents/d1/versions/v1/decrypt-stream' })
      wrap(view())
      expect(await screen.findByText('from the store')).toBeInTheDocument()
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/v1/documents/d1/versions/v1/decrypt-stream',
        expect.objectContaining({ credentials: 'same-origin' }),
      )
    })

    it.each([
      ['a script address', 'javascript:alert(1)'],
      ['a protocol-relative address', '//evil.test/x'],
      ['a path that climbs out of the API', '/api/v1/../../evil'],
    ])('never follows %s', async (_what, url) => {
      const fetchMock = stubEnvelope({ url })
      wrap(view())
      expect(await screen.findByTestId('preview-unavailable')).toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('stops reading a large file at the cap, cutting no character in two', async () => {
      const CAP = 2 * 1024 * 1024
      const chunk = new TextEncoder().encode('é'.repeat(32 * 1024)) // 64 KiB of two-byte characters
      let pulled = 0
      let cancelled = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1
          // A 4 MiB file, twice the cap: reading it whole would pull every chunk.
          if (pulled > 64) controller.close()
          else controller.enqueue(pulled === 1 ? new Uint8Array([0x78, ...chunk]) : chunk)
        },
        cancel() {
          cancelled = true
        },
      })
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) =>
          String(input).endsWith('/download')
            ? new Response(JSON.stringify({ url: 'https://bucket.test/big' }), { headers: { 'content-type': 'application/json' } })
            : new Response(body, { headers: { 'content-type': 'text/plain' } }),
        ),
      )
      wrap(view())
      expect(await screen.findByText(/Preview truncated at/)).toBeInTheDocument()
      const shown = screen.getByTestId('preview-text').querySelector('pre')!.textContent!
      // 'x' then two-byte characters: the cap falls inside one, which is left out whole.
      expect(new TextEncoder().encode(shown).byteLength).toBe(CAP - 1)
      expect(shown.endsWith('é')).toBe(true)
      expect(cancelled).toBe(true)
      expect(pulled).toBeLessThan(40)
    })
  })

  it('has no accessibility violations in light, dark and RTL', async () => {
    stubAliasFetch('# Heading\n\nBody', 'text/markdown')
    for (const mode of AXE_MODES) {
      const r = wrap(inMode(view({ mime: 'text/markdown', title: 'notes.md' }), mode))
      await screen.findByRole('heading', { name: 'Heading' })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

describe('StoredTextView, find marks', () => {
  const scrollIntoView = vi.fn()
  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView
    scrollIntoView.mockClear()
  })
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  it('marks the find matches in plain text, keeping the pre that sets its own direction', async () => {
    stubAliasFetch('one two one')
    const { container } = wrap(view({ findMatches: [{ page: 1, start: 4, end: 7 }] }))
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')?.textContent).toBe('two')
    const pre = container.querySelector('pre')!
    expect(pre.textContent).toBe('one two one')
    expect(pre).toHaveAttribute('dir', 'auto')
  })

  it('scrolls the current match into view', async () => {
    stubAliasFetch('one two one')
    const matches = [{ page: 1, start: 0, end: 3 }, { page: 1, start: 8, end: 11 }]
    const { container } = wrap(view({ findMatches: matches, findCurrent: matches[1] }))
    await waitFor(() => expect(container.querySelectorAll('mark')).toHaveLength(2))
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(container.querySelectorAll('mark')[1])
  })

  it('draws no match apart when the bar is on a match of another page, whatever its offsets', async () => {
    stubAliasFetch('one two one')
    const { container } = wrap(view({ findMatches: [{ page: 1, start: 4, end: 7 }], findCurrent: { page: 2, start: 4, end: 7 } }))
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')).not.toHaveAttribute('data-current')
  })

  it('ignores matches that are not on its page', async () => {
    stubAliasFetch('one two one')
    const { container } = wrap(view({ findMatches: [{ page: 2, start: 4, end: 7 }] }))
    await screen.findByText('one two one')
    expect(container.querySelector('mark')).toBeNull()
  })

  it('shows the source of a markdown file with the matches marked while find has matches, and the rendered file when it has none', async () => {
    stubAliasFetch('# Heading\n\nBody', 'text/markdown')
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ui = (matches: Array<{ page: number; start: number; end: number }>) => (
      <QueryClientProvider client={qc}>{view({ mime: 'text/markdown', title: 'notes.md', findMatches: matches })}</QueryClientProvider>
    )
    const { container, rerender } = render(ui([]))
    expect(await screen.findByRole('heading', { name: 'Heading' })).toBeInTheDocument()

    // The matches index the source ("# Heading"), so the source is what is shown and marked.
    rerender(ui([{ page: 1, start: 2, end: 9 }]))
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull())
    expect(container.querySelector('mark')?.textContent).toBe('Heading')
    expect(container.querySelector('pre')?.textContent).toBe('# Heading\n\nBody')
    expect(screen.queryByRole('heading', { name: 'Heading' })).toBeNull()

    rerender(ui([]))
    expect(await screen.findByRole('heading', { name: 'Heading' })).toBeInTheDocument()
    expect(container.querySelector('mark')).toBeNull()
  })

  it('has no violations with marks in light, dark and RTL', async () => {
    stubAliasFetch('one two one')
    for (const mode of AXE_MODES) {
      const r = wrap(inMode(view({ findMatches: [{ page: 1, start: 4, end: 7 }] }), mode))
      await waitFor(() => expect(r.container.querySelector('mark')).not.toBeNull())
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
