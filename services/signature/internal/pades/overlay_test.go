package pades

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
)

// Owner decision 6 (QA hand-back 2026-11-07): an incremental update after
// signing that adds an unsigned signature field with a visible appearance can
// paint anything over the signed page, and the verifier used to read the
// document as intact, because /Annots and /Fields may grow by signature
// fields. That is its own state in the report, "changed after signing: a
// visible signature field was added", never intact. A later signer's own
// field, signed by that signer, stays allowed.

const overlayCode = "visible_field_added_after_signing"

// overlayAP is a form XObject that paints a white box with new text: what an
// attacker draws over the signed page.
const overlayAP = "<< /Type /XObject /Subtype /Form /BBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Length 68 >>\n" +
	"stream\n1 1 1 rg 0 0 300 200 re f BT /F1 24 Tf 20 100 Td (Pay 900 EUR) Tj ET\nendstream"

// emptyAP is an appearance that draws nothing: what an empty placeholder for
// a later signer carries (PDFBox writes one for an invisible signature).
const emptyAP = "<< /Type /XObject /Subtype /Form /BBox [0 0 300 200] /Length 0 >>\nstream\n\nendstream"

// visibleField is a signature field widget with an appearance and a real
// rectangle, signed by /V when v is not empty.
func visibleField(name, v string) string {
	f := "<< /FT /Sig /Type /Annot /Subtype /Widget /F 4 /T (" + name + ") /P 3 0 R /Rect [0 0 300 200] /AP << /N 19 0 R >>"
	if v != "" {
		f += " /V " + v
	}
	return f + " >>"
}

// ceremonyPage is the latest page object of ceremony-3sig.pdf with annots.
func ceremonyPage(annots string) string {
	return "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> " +
		"/Contents 4 0 R /Annots [" + annots + "] >>"
}

func ceremonyCatalogWith(fields string) string {
	return "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [" + fields + "] /SigFlags 3 >> >>"
}

// requireOverlay asserts the distinct state: every signature reports the
// added field (and nothing else after it), and the document says so too.
func requireOverlay(t *testing.T, pdf []byte) {
	t.Helper()
	rep := validate(t, pdf)
	if rep.TamperEvident {
		t.Fatal("document TamperEvident=true after a visible signature field was added")
	}
	if !contains(rep.Errors, overlayCode) {
		t.Errorf("document errors = %v, want %s", rep.Errors, overlayCode)
	}
	for i, s := range rep.Signatures {
		if s.TamperEvident || !contains(s.Errors, overlayCode) {
			t.Errorf("signature %d must report the added field: %+v", i, s)
		}
		if contains(s.Errors, "bytes_after_signature") {
			t.Errorf("signature %d reads as some other change: %v", i, s.Errors)
		}
	}
}

