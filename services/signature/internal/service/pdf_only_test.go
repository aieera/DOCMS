package service

import "testing"

func TestIsPDFMIME(t *testing.T) {
	for mime, want := range map[string]bool{
		"application/pdf":                 true,
		"Application/PDF":                 true,
		"application/pdf; charset=binary": true,
		" application/x-pdf ":             true,
		"":                                false,
		"image/jpeg":                      false,
		"application/octet-stream":        false,
		"text/plain":                      false,
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document": false,
		"application/pdfx": false,
	} {
		if got := IsPDFMIME(mime); got != want {
			t.Errorf("IsPDFMIME(%q) = %v, want %v", mime, got, want)
		}
	}
}
