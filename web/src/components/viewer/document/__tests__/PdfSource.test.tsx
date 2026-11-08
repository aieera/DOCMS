import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9), so react-pdf is replaced.
vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
  Page: () => null,
}))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))

import { pdfjs } from 'react-pdf'
import { getDownloadURL } from '@/api/documents'
import { PdfSourceProvider } from '../PdfSource'
import { PDF_OPTIONS, usePageGeometry, usePdf, useReleasePage, useSignedUrl } from '../pdfHooks'
import { deferred, fakePage, fakePdf } from './pdfFakes'

const getDocument = vi.mocked(pdfjs.getDocument)
const destroy = vi.fn()

function task(pdf: unknown) {
  return { promise: Promise.resolve(pdf), destroy } as never
}

function Probe() {
  const { numPages, status } = usePdf()
  return <p>{`${numPages} ${status}`}</p>
}

function GeometryProbe({ page }: { page: number }) {
  const g = usePageGeometry(page)
  return <p data-testid="geo">{g ? JSON.stringify(g) : 'none'}</p>
}

// Draws nothing; holds a page of the document and gives it back when it leaves, as the canvas does.
function ReleaseProbe({ page = 1 }: { page?: number }) {
  const { pdf, status } = usePdf()
  useReleasePage(pdf, page, true)
  return <p>{status}</p>
}

beforeEach(() => {
  getDocument.mockReset()
  destroy.mockReset()
})

