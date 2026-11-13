package pades

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"
)

// Owner decision 6: SeDoc's own seals must be able to read "valid". The
// verifier trusted only the OS store, so the server's dev signing key (a
// bare self-signed leaf, "CN=SeDoc Dev Signer", baked into the signer image)
// could never verify. A deployment now configures trust anchors in addition
// to the system roots (SEDOC_PADES_TRUST_ROOTS); trusting one adds that one
// certificate and nothing it did not issue.
//
// The trusted certificate is the one inside qa-sealed-2sig.pdf's signatures:
// the live signer's (the same bytes keytool -exportcert prints from the
// sidecar's keystore; its fingerprint is in docs/runbooks/pades-trust-roots.md).
// It goes through LoadTrustRoots as PEM, the way the deployment reads it.
const liveSignerSHA256 = "075cc4f31dc965282941a8d4a6bf3bf8c165b7aaab36e89f0e1acf4711f34eea"

func trustedSigner(t *testing.T) []*x509.Certificate {
	t.Helper()
	doc, err := parsePDF(qaSealed(t))
	if err != nil {
		t.Fatal(err)
	}
	sig := doc.Signatures[0]
	signed, err := signedBytes(doc.Bytes, sig.ByteRange)
	if err != nil {
		t.Fatal(err)
	}
	cert, _, err := verifyCMS(sig.Contents, signed)
	if err != nil {
		t.Fatal(err)
	}
	if sum := sha256.Sum256(cert.Raw); hex.EncodeToString(sum[:]) != liveSignerSHA256 {
		t.Fatalf("fixture signer is not the live signer: %x", sum)
	}
	certs, err := LoadTrustRoots(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Raw}))
	if err != nil || len(certs) != 1 {
		t.Fatalf("LoadTrustRoots: %d certs, %v", len(certs), err)
	}
	return certs
}

func validateWith(t *testing.T, opts VerifierOptions, pdf []byte) *Report {
	t.Helper()
	opts.SkipNetworkLookups = true
	rep, err := NewVerifier(opts).Validate(context.Background(), pdf)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	return rep
}

func TestVerify_RealSealValidWhenItsSignerIsTrusted(t *testing.T) {
	rep := validateWith(t, VerifierOptions{ExtraRoots: trustedSigner(t)}, qaSealed(t))
	if rep.SignatureCount != 2 || !rep.TamperEvident {
		t.Fatalf("count=%d tamper_evident=%v errors=%v", rep.SignatureCount, rep.TamperEvident, rep.Errors)
	}
	for i, s := range rep.Signatures {
		if !s.ChainValid || s.CertStatus != StatusValid || len(s.Errors) != 0 {
			t.Errorf("signature %d: chain_valid=%v cert_status=%s errors=%v", i, s.ChainValid, s.CertStatus, s.Errors)
		}
		// The signer's certificate is itself the anchor: revocation does
		// not apply to it, and the report says that is why it is valid.
		if !s.TrustAnchor {
			t.Errorf("signature %d: trust_anchor=false", i)
		}
		// B-B: no timestamp, and none is claimed.
		if s.TimestampValid || s.Level != LevelBB {
			t.Errorf("signature %d: level=%s timestamp_valid=%v", i, s.Level, s.TimestampValid)
		}
	}
}

// The bundle trusts what it lists. A seal by any other key still reads
// "signer not verified".
func TestVerify_TrustRootsDoNotTrustOtherSigners(t *testing.T) {
	other, _ := selfSignedLeaf(t, "Someone Else")
	rep := validateWith(t, VerifierOptions{ExtraRoots: []*x509.Certificate{other}}, qaSealed(t))
	for i, s := range rep.Signatures {
		if s.ChainValid || s.CertStatus == StatusValid || s.TrustAnchor {
			t.Errorf("signature %d reads trusted under an unrelated root: %+v", i, s)
		}
	}
}

// A trusted signer does not make a modified document valid.
func TestVerify_TrustedSignerOverModifiedDocumentIsTampered(t *testing.T) {
	ceremonyLike := appendIncrement(qaSealed(t), map[int]string{
		4: "<< /Length 5 >>\nstream\nHELLO\nendstream",
	}, "", "1 0 R")
	rep := validateWith(t, VerifierOptions{ExtraRoots: trustedSigner(t)}, ceremonyLike)
	if rep.TamperEvident {
		t.Fatal("document TamperEvident=true after a content rewrite")
	}
}

