import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())

vi.mock('@/api/client', () => ({ api: { get } }))

import { isJsonContentType, resolveEnvelopeTarget, useAuthBlob } from '@/lib/useAuthBlob'

const ALIAS = '/api/v1/documents/d1/versions/v1/download'
const ALIAS_REL = '/documents/d1/versions/v1/download'
const STREAM = '/api/v1/documents/d1/versions/v1/decrypt-stream'
const STREAM_REL = '/documents/d1/versions/v1/decrypt-stream'
const SIGNED = 'https://objects.example/bucket/blob?X-Amz-Signature=abc'

const bytes = (type = 'image/png') => new Blob([new Uint8Array([1, 2, 3])], { type })

/** What the download alias answers with: a JSON envelope, never the file bytes. */
function envelope(body: unknown, opts: { header?: boolean; blobType?: string } = {}) {
  const { header = true, blobType = 'application/json' } = opts
  return {
    data: new Blob([typeof body === 'string' ? body : JSON.stringify(body)], { type: blobType }),
    headers: header ? { 'content-type': 'application/json; charset=utf-8' } : {},
  }
}

const file = (blob: Blob, type = blob.type) => ({ data: blob, headers: { 'content-type': type } })

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Let every pending promise callback (and the blob.text() read) run. */
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })

describe('useAuthBlob', () => {
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  const originalFetch = globalThis.fetch
  let createdFor: Blob[]
  let created: string[]
  let revoked: string[]
  let fetchMock: ReturnType<typeof vi.fn>

  /** Object URLs handed out and not revoked yet. */
  const live = () => created.filter((u) => !revoked.includes(u))

  beforeEach(() => {
    get.mockReset()
    createdFor = []
    created = []
    revoked = []
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
      createdFor.push(b as Blob)
      const u = `blob:mock/${created.length + 1}`
      created.push(u)
      return u
    })
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u)
    })
    fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
    globalThis.fetch = originalFetch
  })

  it('does nothing without a URL', async () => {
    const { result } = renderHook(() => useAuthBlob(undefined))
    await flush()
    expect(result.current).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
    expect(created).toEqual([])
  })

  it('passes bytes through unchanged, fetching with the /api/v1 prefix stripped', async () => {
    const png = bytes('image/png')
    get.mockResolvedValue(file(png))

    const { result } = renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(result.current).toBe('blob:mock/1'))
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith(ALIAS_REL, { responseType: 'blob' })
    expect(createdFor).toEqual([png])
    expect(createdFor[0]).toBe(png)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leaves a URL without the /api/v1 prefix alone', async () => {
    get.mockResolvedValue(file(bytes('video/mp4')))
    renderHook(() => useAuthBlob('/documents/d1/raw'))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(get).toHaveBeenCalledWith('/documents/d1/raw', { responseType: 'blob' })
  })

  it('follows an envelope that points at the same-origin decrypt-stream through the axios client', async () => {
    const mp4 = bytes('video/mp4')
    get
      .mockResolvedValueOnce(envelope({ url: STREAM, expires_at: '2026-11-03T12:00:00Z' }))
      .mockResolvedValueOnce(file(mp4))

    const { result } = renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(result.current).toBe('blob:mock/1'))
    expect(get).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenNthCalledWith(1, ALIAS_REL, { responseType: 'blob' })
    expect(get).toHaveBeenNthCalledWith(2, STREAM_REL, { responseType: 'blob' })
    expect(fetchMock).not.toHaveBeenCalled()
    // The object URL is made from the followed bytes, not from the envelope.
    expect(createdFor).toHaveLength(1)
    expect(createdFor[0]).toBe(mp4)
    expect(createdFor[0].type).toBe('video/mp4')
  })

  it('follows an envelope that points at a signed object-store URL with fetch and no credentials', async () => {
    const png = bytes('image/png')
    get.mockResolvedValueOnce(envelope({ url: SIGNED, expires_at: '2026-11-03T12:00:00Z' }))
    fetchMock.mockResolvedValue({ ok: true, status: 200, blob: async () => png })

    const { result } = renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(result.current).toBe('blob:mock/1'))
    expect(get).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(SIGNED, { credentials: 'omit' })
    expect(createdFor[0]).toBe(png)
  })

  it('also follows an http: signed URL (local object store)', async () => {
    const url = 'http://minio.local:9000/b/o?sig=1'
    get.mockResolvedValueOnce(envelope({ url }))
    fetchMock.mockResolvedValue({ ok: true, status: 200, blob: async () => bytes() })

    renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(created).toHaveLength(1))
    expect(fetchMock).toHaveBeenCalledWith(url, { credentials: 'omit' })
  })

  it('recognises the envelope by the response header alone, or by the blob type alone', async () => {
    const png = bytes()
    get
      .mockResolvedValueOnce(envelope({ url: STREAM }, { blobType: '' }))
      .mockResolvedValueOnce(file(png))
    const a = renderHook(() => useAuthBlob(ALIAS))
    await waitFor(() => expect(a.result.current).toBeDefined())
    expect(get).toHaveBeenNthCalledWith(2, STREAM_REL, { responseType: 'blob' })
    a.unmount()

    get.mockReset()
    get
      .mockResolvedValueOnce(envelope({ url: STREAM }, { header: false }))
      .mockResolvedValueOnce(file(png))
    const b = renderHook(() => useAuthBlob(ALIAS))
    await waitFor(() => expect(b.result.current).toBeDefined())
    expect(get).toHaveBeenNthCalledWith(2, STREAM_REL, { responseType: 'blob' })
  })

  it('does not treat a non-JSON response as an envelope even when its bytes look like one', async () => {
    const odd = new Blob([JSON.stringify({ url: STREAM })], { type: 'text/plain' })
    get.mockResolvedValue(file(odd, 'text/plain'))

    const { result } = renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(result.current).toBe('blob:mock/1'))
    expect(get).toHaveBeenCalledTimes(1)
    expect(createdFor[0]).toBe(odd)
  })

  it.each([
    ['has no url', { expires_at: 'soon' }],
    ['has an empty url', { url: '' }],
    ['has a non-string url', { url: 42 }],
    ['is a JSON array', [{ url: STREAM }]],
    ['is JSON null', null],
  ])('fails, following nothing, when the envelope %s', async (_name, body) => {
    get.mockResolvedValue(envelope(body))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(result.current).toBeUndefined()
    expect(get).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(created).toEqual([])
  })

  it('fails when the JSON body cannot be parsed', async () => {
    get.mockResolvedValue(envelope('{ not json'))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(result.current).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(created).toEqual([])
  })

  it.each([
    ['javascript:', 'javascript:alert(document.cookie)'],
    ['data:', 'data:text/html;base64,PHNjcmlwdD4='],
    ['blob:', 'blob:https://app.example/1234'],
    ['file:', 'file:///etc/passwd'],
    ['ftp:', 'ftp://objects.example/blob'],
    ['a protocol-relative URL', '//objects.example/blob'],
    ['a relative path outside /api/v1/', '/internal/admin/secrets'],
    ['a bare relative path', 'documents/d1/versions/v1/decrypt-stream'],
    ['a path that climbs out of /api/v1/', '/api/v1/../internal/secret'],
    ['a path that climbs out through a backslash', '/api/v1/..\\internal\\secret'],
    ['a path that axios would read as protocol-relative', '/api/v1//objects.example/blob'],
    ['the bare /api/v1/ prefix', '/api/v1/'],
  ])('fails, following nothing, when the envelope url is %s', async (_name, url) => {
    get.mockResolvedValue(envelope({ url }))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(result.current).toBeUndefined()
    expect(get).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(created).toEqual([])
  })

  it('fails when the signed URL answers with an error status', async () => {
    get.mockResolvedValueOnce(envelope({ url: SIGNED }))
    fetchMock.mockResolvedValue({ ok: false, status: 403, blob: async () => bytes() })

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current).toBeUndefined()
    expect(created).toEqual([])
  })

  it('fails when the signed URL cannot be reached', async () => {
    get.mockResolvedValueOnce(envelope({ url: SIGNED }))
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(result.current).toBeUndefined()
    expect(created).toEqual([])
  })

  it('fails when the decrypt-stream request is rejected', async () => {
    get
      .mockResolvedValueOnce(envelope({ url: STREAM }))
      .mockRejectedValueOnce(new Error('403'))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(get).toHaveBeenCalledTimes(2)
    expect(result.current).toBeUndefined()
    expect(created).toEqual([])
  })

  it('fails when the first request is rejected', async () => {
    get.mockRejectedValue(new Error('404'))

    const { result } = renderHook(() => useAuthBlob(ALIAS))
    await flush()

    expect(result.current).toBeUndefined()
    expect(created).toEqual([])
  })

  it('does not follow a second envelope: what the followed URL returns is the file', async () => {
    const second = envelope({ url: STREAM })
    get.mockResolvedValueOnce(envelope({ url: STREAM })).mockResolvedValueOnce(second)

    const { result } = renderHook(() => useAuthBlob(ALIAS))

    await waitFor(() => expect(result.current).toBe('blob:mock/1'))
    expect(get).toHaveBeenCalledTimes(2)
    expect(createdFor[0]).toBe(second.data)
  })

  it('revokes its object URL on unmount', async () => {
    get.mockResolvedValue(file(bytes()))

    const { result, unmount } = renderHook(() => useAuthBlob(ALIAS))
    await waitFor(() => expect(result.current).toBe('blob:mock/1'))

    unmount()

    expect(revoked).toEqual(['blob:mock/1'])
  })

  it('leaks no object URL when it unmounts before a followed decrypt-stream lands', async () => {
    const late = deferred<ReturnType<typeof file>>()
    get.mockResolvedValueOnce(envelope({ url: STREAM })).mockReturnValueOnce(late.promise)

    const { result, unmount } = renderHook(() => useAuthBlob(ALIAS))
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))

    unmount()
    await act(async () => { late.resolve(file(bytes())) })
    await flush()

    expect(live()).toEqual([])
    expect(result.current).toBeUndefined()
  })

  it('leaks no object URL when it unmounts before a followed signed URL lands', async () => {
    const late = deferred<{ ok: boolean; status: number; blob: () => Promise<Blob> }>()
    get.mockResolvedValueOnce(envelope({ url: SIGNED }))
    fetchMock.mockReturnValue(late.promise)

    const { result, unmount } = renderHook(() => useAuthBlob(ALIAS))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    unmount()
    await act(async () => { late.resolve({ ok: true, status: 200, blob: async () => bytes() }) })
    await flush()

    expect(live()).toEqual([])
    expect(result.current).toBeUndefined()
  })

  it('leaks no object URL when it unmounts before the envelope itself lands', async () => {
    const late = deferred<ReturnType<typeof envelope>>()
    get.mockReturnValueOnce(late.promise)

    const { unmount } = renderHook(() => useAuthBlob(ALIAS))
    unmount()
    await act(async () => { late.resolve(envelope({ url: SIGNED })) })
    await flush()

    // A cancelled load follows nothing.
    expect(fetchMock).not.toHaveBeenCalled()
    expect(live()).toEqual([])
  })

  it('revokes the previous object URL when the URL changes, and shows the new one', async () => {
    const a = bytes('image/png')
    const b = bytes('image/jpeg')
    get.mockResolvedValueOnce(file(a)).mockResolvedValueOnce(file(b))

    const { result, rerender } = renderHook(({ url }) => useAuthBlob(url), {
      initialProps: { url: '/api/v1/documents/d1/a' },
    })
    await waitFor(() => expect(result.current).toBe('blob:mock/1'))

    rerender({ url: '/api/v1/documents/d1/b' })

    expect(revoked).toContain('blob:mock/1')
    await waitFor(() => expect(result.current).toBe('blob:mock/2'))
    expect(live()).toEqual(['blob:mock/2'])
    expect(createdFor).toEqual([a, b])
  })

  it('ignores a superseded load that lands after the URL changed', async () => {
    const slow = deferred<ReturnType<typeof envelope>>()
    const png = bytes('image/png')
    get.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(file(png))

    const { result, rerender } = renderHook(({ url }) => useAuthBlob(url), {
      initialProps: { url: '/api/v1/documents/d1/slow' },
    })
    rerender({ url: '/api/v1/documents/d1/fast' })
    await waitFor(() => expect(result.current).toBe('blob:mock/1'))

    await act(async () => { slow.resolve(envelope({ url: SIGNED })) })
    await flush()

    // The superseded envelope is not followed and does not replace the current image.
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current).toBe('blob:mock/1')
    expect(live()).toEqual(['blob:mock/1'])
  })

  it('clears the image when the URL is dropped', async () => {
    get.mockResolvedValue(file(bytes()))
    const { result, rerender } = renderHook(({ url }) => useAuthBlob(url), {
      initialProps: { url: ALIAS as string | undefined },
    })
    await waitFor(() => expect(result.current).toBe('blob:mock/1'))

    rerender({ url: undefined })

    await waitFor(() => expect(result.current).toBeUndefined())
    expect(revoked).toEqual(['blob:mock/1'])
  })
})

