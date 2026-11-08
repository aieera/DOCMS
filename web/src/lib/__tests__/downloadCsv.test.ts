// downloadCsv (SP5 Task 1, deviation 11): the CSV the Reports page builds is handed to the browser
// with a UTF-8 byte order mark, so Excel reads Arabic names as UTF-8 instead of a legacy code page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/documents', () => ({ getVersions: vi.fn(), getDownloadURL: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }))

import { downloadCsv } from '@/lib/download'

/** The blob's raw bytes. `Blob.text()` and `FileReader.readAsText` both drop a leading BOM, so read bytes. */
function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

describe('downloadCsv', () => {
  const saved: { download: string; blob: Blob; attached: boolean }[] = []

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
          saved.push({ download: a.download, blob: blobs.get(a.href)!, attached: document.body.contains(a) })
        }
      }
      return el
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the file on the anchor and saves it once', () => {
    downloadCsv('a.csv', 'x')
    expect(saved).toHaveLength(1)
    expect(saved[0].download).toBe('a.csv')
    expect(saved[0].blob.type).toBe('text/csv;charset=utf-8')
  })

  it('starts the content with U+FEFF, which is the three bytes EF BB BF, then the text as UTF-8', async () => {
    downloadCsv('a.csv', 'x')
    const bytes = await bytesOf(saved[0].blob)
    expect(Array.from(bytes)).toEqual([0xef, 0xbb, 0xbf, 0x78])
  })

  it('keeps Arabic text and CRLF rows intact after the mark', async () => {
    const text = 'section,label,value\r\nworkspace,"عقود, 2026",4'
    downloadCsv('overview.csv', text)
    const bytes = await bytesOf(saved[0].blob)
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder().decode(bytes.slice(3))).toBe(text)
  })

  it('saves an empty CSV as the mark alone', async () => {
    downloadCsv('empty.csv', '')
    expect(Array.from(await bytesOf(saved[0].blob))).toEqual([0xef, 0xbb, 0xbf])
  })

  it('clicks an anchor that is in the page, then removes it and releases the object URL', () => {
    downloadCsv('a.csv', 'x')
    expect(saved[0].attached).toBe(true)
    expect(document.querySelector('a[download]')).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })
})
