package pades

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// qa-sealed-2sig.pdf is an unmodified download of the sealed version 2 the
// live stack produced for the QA finding "the verifier cannot read the
// signer's output": one in-person ceremony (signer revision + organizational
// seal) through the DSS sidecar with its dev key, PAdES-B-B. Its only text is
// a throwaway test agreement, so it needs no sanitizing, and sanitizing would
// break the very signatures it exists to exercise.
const qaSealedSHA256 = "915c999a1b4755cbacbc461b93fcfa15a6f55824d097c8f3306d30327dc7daff"

func qaSealed(t *testing.T) []byte {
	t.Helper()
	pdf := readFixture(t, "qa-sealed-2sig.pdf")
	sum := sha256.Sum256(pdf)
	if hex.EncodeToString(sum[:]) != qaSealedSHA256 {
		t.Fatal("fixture differs from the bytes the signer produced")
	}
	return pdf
}

func TestVerify_RealSealRoundTrip(t *testing.T) {
	rep := validate(t, qaSealed(t))
	if rep.SignatureCount != 2 {
		t.Fatalf("SignatureCount = %d, want the signer revision and the seal", rep.SignatureCount)
	}
	requireAllTamperEvident(t, rep)
	for _, s := range rep.Signatures {
		if s.ChainValid {
			t.Errorf("%s: the dev key is self-signed, its chain must not read as valid", s.SignerName)
		}
		if s.CertStatus == StatusValid {
			t.Errorf("%s: cert status must not read valid without any trust evidence", s.SignerName)
		}
	}
}

// One flipped byte in the signed range: the digest no longer matches, and
// that is exactly the "modified after signing" state the report's
// TamperEvident field exists to carry.
func TestVerify_FlippedByteIsTampered(t *testing.T) {
	pdf := qaSealed(t)
	at := bytes.Index(pdf, []byte("SeDoc QA Signing Test Agreement"))
	if at < 0 {
		t.Fatal("no page text in the fixture")
	}
	flipped := bytes.Clone(pdf)
	flipped[at] ^= 0x01

	rep := validate(t, flipped)
	if rep.TamperEvident {
		t.Fatal("document TamperEvident=true after a flipped byte in the signed range")
	}
	if rep.SignatureCount != 2 {
		t.Fatalf("SignatureCount = %d; a tampered signature must still be counted", rep.SignatureCount)
	}
	for i, s := range rep.Signatures {
		if s.TamperEvident || !contains(s.Errors, "digest_mismatch") {
			t.Errorf("signature %d must report the mismatch: %+v", i, s)
		}
	}
}

// A byte flipped inside a signature value leaves the document digest intact
// but breaks the signature over the signed attributes.
func TestVerify_FlippedSignatureValueIsTampered(t *testing.T) {
	pdf := qaSealed(t)
	doc, err := parsePDF(pdf)
	if err != nil {
		t.Fatal(err)
	}
	sig := doc.Signatures[0]
	// Last hex digits of the CMS: the RSA signature value sits at the end.
	at := sig.ContentsStart + 1 + 2*len(sig.Contents) - 4
	flipped := bytes.Clone(pdf)
	if flipped[at] == 'a' {
		flipped[at] = 'b'
	} else {
		flipped[at] = 'a'
	}

	rep := validate(t, flipped)
	if rep.TamperEvident {
		t.Fatalf("document TamperEvident=true with a corrupted signature value: %+v", rep.Signatures)
	}
}

// /Contents sits outside the ByteRange, so corrupting it into something that
// is not hex must not make the signature vanish: a signed PDF whose only
// signature dropped out of the report would read as unsigned.
func TestVerify_UnreadableSignatureIsNotUnsigned(t *testing.T) {
	pdf := qaSealed(t)
	doc, err := parsePDF(pdf)
	if err != nil {
		t.Fatal(err)
	}
	flipped := bytes.Clone(pdf)
	flipped[doc.Signatures[0].ContentsStart+10] = 'z'

	rep := validate(t, flipped)
	if rep.SignatureCount != 2 {
		t.Fatalf("SignatureCount = %d; an unreadable signature must still be counted", rep.SignatureCount)
	}
	if rep.TamperEvident {
		t.Fatal("document TamperEvident=true with an unreadable signature")
	}
}

