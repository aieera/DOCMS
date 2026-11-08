// Server-seal pipeline (ADR 0025 / Wave 9.2b).
//
// SealVersion takes an existing document version, fetches its decrypted PDF
// bytes from the document service, applies an organizational PAdES seal via
// the configured Signer (the DSS sidecar in prod), and ingests the result as
// a new version. It is the bridge that finally makes the signer produce a
// durable signed artifact — invoked both by the internal seal endpoint and
// (Wave 9.2b cont.) the workflow signature-completed consumer.
package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/services/signature/internal/model"
	"github.com/aieera/sedoc/services/signature/internal/signer"
)

// maxCeremonySigners caps the number of per-signer PAdES revisions so a
// pathological signer list can't blow up memory / the sidecar with an
// ever-growing PDF.
const maxCeremonySigners = 50

// maxSealPDF caps the bytes we'll pull from the decrypt-stream — a guard
// against a malformed/huge response wedging the sealer.
const maxSealPDF = 200 << 20 // 200 MB

// ErrSealLevelDowngraded: the signer returned a lower PAdES level than
// the sealer requested (the configured SEDOC_SEAL_LEVEL). The DSS sidecar
// silently falls back to PAdES-B-B when it has no TSA; such a seal must
// fail rather than persist a lower-level artifact.
var ErrSealLevelDowngraded = errors.New("seal: signer returned a lower PAdES level than requested")

// padesRank orders the baseline levels; unknown levels rank 0.
var padesRank = map[signer.Level]int{
	signer.LevelBB: 1, signer.LevelBT: 2, signer.LevelBLT: 3, signer.LevelBLTA: 4,
}

// requireLevel fails when got is below requested (or unrecognized).
func requireLevel(requested, got signer.Level) error {
	if padesRank[got] == 0 || padesRank[got] < padesRank[requested] {
		return fmt.Errorf("%w: requested %s, got %q", ErrSealLevelDowngraded, requested, got)
	}
	return nil
}

// internalServiceKeyHeader mirrors pkg/middleware.InternalServiceKeyHeader;
// duplicated here to avoid the service layer depending on the HTTP middleware.
const internalServiceKeyHeader = "X-Internal-Service-Key"

// Sealer holds the server-seal dependencies. Constructed by AddSealer.
type Sealer struct {
	signer        signer.Signer
	ingest        *ingestPipeline
	docHTTPBase   string // e.g. http://document:8080
	internalKey   string // SEDOC_INTERNAL_API_KEY
	gatewaySecret string // SEDOC_GATEWAY_SECRET — satisfies the document service's gateway-sig check on the direct (non-gateway) fetch
	// tsaURL is the RFC3161 timestamp authority. REQUIRED for PAdES-B-LT/LTV —
	// without it the DSS sidecar silently downgrades to B-B (no LTV), so the
	// "valid PAdES-LTV" DoD depends on this being set (SIGNER_TSA_URL).
	tsaURL     string
	httpClient *http.Client
	// level is the PAdES level every seal requests and requires
	// (SEDOC_SEAL_LEVEL, validated by ParseSealLevel at startup).
	level signer.Level
}

// requestedLevel is the configured seal level; B-LT when unset (tests
// that build a Sealer directly).
func (sl *Sealer) requestedLevel() signer.Level {
	if sl.level == "" {
		return signer.LevelBLT
	}
	return sl.level
}

// ParseSealLevel validates SEDOC_SEAL_LEVEL at startup. Values: B-B, B-T,
// B-LT (default). B-T and B-LT need a timestamp authority, so without
// SIGNER_TSA_URL they are a startup error rather than a failure of every
// seal; B-B (no timestamp, no LTV) must be configured explicitly.
func ParseSealLevel(value, tsaURL string) (signer.Level, error) {
	var lvl signer.Level
	switch value {
	case "", "B-LT":
		lvl = signer.LevelBLT
	case "B-T":
		lvl = signer.LevelBT
	case "B-B":
		lvl = signer.LevelBB
	default:
		return "", fmt.Errorf("SEDOC_SEAL_LEVEL=%q: must be B-B, B-T or B-LT", value)
	}
	if lvl != signer.LevelBB && strings.TrimSpace(tsaURL) == "" {
		return "", fmt.Errorf("SEDOC_SEAL_LEVEL=%s (%s) needs a timestamp authority: set SIGNER_TSA_URL, "+
			"or set SEDOC_SEAL_LEVEL=B-B explicitly to seal without timestamp or LTV material", orBLT(value), lvl)
	}
	return lvl, nil
}