describe('PdfSourceProvider', () => {
  it('loads the document with pdf.js options that keep untrusted PDFs inert and assets same-origin', async () => {
    getDocument.mockReturnValue(task(fakePdf(4)))
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(await screen.findByText('4 ready')).toBeInTheDocument()
    expect(getDocument).toHaveBeenCalledTimes(1)
    expect(getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://s/1',
        isEvalSupported: false,
        disableAutoFetch: true,
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        wasmUrl: '/pdfjs/wasm/',
        iccUrl: '/pdfjs/iccs/',
      }),
    )
  })

  it('exposes one module-level options object, so the options are stable', () => {
    expect(PDF_OPTIONS).toEqual({
      isEvalSupported: false,
      disableAutoFetch: true,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      iccUrl: '/pdfjs/iccs/',
    })
  })

  it('reports loading, then ready', async () => {
    getDocument.mockReturnValue(task(fakePdf(2)))
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(screen.getByText('0 loading')).toBeInTheDocument()
    expect(await screen.findByText('2 ready')).toBeInTheDocument()
  })

  it('stays idle and loads nothing while there is no URL', () => {
    render(
      <PdfSourceProvider url={null} versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(screen.getByText('0 idle')).toBeInTheDocument()
    expect(getDocument).not.toHaveBeenCalled()
  })

  it('reports an error when pdf.js rejects, and does not leak the rejection', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(await screen.findByText('0 error')).toBeInTheDocument()
  })

  it('destroys the loading task when the URL and version change, and loads the new one', async () => {
    getDocument.mockReturnValueOnce(task(fakePdf(4))).mockReturnValueOnce(task(fakePdf(9)))
    const { rerender } = render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(await screen.findByText('4 ready')).toBeInTheDocument()
    expect(destroy).not.toHaveBeenCalled()

    rerender(
      <PdfSourceProvider url="https://s/2" versionId="v2">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('9 ready')).toBeInTheDocument()
    expect(getDocument).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://s/2' }))
  })

  describe('a refreshed signed URL for the same version (swap, then destroy)', () => {
    function mount(url: string) {
      return (
        <PdfSourceProvider url={url} versionId="v1">
          <Probe />
        </PdfSourceProvider>
      )
    }

    it('keeps the current document ready while the new one loads, then swaps and destroys the old', async () => {
      const refreshed = deferred<unknown>()
      getDocument.mockReturnValueOnce(task(fakePdf(4))).mockReturnValueOnce({ promise: refreshed.promise, destroy } as never)
      const { rerender } = render(mount('https://s/1?sig=a'))
      await screen.findByText('4 ready')

      rerender(mount('https://s/1?sig=b'))
      expect(getDocument).toHaveBeenCalledTimes(2)
      expect(getDocument).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://s/1?sig=b' }))
      expect(screen.getByText('4 ready')).toBeInTheDocument()
      expect(destroy).not.toHaveBeenCalled()

      await act(async () => {
        refreshed.resolve(fakePdf(9))
      })
      expect(screen.getByText('9 ready')).toBeInTheDocument()
      expect(destroy).toHaveBeenCalledTimes(1)
    })

    it('keeps the current document when the refresh fails to load', async () => {
      getDocument
        .mockReturnValueOnce(task(fakePdf(4)))
        // Created when called, so the rejection is observed at once.
        .mockImplementationOnce(() => ({ promise: Promise.reject(new Error('expired')), destroy }) as never)
      const { rerender } = render(mount('https://s/1?sig=a'))
      await screen.findByText('4 ready')
      rerender(mount('https://s/1?sig=b'))
      await act(async () => {})
      expect(screen.getByText('4 ready')).toBeInTheDocument()
      expect(destroy).not.toHaveBeenCalled()
    })

    it('aborts a refresh that is itself replaced before it lands, and keeps the document', async () => {
      const second = deferred<unknown>()
      getDocument
        .mockReturnValueOnce(task(fakePdf(4)))
        .mockReturnValueOnce({ promise: second.promise, destroy } as never)
        .mockReturnValueOnce(task(fakePdf(6)))
      const { rerender } = render(mount('https://s/1?sig=a'))
      await screen.findByText('4 ready')
      rerender(mount('https://s/1?sig=b'))
      rerender(mount('https://s/1?sig=c'))
      expect(destroy).toHaveBeenCalledTimes(1) // the superseded refresh
      await screen.findByText('6 ready')
      expect(destroy).toHaveBeenCalledTimes(2) // and now the original
      await act(async () => {
        second.resolve(fakePdf(8))
      })
      expect(screen.getByText('6 ready')).toBeInTheDocument()
    })

    // The two parked T3 paths (final review A-M10): correct when read, pinned here because they are
    // the ones a later edit is most likely to break.
    it('destroys both the document and the refresh when it unmounts mid-refresh, and ignores the late one', async () => {
      const refreshed = deferred<unknown>()
      const held = vi.fn()
      const refresh = vi.fn()
      getDocument
        .mockReturnValueOnce({ promise: Promise.resolve(fakePdf(4)), destroy: held } as never)
        .mockReturnValueOnce({ promise: refreshed.promise, destroy: refresh } as never)
      const { rerender, unmount } = render(mount('https://s/1?sig=a'))
      await screen.findByText('4 ready')
      rerender(mount('https://s/1?sig=b'))

      unmount()
      expect(held).toHaveBeenCalledTimes(1)
      expect(refresh).toHaveBeenCalledTimes(1)
      const errors = vi.spyOn(console, 'error')
      await act(async () => {
        refreshed.resolve(fakePdf(9))
      })
      // Nothing is held again, and no state is set on the unmounted provider.
      expect(held).toHaveBeenCalledTimes(1)
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    })

    it('goes to loading for the new version when the version changes mid-refresh, and never hands out the refresh', async () => {
      const refreshed = deferred<unknown>()
      const next = deferred<unknown>()
      const held = vi.fn()
      const refresh = vi.fn()
      getDocument
        .mockReturnValueOnce({ promise: Promise.resolve(fakePdf(4)), destroy: held } as never)
        .mockReturnValueOnce({ promise: refreshed.promise, destroy: refresh } as never)
        .mockReturnValueOnce({ promise: next.promise, destroy } as never)
      const ui = (url: string, versionId: string) => (
        <PdfSourceProvider url={url} versionId={versionId}>
          <Probe />
        </PdfSourceProvider>
      )
      const { rerender } = render(ui('https://s/1?sig=a', 'v1'))
      await screen.findByText('4 ready')
      rerender(ui('https://s/1?sig=b', 'v1'))
      expect(screen.getByText('4 ready')).toBeInTheDocument()

      rerender(ui('https://s/2', 'v2'))
      expect(screen.getByText('0 loading')).toBeInTheDocument()
      expect(held).toHaveBeenCalledTimes(1)
      expect(refresh).toHaveBeenCalledTimes(1)

      // The old version's refresh lands late: it is not v2's document.
      await act(async () => {
        refreshed.resolve(fakePdf(8))
      })
      expect(screen.getByText('0 loading')).toBeInTheDocument()
      await act(async () => {
        next.resolve(fakePdf(9))
      })
      expect(screen.getByText('9 ready')).toBeInTheDocument()
      expect(destroy).not.toHaveBeenCalled()
    })

    it('ignores a superseded load that lands after the newer document is ready', async () => {
      const slow = deferred<unknown>()
      getDocument
        .mockReturnValueOnce({ promise: slow.promise, destroy } as never)
        .mockReturnValueOnce(task(fakePdf(7)))
      const { rerender } = render(mount('https://s/1?sig=a'))
      rerender(mount('https://s/1?sig=b'))
      expect(await screen.findByText('7 ready')).toBeInTheDocument()

      await act(async () => {
        slow.resolve(fakePdf(3))
      })
      await act(async () => {})
      expect(screen.getByText('7 ready')).toBeInTheDocument()
    })
  })

  // decrypt-stream has no Range support, so pdf.js downloads a PDF whole before it resolves: wall time
  // says nothing about a failure, a load that stops receiving bytes does (final review A-I2).
  describe('a load that stalls', () => {
    type Progress = (p: { loaded: number; total: number }) => void
    /** A load that never settles by itself, with the progress callback pdf.js would call. */
    function pending() {
      const t = { promise: new Promise(() => {}), destroy, onProgress: null as Progress | null }
      getDocument.mockReturnValueOnce(t as never)
      return t
    }
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms)
      })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('fails when no bytes arrive for 20 seconds, and stops the load', () => {
      vi.useFakeTimers()
      pending()
      render(
        <PdfSourceProvider url="https://s/1" versionId="v1">
          <Probe />
        </PdfSourceProvider>,
      )
      advance(19_999)
      expect(screen.getByText('0 loading')).toBeInTheDocument()
      expect(destroy).not.toHaveBeenCalled()
      advance(1)
      expect(screen.getByText('0 error')).toBeInTheDocument()
      expect(destroy).toHaveBeenCalledTimes(1)
    })

    it('keeps loading for as long as bytes keep arriving, however long that takes', () => {
      vi.useFakeTimers()
      const t = pending()
      const { unmount } = render(
        <PdfSourceProvider url="https://s/1" versionId="v1">
          <Probe />
        </PdfSourceProvider>,
      )
      for (let i = 1; i <= 6; i += 1) {
        advance(15_000)
        t.onProgress?.({ loaded: i * 1_000_000, total: 50_000_000 })
      }
      advance(19_999)
      expect(screen.getByText('0 loading')).toBeInTheDocument()
      advance(1)
      expect(screen.getByText('0 error')).toBeInTheDocument()
      // Released once, by the stall: unmounting does not destroy it a second time.
      unmount()
      expect(destroy).toHaveBeenCalledTimes(1)
    })

    it('does not count the time pdf.js spends reading a file it has whole', () => {
      vi.useFakeTimers()
      const t = pending()
      render(
        <PdfSourceProvider url="https://s/1" versionId="v1">
          <Probe />
        </PdfSourceProvider>,
      )
      advance(5_000)
      t.onProgress?.({ loaded: 50_000_000, total: 50_000_000 })
      advance(60_000)
      expect(screen.getByText('0 loading')).toBeInTheDocument()
      expect(destroy).not.toHaveBeenCalled()
    })

    it('drops a refresh that stalls and keeps the document on screen', async () => {
      getDocument.mockReturnValueOnce(task(fakePdf(4)))
      const ui = (url: string) => (
        <PdfSourceProvider url={url} versionId="v1">
          <Probe />
        </PdfSourceProvider>
      )
      const { rerender } = render(ui('https://s/1?sig=a'))
      await screen.findByText('4 ready')
      vi.useFakeTimers()
      pending()
      rerender(ui('https://s/1?sig=b'))
      advance(20_000)
      expect(destroy).toHaveBeenCalledTimes(1)
      expect(screen.getByText('4 ready')).toBeInTheDocument()
    })
  })

  it('destroys the loading task on unmount', async () => {
    getDocument.mockReturnValue(task(fakePdf(4)))
    const { unmount } = render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    await screen.findByText('4 ready')
    unmount()
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it('goes to loading when the version changes, and ignores that version\'s late document', async () => {
    const next = deferred<unknown>()
    getDocument.mockReturnValueOnce(task(fakePdf(4))).mockReturnValueOnce({ promise: next.promise, destroy } as never)
    const { rerender } = render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <Probe />
      </PdfSourceProvider>,
    )
    await screen.findByText('4 ready')
    rerender(
      <PdfSourceProvider url="https://s/2" versionId="v2">
        <Probe />
      </PdfSourceProvider>,
    )
    expect(screen.getByText('0 loading')).toBeInTheDocument()
    expect(destroy).toHaveBeenCalledTimes(1)
    await act(async () => {
      next.resolve(fakePdf(9))
    })
    expect(screen.getByText('9 ready')).toBeInTheDocument()
  })

  it('does not hand out a destroyed document when the same version comes back (A, none, A)', async () => {
    const again = deferred<unknown>()
    getDocument.mockReturnValueOnce(task(fakePdf(4))).mockReturnValueOnce({ promise: again.promise, destroy } as never)
    const ui = (url: string | null) => (
      <PdfSourceProvider url={url} versionId="v1">
        <Probe />
      </PdfSourceProvider>
    )
    const { rerender } = render(ui('https://s/1'))
    await screen.findByText('4 ready')

    rerender(ui(null))
    expect(screen.getByText('0 idle')).toBeInTheDocument()
    expect(destroy).toHaveBeenCalledTimes(1)

    rerender(ui('https://s/1'))
    expect(screen.getByText('0 loading')).toBeInTheDocument()
    expect(screen.queryByText('4 ready')).toBeNull()

    await act(async () => {
      again.resolve(fakePdf(5))
    })
    expect(screen.getByText('5 ready')).toBeInTheDocument()
  })

  it('does not hand out a destroyed document when the version goes v1, v2, v1 before v2 lands', async () => {
    const v2 = deferred<unknown>()
    const v1again = deferred<unknown>()
    getDocument
      .mockReturnValueOnce(task(fakePdf(4)))
      .mockReturnValueOnce({ promise: v2.promise, destroy } as never)
      .mockReturnValueOnce({ promise: v1again.promise, destroy } as never)
    const ui = (url: string, versionId: string) => (
      <PdfSourceProvider url={url} versionId={versionId}>
        <Probe />
      </PdfSourceProvider>
    )
    const { rerender } = render(ui('https://s/1', 'v1'))
    await screen.findByText('4 ready')
    rerender(ui('https://s/2', 'v2'))
    rerender(ui('https://s/1', 'v1'))
    expect(screen.getByText('0 loading')).toBeInTheDocument()
    await act(async () => {
      v1again.resolve(fakePdf(6))
    })
    expect(screen.getByText('6 ready')).toBeInTheDocument()
    await act(async () => {
      v2.resolve(fakePdf(8))
    })
    expect(screen.getByText('6 ready')).toBeInTheDocument()
  })

  it('exposes the version the ready document belongs to', async () => {
    getDocument.mockReturnValue(task(fakePdf(2)))
    function VersionProbe() {
      const { versionId } = usePdf()
      return <p>{`version ${versionId}`}</p>
    }
    render(
      <PdfSourceProvider url="https://s/1" versionId="v7">
        <VersionProbe />
      </PdfSourceProvider>,
    )
    expect(screen.getByText('version null')).toBeInTheDocument()
    expect(await screen.findByText('version v7')).toBeInTheDocument()
  })
})

