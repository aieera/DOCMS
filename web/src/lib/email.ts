// Whether a value is one address that mail can reach: the form-side twin of the
// server's rule (pkg/validation IsEmailAddress), which has the last word. A
// local part and a domain with no spaces, quotes or angle brackets, letters of
// any script allowed (internationalised addresses), and a domain of at least
// two non-empty labels: "kk", "kk@localhost" and "a@b..c" are refused. The
// surrounding spaces are ignored, as the server trims them.

const MAX_LENGTH = 254 // RFC 5321: a 256-octet path less its angle brackets

const LOCAL = /^[^\s@"<>(),;:\\[\]]{1,64}$/u
const LABEL = /^[^\s@"<>(),;:\\[\].]+$/u

export function isEmailAddress(value: string): boolean {
  const s = value.trim()
  if (!s || new TextEncoder().encode(s).length > MAX_LENGTH) return false
  const at = s.lastIndexOf('@')
  if (at <= 0) return false
  const local = s.slice(0, at)
  const domain = s.slice(at + 1)
  if (!LOCAL.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false
  const labels = domain.split('.')
  return labels.length >= 2 && labels.every((l) => LABEL.test(l))
}