func orBLT(v string) string {
	if v == "" {
		return "B-LT (default)"
	}
	return v
}

// AddSealer wires the server-seal pipeline. main.go calls this when a Signer
// is configured (SEDOC_SIGNER) and the document HTTP base + internal key are
// present; otherwise SealVersion returns "not configured".
//
// level is the validated SEDOC_SEAL_LEVEL (see ParseSealLevel).
func (s *Service) AddSealer(sgnr signer.Signer, docHTTPBase, internalKey, gatewaySecret, tsaURL string, level signer.Level) {
	s.sealer = &Sealer{
		signer:        sgnr,
		ingest:        s.ingest,
		docHTTPBase:   docHTTPBase,
		internalKey:   internalKey,
		gatewaySecret: gatewaySecret,
		tsaURL:        tsaURL,
		httpClient:    &http.Client{Timeout: 90 * time.Second},
		level:         level,
	}
}

// SealResult is what SealVersion returns.
type SealResult struct {
	NewVersionID string
	Level        string
	Fingerprint  string
}

// SealVersion fetches (documentID, versionID)'s decrypted PDF, server-seals it,
// and ingests the sealed bytes as a new version. signerName/reason populate the
// PAdES signerInfo. Returns the new version id.
func (s *Service) SealVersion(ctx context.Context, tenantID, documentID, versionID, userID, signerName, reason string) (*SealResult, error) {
	if s.sealer == nil || s.sealer.signer == nil {
		return nil, errors.New("seal: signer not configured")
	}
	if s.sealer.ingest == nil {
		return nil, errors.New("seal: ingest pipeline not configured")
	}
	if signerName == "" {
		signerName = "SeDoc Organizational Seal"
	}

	pdf, err := s.sealer.fetchVersionPDF(ctx, tenantID, documentID, versionID)
	if err != nil {
		return nil, fmt.Errorf("seal fetch: %w", err)
	}
	if !isPDF(pdf) {
		return nil, ErrNotSealable
	}

	// Resolve the residency region BEFORE signing — fail closed if the
	// document's region_pin can't be honored, rather than sealing bytes
	// we'd then have to write to a default region (residency breach).
	region, err := s.sealer.ingest.ResolveRegionOrFail(ctx, tenantID, documentID)
	if err != nil {
		return nil, fmt.Errorf("seal region: %w", err)
	}

	resp, err := s.sealer.signer.Sign(ctx, signer.Request{
		PDFBytes:   pdf,
		SignerName: signerName,
		Reason:     reason,
		Mode:       signer.ModeServerHSM,
		// The DSS sidecar signs with its configured server key; KMSAlias is
		// required by validateCommon and (in KMS-backed deployments) selects
		// the per-tenant signing key.
		KMSAlias: "tenant-seal:" + tenantID,
		// The configured SEDOC_SEAL_LEVEL; anything lower coming back
		// (the sidecar falls back to B-B when it has no TSA) is refused.
		Level:  s.sealer.requestedLevel(),
		TSAURL: s.sealer.tsaURL, // needed for B-T / B-LT
	})
	if err != nil {
		return nil, fmt.Errorf("seal sign: %w", err)
	}
	if requireErr := requireLevel(s.sealer.requestedLevel(), resp.Level); requireErr != nil {
		return nil, requireErr
	}

	newVer, _, err := s.sealer.ingest.PutAndCreateVersion(ctx, PutSignedBlobInput{
		TenantID:        tenantID,
		UserID:          userID,
		Filename:        "sealed.pdf",
		MimeType:        "application/pdf",
		Bytes:           resp.PDFBytes,
		RegionPin:       region,
		DocumentID:      documentID,
		SourceVersionID: versionID,
	}, documentID, userID, "Server seal ("+string(resp.Level)+")")
	if err != nil {
		return nil, fmt.Errorf("seal ingest: %w", err)
	}

	// Signed-version lineage is now persisted (PutAndCreateVersion also fires
	// dms.version.uploaded.v1). Emit the signature-specific dms.signature.applied.v1
	// so signature consumers learn a PAdES seal was applied to produce newVer.
	s.emitSignatureApplied(ctx, tenantID, documentID, newVer, userID, signerName, reason, string(resp.Level), resp.Fingerprint)

	return &SealResult{NewVersionID: newVer, Level: string(resp.Level), Fingerprint: resp.Fingerprint}, nil
}