describe('usePdf outside a provider', () => {
  it('is idle', () => {
    render(<Probe />)
    expect(screen.getByText('0 idle')).toBeInTheDocument()
  })
})

describe('usePageGeometry', () => {
  it('is null until the page resolves, then the unscaled size, rotation and view box', async () => {
    getDocument.mockReturnValue(task(fakePdf(3, fakePage(600, 800, 90))))
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <GeometryProbe page={2} />
      </PdfSourceProvider>,
    )
    expect(screen.getByTestId('geo')).toHaveTextContent('none')
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('geo').textContent ?? '')).toEqual({
        width: 600,
        height: 800,
        rotate: 90,
        view: [0, 0, 600, 800],
        userUnit: 1,
      }),
    )
  })

  it('carries the page’s /UserUnit, which redaction refuses when it is not 1 (Task 13)', async () => {
    getDocument.mockReturnValue(task(fakePdf(1, { ...fakePage(), userUnit: 2 })))
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <GeometryProbe page={1} />
      </PdfSourceProvider>,
    )
    await waitFor(() => expect(JSON.parse(screen.getByTestId('geo').textContent ?? 'null')).toMatchObject({ userUnit: 2 }))
  })

  it('is null when the page changes until the new page resolves, and with no document', async () => {
    const pdf = fakePdf(3)
    const pages = [fakePage(600, 800), fakePage(400, 500)]
    pdf.getPage.mockImplementation(async (n: number) => pages[n - 1])
    getDocument.mockReturnValue(task(pdf))
    const { rerender } = render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <GeometryProbe page={1} />
      </PdfSourceProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('geo')).toHaveTextContent('"width":600'))
    rerender(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        <GeometryProbe page={2} />
      </PdfSourceProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('geo')).toHaveTextContent('"width":400'))
    expect(pdf.getPage).toHaveBeenCalledWith(2)

    render(<GeometryProbe page={1} />)
    expect(screen.getAllByTestId('geo')[1]).toHaveTextContent('none')
  })
})

