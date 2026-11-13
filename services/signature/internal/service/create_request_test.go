package service

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/aieera/sedoc/services/signature/internal/model"
)

// QA 2026-11-07: "kk" was accepted as a signer's address. The check runs
// before anything is written, so it needs no database.
func TestCreateRequest_RefusesAnAddressThatCannotBeMailed(t *testing.T) {
	svc := New(Config{})
	for _, email := range []string{"kk", "", "  ", "kk@localhost", "a@b..c"} {
		_, err := svc.CreateRequest(context.Background(), "00000000-0000-0000-0000-000000000001",
			"d", "v", "u", "internal", "remote", []model.Signer{
				{Email: "alice@example.com", Name: "Alice", Role: "signer", Order: 1},
				{Email: email, Name: "K", Role: "signer", Order: 2},
			})
		if !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("email %q: want ErrInvalidRequest, got %v", email, err)
		}
		if !strings.Contains(err.Error(), "signer 2") {
			t.Errorf("email %q: the error must say which signer: %v", email, err)
		}
	}
}