// CeremonySigner is one signer's attribution for a per-signer PAdES revision.
type CeremonySigner struct {
	Name      string
	Email     string
	Reason    string
	FieldName string
}

// SealCeremony materialises a completed signing ceremony as REAL cryptographic
// PAdES revisions: it fetches the original PDF, applies one incremental
// PAdES-B-LT revision per signer (attributed via SignerName/reason/field), then
// a final organizational seal, and ingests the result as a single new version.
// So the final PDF carries N+1 valid PAdES-LTV signatures (with a TSA). In
// ModeServerHSM every revision is signed by the tenant/org key and cryptographically
// ATTRIBUTED to the human signer — the SaaS model; true per-signer certificates
// are the QES/TSP path. Falls back to a single org seal when signers is empty.
func (s *Service) SealCeremony(ctx context.Context, tenantID, documentID, versionID, userID string, signers []CeremonySigner) (*SealResult, error) {
	if s.sealer == nil || s.sealer.signer == nil {
		return nil, errors.New("seal: signer not configured")
	}
	if s.sealer.ingest == nil {
		return nil, errors.New("seal: ingest pipeline not configured")
	}
	if len(signers) == 0 {
		return s.SealVersion(ctx, tenantID, documentID, versionID, userID, "SeDoc Organizational Seal", "Envelope completion seal")
	}

	// Residency region resolved + validated up front (fail closed).
	region, err := s.sealer.ingest.ResolveRegionOrFail(ctx, tenantID, documentID)
	if err != nil {
		return nil, fmt.Errorf("ceremony region: %w", err)
	}

	pdf, err := s.sealer.fetchVersionPDF(ctx, tenantID, documentID, versionID)
	if err != nil {
		return nil, fmt.Errorf("seal fetch: %w", err)
	}
	if !isPDF(pdf) {
		return nil, ErrNotSealable
	}

	pdf, level, fingerprint, err := applyCeremonyRevisionsAt(ctx, s.sealer.signer, s.sealer.requestedLevel(), tenantID, s.sealer.tsaURL, pdf, signers)
	if err != nil {
		return nil, err
	}

	newVer, _, err := s.sealer.ingest.PutAndCreateVersion(ctx, PutSignedBlobInput{
		TenantID:        tenantID,
		UserID:          userID,
		Filename:        "signed.pdf",
		MimeType:        "application/pdf",
		Bytes:           pdf,
		RegionPin:       region,
		DocumentID:      documentID,
		SourceVersionID: versionID,
	}, documentID, userID, fmt.Sprintf("Signing ceremony (%d signers, %s)", len(signers), level))
	if err != nil {
		return nil, fmt.Errorf("ceremony ingest: %w", err)
	}
	s.emitSignatureApplied(ctx, tenantID, documentID, newVer, userID, "SeDoc signing ceremony", "ceremony completion", level, fingerprint)
	return &SealResult{NewVersionID: newVer, Level: level, Fingerprint: fingerprint}, nil
}

// applyCeremonyRevisions signs one incremental PAdES-B-LT revision per signer
// (attributed) then a final organizational seal, chaining each Sign's output PDF
// into the next input. Pure w.r.t. I/O (takes the signer + initial bytes),
// so the ordering + chaining is unit-testable with a fake signer. Returns the
// final PDF, the achieved level, and the last fingerprint.
func applyCeremonyRevisions(ctx context.Context, sgnr signer.Signer, tenantID, tsaURL string, pdf []byte, signers []CeremonySigner) ([]byte, string, string, error) {
	return applyCeremonyRevisionsAt(ctx, sgnr, signer.LevelBLT, tenantID, tsaURL, pdf, signers)
}

