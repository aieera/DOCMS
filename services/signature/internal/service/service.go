// Package service implements signature business logic: create requests,
// track signer progress, internal PDF signing, external provider integration.
package service

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/esign"
	"github.com/aieera/sedoc/pkg/storage"
	"github.com/aieera/sedoc/pkg/validation"
	"github.com/aieera/sedoc/services/signature/internal/model"
	"github.com/aieera/sedoc/services/signature/internal/pades"
	"github.com/aieera/sedoc/services/signature/internal/repository"
)

type Service struct {
	pool   *pgxpool.Pool
	repo   *repository.Repository
	outbox *database.OutboxRepository
	s3     *storage.S3Client
	log    zerolog.Logger
	// qes is the optional ADR 0070 wiring. nil → QES routes return
	// "not configured". main.go calls AddQES() when SEDOC_QES_*
	// envs resolve to at least one TSP adapter.
	qes *QESConfig
	// esign is the optional ADR 0071 wiring for DocuSign/Adobe Sign.
	// nil → connector routes return "not configured".
	esign *ESignConfig
	// ingest is the post-completion bytes-to-storage hand-off used
	// by both QES (ADR 0070) and the third-party connectors (ADR
	// 0071). nil → completion still flips the request status +
	// emits the outbox event with byte counts; only the new-version
	// hand-off is skipped.
	ingest *ingestPipeline
	// sealer is the optional ADR 0025 server-seal pipeline (fetch a
	// version's decrypted bytes → DSS-sign → ingest a sealed version).
	// nil until main.go calls AddSealer with a configured Signer.
	sealer *Sealer
	// padesVerifier is the lazily-initialized PAdES-LTV validator
	// (ADR 0072). nil-allocated on first VerifyPDF call so callers
	// that never validate don't pay the regex compilation cost.
	padesVerifier *pades.Verifier
	// versionBytesFn reads a document version's bytes as the calling user
	// (DEC-17). Set by AddDocumentFetcher; tests substitute a fake.
	versionBytesFn func(ctx context.Context, actor Actor, documentID, versionID string) ([]byte, error)
	// esignClientFn resolves the vendor client for (tenant, provider).
	// nil → resolveClient; tests substitute a fake.
	esignClientFn func(ctx context.Context, tenantID string, provider esign.Provider) (esign.ESignClient, error)
}

// AddIngest plugs the upload + create-version round-trip into the
// service. main.go calls this when the storage and document gRPC
// clients are reachable; otherwise post-completion still emits the
// audit + status events but the signed PDF doesn't materialize as
// a new version.
func (s *Service) AddIngest(c IngestSignedClient) {
	s.ingest = &ingestPipeline{pool: s.pool, client: c}
}

type Config struct {
	Pool   *pgxpool.Pool
	Repo   *repository.Repository
	Outbox *database.OutboxRepository
	S3     *storage.S3Client
	Logger zerolog.Logger
}

func New(cfg Config) *Service {
	return &Service{pool: cfg.Pool, repo: cfg.Repo, outbox: cfg.Outbox, s3: cfg.S3, log: cfg.Logger}
}

