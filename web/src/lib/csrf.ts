// CSRF double-submit token, the browser half of pkg/middleware/csrf.go.
//
// The auth service sets a non-HttpOnly dms_csrf cookie beside the HttpOnly
// session cookie, and every service rejects a cookie session's mutating
// request unless that value comes back in X-CSRF-Token. The axios `api`
// instance does this in its interceptor; anything that goes around it (a
// streaming fetch, keepalive, the urql client) spreads csrfHeaders() into its
// own headers. src/test/rawMutationCsrf.test.ts fails the build on one that
// does not.

export const CSRF_COOKIE = 'dms_csrf'
export const CSRF_HEADER = 'X-CSRF-Token'

// Read a cookie the page can see.
export function readCookie(name: string): string {
  const prefix = name + '='
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) return decodeURIComponent(trimmed.slice(prefix.length))
  }
  return ''
}

// Empty when the browser holds no session, so public pages opened by an
// anonymous visitor send no header.
export function csrfHeaders(): Record<string, string> {
  const token = readCookie(CSRF_COOKIE)
  return token ? { [CSRF_HEADER]: token } : {}
}
