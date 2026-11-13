package service

import (
	"context"
	"crypto/x509"
	"fmt"
	"os"

	"github.com/aieera/sedoc/services/signature/internal/pades"
)

// ConfigurePAdES sets the PAdES verifier's options (ADR 0072): main.go calls
// it once at start, before serving, with the deployment's trust roots.
func (s *Service) ConfigurePAdES(opts pades.VerifierOptions) {
	s.padesVerifier = pades.NewVerifier(opts)
}

// LoadPAdESTrustRoots reads the PEM bundle at path (SEDOC_PADES_TRUST_ROOTS):
// the trust anchors added to the system roots. An empty path configures none;
// a path that cannot be read, or a bundle that is not only certificates, is an
// error, so a deployment that asked for trust roots never silently runs
// without them.
func LoadPAdESTrustRoots(path string) ([]*x509.Certificate, error) {
	if path == "" {
		return nil, nil
	}
	b, err := os.ReadFile(path) // #nosec G304 -- operator-configured path
	if err != nil {
		return nil, fmt.Errorf("pades trust roots: %w", err)
	}
	return pades.LoadTrustRoots(b)
}

// VerifyVersion validates a stored document version (ADR 0072). The bytes
// are read from the document service's decrypt path as actor, so its view
// check applies: nothing is validated that the caller could not open. A
// version's bytes never change, but the report also depends on the clock
// (certificate expiry) and on live revocation answers, so it is computed per
// call; the web client caches it per version.
func (s *Service) VerifyVersion(ctx context.Context, actor Actor, documentID, versionID string) (*pades.Report, error) {
	pdf, err := s.versionBytes(ctx, actor, documentID, versionID)
	if err != nil {
		return nil, err
	}
	return s.VerifyPDF(ctx, pdf)
}
