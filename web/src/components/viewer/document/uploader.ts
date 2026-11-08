// Who uploaded a document, as the viewer shows them (header meta line, Overview "Uploaded by").
// The Document carries `created_by_name` (the display name) and `created_by` (the user id). When
// the user has since been deleted, the API's join leaves the name empty; older API versions then
// said "Unknown", which reads as a bug, so each case is named. Moved out of the document route
// (PF-37) with its strings as `viewer.uploader.*` keys.
import i18n from '@/i18n'

/** What the label reads: the document row's, with the email some payloads add. */
export interface UploaderFields {
  created_by_name?: string
  created_by_email?: string
  created_by?: string
}

/**
 * Which fallback applies: a display `name`, else an `email`, else `deleted` (there is a user id
 * but no name or email: the account has been removed), else `unknown` (not even an id).
 */
export type UploaderKind = 'name' | 'email' | 'deleted' | 'unknown'

type Uploader = { kind: 'name' | 'email'; text: string } | { kind: 'deleted' | 'unknown' }

function resolve(doc: UploaderFields): Uploader {
  const name = doc.created_by_name?.trim()
  if (name) return { kind: 'name', text: name }
  const email = doc.created_by_email?.trim()
  if (email) return { kind: 'email', text: email }
  return { kind: doc.created_by ? 'deleted' : 'unknown' }
}

export function uploaderKind(doc: UploaderFields): UploaderKind {
  return resolve(doc).kind
}

/** The uploader's display name, else email, else "Deleted user" or "Unknown user". */
export function uploaderLabel(doc: UploaderFields): string {
  const uploader = resolve(doc)
  switch (uploader.kind) {
    case 'name':
    case 'email':
      return uploader.text
    case 'deleted':
      return i18n.t('viewer.uploader.deleted', { ns: 'documents' })
    case 'unknown':
      return i18n.t('viewer.uploader.unknown', { ns: 'documents' })
  }
}

/**
 * Explains the two fallback labels so they do not read as bugs; empty for a real name. End-user
 * copy only: a raw user id does not belong in a tooltip (support looks it up in the audit log).
 */
export function uploaderTooltip(doc: UploaderFields): string {
  switch (resolve(doc).kind) {
    case 'deleted':
      return i18n.t('viewer.uploader.deleted_tooltip', { ns: 'documents' })
    case 'unknown':
      return i18n.t('viewer.uploader.unknown_tooltip', { ns: 'documents' })
    case 'name':
    case 'email':
      return ''
  }
}
