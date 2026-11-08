package handler

import (
	"testing"
	"time"

	"github.com/aieera/sedoc/services/document/internal/model"
)

// The explorer lists documents, so a WORM lock has to arrive on the document itself: one
// /documents/{id}/worm call per row would be an N+1 on every folder open (QA 2026-11-07).
func TestDocumentToProto_CarriesTheWORMDate(t *testing.T) {
	until := time.Date(2026, 11, 8, 0, 0, 0, 0, time.UTC)
	got := documentToProto(&model.Document{WORMRetainUntil: &until}, nil)
	if got.GetWormRetainUntil() == nil || !got.GetWormRetainUntil().AsTime().Equal(until) {
		t.Fatalf("worm_retain_until = %v, want %v", got.GetWormRetainUntil(), until)
	}
}

func TestDocumentToProto_NoLockSendsNoDate(t *testing.T) {
	if got := documentToProto(&model.Document{}, nil); got.GetWormRetainUntil() != nil {
		t.Fatalf("worm_retain_until = %v, want none", got.GetWormRetainUntil())
	}
}