func TestVerify_VisibleUnsignedFieldAddedAfterSigning(t *testing.T) {
	// The tester's sealed document from the live stack: signer revision and
	// organizational seal, then the attack.
	t.Run("real seal", func(t *testing.T) {
		sealed := qaSealed(t)
		requireOverlay(t, appendIncrement(sealed, map[int]string{
			1: "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 10 0 R 14 0 R] /SigFlags 3 >> >>",
			3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> " +
				"/Annots [6 0 R 10 0 R 14 0 R] >>",
			14: strings.Replace(visibleField("Signature3", ""), "19 0 R", "15 0 R", 1),
			15: overlayAP,
		}, "", "1 0 R"))
	})

	ceremony := readFixture(t, "ceremony-3sig.pdf")
	for name, objs := range map[string]map[int]string{
		"field added to the page and the form": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: visibleField("Signature4", ""), 19: overlayAP,
		},
		"field added to the page only": {
			3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"), 18: visibleField("Signature4", ""), 19: overlayAP,
		},
		"field added to the form only": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 18: visibleField("Signature4", ""), 19: overlayAP,
		},
		"new widget of an already signed field": {
			3:  ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: "<< /Type /Annot /Subtype /Widget /Parent 6 0 R /P 3 0 R /Rect [0 0 300 200] /AP << /N 19 0 R >> >>",
			19: overlayAP,
		},
		"field claims an earlier signature as its value": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: visibleField("Signature4", "7 0 R"), 19: overlayAP,
		},
		"field claims a value that is no signature": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: visibleField("Signature4", "20 0 R"), 19: overlayAP, 20: "<< /Type /Sig /Filter /Adobe.PPKLite >>",
		},
		"empty normal appearance, painting rollover": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: "<< /FT /Sig /Type /Annot /Subtype /Widget /T (Signature4) /P 3 0 R /Rect [0 0 300 200] /AP << /N 20 0 R /R 19 0 R >> >>",
			19: overlayAP, 20: emptyAP,
		},
		"appearance states, one of them painting": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: "<< /FT /Sig /Type /Annot /Subtype /Widget /T (Signature4) /P 3 0 R /Rect [0 0 300 200] /AP << /N << /Off 20 0 R /On 19 0 R >> >> >>",
			19: overlayAP, 20: emptyAP,
		},
		"field without a rectangle": {
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: "<< /FT /Sig /Type /Annot /Subtype /Widget /T (Signature4) /P 3 0 R /AP << /N 19 0 R >> >>", 19: overlayAP,
		},
	} {
		t.Run(name, func(t *testing.T) {
			requireOverlay(t, appendIncrement(ceremony, objs, "", "1 0 R"))
		})
	}

	// An empty placeholder first, its appearance in a later update: the
	// latest definition is what a viewer paints.
	t.Run("placeholder given an appearance later", func(t *testing.T) {
		step1 := appendIncrement(ceremony, map[int]string{
			1:  ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"),
			3:  ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			18: "<< /FT /Sig /Type /Annot /Subtype /Widget /F 132 /T (Signature4) /P 3 0 R /Rect [0 0 0 0] >>",
		}, "", "1 0 R")
		requireAllTamperEvident(t, validate(t, step1))
		requireOverlay(t, appendIncrement(step1, map[int]string{18: visibleField("Signature4", ""), 19: overlayAP}, "", "1 0 R"))
	})

	// The overlay is only the verdict when it is the only change: anything
	// else after signing still reads as the general modification.
	t.Run("together with a content rewrite", func(t *testing.T) {
		dict, body := obj4(t, ceremony)
		pdf := appendIncrement(ceremony, map[int]string{
			1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
			4:  dict + "\nstream\n" + strings.Replace(body, "100", "900", 1) + "\nendstream",
			18: visibleField("Signature4", ""), 19: overlayAP,
		}, "", "1 0 R")
		rep := validate(t, pdf)
		for i, s := range rep.Signatures {
			if s.TamperEvident || !contains(s.Errors, "bytes_after_signature") || contains(s.Errors, overlayCode) {
				t.Errorf("signature %d must read as modified: %v", i, s.Errors)
			}
		}
		if contains(rep.Errors, overlayCode) {
			t.Errorf("document errors = %v", rep.Errors)
		}
	})
}

// A field that was empty when the document was signed may be signed later,
// never painted over unsigned.
func TestVerify_SignedPlaceholderGivenAnAppearanceUnsigned(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	// The placeholder is part of what the fourth (fake-CMS) signature
	// covers; the update after it paints it without signing it.
	withPlaceholder := appendSignedIncrement(t, ceremony, map[int]string{
		1:  ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R 20 0 R"),
		3:  ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R 20 0 R"),
		18: "<< /FT /Sig /Type /Annot /Subtype /Widget /F 132 /T (Signature4) /P 3 0 R /Rect [0 0 0 0] /V 21 0 R >>",
		20: "<< /FT /Sig /Type /Annot /Subtype /Widget /F 132 /T (Signature5) /P 3 0 R /Rect [0 0 0 0] >>",
	}, 21)
	pdf := appendIncrement(withPlaceholder, map[int]string{
		20: strings.Replace(visibleField("Signature5", ""), "19 0 R", "22 0 R", 1),
		22: overlayAP,
	}, "", "1 0 R")
	rep := validate(t, pdf)
	sigs := sigsByCoverage(t, pdf, rep)
	if len(sigs) != 4 {
		t.Fatalf("signatures = %d", len(sigs))
	}
	if s := sigs[3]; s.TamperEvident || !contains(s.Errors, overlayCode) {
		t.Errorf("the signature over the empty field must report it painted afterwards: %+v", s)
	}
}