// applyCeremonyRevisionsAt is applyCeremonyRevisions at a configured level.
func applyCeremonyRevisionsAt(ctx context.Context, sgnr signer.Signer, want signer.Level, tenantID, tsaURL string, pdf []byte, signers []CeremonySigner) (sealed []byte, level, fingerprint string, err error) {
	if len(signers) > maxCeremonySigners {
		return nil, "", "", fmt.Errorf("too many signers (%d > %d)", len(signers), maxCeremonySigners)
	}
	sign := func(name, email, reason, field string) error {
		// Each incremental revision grows the PDF; re-check the ceiling so a
		// long ceremony can't grow the in-memory doc past the fetch cap.
		if len(pdf) > maxSealPDF {
			return fmt.Errorf("signed PDF exceeds %d bytes after prior revisions", maxSealPDF)
		}
		resp, err := sgnr.Sign(ctx, signer.Request{
			PDFBytes:    pdf, // the evolving document — each Sign appends an incremental revision
			SignerName:  name,
			SignerEmail: email,
			Reason:      reason,
			Mode:        signer.ModeServerHSM,
			KMSAlias:    "tenant-seal:" + tenantID,
			Level:       want,
			TSAURL:      tsaURL,
			FieldName:   field,
		})
		if err != nil {
			return err
		}
		if err := requireLevel(want, resp.Level); err != nil {
			return err
		}
		pdf = resp.PDFBytes
		level = string(resp.Level)
		fingerprint = resp.Fingerprint
		return nil
	}
	for i, cs := range signers {
		field := cs.FieldName
		if field == "" {
			field = fmt.Sprintf("Signature_%d", i+1)
		}
		reason := cs.Reason
		if reason == "" {
			reason = "Signed via SeDoc signing ceremony"
		}
		if err := sign(cs.Name, cs.Email, reason, field); err != nil {
			return nil, "", "", fmt.Errorf("per-signer seal (%s): %w", cs.Name, err)
		}
	}
	// Final organizational seal over the fully-signed envelope.
	if err := sign("SeDoc Organizational Seal", "", "Envelope completion seal", "OrgSeal"); err != nil {
		return nil, "", "", fmt.Errorf("org seal: %w", err)
	}
	return pdf, level, fingerprint, nil
}

// ClaimSeal atomically claims the seal for a request (idempotency guard against
// NATS redelivery). Returns true when the caller won the claim.
func (s *Service) ClaimSeal(ctx context.Context, tenantID, requestID string) (bool, error) {
	if requestID == "" {
		return true, nil // no request id (e.g. org-only path) — nothing to dedup on
	}
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return false, err
	}
	var claimed bool
	err = database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		claimed, err = s.repo.ClaimSealTx(ctx, tx, tenantID, requestID)
		return err
	})
	return claimed, err
}

// ReleaseSeal clears the claim so a failed seal can retry on redelivery.
func (s *Service) ReleaseSeal(ctx context.Context, tenantID, requestID string) {
	if requestID == "" {
		return
	}
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return
	}
	if err := database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		return s.repo.ReleaseSealTx(ctx, tx, tenantID, requestID)
	}); err != nil {
		// A failed release means the claim stays held and redeliveries
		// will Ack-skip: the seal is silently dropped. Loud log so an
		// operator can re-trigger it; a claimed_at-with-expiry claim
		// (instead of the terminal sealed_at doubling as the claim) is
		// the durable fix and is tracked as a follow-up.
		s.log.Error().Err(err).Str("request_id", requestID).
			Msg("seal release FAILED — claim still held; seal will not retry without manual intervention")
	}
}