describe('usePageGeometry across a refreshed URL', () => {
  it('keeps the geometry while the new document loads, then takes the new one', async () => {
    const refreshed = deferred<unknown>()
    getDocument
      .mockReturnValueOnce(task(fakePdf(3, fakePage(600, 800))))
      .mockReturnValueOnce({ promise: refreshed.promise, destroy } as never)
    const ui = (url: string) => (
      <PdfSourceProvider url={url} versionId="v1">
        <GeometryProbe page={1} />
      </PdfSourceProvider>
    )
    const { rerender } = render(ui('https://s/1?sig=a'))
    await waitFor(() => expect(screen.getByTestId('geo')).toHaveTextContent('"width":600'))

    rerender(ui('https://s/1?sig=b'))
    expect(screen.getByTestId('geo')).toHaveTextContent('"width":600')

    await act(async () => {
      refreshed.resolve(fakePdf(3, fakePage(300, 400)))
    })
    await waitFor(() => expect(screen.getByTestId('geo')).toHaveTextContent('"width":300'))
  })

  it('forgets the geometry when the version changes', async () => {
    const next = deferred<unknown>()
    getDocument
      .mockReturnValueOnce(task(fakePdf(3, fakePage(600, 800))))
      .mockReturnValueOnce({ promise: next.promise, destroy } as never)
    const ui = (url: string, versionId: string) => (
      <PdfSourceProvider url={url} versionId={versionId}>
        <GeometryProbe page={1} />
      </PdfSourceProvider>
    )
    const { rerender } = render(ui('https://s/1', 'v1'))
    await waitFor(() => expect(screen.getByTestId('geo')).toHaveTextContent('"width":600'))
    rerender(ui('https://s/2', 'v2'))
    expect(screen.getByTestId('geo')).toHaveTextContent('none')
  })
})

