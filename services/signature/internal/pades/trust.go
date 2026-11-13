package pades

import (
	"bytes"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
)

// LoadTrustRoots reads a PEM bundle of trust anchors (SEDOC_PADES_TRUST_ROOTS).
// Every block must be a CERTIFICATE: any other block, a private key above
// all, is an error, so a keystore or key mounted by mistake fails the start
// instead of being half-read. Text outside the blocks is ignored, as in the
// system bundles (comments between certificates). An empty file configures
// no anchor; a file with content but no certificate is an error.
func LoadTrustRoots(bundle []byte) ([]*x509.Certificate, error) {
	var out []*x509.Certificate
	rest := bundle
	for {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		if block.Type != "CERTIFICATE" {
			return nil, fmt.Errorf("pades trust roots: a %q block is not a certificate", block.Type)
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("pades trust roots: certificate %d: %w", len(out)+1, err)
		}
		out = append(out, cert)
	}
	if len(out) == 0 && len(bytes.TrimSpace(bundle)) > 0 {
		return nil, errors.New("pades trust roots: no PEM certificate in the bundle")
	}
	return out, nil
}

// withExtraRoots returns roots, or a copy of the OS store when roots is nil,
// with extra added; roots itself when there is nothing to add (nil keeps
// meaning "the OS store" to x509.Verify). The caller's pool is not modified.
func withExtraRoots(roots *x509.CertPool, extra []*x509.Certificate) *x509.CertPool {
	if len(extra) == 0 {
		return roots
	}
	var pool *x509.CertPool
	switch {
	case roots != nil:
		pool = roots.Clone()
	default:
		sys, err := x509.SystemCertPool()
		if err != nil || sys == nil {
			sys = x509.NewCertPool()
		}
		pool = sys
	}
	for _, c := range extra {
		pool.AddCert(c)
	}
	return pool
}
