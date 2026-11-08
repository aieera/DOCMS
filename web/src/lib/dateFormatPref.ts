// The date format a user picks for this device (My settings, Preferences). Kept in localStorage
// until the account gets a server-side preference row (BB-609), and read by `formatDate` and
// `formatDateTime` in lib/formatters.ts.

export type DateFormatPref = 'auto' | 'dmy' | 'iso'

export const DATE_FORMAT_KEY = 'sedoc.dateFormat'

const PREFS: readonly DateFormatPref[] = ['auto', 'dmy', 'iso']

function isPref(value: unknown): value is DateFormatPref {
  return PREFS.some((p) => p === value)
}

// `formatDate` runs in table-row loops: the storage is read once, then this holds the answer.
let cached: DateFormatPref | null = null

/** The stored format. A missing or unknown value, or a storage that throws, reads as `'auto'`. */
export function getDateFormatPref(): DateFormatPref {
  if (cached) return cached
  let pref: DateFormatPref = 'auto'
  try {
    const stored = window.localStorage.getItem(DATE_FORMAT_KEY)
    if (isPref(stored)) pref = stored
  } catch {
    // A browser that blocks site data: the format is automatic, and nothing else breaks.
  }
  cached = pref
  return pref
}

/** Applies the format at once, and stores it when the storage allows. */
export function setDateFormatPref(pref: DateFormatPref): void {
  cached = pref
  try {
    window.localStorage.setItem(DATE_FORMAT_KEY, pref)
  } catch {
    // Not stored: the format holds for this page only.
  }
}

// Another tab changed it: read again on the next call. `key` is null when the storage was cleared;
// a change to sessionStorage is no change here. The dates on screen follow on their next render; an
// open Preferences section keeps the choice it read until it is saved or discarded, and does not follow.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== window.localStorage) return
    if (e.key === null || e.key === DATE_FORMAT_KEY) cached = null
  })
}