describe('useSignedUrl', () => {
  function wrapper(qc: QueryClient) {
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  }

  function UrlProbe({ documentId, versionId }: { documentId: string; versionId?: string }) {
    const q = useSignedUrl(documentId, versionId)
    return <p data-testid="url">{q.data?.url ?? 'no url'}</p>
  }

  it('is the shared download-url query: refetches on focus, fresh for five minutes', async () => {
    vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://s/signed', expires_at: '' })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Wrapper = wrapper(qc)
    render(
      <Wrapper>
        <UrlProbe documentId="d1" versionId="v1" />
      </Wrapper>,
    )
    expect(await screen.findByText('https://s/signed')).toBeInTheDocument()
    expect(getDownloadURL).toHaveBeenCalledWith('d1', 'v1')
    const query = qc.getQueryCache().find({ queryKey: ['download-url', 'd1', 'v1'] })
    expect(query).toBeDefined()
    expect(query?.observers[0].options.refetchOnWindowFocus).toBe(true)
    expect(query?.observers[0].options.staleTime).toBe(5 * 60_000)
  })

  it('does not fetch without a version', () => {
    vi.mocked(getDownloadURL).mockClear()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Wrapper = wrapper(qc)
    render(
      <Wrapper>
        <UrlProbe documentId="d1" />
      </Wrapper>,
    )
    expect(screen.getByTestId('url')).toHaveTextContent('no url')
    expect(getDownloadURL).not.toHaveBeenCalled()
  })
})