// A second signer's own visible field, signed by that signer in the same
// update, is not an overlay: it is a signature, and it is reported as one.
func TestVerify_LaterSignedVisibleFieldIsNotAnOverlay(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	pdf := appendSignedIncrement(t, ceremony, map[int]string{
		1:  ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"),
		3:  ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
		18: visibleField("Signature4", "20 0 R"),
		19: overlayAP,
	}, 20)
	rep := validate(t, pdf)
	sigs := sigsByCoverage(t, pdf, rep)
	if len(sigs) != 4 {
		t.Fatalf("signatures = %d, want the ceremony's three and the new one", len(sigs))
	}
	for i, s := range sigs[:3] {
		if !s.TamperEvident || contains(s.Errors, overlayCode) || contains(s.Errors, "bytes_after_signature") {
			t.Errorf("ceremony signature %d must stay intact under a later signed field: %+v", i, s)
		}
	}
	if contains(rep.Errors, overlayCode) {
		t.Errorf("document errors = %v", rep.Errors)
	}
	// The new signature's CMS is a placeholder: it is reported as broken,
	// which is that signature's own verdict, not an overlay.
	if s := sigs[3]; s.TamperEvident || !contains(s.Errors, "cms_invalid") || contains(s.Errors, overlayCode) {
		t.Errorf("new signature: %+v", s)
	}
}

// An empty placeholder for a later signer (no appearance, zero rectangle) is
// still allowed after signing.
func TestVerify_InvisiblePlaceholderFieldStaysIntact(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	for name, field := range map[string]string{
		"no appearance":  "<< /FT /Sig /Type /Annot /Subtype /Widget /F 132 /T (Signature4) /P 3 0 R /Rect [0 0 300 200] >>",
		"zero rectangle": "<< /FT /Sig /Type /Annot /Subtype /Widget /F 132 /T (Signature4) /P 3 0 R /Rect [10 10 10 10] /AP << /N 19 0 R >> >>",
		// A blank placeholder with a real rectangle, as an authoring tool
		// leaves for the next signer: its appearance draws nothing.
		"empty appearance": "<< /FT /Sig /Type /Annot /Subtype /Widget /F 4 /T (Signature4) /P 3 0 R /Rect [0 0 300 200] /AP << /N 20 0 R >> >>",
	} {
		t.Run(name, func(t *testing.T) {
			requireAllTamperEvident(t, validate(t, appendIncrement(ceremony, map[int]string{
				1: ceremonyCatalogWith("6 0 R 10 0 R 14 0 R 18 0 R"), 3: ceremonyPage("6 0 R 10 0 R 14 0 R 18 0 R"),
				18: field, 19: overlayAP, 20: emptyAP,
			}, "", "1 0 R")))
		})
	}
}

// appendSignedIncrement appends an update holding objs plus a signature
// dictionary sigNum whose ByteRange covers the whole new file except its own
// /Contents, the layout a real signer writes. The CMS inside is a
// placeholder: these tests are about what the earlier signatures say about
// the update, not about the new signature's own cryptography.
func appendSignedIncrement(t *testing.T, pdf []byte, objs map[int]string, sigNum int) []byte {
	t.Helper()
	const placeholder = "/ByteRange [0 0000000000 0000000000 0000000000]"
	all := map[int]string{sigNum: "<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached " +
		placeholder + " /Contents <" + strings.Repeat("ab", 64) + "> >>"}
	for n, body := range objs {
		all[n] = body
	}
	out := appendIncrement(pdf, all, "", "1 0 R")
	head := bytes.LastIndex(out, []byte(fmt.Sprintf("\n%d 0 obj\n", sigNum)))
	at := bytes.Index(out[head:], []byte(placeholder))
	lt := bytes.Index(out[head:], []byte("/Contents <"))
	if head < 0 || at < 0 || lt < 0 {
		t.Fatal("signature dictionary not written")
	}
	at, lt = head+at, head+lt+len("/Contents ")
	gt := lt + bytes.IndexByte(out[lt:], '>') + 1
	br := fmt.Sprintf("/ByteRange [0 %010d %010d %010d]", lt, gt, len(out)-gt)
	if len(br) != len(placeholder) {
		t.Fatal("ByteRange does not fit its placeholder")
	}
	copy(out[at:], br)
	return out
}
