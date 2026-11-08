// The text of a stored text file (`text/*`, a note, a wiki page): fetched once, read by the view that
// draws it (StoredTextView) and by find (`useFindSource`), which search the same string, so a match's
// offsets are offsets in what is on screen.
import { useQuery } from '@tanstack/react-query'

import { isJsonContentType, resolveEnvelopeTarget } from '@/lib/useAuthBlob'

// A hard cap keeps a huge text file from freezing the tab: no more than this is read or shown.
export const TEXT_PREVIEW_CAP = 2 * 1024 * 1024 // 2 MiB

export interface StoredText {
  text: string
  truncated: boolean
}

/**
 * The text of `res`, read up to the cap and no further: a large log is not downloaded whole, and a
 * file past the browser's string limit cannot fail the view. The cap is in bytes; a character the cap
 * falls inside is left out whole. A body with no stream (a 204) is read as it is.
 */
async function readCapped(res: Response): Promise<StoredText> {
  const reader = res.body?.getReader()
  if (!reader) {
    const text = await res.text()
    return text.length > TEXT_PREVIEW_CAP
      ? { text: text.slice(0, TEXT_PREVIEW_CAP), truncated: true }
      : { text, truncated: false }
  }
  const decoder = new TextDecoder()
  let text = ''
  let read = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { text: text + decoder.decode(), truncated: false }
    const room = TEXT_PREVIEW_CAP - read
    if (value.byteLength > room) {
      // Streamed, and never flushed: an incomplete character at the cut is dropped, not mangled.
      text += decoder.decode(value.subarray(0, room), { stream: true })
      void reader.cancel().catch(() => {})
      return { text, truncated: true }
    }
    read += value.byteLength
    text += decoder.decode(value, { stream: true })
  }
}

async function fetchStoredText(documentId: string, versionId: string): Promise<StoredText> {
  // The alias answers with a JSON envelope {"url": ...}: the same-origin decrypt-stream for
  // envelope-encrypted blobs, a presigned URL otherwise. Follow it to the bytes; drawing the
  // envelope itself was QA SD-01 (text documents previewing as raw API JSON).
  const res = await fetch(`/api/v1/documents/${documentId}/versions/${versionId}/download`, {
    credentials: 'include',
  })
  if (!res.ok) throw new Error(`Failed to load text (${res.status})`)
  if (!isJsonContentType(res.headers?.get('content-type'))) return readCapped(res)

  // The same rules as the picture loader (useAuthBlob): only an API path under /api/v1 or a web
  // address is followed. The API route takes the session cookie; a presigned URL carries its own
  // authority and is sent none (a bucket whose CORS answers `*` refuses credentials).
  const target = resolveEnvelopeTarget(await res.json())
  if (!target) throw new Error('download alias returned no followable URL')
  const body =
    target.kind === 'api'
      ? await fetch(`/api/v1${target.path}`, { credentials: 'same-origin' })
      : await fetch(target.url, { credentials: 'omit' })
  if (!body.ok) throw new Error(`Failed to load text (${body.status})`)
  return readCapped(body)
}

/** The stored text of a version; nothing is fetched without a `versionId`. */
export function useStoredText(documentId: string, versionId?: string) {
  return useQuery({
    queryKey: ['text-preview', documentId, versionId],
    queryFn: () => fetchStoredText(documentId, versionId!),
    enabled: Boolean(versionId),
    staleTime: 5 * 60_000,
  })
}