func TestVerify_UnsignedOriginalReportsNoSignatures(t *testing.T) {
	rep, err := NewVerifier(VerifierOptions{SkipNetworkLookups: true}).Validate(context.Background(), readFixture(t, "base.pdf"))
	if !errors.Is(err, ErrNoSignatures) || !contains(rep.Errors, "no_signatures") {
		t.Fatalf("err=%v errors=%v", err, rep.Errors)
	}
	if rep.SignatureCount != 0 {
		t.Fatalf("SignatureCount = %d", rep.SignatureCount)
	}
}

// PAdES only exists for PDFs. A file that is not one was never signed in this
// sense, and the report must say so rather than look like a broken PDF.
func TestVerify_NonPDFIsNotAPDF(t *testing.T) {
	rep, err := NewVerifier(VerifierOptions{SkipNetworkLookups: true}).Validate(context.Background(), []byte("\xff\xd8\xff\xe0 a jpeg"))
	if !errors.Is(err, ErrNotPDF) {
		t.Fatalf("err = %v, want ErrNotPDF", err)
	}
	if !contains(rep.Errors, "not_a_pdf") {
		t.Fatalf("errors = %v, want not_a_pdf", rep.Errors)
	}
	if rep.SignatureCount != 0 {
		t.Fatalf("SignatureCount = %d", rep.SignatureCount)
	}
}

// The web client reads the report as snake_case (web/src/api/signatures.ts).
// With Go's default field names every field came through undefined, and the
// badge read `!tamper_evident` as "Tampered after signing" for any file.
func TestReport_JSONMatchesTheWebClient(t *testing.T) {
	raw, err := json.Marshal(validate(t, qaSealed(t)))
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"signature_count", "signatures", "ltv_enabled", "tamper_evident", "parsed_at"} {
		if _, ok := doc[k]; !ok {
			t.Errorf("report JSON has no %q: %s", k, raw)
		}
	}
	sigs, _ := doc["signatures"].([]any)
	if len(sigs) != 2 {
		t.Fatalf("signatures = %v", doc["signatures"])
	}
	sig, _ := sigs[0].(map[string]any)
	for _, k := range []string{"signer_name", "level", "cert_status", "chain_valid", "timestamp_valid", "tamper_evident"} {
		if _, ok := sig[k]; !ok {
			t.Errorf("signature JSON has no %q: %v", k, sig)
		}
	}
	if _, ok := sig["signed_at"]; ok {
		t.Errorf("an unknown signing time must be absent, not year 1: %v", sig["signed_at"])
	}
}

// A CMS whose DER ends in a zero byte must survive the trailing-padding trim.
// The last byte of a raw RSA signature is zero once in 256 signatures, and
// trimming it truncated the DER, so such a signature could not be parsed.
func TestParser_ContentsKeepsTrailingZeroByteOfDER(t *testing.T) {
	der := []byte{0x30, 0x03, 0x04, 0x01, 0x00} // SEQUENCE { OCTET STRING 00 }
	padded := hex.EncodeToString(der) + strings.Repeat("0", 64)
	dict := []byte("<< /Type /Sig /ByteRange [0 1 2 3] /Contents <" + padded + "> >>")
	blk, err := parseSigDict(dict, 0, len(dict))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(blk.Contents, der) {
		t.Fatalf("Contents = %x, want %x", blk.Contents, der)
	}
}

// PDF allows whitespace anywhere inside a hex string.
func TestParser_ContentsToleratesWhitespaceInHex(t *testing.T) {
	dict := []byte("<< /Type /Sig /ByteRange [0 1 2 3] /Contents <30 03\n0401 ff00> >>")
	blk, err := parseSigDict(dict, 0, len(dict))
	if err != nil {
		t.Fatal(err)
	}
	if want := []byte{0x30, 0x03, 0x04, 0x01, 0xff}; !bytes.Equal(blk.Contents, want) {
		t.Fatalf("Contents = %x, want %x", blk.Contents, want)
	}
}
