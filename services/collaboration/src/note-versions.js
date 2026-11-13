// The automatic note save's call to the document service (owner decision 5).
//
//   POST {DOCUMENT_SERVICE_URL}/internal/v1/notes/{docId}/versions
//
// It runs when nobody may be connected, so it cannot use anyone's session.
// Like the connector's workers, it authenticates as an internal service:
// SEDOC_INTERNAL_API_KEY in X-Internal-Service-Key (the gateway strips that
// header from every inbound request, and /internal/ is not routed from
// outside), plus the gateway signature every backend call carries. It names
// the tenant and the user it acts for, and only ever a user this service
// authenticated itself: the one whose edit reached the room through their
// own session (yjs-server.js). It sends no role: the document service reads
// that user's current status, role and groups from the database, and refuses
// a user who is not active. The document service then uploads the text
// through storage and writes the version through its normal path.

import { documentServiceURL } from './doc-permissions.js'
import { gatewayHeaders } from './gateway-sig.js'

const SAVE_TIMEOUT_MS = 30_000

let warnedUnconfigured = false

/**
 * Save `content` as the note's next version, as `userId`.
 *
 * @param {{tenantId: string, docId: string, userId: string, content: string, baseVersionId?: string}} req
 * @returns {Promise<
 *   | {kind: 'saved', versionId: string, created: boolean, createdAt?: string}
 *   | {kind: 'not_note'}
 *   | {kind: 'refused', reason: 'locked' | 'refused', status: number}
 *   | {kind: 'transient', status?: number}
 *   | {kind: 'unconfigured'}>}
 *   `saved` with created false: the text was already the current version's.
 *   `refused`: an answer that will not change by asking again (held,
 *   forbidden, a newer version, invalid). `transient`: worth a retry.
 *   Never rejects.
 */
export async function saveNoteVersion({ tenantId, docId, userId, content, baseVersionId }) {
  const key = process.env.SEDOC_INTERNAL_API_KEY || ''
  if (!key) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true
      console.error('note autosave: SEDOC_INTERNAL_API_KEY is not set; notes are not saved automatically')
    }
    return { kind: 'unconfigured' }
  }
  const body = { content }
  if (baseVersionId) body.base_version_id = baseVersionId
  let resp
  try {
    resp = await fetch(`${documentServiceURL()}/internal/v1/notes/${encodeURIComponent(docId)}/versions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Internal-Service-Key': key,
        'X-Auth-Tenant-ID': tenantId,
        'X-User-ID': userId,
        ...gatewayHeaders(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    })
  } catch (err) {
    console.error(`note autosave: document service unreachable doc=${docId}: ${err && err.message}`)
    return { kind: 'transient' }
  }
  let answer = null
  try {
    answer = await resp.json()
  } catch {
    answer = null
  }
  if (resp.ok) {
    if (!answer || typeof answer.version_id !== 'string' || answer.version_id === '') {
      return { kind: 'transient', status: resp.status }
    }
    return {
      kind: 'saved',
      versionId: answer.version_id,
      created: answer.created === true,
      createdAt: typeof answer.created_at === 'string' ? answer.created_at : undefined,
    }
  }
  if (resp.status === 409 && answer && answer.type === 'NOT_A_NOTE') return { kind: 'not_note' }
  if (resp.status === 423) return { kind: 'refused', reason: 'locked', status: 423 }
  if (resp.status === 401) {
    // The key or the identity was refused: a deployment problem, not the user's.
    console.error(`note autosave: the document service refused this service's credentials (401) doc=${docId}`)
  }
  if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
    return { kind: 'refused', reason: 'refused', status: resp.status }
  }
  return { kind: 'transient', status: resp.status }
}
