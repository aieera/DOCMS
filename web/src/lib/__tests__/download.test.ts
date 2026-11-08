import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'

const getVersions = vi.hoisted(() => vi.fn())
const getDownloadURL = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), message: vi.fn() }))

vi.mock('@/api/documents', () => ({ getVersions, getDownloadURL }))
vi.mock('sonner', () => ({ toast }))

import { downloadLatest, downloadNdjson, downloadTranslationText, downloadVersion, saveVersionFile } from '@/lib/download'

describe('downloadLatest', () => {
  let anchors: HTMLAnchorElement[]

  beforeEach(() => {
    getVersions.mockReset()
    getDownloadURL.mockReset()
    toast.error.mockReset()
    anchors = []
    // jsdom does not navigate on an anchor click; record the anchors that were clicked instead.
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag)
      if (tag === 'a') {
        el.click = () => { anchors.push(el as HTMLAnchorElement) }
      }
      return el
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('follows the signed URL of the highest version number', async () => {
    getVersions.mockResolvedValue([
      { id: 'v-2', version_number: 2 },
      { id: 'v-3', version_number: 3 },
      { id: 'v-1', version_number: 1 },
    ])
    getDownloadURL.mockResolvedValue({ url: 'https://signed.example/blob', expires_at: '' })

    await expect(downloadLatest('doc-1')).resolves.toBe(true)

    // Not silent: the requests carry no option, so the client's own toast stays on.
    expect(getVersions).toHaveBeenCalledWith('doc-1', undefined)
    expect(getDownloadURL).toHaveBeenCalledWith('doc-1', 'v-3', undefined)
    expect(anchors).toHaveLength(1)
    expect(anchors[0].href).toBe('https://signed.example/blob')
    expect(anchors[0].rel).toBe('noopener')
  })

  it('says so, and downloads nothing, when the document has no uploaded content', async () => {
    getVersions.mockResolvedValue([])

    await expect(downloadLatest('doc-1')).resolves.toBe(false)

    expect(toast.error).toHaveBeenCalledWith('This document has no uploaded content yet')
    expect(getDownloadURL).not.toHaveBeenCalled()
    expect(anchors).toHaveLength(0)
  })

  it('says so in the app\'s language (Arabic), and back in English afterwards', async () => {
    getVersions.mockResolvedValue([])
    if (!i18n.hasResourceBundle('ar', 'common')) i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    try {
      await expect(downloadLatest('doc-1')).resolves.toBe(false)
      expect(toast.error).toHaveBeenLastCalledWith('لا يحتوي هذا المستند على محتوى مرفوع بعد')
    } finally {
      await i18n.changeLanguage('en')
    }
    await downloadLatest('doc-1')
    expect(toast.error).toHaveBeenLastCalledWith('This document has no uploaded content yet')
  })

  it('rejects when the versions cannot be read, for the caller to report', async () => {
    getVersions.mockRejectedValue(new Error('boom'))
    await expect(downloadLatest('doc-1')).rejects.toThrow('boom')
    expect(anchors).toHaveLength(0)
  })

  it('rejects when the signed URL cannot be minted', async () => {
    getVersions.mockResolvedValue([{ id: 'v-1', version_number: 1 }])
    getDownloadURL.mockRejectedValue(new Error('denied'))
    await expect(downloadLatest('doc-1')).rejects.toThrow('denied')
    expect(anchors).toHaveLength(0)
  })
  describe('silent', () => {
    it('silences both requests, and still follows the signed URL', async () => {
      getVersions.mockResolvedValue([{ id: 'v-1', version_number: 1 }])
      getDownloadURL.mockResolvedValue({ url: 'https://signed.example/blob', expires_at: '' })

      await expect(downloadLatest('doc-1', { silent: true })).resolves.toBe(true)

      expect(getVersions).toHaveBeenCalledWith('doc-1', { suppressErrorToast: true })
      expect(getDownloadURL).toHaveBeenCalledWith('doc-1', 'v-1', { suppressErrorToast: true })
      expect(anchors).toHaveLength(1)
    })

    it('resolves false with no toast for a document with no content: the caller says it', async () => {
      getVersions.mockResolvedValue([])
      await expect(downloadLatest('doc-1', { silent: true })).resolves.toBe(false)
      expect(toast.error).not.toHaveBeenCalled()
      expect(getDownloadURL).not.toHaveBeenCalled()
    })

    it('still rejects when a request fails', async () => {
      getVersions.mockRejectedValue(new Error('boom'))
      await expect(downloadLatest('doc-1', { silent: true })).rejects.toThrow('boom')
    })
  })
})

describe('saving a file the page built', () => {
  const saved: { download: string; type: string; text: Promise<string> }[] = []

  beforeEach(() => {
    saved.length = 0
    const blobs = new Map<string, Blob>()
    let n = 0
    URL.createObjectURL = vi.fn((blob: Blob) => {
      const url = `blob:test/${++n}`
      blobs.set(url, blob)
      return url
    })
    URL.revokeObjectURL = vi.fn()
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag)
      if (tag === 'a') {
        el.click = () => {
          const a = el as HTMLAnchorElement
          const blob = blobs.get(a.href)!
          saved.push({ download: a.download, type: blob.type, text: blob.text() })
        }
      }
      return el
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('writes NDJSON: one object per line, no trailing newline, in the order given', async () => {
    downloadNdjson([{ id: 'a', n: 1 }, { id: 'b', n: 2 }], 'export-2-documents.ndjson')
    expect(saved).toHaveLength(1)
    expect(saved[0].download).toBe('export-2-documents.ndjson')
    expect(saved[0].type).toBe('application/x-ndjson')
    await expect(saved[0].text).resolves.toBe('{"id":"a","n":1}\n{"id":"b","n":2}')
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('leaves no anchor behind in the page', () => {
    downloadNdjson([{ id: 'a' }], 'x.ndjson')
    expect(document.querySelector('a[download]')).toBeNull()
  })

  it('still saves translated text as plain UTF-8 text', async () => {
    downloadTranslationText('مرحبا', 'invoice.ar.txt')
    expect(saved[0].download).toBe('invoice.ar.txt')
    expect(saved[0].type).toBe('text/plain;charset=utf-8')
    await expect(saved[0].text).resolves.toBe('مرحبا')
  })
})

describe('downloadVersion (DEF-12)', () => {
  let anchors: HTMLAnchorElement[]

  beforeEach(() => {
    getDownloadURL.mockReset()
    anchors = []
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag)
      if (tag === 'a') {
        el.click = () => { anchors.push(el as HTMLAnchorElement) }
      }
      return el
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('follows the URL the server mints for that version, never the download alias', async () => {
    getDownloadURL.mockResolvedValue({ url: 'https://signed.example/v-2', expires_at: '' })

    await downloadVersion('doc-1', 'v-2')

    expect(getDownloadURL).toHaveBeenCalledWith('doc-1', 'v-2', undefined)
    expect(anchors).toHaveLength(1)
    expect(anchors[0].href).toBe('https://signed.example/v-2')
    expect(anchors[0].href).not.toContain('/versions/v-2/download')
    expect(anchors[0].rel).toBe('noopener')
    expect(anchors[0].hasAttribute('download')).toBe(false)
  })

  it('names the file when asked, for a same-origin decrypt-stream URL', async () => {
    getDownloadURL.mockResolvedValue({ url: '/api/v1/documents/doc-1/versions/v-2/decrypt-stream', expires_at: '' })

    await downloadVersion('doc-1', 'v-2', { filename: 'Contract.pdf' })

    expect(anchors[0].getAttribute('download')).toBe('Contract.pdf')
    expect(anchors[0].getAttribute('href')).toBe('/api/v1/documents/doc-1/versions/v-2/decrypt-stream')
  })

  it('keeps the client toast off when silent, and rejects for the caller to report', async () => {
    getDownloadURL.mockRejectedValue(new Error('403'))

    await expect(downloadVersion('doc-1', 'v-2', { silent: true })).rejects.toThrow('403')

    expect(getDownloadURL).toHaveBeenCalledWith('doc-1', 'v-2', { suppressErrorToast: true })
    expect(anchors).toHaveLength(0)
  })
})

describe('saveVersionFile (DEF-12)', () => {
  let anchors: HTMLAnchorElement[]

  beforeEach(() => {
    getDownloadURL.mockReset()
    toast.error.mockReset()
    anchors = []
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag)
      if (tag === 'a') {
        el.click = () => { anchors.push(el as HTMLAnchorElement) }
      }
      return el
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('downloads silently, named by the title, and says nothing when it works', async () => {
    getDownloadURL.mockResolvedValue({ url: '/api/v1/documents/doc-1/versions/v-2/decrypt-stream', expires_at: '' })

    await saveVersionFile('doc-1', 'v-2', 'Contract.pdf')

    expect(getDownloadURL).toHaveBeenCalledWith('doc-1', 'v-2', { suppressErrorToast: true })
    expect(anchors[0].getAttribute('download')).toBe('Contract.pdf')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('reports a failure the client stays quiet about (a network error) once, in its own words', async () => {
    getDownloadURL.mockRejectedValue(new Error('Network Error'))

    await expect(saveVersionFile('doc-1', 'v-2')).resolves.toBeUndefined()

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(anchors).toHaveLength(0)
  })

  it("passes the server's reason on when it gives one", async () => {
    getDownloadURL.mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { message: 'Version not found' } } })

    await saveVersionFile('doc-1', 'v-2')

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(String(toast.error.mock.calls[0][0])).toMatch(/not found/i)
  })
})
