package scanner

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"testing"
)

// officeZip builds a ZIP laid out the way a writer lays out an Office file.
// The first entries are incompressible enough to push the rest of the archive
// well past the head a magic-byte check usually sees.
func officeZip(t *testing.T, names ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range names {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		noise := make([]byte, 400)
		if _, err := rand.Read(noise); err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(hex.EncodeToString(noise))); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const (
	docxMIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	xlsxMIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	pptxMIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
)

// Word writes [Content_Types].xml, _rels/.rels, then word/...: the third entry,
// where the library looks, sits far past the 262 bytes the old check passed it.
func TestDetectContent_RealOfficeLayouts(t *testing.T) {
	cases := []struct {
		name  string
		parts []string
		mime  string
		ext   string
	}{
		{"word", []string{"[Content_Types].xml", "_rels/.rels", "word/document.xml"}, docxMIME, ".docx"},
		{"excel", []string{"[Content_Types].xml", "_rels/.rels", "xl/workbook.xml"}, xlsxMIME, ".xlsx"},
		{"powerpoint", []string{"[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml"}, pptxMIME, ".pptx"},
		// LibreOffice puts the document well behind the entries the library walks.
		{"libreoffice", []string{"_rels/.rels", "docProps/app.xml", "docProps/core.xml", "customXml/item1.xml", "theme/theme1.xml", "word/document.xml", "[Content_Types].xml"}, docxMIME, ".docx"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := DetectContent(officeZip(t, tc.parts...))
			if !got.IsKnown || got.MIME != tc.mime || got.Extension != tc.ext {
				t.Fatalf("got %+v, want %s", got, tc.mime)
			}
		})
	}
}

func TestDetectContent_PlainZipStaysAZip(t *testing.T) {
	got := DetectContent(officeZip(t, "readme.txt", "photos/a.jpg"))
	if got.MIME != "application/zip" {
		t.Fatalf("got %+v", got)
	}
}

// A renamed .zip that happens to hold a word/ folder is still not a document.
func TestDetectContent_NeedsContentTypesToBeOffice(t *testing.T) {
	got := DetectContent(officeZip(t, "a.txt", "b.txt", "c.txt", "word/document.xml"))
	if got.MIME != "application/zip" {
		t.Fatalf("got %+v", got)
	}
}

func TestDetectContent_OtherTypesUnchanged(t *testing.T) {
	if got := DetectContent([]byte("%PDF-1.7\nrest of the file")); got.MIME != "application/pdf" {
		t.Fatalf("pdf: %+v", got)
	}
	if got := DetectContent([]byte("just a text file")); got.IsKnown {
		t.Fatalf("text: %+v", got)
	}
	if got := DetectContent(nil); got.IsKnown {
		t.Fatalf("empty: %+v", got)
	}
}

