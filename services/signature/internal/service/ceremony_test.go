package service

import (
	"errors"
	"testing"

	"github.com/aieera/sedoc/services/signature/internal/model"
)

func ids(group []*model.Signer) []string {
	out := make([]string, 0, len(group))
	for _, sg := range group {
		out = append(out, sg.ID)
	}
	return out
}

func TestActiveGroup_IsTheLowestOrderStillPending(t *testing.T) {
	signers := []model.Signer{
		{ID: "cc", Role: "cc", Order: 1, Status: "pending"},
		{ID: "a", Role: "signer", Order: 1, Status: "signed"},
		{ID: "b", Role: "signer", Order: 2, Status: "pending"},
		{ID: "c", Role: "approver", Order: 2, Status: "pending"},
		{ID: "w", Role: "witness", Order: 3, Status: "pending"},
	}
	order, group := activeGroup(signers)
	if order != 2 || len(group) != 2 || group[0].ID != "b" || group[1].ID != "c" {
		t.Fatalf("want order 2 [b c], got %d %v", order, ids(group))
	}

	if err := checkTurn(&model.SignatureRequest{Signers: signers}, &signers[4]); !errors.Is(err, ErrNotYourTurn) {
		t.Errorf("the witness signs after order 2: %v", err)
	}
	if err := checkTurn(&model.SignatureRequest{Signers: signers}, &signers[2]); err != nil {
		t.Errorf("order 2 is the current turn: %v", err)
	}

	signers[2].Status, signers[3].Status, signers[4].Status = "signed", "signed", "signed"
	if order, group := activeGroup(signers); order != 0 || group != nil {
		t.Errorf("nobody left: got %d %v (a cc never takes a turn)", order, ids(group))
	}
}

func TestInvitesSigners(t *testing.T) {
	for _, c := range []struct {
		provider, mode string
		want           bool
	}{
		{"internal", "remote", true},
		{"internal", "mobile", true},
		{"qes_swisscom", "remote", true},
		{"internal", "in_person", false},
		{"docusign", "remote", false},
		{"adobe_sign", "remote", false},
	} {
		if got := invitesSigners(&model.SignatureRequest{Provider: c.provider, SigningMode: c.mode}); got != c.want {
			t.Errorf("%s/%s: got %v", c.provider, c.mode, got)
		}
	}
}
