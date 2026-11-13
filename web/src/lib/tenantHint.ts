// A tenant slug as this client accepts one from a link, storage or configuration: an ASCII letter or
// digit, then letters, digits, `.`, `_` or `-`, at most 63 characters. The server has no slug rule to
// mirror (it looks a slug up by value), so this is the one pattern for every client use (PF-16). It
// keeps a crafted link from stuffing arbitrary text into a sign-in form.
export const TENANT_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/

export function tenantHint(value: unknown): string | undefined {
  return typeof value === 'string' && TENANT_SLUG_RE.test(value) ? value : undefined
}

/**
 * A tenant from a URL's search, as the route's `validateSearch` receives it. The router JSON-parses
 * every value, so `?tenant=2024` arrives as the number 2024: an integer is read back as its digits,
 * then the slug rule applies as everywhere. Any other non-string (`true`, `null`, `1.5`, a number
 * too large to round-trip) is dropped, as `tenantHint` drops it.
 */
export function tenantFromSearch(value: unknown): string | undefined {
  return tenantHint(Number.isSafeInteger(value) ? String(value) : value)
}

const TENANT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The tenant id a reset token starts with: tokens are "<tenant_id>.<secret>" (service/password_reset.go).
 * Only a well-formed id comes back, so the secret half, or a token that has no id in front of it,
 * is never handed on as a tenant (to a URL, say).
 */
export function tenantOfResetToken(token: string): string | null {
  const id = token.split('.')[0]
  return token.includes('.') && TENANT_ID_RE.test(id) ? id : null
}
