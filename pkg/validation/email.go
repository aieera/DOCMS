package validation

import "strings"

// maxEmailLength is the longest address SMTP can carry (RFC 5321 §4.5.3.1:
// a 256-octet path less its angle brackets).
const maxEmailLength = 254

// IsEmailAddress reports whether s is one address that mail can be sent to.
// It is the validator's own "email" rule, which admits internationalised
// local parts and domains (RFC 6531), plus a domain with at least one dot and
// no empty label: "kk", "kk@localhost" and "a@b..c" are refused. The value is
// checked as given: callers trim it first, and a display name ("Alice <a@b.c>")
// is not an address.
func IsEmailAddress(s string) bool {
	if s == "" || len(s) > maxEmailLength || ContainsNullByte(s) {
		return false
	}
	at := strings.LastIndexByte(s, '@')
	if at <= 0 {
		return false
	}
	domain := s[at+1:]
	if !strings.Contains(domain, ".") {
		return false
	}
	for _, label := range strings.Split(domain, ".") {
		if label == "" {
			return false
		}
	}
	return validate.Var(s, "email") == nil
}