// SealCeremonyForRequest is the claim-guarded, request-driven ceremony seal
// shared by the Temporal workflow's SealCeremony activity (the primary path,
// ADR 0025 Wave 9) and the dms.signature.completed.v1 NATS consumer (the
// fallback). It claims the seal for requestID — the single idempotency guard
// across BOTH triggers plus NATS redelivery, so a ceremony is sealed exactly
// once no matter which path fires first — loads the request's ordered signers,
// and runs SealCeremony (per-signer PAdES-B-LT revisions + final org seal via
// the DSS sidecar, RegionPin enforced inside).
//
// Returns alreadySealed=true (nil result) when another trigger already won the
// claim: the caller treats that as an idempotent success and does nothing.
func (s *Service) SealCeremonyForRequest(ctx context.Context, tenantID, documentID, versionID, initiatedBy, requestID string) (res *SealResult, alreadySealed bool, err error) {
	claimed, cerr := s.ClaimSeal(ctx, tenantID, requestID)
	if cerr != nil {
		return nil, false, fmt.Errorf("claim seal: %w", cerr)
	}
	if !claimed {
		return nil, true, nil
	}
	// Bind the request to the document/version actually being sealed. Signers are
	// loaded from requestID but documentID/versionID arrive independently from the
	// caller; without this check one request's real signers could be minted as
	// PAdES revisions onto an unrelated document. Release the claim on mismatch so
	// a correct trigger can still seal.
	if requestID != "" {
		tenantUUID, perr := uuid.Parse(tenantID)
		if perr != nil {
			return nil, false, perr
		}
		var req *model.SignatureRequest
		lerr := database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
			r, e := s.repo.GetByIDTx(ctx, tx, tenantID, requestID)
			req = r
			return e
		})
		if lerr != nil || req == nil || req.DocumentID != documentID || req.VersionID != versionID {
			rctx, rcancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			s.ReleaseSeal(rctx, tenantID, requestID)
			rcancel()
			if lerr != nil {
				return nil, false, fmt.Errorf("seal: load request: %w", lerr)
			}
			return nil, false, fmt.Errorf("seal: request %s does not match the document/version being sealed", requestID)
		}
	}
	var signers []CeremonySigner
	if requestID != "" {
		if sg, serr := s.CeremonySigners(ctx, tenantID, requestID); serr != nil {
			s.log.Warn().Err(serr).Str("request_id", requestID).
				Msg("seal: could not load signers; falling back to org seal")
		} else {
			signers = sg
		}
	}
	res, err = s.SealCeremony(ctx, tenantID, documentID, versionID, initiatedBy, signers)
	if err != nil {
		// Release the claim (on a cancellation-detached ctx) so the other
		// trigger or a retry can re-attempt rather than Ack-skipping a seal
		// that never happened.
		rctx, rcancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		s.ReleaseSeal(rctx, tenantID, requestID)
		rcancel()
		return nil, false, err
	}
	return res, false, nil
}

// CeremonySigners loads the ordered, non-cc signers of a request for
// per-signer sealing (name/email/reason/field). Only actual signers + witnesses
// materialise as PAdES revisions; cc/approver roles don't.
func (s *Service) CeremonySigners(ctx context.Context, tenantID, requestID string) ([]CeremonySigner, error) {
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return nil, err
	}
	// Read inside a tenant tx so app.current_tenant is set — the seal consumer
	// runs off a NATS message with no HTTP tenant GUC, and signature_requests is
	// RLS-forced, so a raw pool read would silently return 0 rows and drop us to
	// an org-only seal.
	var req *model.SignatureRequest
	if err := database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		r, e := s.repo.GetByIDTx(ctx, tx, tenantID, requestID)
		req = r
		return e
	}); err != nil {
		return nil, err
	}
	if req == nil {
		return nil, nil
	}
	out := make([]CeremonySigner, 0, len(req.Signers))
	for _, sg := range req.Signers {
		if sg.Role == "cc" || sg.Role == "approver" {
			continue
		}
		out = append(out, CeremonySigner{
			Name:      sg.Name,
			Email:     sg.Email,
			Reason:    "Signed as " + sg.Role,
			FieldName: "Signature_" + sg.ID,
		})
	}
	return out, nil
}

// isPDF reports whether b starts like a PDF; the header is what the sidecar's
// own check keys on.
func isPDF(b []byte) bool { return bytes.HasPrefix(b, []byte("%PDF-")) }

// fetchVersionPDF GETs the document service's decrypt-stream endpoint as a
// trusted internal service and returns the decrypted bytes.
func (sl *Sealer) fetchVersionPDF(ctx context.Context, tenantID, documentID, versionID string) ([]byte, error) {
	url := fmt.Sprintf("%s/api/v1/documents/%s/versions/%s/decrypt-stream",
		sl.docHTTPBase, documentID, versionID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set(internalServiceKeyHeader, sl.internalKey)
	req.Header.Set("X-Auth-Tenant-ID", tenantID)
	// The internal-service path requires an explicit known role (DEC-3); the
	// seal reads as the system, the admin role it previously defaulted to.
	req.Header.Set("X-User-Role", "admin")
	if sl.gatewaySecret != "" {
		// The decrypt-stream endpoint sits behind RequireGatewaySignature; on a
		// direct service-to-service call we present the shared secret ourselves.
		req.Header.Set("X-Gateway-Signature", sl.gatewaySecret)
	}

	resp, err := sl.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<10))
		return nil, fmt.Errorf("decrypt-stream %s: status %d: %s", versionID, resp.StatusCode, string(body))
	}
	pdf, err := io.ReadAll(io.LimitReader(resp.Body, maxSealPDF))
	if err != nil {
		return nil, err
	}
	if len(pdf) == 0 {
		return nil, errors.New("decrypt-stream returned no bytes")
	}
	return pdf, nil
}
