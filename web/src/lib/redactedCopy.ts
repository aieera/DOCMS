// The redacted copy a burn writes, as the version list shows it. Both burn paths (the drawn and
// found regions' `POST /redact` and the review queue's `POST /redaction/apply`) persist it with the
// change summary 'Redacted version' and `created_by` = the user who applied it
// (services/intelligence/app/tasks/redact.py `_persist_redacted_version`,
// `_persist_redacted_document_version`). BB-404's status endpoint would replace this match.
import type { Version } from '@/types/api'

export const REDACTED_VERSION_SUMMARY = 'Redacted version'

/** Whether `v` is a redacted copy that a burn wrote. */
export function isRedactedCopy(v: Pick<Version, 'change_summary'> | undefined): boolean {
  return v?.change_summary === REDACTED_VERSION_SUMMARY
}

/**
 * The number of the newest redacted copy among `versions`, or null when there is none. Every
 * version below it holds content that was redacted later: restoring one makes that content current
 * for everyone, and the server does not stop it yet (DEF-14).
 */
export function newestRedactedNumber(versions: readonly Pick<Version, 'change_summary' | 'version_number'>[]): number | null {
  let newest: number | null = null
  for (const v of versions) {
    if (isRedactedCopy(v)) newest = Math.max(newest ?? 0, Number(v.version_number))
  }
  return newest
}
