package service

import (
	"strings"
	"testing"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/storage/internal/repository"
	"github.com/aieera/sedoc/services/storage/internal/scanner"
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

// The type-list exemption of the signing pipeline's copy (see
// TestUploadPolicy_SignedCopyIsNotHeldToTheTypeLists): only a PDF, by its
// declared type and name at initiate and by its bytes at complete.
func TestSignedPDFCopyExemption(t *testing.T) {
	for _, c := range []struct {
		signed         bool
		mime, filename string
		want           bool
	}{
		{true, "application/pdf", "sealed.pdf", true},
		{true, "Application/PDF", "Signed.PDF", true},
		{false, "application/pdf", "sealed.pdf", false},
		{true, "image/png", "sealed.pdf", false},
		{true, "application/pdf", "sealed.png", false},
		{true, "application/pdf", "sealed", false},
	} {
		if got := signedPDFDeclared(c.signed, c.mime, c.filename); got != c.want {
			t.Errorf("signedPDFDeclared(%v, %q, %q) = %v, want %v", c.signed, c.mime, c.filename, got, c.want)
		}
	}
	pdf := scanner.DetectContent([]byte("%PDF-1.7\nbody"))
	png := scanner.DetectContent(append([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, make([]byte, 64)...))
	text := scanner.DetectContent([]byte("plain text"))
	for _, c := range []struct {
		signed   bool
		detected scanner.DetectedType
		want     bool
	}{
		{true, pdf, true},
		{false, pdf, false},
		{true, png, false},
		{true, text, false},
	} {
		if got := signedPDFContent(c.signed, "application/pdf", "sealed.pdf", c.detected); got != c.want {
			t.Errorf("signedPDFContent(%v, %+v) = %v, want %v", c.signed, c.detected, got, c.want)
		}
	}
}
