package service

import (
	"strings"
	"testing"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/storage/internal/repository"
)

func TestCheckUploadSize(t *testing.T) {
	limit := int64(10 * 1024 * 1024)
	if err := checkUploadSize(&repository.UploadPolicy{}, 1<<40); err != nil {
		t.Fatalf("no limit set: %v", err)
	}
	if err := checkUploadSize(&repository.UploadPolicy{MaxFileSizeBytes: &limit}, limit); err != nil {
		t.Fatalf("exactly the limit: %v", err)
	}
	err := checkUploadSize(&repository.UploadPolicy{MaxFileSizeBytes: &limit}, 15*1024*1024)
	if err == nil {
		t.Fatal("over the limit must be refused")
	}
	ve, ok := err.(*vdmserr.Error)
	if !ok || ve.Kind != vdmserr.KindValidation || ve.Field != "size_bytes" {
		t.Fatalf("err = %#v", err)
	}
	for _, want := range []string{"15 MB", "10 MB"} {
		if !strings.Contains(ve.Message, want) {
			t.Errorf("message %q lacks %q", ve.Message, want)
		}
	}
}

func TestHumanBytes(t *testing.T) {
	cases := map[int64]string{
		512:                     "512 B",
		1024:                    "1 KB",
		1536:                    "1.5 KB",
		10 * 1024 * 1024:        "10 MB",
		25*1024*1024 + 512*1024: "25.5 MB",
		2 * 1024 * 1024 * 1024:  "2 GB",
	}
	for in, want := range cases {
		if got := humanBytes(in); got != want {
			t.Errorf("humanBytes(%d) = %q, want %q", in, got, want)
		}
	}
}
