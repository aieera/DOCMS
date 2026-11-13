package service

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

// requireValidation asserts err is a Validation error on the given field and
// returns its message.
func requireValidation(t *testing.T, err error, field string) string {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, vdmserr.KindValidation, vdmserr.KindOf(err))
	var ve *vdmserr.Error
	require.True(t, errors.As(err, &ve))
	require.Equal(t, field, ve.Field)
	return ve.Message
}

func TestValidatePasswordAgainst_DefaultPolicy(t *testing.T) {
	require.Equal(t, PasswordPolicy{
		MinLength: 12, RequireUpper: true, RequireLower: true,
		RequireDigit: true, RequireSpecial: true,
	}, DefaultPasswordPolicy)

	require.NoError(t, validatePasswordAgainst(DefaultPasswordPolicy, "Abcdefghij1!"))
	// Exactly MaxPasswordBytes is accepted.
	require.NoError(t, validatePasswordAgainst(DefaultPasswordPolicy, "Aa1!"+strings.Repeat("x", MaxPasswordBytes-4)))

	tests := []struct {
		name string
		pw   string
	}{
		{"too_short_11_bytes", "Abcdefghi1!"},
		{"no_upper", "abcdefghij1!"},
		{"no_lower", "ABCDEFGHIJ1!"},
		{"no_digit", "Abcdefghijk!"},
		{"no_special", "Abcdefghijk1"},
		{"too_long_73_bytes", "Aa1!" + strings.Repeat("x", MaxPasswordBytes-3)},
		{"empty", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			requireValidation(t, validatePasswordAgainst(DefaultPasswordPolicy, tc.pw), "password")
		})
	}
	require.Equal(t, 11, len("Abcdefghi1!"))
	require.Equal(t, 73, len("Aa1!"+strings.Repeat("x", MaxPasswordBytes-3)))
}

func TestValidatePasswordAgainst_RelaxedPolicy(t *testing.T) {
	p := PasswordPolicy{MinLength: 8}
	require.NoError(t, validatePasswordAgainst(p, "abcdefgh"))
	require.NoError(t, validatePasswordAgainst(p, "12345678"))
	requireValidation(t, validatePasswordAgainst(p, "abcdefg"), "password")
}

func TestValidatePasswordAgainst_EachClassIndependent(t *testing.T) {
	// Only the required class is enforced.
	cases := []struct {
		name   string
		policy PasswordPolicy
		ok     string
		bad    string
	}{
		{"upper", PasswordPolicy{MinLength: 8, RequireUpper: true}, "ABCDEFGH", "abcdefgh"},
		{"lower", PasswordPolicy{MinLength: 8, RequireLower: true}, "abcdefgh", "ABCDEFGH"},
		{"digit", PasswordPolicy{MinLength: 8, RequireDigit: true}, "12345678", "abcdefgh"},
		{"special", PasswordPolicy{MinLength: 8, RequireSpecial: true}, "!@#$%^&*", "abcdefgh"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.NoError(t, validatePasswordAgainst(tc.policy, tc.ok))
			requireValidation(t, validatePasswordAgainst(tc.policy, tc.bad), "password")
		})
	}
}

func TestValidatePasswordAgainst_SpecialSetIsFixed(t *testing.T) {
	p := PasswordPolicy{MinLength: 8, RequireSpecial: true}
	for _, c := range "!@#$%^&*" {
		require.NoError(t, validatePasswordAgainst(p, "abcdefg"+string(c)), string(c))
	}
	// Punctuation outside the fixed set does not count.
	for _, c := range "-_.,;:?()[]{}~+=" {
		requireValidation(t, validatePasswordAgainst(p, "abcdefg"+string(c)), "password")
	}
}

// RF 1: the cap is 72 BYTES. "ا" (U+0627) is 2 bytes in UTF-8, so 36 of them
// are exactly 72 bytes and 37 are 74 — the latter must be a field validation
// error, never a bcrypt 500.
func TestValidatePasswordAgainst_MultiByteCapIsBytes(t *testing.T) {
	p := PasswordPolicy{MinLength: 8}

	at := strings.Repeat("ا", 36)
	require.Equal(t, 72, len(at))
	require.NoError(t, validatePasswordAgainst(p, at))

	over := strings.Repeat("ا", 37)
	require.Equal(t, 74, len(over))
	requireValidation(t, validatePasswordAgainst(p, over), "password")

	// MinLength is bytes too: 4 Arabic letters are 8 bytes.
	four := strings.Repeat("ا", 4)
	require.Equal(t, 8, len(four))
	require.NoError(t, validatePasswordAgainst(p, four))
	requireValidation(t, validatePasswordAgainst(p, strings.Repeat("ا", 3)), "password")
}

func TestValidatePasswordAgainst_MessagesNameThePolicyRules(t *testing.T) {
	// Length messages state this policy's minimum and the fixed maximum.
	msg := requireValidation(t, validatePasswordAgainst(PasswordPolicy{MinLength: 8}, "abc"), "password")
	require.Contains(t, msg, "at least 8 bytes")
	msg = requireValidation(t, validatePasswordAgainst(PasswordPolicy{MinLength: 8}, strings.Repeat("a", 73)), "password")
	require.Contains(t, msg, "at most 72 bytes")

	// A class message names only the classes this policy requires.
	msg = requireValidation(t, validatePasswordAgainst(PasswordPolicy{MinLength: 8, RequireDigit: true}, "abcdefgh"), "password")
	require.Contains(t, msg, "digit")
	require.NotContains(t, msg, "upper")
	require.NotContains(t, msg, "lower")
	require.NotContains(t, msg, "!@#$%^&*")

	msg = requireValidation(t, validatePasswordAgainst(PasswordPolicy{MinLength: 8, RequireUpper: true, RequireSpecial: true}, "abcdefgh"), "password")
	require.Contains(t, msg, "upper")
	require.Contains(t, msg, "!@#$%^&*")
	require.NotContains(t, msg, "lower")
	require.NotContains(t, msg, "digit")

	msg = requireValidation(t, validatePasswordAgainst(DefaultPasswordPolicy, "abcdefghijkl"), "password")
	for _, want := range []string{"upper", "digit", "!@#$%^&*"} {
		require.Contains(t, msg, want)
	}
}

func TestPasswordPolicyValidate(t *testing.T) {
	for _, n := range []int{8, 12, 72} {
		require.NoError(t, PasswordPolicy{MinLength: n}.Validate(), n)
	}
	for _, n := range []int{-1, 0, 7, 73, 128} {
		requireValidation(t, PasswordPolicy{MinLength: n}.Validate(), "min_length")
	}
	require.NoError(t, DefaultPasswordPolicy.Validate())
}

func TestPasswordPolicyJSONTags(t *testing.T) {
	b, err := json.Marshal(PasswordPolicy{MinLength: 9, RequireUpper: true, RequireChangeOnAdminSet: true})
	require.NoError(t, err)
	require.JSONEq(t, `{"min_length":9,"require_upper":true,"require_lower":false,`+
		`"require_digit":false,"require_special":false,"require_change_on_admin_set":true}`, string(b))
}
