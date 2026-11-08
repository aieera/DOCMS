// A WORM object-lock on a document's stored file, read the way the server reads it (blockedByWORM in
// services/document): `worm_retain_until` binds while it is in the future. An older date is a lock
// that has run out, so nothing is locked, whatever the field still says.
import { formatDate } from '@/lib/formatters'

/** The date, while it still binds; else null. */
export function wormLockedUntil(until: string | null | undefined): string | null {
  if (!until) return null
  return new Date(until).getTime() > Date.now() ? until : null
}

/** The day a lock ends: the lock dialog sends midnight UTC of the day chosen, so that is the UTC day. */
export function wormDay(until: string): string {
  return formatDate(until, { utc: true })
}
