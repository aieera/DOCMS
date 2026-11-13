// What a refused write says, decided by the response body (B-M4, B-M8): the one rule for "the server
// refused because the document is held, a declared record or WORM-locked", shared by the viewer's
// lifecycle and redaction paths, the records, WORM, retention and review controls, Delete and the
// Trash page's purge.
//
// The document service answers these refusals with 423 and the pkg/errors envelope
// `{ type: "LEGAL_HOLD" | "RECORD_DECLARED" | "WORM_LOCKED", message }` on every route, grpc-gateway
// ones included. The message is still read, for a service that has not taken that change yet (those
// answered HTTP 400 `{ code: 9, message: "document is under legal hold" }`).
// The licence write gate also answers 423, with `{ error: { code: "license_locked", message } }`:
// that is not a hold, and its own sentence is shown.
import { readErrorMessage } from '@/api/client'
import i18n from '@/i18n'

/** Why a held document refused the write. */
export type HeldKind = 'legal_hold' | 'record' | 'worm'

type ErrorResponse = { status?: number; data?: unknown }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const TYPE_KIND: Record<string, HeldKind> = {
  LEGAL_HOLD: 'legal_hold',
  RECORD_DECLARED: 'record',
  WORM_LOCKED: 'worm',
}

// The server's messages for the three refusals (pkg/errors), however they are prefixed.
const MESSAGE_KIND: Array<[RegExp, HeldKind]> = [
  [/under legal hold/i, 'legal_hold'],
  [/declared record/i, 'record'],
  [/WORM-locked/i, 'worm'],
]

// Every key is written out, so the unused-key check can read it.
const HELD_KEY: Record<HeldKind, string> = {
  legal_hold: 'errors.legal_hold',
  record: 'errors.record_declared',
  worm: 'errors.worm_locked',
}

function responseOf(err: unknown): ErrorResponse {
  return (isRecord(err) && isRecord(err.response) ? err.response : {}) as ErrorResponse
}

/** Every message a response body carries: a bare string, `message`, `error`, or `error.message`. */
function bodyMessages(data: unknown): string[] {
  if (typeof data === 'string') return [data]
  if (!isRecord(data)) return []
  const out: string[] = []
  if (typeof data.message === 'string') out.push(data.message)
  if (typeof data.error === 'string') out.push(data.error)
  if (isRecord(data.error) && typeof data.error.message === 'string') out.push(data.error.message)
  return out
}

function isLicenceLocked(res: ErrorResponse): boolean {
  return isRecord(res.data) && isRecord(res.data.error) && res.data.error.code === 'license_locked'
}

/** Why the server refused, when it refused because the document is held, a record or WORM-locked; else null. */
export function heldKind(err: unknown): HeldKind | null {
  const res = responseOf(err)
  if (isLicenceLocked(res)) return null
  if (isRecord(res.data) && typeof res.data.type === 'string' && TYPE_KIND[res.data.type]) return TYPE_KIND[res.data.type]
  for (const m of bodyMessages(res.data)) {
    for (const [re, kind] of MESSAGE_KIND) if (re.test(m)) return kind
  }
  return null
}

/** The one "refused because held" rule (B-M8): a legal hold, a declared record or a WORM lock. */
export function isHeldRefusal(err: unknown): boolean {
  return heldKind(err) !== null
}

/** The localized sentence for a held refusal (`common:errors.*`), else null. */
export function heldMessage(err: unknown): string | null {
  const kind = heldKind(err)
  return kind ? i18n.t(HELD_KEY[kind], { ns: 'common' }) : null
}

/**
 * What a refused write says: a held refusal in the user's language, the licence gate's own
 * sentence, else the server's reason, else `fallback`.
 */
export function refusalMessage(err: unknown, fallback: string): string {
  return heldMessage(err) ?? readErrorMessage(err) ?? fallback
}

function withConflict(err: unknown, fallback: string, conflict: string): string {
  const held = heldMessage(err)
  if (held) return held
  if (!isLicenceLocked(responseOf(err)) && responseOf(err).status === 409) return conflict
  return readErrorMessage(err) ?? fallback
}

/**
 * The server's refusal of a direct lifecycle decision while an approval workflow run decides the
 * document (hand-back decision 4): 409 `WORKFLOW_ACTIVE` on the REST envelope, or its message
 * through a grpc-gateway that predates the code.
 */
export function isWorkflowActiveRefusal(err: unknown): boolean {
  const data = responseOf(err).data
  if (isRecord(data) && data.type === 'WORKFLOW_ACTIVE') return true
  return responseOf(err).status === 409 && bodyMessages(data).some((m) => /approval workflow is running/i.test(m))
}

/**
 * What a refused `POST /documents/{id}/lifecycle` says: a held refusal (see `heldKind`), the
 * licence gate's sentence, a running approval workflow as `common:errors.workflow_active` (which
 * points to the approval task), any other 409 (no version to submit: Conflict → Aborted) as
 * `common:errors.no_version`, else the server's reason, else `fallback`.
 */
export function lifecycleErrorMessage(err: unknown, fallback: string): string {
  if (isWorkflowActiveRefusal(err)) return i18n.t('errors.workflow_active', { ns: 'common' })
  return withConflict(err, fallback, i18n.t('errors.no_version', { ns: 'common' }))
}

/** The server's refusal of a write naming a row that no longer exists: `INVALID_REFERENCE`, on either route. */
function isInvalidReference(err: unknown): boolean {
  const data = responseOf(err).data
  if (isRecord(data) && data.type === 'INVALID_REFERENCE') return true
  return bodyMessages(data).some((m) => m.startsWith('INVALID_REFERENCE:'))
}

/**
 * What a refused redaction says (`POST /redact` and `POST /redaction/apply`): the same rules as
 * `lifecycleErrorMessage`, but a 409 is the document or its version changed under the request, and
 * so is a foreign-key refusal (`INVALID_REFERENCE`: gone), not "upload a file first".
 */
export function redactionErrorMessage(err: unknown, fallback: string): string {
  const conflict = i18n.t('viewer.redaction.conflict', { ns: 'documents' })
  return isInvalidReference(err) ? conflict : withConflict(err, fallback, conflict)
}