// Trusting a bare leaf (what the dev key is: no basicConstraints, no
// keyCertSign) is exactly as wide as that certificate: anything it signs is
// not trusted through it.
func TestWalkChain_TrustedLeafIssuesNothing(t *testing.T) {
	leaf, key := selfSignedLeaf(t, "SeDoc Dev Signer")
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(7), Subject: pkix.Name{CommonName: "minted by the leaf"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature,
	}
	childKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, leaf, &childKey.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	child, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(leaf)
	if ok, _, err := walkChain(child, []*x509.Certificate{child, leaf}, pool, nil, time.Now()); ok || err == nil {
		t.Fatalf("a certificate issued by a trusted leaf verified: ok=%v err=%v", ok, err)
	}
	if ok, anchor, err := walkChain(leaf, []*x509.Certificate{leaf}, pool, nil, time.Now()); !ok || !anchor || err != nil {
		t.Fatalf("the trusted leaf itself: ok=%v anchor=%v err=%v", ok, anchor, err)
	}
}

// A signer issued by a configured CA chains, but with no OCSP responder or
// CRL to ask, its revocation status is genuinely unknown. It is not valid,
// and not "not verified" either: the badge says "revocation not checked".
func TestCertStatus_CAIssuedSignerWithoutRevocationSourceIsUnknown(t *testing.T) {
	fc := newFixtureChain(t, time.Now().Add(-time.Hour), time.Now().Add(24*time.Hour))
	pool := x509.NewCertPool()
	pool.AddCert(fc.issuerCert)
	chain := []*x509.Certificate{fc.leafCert, fc.issuerCert}
	ok, anchor, err := walkChain(fc.leafCert, chain, pool, nil, time.Now())
	if !ok || anchor || err != nil {
		t.Fatalf("walkChain: ok=%v anchor=%v err=%v", ok, anchor, err)
	}
	if got := resolveCertStatus(context.Background(), fc.leafCert, chain, time.Now(), nil, false); got != StatusUnknown {
		t.Fatalf("cert status = %s, want unknown", got)
	}
}

func TestLoadTrustRoots(t *testing.T) {
	leaf, _ := selfSignedLeaf(t, "A")
	other, _ := selfSignedLeaf(t, "B")
	pemOf := func(c *x509.Certificate) string {
		return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: c.Raw}))
	}

	t.Run("a bundle of two", func(t *testing.T) {
		certs, err := LoadTrustRoots([]byte("# comment\n" + pemOf(leaf) + "\n" + pemOf(other)))
		if err != nil || len(certs) != 2 {
			t.Fatalf("certs=%d err=%v", len(certs), err)
		}
	})
	// An empty file (the compose default mounts /dev/null) configures none.
	for _, empty := range []string{"", "\n  \n"} {
		if certs, err := LoadTrustRoots([]byte(empty)); err != nil || len(certs) != 0 {
			t.Fatalf("empty bundle: certs=%d err=%v", len(certs), err)
		}
	}
	for name, bad := range map[string]string{
		// The signer's keystore, or its key, mounted by mistake.
		"a private key":  pemOf(leaf) + "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n",
		"not PEM":        "MIIDWjCCAkKgAwIBAgIJAN0MTH2",
		"a broken cert":  "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n",
		"a request only": "-----BEGIN CERTIFICATE REQUEST-----\nAAAA\n-----END CERTIFICATE REQUEST-----\n",
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := LoadTrustRoots([]byte(bad)); err == nil {
				t.Fatal("LoadTrustRoots accepted it")
			}
		})
	}
}

// The configured roots add to the system store; they never replace it.
func TestNewVerifier_ExtraRootsAddToTheSystemStore(t *testing.T) {
	sys, err := x509.SystemCertPool()
	if err != nil || len(sys.Subjects()) == 0 { //nolint:staticcheck // Subjects: only a count is read
		t.Skip("no system roots on this host")
	}
	v := NewVerifier(VerifierOptions{ExtraRoots: trustedSigner(t)})
	if v.opts.Roots == nil {
		t.Fatal("no pool built")
	}
	got := len(v.opts.Roots.Subjects())               //nolint:staticcheck // Subjects: only a count is read
	if want := len(sys.Subjects()) + 1; got != want { //nolint:staticcheck // Subjects: only a count is read
		t.Fatalf("pool holds %d subjects, want the system's plus one (%d)", got, want)
	}
	if !strings.Contains(trustedSigner(t)[0].Subject.String(), "SeDoc Dev Signer") {
		t.Fatal("fixture is not the dev signer")
	}
}

// selfSignedLeaf mirrors the signer image's keytool certificate: self-signed,
// digitalSignature + nonRepudiation, no basicConstraints.
func selfSignedLeaf(t *testing.T, cn string) (*x509.Certificate, *ecdsa.PrivateKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: cn},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour),
		KeyUsage:    x509.KeyUsageDigitalSignature | x509.KeyUsageContentCommitment,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageEmailProtection},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	c, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	return c, key
}