// CreateRequest creates a signature request with signing URLs for each signer
// and enqueues the "signature_requested" notification through the outbox so
// delivery is durable across crashes.
//
// signingMode is one of remote / mobile / in_person (ADR 0073). Empty
// defaults to "remote" for back-compat with callers minted before ADR 0073.
// in_person ceremonies don't need per-signer magic-link tokens (the
// device user is the workflow operator); we still mint them so the
// schema's UNIQUE NOT NULL signing_url_token constraint holds.
func (s *Service) CreateRequest(ctx context.Context, tenantID, documentID, versionID, createdBy, provider, signingMode string, signers []model.Signer) (*model.SignatureRequest, error) {
	if signingMode == "" {
		signingMode = "remote"
	}
	if err := validateSignerEmails(signers); err != nil {
		return nil, err
	}
	req := &model.SignatureRequest{
		ID:          repository.NewID(),
		TenantID:    tenantID,
		DocumentID:  documentID,
		VersionID:   versionID,
		CreatedBy:   createdBy,
		Status:      "pending",
		Provider:    provider,
		SigningMode: signingMode,
		CreatedAt:   time.Now().UTC(),
		ExpiresAt:   time.Now().UTC().Add(14 * 24 * time.Hour),
	}
	// Rebuild each signer from the caller-controlled fields only. Status,
	// signed_at, evidence fields and above all the signing token are
	// server-owned: a client-supplied signing_url would otherwise be stored
	// as the signer's token and let the creator (or anyone they told) sign
	// for that signer (H-1).
	clean := make([]model.Signer, len(signers))
	for i := range signers {
		in := &signers[i]
		clean[i] = model.Signer{
			ID:     repository.NewID(),
			Email:  strings.TrimSpace(in.Email),
			Name:   in.Name,
			Role:   defaultSignerRole(in.Role),
			Order:  in.Order,
			Status: "pending",
		}
		// As stored (repository.defaultOrder): the signing order is read
		// from this copy before the row is read back.
		if clean[i].Order <= 0 {
			clean[i].Order = i + 1
		}
		if provider == "internal" {
			token := generateToken()
			clean[i].SigningURL = fmt.Sprintf("/sign/%s/%s?token=%s", req.ID, clean[i].ID, token)
		}
	}
	req.Signers = clean

	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return nil, fmt.Errorf("tenant_id: %w", err)
	}
	reqUUID, err := uuid.Parse(req.ID)
	if err != nil {
		return nil, fmt.Errorf("request id: %w", err)
	}

	err = database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		if err := s.repo.CreateTx(ctx, tx, req); err != nil {
			return err
		}
		if insErr := s.outbox.Insert(ctx, tx, buildSignatureRequestedEvent(tenantUUID, reqUUID, req)); insErr != nil {
			return insErr
		}
		// Parallel signers share the first order and are all asked now; the
		// later orders are asked as each turn ends (signTx).
		_, first := activeGroup(req.Signers)
		if err := s.inviteTx(ctx, tx, tenantUUID, reqUUID, req, first); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return req, nil
}

func defaultSignerRole(role string) string {
	if role == "" {
		return "signer"
	}
	return role
}

// validateSignerEmails refuses a signer whose address mail cannot reach: the
// invitation, the in-app match to an account and the QES identity check all
// key on it. Surrounding spaces are not an error; they are trimmed on store.
func validateSignerEmails(signers []model.Signer) error {
	for i := range signers {
		email := strings.TrimSpace(signers[i].Email)
		if !validation.IsEmailAddress(email) {
			if email == "" {
				return fmt.Errorf("%w: signer %d has no email address", ErrInvalidRequest, i+1)
			}
			return fmt.Errorf("%w: signer %d: %q is not a valid email address", ErrInvalidRequest, i+1, email)
		}
	}
	return nil
}

// ValidateSignerEmails is validateSignerEmails for the handler, which refuses a bad
// address before it spends a database read on the version's type.
func ValidateSignerEmails(signers []model.Signer) error { return validateSignerEmails(signers) }

// GetRequest returns a signature request.
func (s *Service) GetRequest(ctx context.Context, tenantID, id string) (*model.SignatureRequest, error) {
	return s.repo.GetByID(ctx, tenantID, id)
}

// ListByDocument returns all signature requests for a document.
func (s *Service) ListByDocument(ctx context.Context, tenantID, documentID string) ([]*model.SignatureRequest, error) {
	return s.repo.ListByDocument(ctx, tenantID, documentID)
}

// RecordSignatureInput carries the per-signer evidence captured at
// the moment of signing. SVGPath / DeviceKind / DocHashHex are the
// ADR 0073 additions; older callers can leave them empty.
type RecordSignatureInput struct {
	TenantID  string
	RequestID string
	SignerID  string
	Token     string // per-signer signing token from the signing URL (?token=)
	// ActorEmail is the signed-in caller's account address. Without a token,
	// a caller whose address is the signer's signs as that signer: the in-app
	// invitation links to the signing page without one.
	ActorEmail string
	IPAddress  string
	SVGPath    string
	DeviceKind string
	DocHashHex string

	// operatorSigned marks the in-person ceremony path, where the device
	// operator's authenticated+authorized session (not a per-signer magic-link
	// token) is the authorization. Only set within this package by SignInPerson,
	// which enforces the operator's authority first. The magic-link HTTP path
	// leaves it false, so the per-signer token is mandatory there.
	operatorSigned bool
}

