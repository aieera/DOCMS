// useAuthBlob — fetches a protected URL via the axios client (same-origin,
// so the HttpOnly session cookie rides along) and returns a blob: URL
// suitable for <img src>, <video src>, etc.
//
// Why this exists: the axios client adds what a native <img>/<video>
// load cannot — the CSRF header, the 401/session handling and error
// toasts — and a blob: URL keeps the authenticated bytes out of the
// browser's shared HTTP cache. Identity itself is the cookie only
// (DEC-3); no identity headers are sent.
//
// The download alias (`/documents/{id}/versions/{vid}/download`) never
// answers with the file: it answers with a JSON envelope
// `{ url, expires_at }`. The url is either the same-origin
// `/api/v1/.../decrypt-stream` route (cookie-authenticated, for an
// envelope-encrypted blob) or an absolute presigned object-store URL
// (cross-origin, no cookie wanted). This hook follows the envelope one hop
// and builds the blob URL from the bytes it lands on; a response that is
// not JSON is already the bytes and is used as is. An envelope of any
// other shape, or one whose url is not one of those two kinds, is a
// failure (undefined) and is never followed.
import { useEffect, useState } from 'react'

import { api } from '@/api/client'

const API_PREFIX = '/api/v1'

/** Where an envelope's `url` leads: through the axios client, or straight to an object store. */
export type EnvelopeTarget =
  | { kind: 'api'; path: string }
  | { kind: 'external'; url: string }

/**
 * True when any of the given content-type values is `application/json`
 * (parameters such as `; charset=utf-8` and letter case are ignored).
 */
export function isJsonContentType(...values: unknown[]): boolean {
  return values.some(
    (v) => typeof v === 'string' && v.split(';')[0].trim().toLowerCase() === 'application/json',
  )
}

/**
 * Reads an envelope body and says where to go next, or undefined when it
 * must not be followed: no string `url`, a scheme other than http(s), a
 * protocol-relative or non-`/api/v1/` path, or a path that climbs out of
 * `/api/v1/` or turns into a protocol-relative one. The result's `path` is
 * relative to the axios baseURL.
 */
export function resolveEnvelopeTarget(body: unknown): EnvelopeTarget | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const url = (body as { url?: unknown }).url
  if (typeof url !== 'string' || url === '') return undefined

  if (url.startsWith(`${API_PREFIX}/`)) {
    // Resolving collapses dot segments (and backslashes), so what is left is what would be requested.
    const resolved = new URL(url, 'http://localhost')
    const rest = resolved.pathname.startsWith(`${API_PREFIX}/`) ? resolved.pathname.slice(API_PREFIX.length) : ''
    // One leading slash and then a segment: axios reads `//host/x` as a cross-origin URL.
    if (!/^\/[^/]/.test(rest)) return undefined
    return { kind: 'api', path: rest + resolved.search }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  return { kind: 'external', url: parsed.href }
}

/**
 * The bytes behind `url`, with the download envelope followed; rejects when they cannot be had,
 * or as soon as `cancelled()` says nobody is waiting (so a superseded load starts no follow).
 */
async function loadBlob(url: string, cancelled: () => boolean): Promise<Blob> {
  // Callers commonly pass the absolute path `/api/v1/...`. The axios
  // client has baseURL=/api/v1, so we must strip the prefix to avoid
  // requesting `/api/v1/api/v1/...`.
  const relPath = url.startsWith(`${API_PREFIX}/`) ? url.slice(API_PREFIX.length) : url
  const res = await api.get<Blob>(relPath, { responseType: 'blob' })
  const blob = res.data
  if (!isJsonContentType(res.headers?.['content-type'], blob.type)) return blob

  const target = resolveEnvelopeTarget(JSON.parse(await blob.text()))
  if (!target) throw new Error('useAuthBlob: the download envelope has no followable url')
  if (cancelled()) throw new Error('useAuthBlob: cancelled')

  if (target.kind === 'api') {
    const followed = await api.get<Blob>(target.path, { responseType: 'blob' })
    return followed.data
  }
  // A presigned URL is cross-origin and carries its own authority: no cookie.
  const followed = await fetch(target.url, { credentials: 'omit' })
  if (!followed.ok) throw new Error(`useAuthBlob: object store answered ${followed.status}`)
  return followed.blob()
}

export function useAuthBlob(url: string | undefined): string | undefined {
  const [blobUrl, setBlobUrl] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!url) {
      setBlobUrl(undefined)
      return
    }
    let cancelled = false
    let created: string | undefined
    loadBlob(url, () => cancelled)
      .then((blob) => {
        // A superseded load never makes an object URL, so none can leak.
        if (cancelled) return
        created = URL.createObjectURL(blob)
        setBlobUrl(created)
      })
      .catch(() => {
        if (cancelled) return
        setBlobUrl(undefined)
      })
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [url])

  return blobUrl
}
