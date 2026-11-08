import { toast } from 'sonner'

import { readErrorMessage } from '@/api/client'
import { getDownloadURL, getVersions } from '@/api/documents'
import i18n from '@/i18n'

/**
 * Downloads a document's latest version. Takes two hops: GET /documents/{id}/versions returns
 * the latest version, then GET /storage/downloads/{doc}/{vid} mints a signed URL. The URL is
 * anchor-clicked so the browser handles the actual fetch and Save dialog (cross-browser
 * reliable, no blob held in memory).
 *
 * Resolves `true` once the download has started and `false` for a document with no uploaded
 * content (nothing was downloaded); any other failure rejects, for the caller to report. By
 * default the failures and the no-content case raise their own toast. A caller that reports
 * them itself, such as a batch with one summary, passes `silent`.
 */
export async function downloadLatest(documentId: string, opts: { silent?: boolean } = {}): Promise<boolean> {
  const quiet = opts.silent ? { suppressErrorToast: true } : undefined
  const versions = await getVersions(documentId, quiet)
  const latest = [...versions].sort((a, b) => b.version_number - a.version_number)[0]
  if (!latest?.id) {
    if (!opts.silent) toast.error(i18n.t('explorer.menu.no_content', { ns: 'common' }))
    return false
  }
  await downloadVersion(documentId, latest.id, { silent: opts.silent })
  return true
}

/**
 * Downloads one version of a document: GET /storage/downloads/{doc}/{vid} mints the URL (a signed
 * object URL, or the decrypt-stream route for an envelope-encrypted blob), and the URL is
 * anchor-clicked so the browser fetches the file and opens its Save dialog.
 *
 * Never anchor-click `/documents/{id}/versions/{vid}/download` itself: that alias answers with the
 * same `{ url, expires_at }` JSON, not the file, so the browser would save the JSON (DEF-12).
 *
 * Rejects on failure for the caller to report; `silent` keeps the client's own toast off.
 * `filename` names the file where the browser honours it (a same-origin URL such as decrypt-stream).
 */
export async function downloadVersion(
  documentId: string,
  versionId: string,
  opts: { silent?: boolean; filename?: string } = {},
): Promise<void> {
  const quiet = opts.silent ? { suppressErrorToast: true } : undefined
  const { url } = await getDownloadURL(documentId, versionId, quiet)
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  if (opts.filename) a.download = opts.filename
  a.click()
}

/**
 * Downloads one version and reports a failure itself, once: `downloadVersion` runs silently and a
 * failure raises one toast, the server's reason or "Couldn't download the file". The client's own
 * toast does not cover every failure (a 404, a network error, a timeout say nothing), so a control
 * that left the report to it would sometimes fail without a word. Never rejects. The viewer's
 * Download controls use this (DEF-12).
 */
export async function saveVersionFile(documentId: string, versionId: string, filename?: string): Promise<void> {
  try {
    await downloadVersion(documentId, versionId, { silent: true, filename })
  } catch (err) {
    toast.error(readErrorMessage(err) ?? i18n.t('explorer.menu.download_failed', { ns: 'common' }))
  }
}

// One way to hand the browser a file it built itself: an object URL on an anchor, released at once.
function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Save text as a UTF-8 .txt file: a translation, or the recovery codes of My settings. */
export function downloadText(text: string, filename: string) {
  saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename)
}

/** The translation pages' name for it: the viewer's header button and the rail panel's per-row download. */
export const downloadTranslationText = downloadText

/**
 * Save `rows` as NDJSON, one JSON object per line: the explorer's "Export metadata", built from
 * rows already in memory (the server's BulkExport is scoped to a workspace or folder, not to a
 * selection). Metadata only, no blob content.
 */
export function downloadNdjson(rows: readonly unknown[], filename: string) {
  saveBlob(new Blob([rows.map((r) => JSON.stringify(r)).join('\n')], { type: 'application/x-ndjson' }), filename)
}

/**
 * Save CSV text (from `toCSV` or a builder of the same shape) as a .csv file. The content starts
 * with a UTF-8 byte order mark: without it Excel opens the file in a legacy code page and Arabic
 * names turn to mojibake. Other readers (Sheets, Numbers, pandas with `utf-8-sig`) skip the mark.
 */
export function downloadCsv(filename: string, text: string) {
  saveBlob(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }), filename)
}

/** `invoice-2026.pdf` + `ar` → `invoice-2026.ar.txt`. Strips the source
 * extension and anything a filesystem would reject. */
export function translationFilename(docTitle: string | undefined, targetLanguage: string) {
  const base = (docTitle ?? 'translation')
    .replace(/\.[^./\\]+$/, '')
    .replace(/[/\\?%*:|"<>]/g, '-')
    .trim()
  return `${base || 'translation'}.${targetLanguage}.txt`
}