// The allowlist judges what the bytes are, except where the bytes can only say
// "ZIP" or "OLE" for a format the library has no signature of its own for.
func TestEffectiveMIME(t *testing.T) {
	zipped := DetectedType{Extension: ".zip", MIME: "application/zip", IsKnown: true}
	docx := DetectedType{Extension: ".docx", MIME: docxMIME, IsKnown: true}
	png := DetectedType{Extension: ".png", MIME: "image/png", IsKnown: true}
	ole := DetectedType{Extension: ".doc", MIME: "application/msword", IsKnown: true}
	const odt = "application/vnd.oasis.opendocument.text"
	const docm = "application/vnd.ms-word.document.macroEnabled.12"

	cases := []struct {
		name     string
		declared string
		filename string
		detected DetectedType
		want     string
	}{
		{"nothing detected", "text/plain", "a.txt", DetectedType{}, "text/plain"},
		{"detected wins", "application/pdf", "a.pdf", png, "image/png"},
		{"odt is a zip", odt, "a.odt", zipped, odt},
		{"docm reads as docx", docm, "a.docm", docx, docm},
		{"a zip named .pdf", "application/pdf", "a.pdf", zipped, "application/zip"},
		{"a zip named .txt", "text/plain", "a.txt", zipped, "application/zip"},
		{"a zip named .docx", docxMIME, "a.docx", zipped, "application/zip"},
		{"a png named .odt", odt, "a.odt", png, "image/png"},
		// The name opens the container door; the declared type must still be
		// one a container can hold, never one with a signature of its own.
		{"a zip named .odt, declared pdf", "application/pdf", "x.odt", zipped, "application/zip"},
		{"a zip named .odt, declared png", "image/png", "x.odt", zipped, "application/zip"},
		{"a zip named .odt, declared text", "text/plain", "x.odt", zipped, "application/zip"},
		{"a docx named .docm, declared pdf", "application/pdf", "x.docm", docx, docxMIME},
		{"an ole file named .msg, declared pdf", "application/pdf", "x.msg", ole, ole.MIME},
		{"a zip named .odt, declared nothing", "", "x.odt", zipped, "application/zip"},
		// Everything a container format really declares keeps working.
		{"ods", "application/vnd.oasis.opendocument.spreadsheet", "a.ods", zipped, "application/vnd.oasis.opendocument.spreadsheet"},
		{"upper case and a parameter", "Application/Vnd.Oasis.Opendocument.Text; charset=binary", "a.odt", zipped, "Application/Vnd.Oasis.Opendocument.Text; charset=binary"},
		{"vsdx", "application/vnd.ms-visio.drawing.main+xml", "a.vsdx", zipped, "application/vnd.ms-visio.drawing.main+xml"},
		{"xps", "application/vnd.ms-xpsdocument", "a.xps", zipped, "application/vnd.ms-xpsdocument"},
		{"oxps", "application/oxps", "a.oxps", zipped, "application/oxps"},
		{"pages", "application/vnd.apple.pages", "a.pages", zipped, "application/vnd.apple.pages"},
		{"numbers", "application/x-iwork-numbers-sffnumbers", "a.numbers", zipped, "application/x-iwork-numbers-sffnumbers"},
		{"kmz", "application/vnd.google-earth.kmz", "a.kmz", zipped, "application/vnd.google-earth.kmz"},
		{"xlsm", "application/vnd.ms-excel.sheet.macroEnabled.12", "a.xlsm", zipped, "application/vnd.ms-excel.sheet.macroEnabled.12"},
		{"dotx", "application/vnd.openxmlformats-officedocument.wordprocessingml.template", "a.dotx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.template"},
		{"dot", "application/msword", "a.dot", ole, "application/msword"},
		{"msg", "application/vnd.ms-outlook", "a.msg", ole, "application/vnd.ms-outlook"},
		{"vsd", "application/vnd.visio", "a.vsd", ole, "application/vnd.visio"},
		{"pub", "application/x-mspublisher", "a.pub", ole, "application/x-mspublisher"},
		{"mpp", "application/vnd.ms-project", "a.mpp", ole, "application/vnd.ms-project"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EffectiveMIME(tc.declared, tc.filename, tc.detected); got != tc.want {
				t.Fatalf("got %s, want %s", got, tc.want)
			}
		})
	}
}

func TestContentExtensionAllowed(t *testing.T) {
	pdf := DetectedType{Extension: ".pdf", MIME: "application/pdf", IsKnown: true}
	png := DetectedType{Extension: ".png", MIME: "image/png", IsKnown: true}
	jpg := DetectedType{Extension: ".jpg", MIME: "image/jpeg", IsKnown: true}
	tif := DetectedType{Extension: ".tif", MIME: "image/tiff", IsKnown: true}
	zipped := DetectedType{Extension: ".zip", MIME: "application/zip", IsKnown: true}
	docx := DetectedType{Extension: ".docx", MIME: docxMIME, IsKnown: true}

	cases := []struct {
		name     string
		allowed  []string
		filename string
		detected DetectedType
		want     bool
	}{
		{"no list configured", nil, "a.pdf", png, true},
		{"the file is what it says", []string{".pdf"}, "a.pdf", pdf, true},
		{"nothing detected", []string{".txt"}, "a.txt", DetectedType{}, true},
		{"a png named .pdf", []string{".pdf"}, "a.pdf", png, false},
		{"a zip named .pdf", []string{".pdf"}, "a.pdf", zipped, false},
		{"a zip named .txt", []string{".txt"}, "a.txt", zipped, false},
		{"misnamed but of an allowed type", []string{".pdf", ".png"}, "a.pdf", png, true},
		{"upper case in the list", []string{".PDF"}, "a.pdf", pdf, true},
		{"entry without its dot", []string{"pdf"}, "a.pdf", pdf, true},
		{"jpeg spelled the long way", []string{".jpeg"}, "a.jpeg", jpg, true},
		{"tiff spelled the long way", []string{".tiff"}, "a.tiff", tif, true},
		{"odt is a zip", []string{".odt"}, "a.odt", zipped, true},
		{"docm reads as docx", []string{".docm"}, "a.docm", docx, true},
		{"vsdx is a zip", []string{".vsdx"}, "a.vsdx", zipped, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ContentExtensionAllowed(tc.allowed, tc.filename, tc.detected); got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}