// requestOpen reports whether a request's status still accepts a signing
// outcome: only pending and in_progress are open; canceled, declined,
// expired and completed are terminal.
func requestOpen(status string) bool {
	return status == "pending" || status == "in_progress"
}

// checkSignable reports whether req still accepts signatures (and sends /
// cancels) at now: only open requests that have not passed SeDoc's own
// expires_at (review finding H-2). Vendor-ingest deliberately checks
// requestOpen only — the vendor owns envelope expiry.
func checkSignable(req *model.SignatureRequest, now time.Time) error {
	if !requestOpen(req.Status) {
		return fmt.Errorf("%w: request is %s", ErrRequestNotSignable, req.Status)
	}
	if !req.ExpiresAt.IsZero() && !now.Before(req.ExpiresAt) {
		return fmt.Errorf("%w: request expired at %s", ErrRequestNotSignable, req.ExpiresAt.UTC().Format(time.RFC3339))
	}
	return nil
}

// RecordSignature marks a signer as signed and, when every required
// signer (including witnesses) is done, completes the request and
// enqueues the "signature.completed" event through the outbox in
// the same transaction; otherwise, when the signature ends a turn of the
// signing order, it asks the next signers (signTx).
//
// On the last-signer commit, ADR 0073 also stamps
// signature_requests.final_hash_sha256 from the caller-supplied
// DocHashHex so Verify can detect post-sign blob swaps.
//
// Only open requests (pending / in_progress, not past expires_at) accept a
// signature, a signer signs at most once and only in their turn, and the
// request row is locked for the whole decision so concurrent signers cannot
// lose each other's signatures or complete the request twice (H-2).
func (s *Service) RecordSignature(ctx context.Context, in RecordSignatureInput) error {
	tenantUUID, err := uuid.Parse(in.TenantID)
	if err != nil {
		return fmt.Errorf("tenant_id: %w", err)
	}
	reqUUID, err := uuid.Parse(in.RequestID)
	if err != nil {
		return fmt.Errorf("%w: malformed request id", ErrRequestNotFound)
	}

	// Authorize BEFORE anything else. Without this, any authenticated tenant
	// member who learns a (request, signer) id could mark that signer signed,
	// and by iterating all signer ids drive the request to completed + the
	// final-hash stamp + the PAdES seal. Two proofs are accepted:
	//   - the per-signer token, delivered only in the signer's signing URL;
	//   - without a token, a signed-in account whose address is the signer's,
	//     on an in-app request: the in-app invitation links to the signing
	//     page with no token, since a token in an event would sit in the
	//     audit log for good. Checked under the row lock below.
	// The in-person path (operatorSigned) is exempt: it is authorized by the
	// operator session upstream in SignInPerson, and its signers hold no
	// magic-link token.
	byToken := false
	if !in.operatorSigned && in.Token != "" {
		stored, terr := s.repo.SignerSigningToken(ctx, in.TenantID, in.RequestID, in.SignerID)
		if terr != nil {
			return fmt.Errorf("verify signer: %w", terr)
		}
		want := extractSigningToken(stored)
		if want == "" || subtle.ConstantTimeCompare([]byte(in.Token), []byte(want)) != 1 {
			return ErrInvalidSigningToken
		}
		byToken = true
	}
	if !in.operatorSigned && !byToken && strings.TrimSpace(in.ActorEmail) == "" {
		return ErrInvalidSigningToken
	}

	return database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		req, err := s.repo.GetByIDForUpdateTx(ctx, tx, in.TenantID, in.RequestID)
		if err != nil {
			return err
		}
		var signer *model.Signer
		if req != nil {
			signer = findSigner(req, in.SignerID)
		}
		if !in.operatorSigned && !byToken &&
			(signer == nil || req.Provider != "internal" || !isSignerAccount(in.ActorEmail, signer)) {
			return ErrInvalidSigningToken
		}
		if req == nil {
			return ErrRequestNotFound
		}
		if err := checkSignable(req, time.Now().UTC()); err != nil {
			return err
		}
		if signer == nil {
			return ErrSignerNotFound
		}
		if signerDone(signer) {
			return fmt.Errorf("%w (status %s)", ErrAlreadySigned, signer.Status)
		}
		// The in-person ceremony orders its own steps (SignInPerson).
		if !in.operatorSigned {
			if err := checkTurn(req, signer); err != nil {
				return err
			}
		}
		signer.IPAddress = in.IPAddress
		signer.SignatureSVGPath = in.SVGPath
		signer.DeviceKind = in.DeviceKind
		signer.SignedDocHashSHA256 = in.DocHashHex
		return s.signTx(ctx, tx, tenantUUID, reqUUID, req, signer, in.DocHashHex)
	})
}

