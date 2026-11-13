package validation

import "testing"

// QA 2026-11-07: a signature request accepted "kk" as a signer's address.
// IsEmailAddress is the shared check: an address someone could be mailed at,
// internationalised addresses included.
func TestIsEmailAddress(t *testing.T) {
	good := []string{
		"alice@example.com",
		"Alice.Smith+sign@sub.example.co.uk",
		"nazeeb@sedoc.local",
		"o'brien@example.ie",
		"user@xn--bcher-kva.example", // punycode domain
		"user@bücher.example",        // IDN domain
		"δοκιμή@παράδειγμα.δοκιμή",   // internationalised local part and domain
		"مستخدم@مثال.امارات",
	}
	for _, s := range good {
		if !IsEmailAddress(s) {
			t.Errorf("IsEmailAddress(%q) = false, want true", s)
		}
	}
	bad := []string{
		"",
		"kk",
		"kk@",
		"@example.com",
		"kk@localhost", // no dot: not a mailable domain
		"a b@example.com",
		"alice@example .com",
		"alice@@example.com",
		"alice@example..com",
		"alice@.example.com",
		"alice@example.com.",
		" alice@example.com", // callers trim; the check does not guess
		"Alice <alice@example.com>",
		"alice@example.com\n",
		"alice@exa\x00mple.com",
	}
	for _, s := range bad {
		if IsEmailAddress(s) {
			t.Errorf("IsEmailAddress(%q) = true, want false", s)
		}
	}
	long := make([]byte, 0, 300)
	for len(long) < 250 {
		long = append(long, 'a')
	}
	if IsEmailAddress(string(long) + "@example.com") {
		t.Error("an address over 254 octets must be refused")
	}
}