// pdf.js `getPage` throws synchronously once a document has been destroyed (it reaches into a worker
// handler that is gone), it does not reject. An error thrown out of an effect's cleanup replaces the
// whole viewer with an error screen (final re-review A-N1), so releasing a page must never throw.
describe('useReleasePage on a document that has been destroyed', () => {
  function destroyed(numPages = 3) {
    const pdf = fakePdf(numPages)
    // Loads fine; once the viewer lets go of it, getPage throws at the call, as pdf.js does.
    return {
      pdf,
      destroyIt: () =>
        pdf.getPage.mockImplementation((() => {
          throw new TypeError("Cannot read properties of null (reading 'sendWithPromise')")
        }) as never),
    }
  }

  function mountProbe(url: string) {
    return (
      <PdfSourceProvider url={url} versionId="v1">
        <ReleaseProbe />
      </PdfSourceProvider>
    )
  }

  it('lets go of the old document quietly when a refreshed URL swaps it', async () => {
    const old = destroyed()
    getDocument.mockReturnValueOnce(task(old.pdf)).mockReturnValueOnce(task(fakePdf(3)))
    const { rerender } = render(mountProbe('https://s/1?sig=a'))
    await screen.findByText('ready')
    old.destroyIt()

    // The swap releases the old document's page in the passive-effect flush after the new one shows.
    expect(() => {
      rerender(mountProbe('https://s/1?sig=b'))
    }).not.toThrow()
    await act(async () => {})
    expect(screen.getByText('ready')).toBeInTheDocument()
    expect(old.pdf.getPage).toHaveBeenCalledWith(1)
  })

  it('lets go quietly when the consumer unmounts', async () => {
    const old = destroyed()
    getDocument.mockReturnValue(task(old.pdf))
    const { unmount } = render(mountProbe('https://s/1'))
    await screen.findByText('ready')
    old.destroyIt()
    expect(() => unmount()).not.toThrow()
    await act(async () => {})
    expect(old.pdf.getPage).toHaveBeenCalledWith(1)
  })

  it('still gives a readable page back (the call is deferred, not dropped)', async () => {
    const cleanup = vi.fn(() => true)
    const pdf = fakePdf(3, { ...fakePage(), cleanup })
    getDocument.mockReturnValue(task(pdf))
    const { unmount } = render(mountProbe('https://s/1'))
    await screen.findByText('ready')
    unmount()
    await waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1))
  })
})