// sealAggregateID picks the outbox aggregate id for a signature.applied
// event: the new sealed version when it parses, else the document id as a
// stable fallback. Pure so the choice is unit-testable.
func sealAggregateID(versionID, documentID string) (uuid.UUID, error) {
	if id, err := uuid.Parse(versionID); err == nil {
		return id, nil
	}
	return uuid.Parse(documentID)
}

// buildSignatureAppliedEvent constructs the dms.signature.applied.v1 outbox
// event. The payload is a FLAT map — the outbox publisher wraps it as the
// CloudEvent `data`; a second envelope here would double-nest fields at
// data.data.* and break webhook consumers (same constraint as
// dms.signature.completed.v1). Pure (no DB) so the wire contract is
// unit-testable.
func buildSignatureAppliedEvent(tenantUUID, aggID uuid.UUID, documentID, versionID, userID, signerName, reason, level, fingerprint string) *database.OutboxEvent {
	payload, _ := json.Marshal(map[string]string{
		"tenant_id":         tenantUUID.String(),
		"document_id":       documentID,
		"version_id":        versionID,
		"signer_name":       signerName,
		"reason":            reason,
		"level":             level,
		"fingerprint":       fingerprint,
		"sealed_by_user_id": userID,
		// Filed under the document, not the version aggregate: see
		// lifecycle_events.go.
		"resource_type": "document",
		"resource_id":   documentID,
	})
	return database.NewOutboxEvent(tenantUUID, "dms.signature.applied.v1", "version", aggID, payload)
}

// emitSignatureApplied writes dms.signature.applied.v1 to the outbox after a
// server-seal produces a new signed version (ADR 0072 / §sign). Unlike
// dms.signature.completed.v1 — emitted inside the request state-change tx —
// the seal's authoritative state (the new version) is created in the document
// service over HTTP, so there is no local row to bundle the event with. We
// therefore emit in a standalone tenant tx, best-effort: the sealed version
// (and its own dms.version.uploaded.v1) is already durable and the triggering
// dms.signature.completed.v1 was delivered at-least-once, so a rare emit
// failure is logged loudly rather than failing the seal — failing here would
// risk a duplicate seal on caller retry. Outbox-only per §4.7 (TestPhaseC5);
// never publishes to NATS directly.
func (s *Service) emitSignatureApplied(ctx context.Context, tenantID, documentID, versionID, userID, signerName, reason, level, fingerprint string) {
	// Best-effort emit: never panic when the outbox path isn't wired
	// (e.g. a signer-only deployment or a test harness). The seal itself
	// has already succeeded.
	if s.pool == nil || s.outbox == nil {
		s.log.Warn().Str("document_id", documentID).Msg("signature.applied: pool/outbox not configured; event dropped")
		return
	}
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		s.log.Error().Err(err).Str("tenant_id", tenantID).Msg("signature.applied: bad tenant id; event dropped")
		return
	}
	aggID, err := sealAggregateID(versionID, documentID)
	if err != nil {
		s.log.Error().Err(err).Str("version_id", versionID).Str("document_id", documentID).
			Msg("signature.applied: no parseable aggregate id; event dropped")
		return
	}
	evt := buildSignatureAppliedEvent(tenantUUID, aggID, documentID, versionID, userID, signerName, reason, level, fingerprint)
	if err := database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		return s.outbox.Insert(ctx, tx, evt)
	}); err != nil {
		s.log.Error().Err(err).Str("document_id", documentID).Str("version_id", versionID).
			Msg("signature.applied: outbox insert failed; event lost (seal itself succeeded)")
	}
}

// NextExpectedSigner returns the id of the next signer who should
// sign the request given its sequential ordering. Returns "" if all
// signers (signer + witness roles) are already signed. Used by the
// in-person ceremony to enforce signer→witness order on a single
// device and surface a 409 with the expected id when the UI gets
// out of step.
func (s *Service) NextExpectedSigner(req *model.SignatureRequest) string {
	for _, sn := range req.Signers {
		if sn.Role != "signer" && sn.Role != "witness" {
			continue
		}
		if sn.Status != "signed" {
			return sn.ID
		}
	}
	return ""
}