describe('isJsonContentType', () => {
  it.each([
    ['application/json', true],
    ['application/json; charset=utf-8', true],
    ['Application/JSON', true],
    ['  application/json ;charset=utf-8', true],
    ['image/png', false],
    ['text/plain', false],
    ['application/jsonl', false],
    ['', false],
    [undefined, false],
    [42, false],
  ])('%j -> %s', (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected)
  })

  it('is true when any one of the values is JSON', () => {
    expect(isJsonContentType(undefined, 'application/json')).toBe(true)
    expect(isJsonContentType('image/png', '')).toBe(false)
  })
})

describe('resolveEnvelopeTarget', () => {
  it('maps a same-origin API path to an axios-relative path', () => {
    expect(resolveEnvelopeTarget({ url: STREAM })).toEqual({ kind: 'api', path: STREAM_REL })
  })

  it('keeps a query string on a same-origin API path', () => {
    expect(resolveEnvelopeTarget({ url: `${STREAM}?filename=a.png` })).toEqual({
      kind: 'api',
      path: `${STREAM_REL}?filename=a.png`,
    })
  })

  it('collapses dot segments that stay inside /api/v1/', () => {
    expect(resolveEnvelopeTarget({ url: '/api/v1/documents/d1/../d2/decrypt-stream' })).toEqual({
      kind: 'api',
      path: '/documents/d2/decrypt-stream',
    })
  })

  it('passes an absolute http(s) URL through', () => {
    expect(resolveEnvelopeTarget({ url: SIGNED })).toEqual({ kind: 'external', url: SIGNED })
  })

  it.each([undefined, null, 'x', 7, [], {}, { url: null }, { url: ['/api/v1/x'] }, { url: '/api/v1/' }])(
    'rejects %j',
    (body) => {
      expect(resolveEnvelopeTarget(body)).toBeUndefined()
    },
  )
})