// CancelRequest voids an in-flight signature request. Only the request's
// creator or a tenant admin may cancel — otherwise any authenticated tenant
// member could void anyone's ceremony (denial-of-service on signing). Only
// an open request can be canceled: a completed request stays completed.
//
// The status change, dms.signature.cancelled.v1 (on the document's trail) and
// the notice to the requester and to the signers who had been asked and not
// yet signed commit together, under the request's row lock, so a cancel
// racing the last signature resolves to one or the other.
func (s *Service) CancelRequest(ctx context.Context, tenantID, id, callerUserID string, isAdmin bool) error {
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return fmt.Errorf("tenant_id: %w", err)
	}
	reqUUID, err := uuid.Parse(id)
	if err != nil {
		return fmt.Errorf("%w: malformed request id", ErrRequestNotFound)
	}
	return database.WithTenantTx(ctx, s.pool, tenantUUID, func(tx pgx.Tx) error {
		req, err := s.repo.GetByIDForUpdateTx(ctx, tx, tenantID, id)
		if err != nil {
			return err
		}
		if req == nil {
			return ErrRequestNotFound
		}
		if !isAdmin && req.CreatedBy != callerUserID {
			return fmt.Errorf("%w: only the request creator or an admin may cancel", ErrForbidden)
		}
		err = s.repo.TransitionStatusTx(ctx, tx, tenantID, id, "cancelled", "draft", "pending", "in_progress") //nolint:misspell // persisted status value (signature_requests.status), not prose
		if errors.Is(err, repository.ErrStateConflict) {
			return fmt.Errorf("%w: request is %s", ErrRequestNotSignable, req.Status)
		}
		if err != nil {
			return err
		}
		if err := s.outbox.Insert(ctx, tx, buildSignatureCancelledEvent(tenantUUID, reqUUID, req, callerUserID, req.Status)); err != nil {
			return err
		}
		return s.cancelNoticeTx(ctx, tx, tenantUUID, reqUUID, req)
	})
}

// cancelNoticeTx tells the requester (in-app) and every signer SeDoc had
// asked who has not signed: the current turn's signers. A vendor's or an
// in-person ceremony's signers were never asked by SeDoc, so only the
// requester hears of those.
func (s *Service) cancelNoticeTx(ctx context.Context, tx pgx.Tx, tenantUUID, reqUUID uuid.UUID, req *model.SignatureRequest) error {
	to := []string{}
	if req.CreatedBy != "" {
		to = append(to, req.CreatedBy)
	}
	if invitesSigners(req) {
		_, asked := activeGroup(req.Signers)
		signers, err := s.recipientsTx(ctx, tx, req.TenantID, asked)
		if err != nil {
			return err
		}
		for _, r := range signers {
			if r != req.CreatedBy {
				to = append(to, r)
			}
		}
	}
	if len(to) == 0 {
		return nil
	}
	title, err := s.repo.DocumentTitleTx(ctx, tx, req.TenantID, req.DocumentID)
	if err != nil {
		return fmt.Errorf("document title: %w", err)
	}
	return s.outbox.Insert(ctx, tx, buildSignatureCancelledNotifyEvent(tenantUUID, reqUUID, req, to, title))
}

// VerifyPDF runs the full PAdES-LTV validator (ADR 0072) against
// the bytes the caller supplies. Used by the /signatures/verify-bytes
// route + the "Re-validate" UX.
func (s *Service) VerifyPDF(ctx context.Context, pdf []byte) (*pades.Report, error) {
	if s.padesVerifier == nil {
		s.padesVerifier = pades.NewVerifier(pades.VerifierOptions{})
	}
	return s.padesVerifier.Validate(ctx, pdf)
}

// extractSigningToken pulls the ?token=<value> out of a stored signing URL
// ("/sign/{req}/{signer}?token=<tok>"). Returns "" when the stored value has no
// token param (e.g. the signer-id fallback), which the sign path treats as
// "no valid token present" and rejects.
func extractSigningToken(signingURL string) string {
	if signingURL == "" {
		return ""
	}
	u, err := url.Parse(signingURL)
	if err != nil {
		return ""
	}
	return u.Query().Get("token")
}

func generateToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
