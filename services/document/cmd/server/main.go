// Package main boots the SeDoc document service — the Phase-5 reference
// implementation. It wires repositories, service, Policy gRPC client, and
// handler onto a gRPC server, a grpc-gateway REST mux, a dedicated health
// server, and the transactional outbox publisher.
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	temporalclient "go.temporal.io/sdk/client"
	"go.temporal.io/sdk/worker"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/config"
	pkgcrypto "github.com/aieera/sedoc/pkg/crypto"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/pkg/events"
	"github.com/aieera/sedoc/pkg/health"
	"github.com/aieera/sedoc/pkg/license"
	"github.com/aieera/sedoc/pkg/logger"
	"github.com/aieera/sedoc/pkg/middleware"
	"github.com/aieera/sedoc/pkg/storage"
	"github.com/aieera/sedoc/pkg/tracing"

	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/document/internal/autolink"
	"github.com/aieera/sedoc/services/document/internal/bulk"
	"github.com/aieera/sedoc/services/document/internal/classification"
	"github.com/aieera/sedoc/services/document/internal/compliance"
	"github.com/aieera/sedoc/services/document/internal/handler"
	"github.com/aieera/sedoc/services/document/internal/ingestroute"
	"github.com/aieera/sedoc/services/document/internal/janitor"
	"github.com/aieera/sedoc/services/document/internal/onboarding"
	"github.com/aieera/sedoc/services/document/internal/records"
	"github.com/aieera/sedoc/services/document/internal/repository"
	"github.com/aieera/sedoc/services/document/internal/service"
	docwatermark "github.com/aieera/sedoc/services/document/internal/watermark"
)

const serviceName = "document"

var version = "dev"

// httpStatusFromMetadata promotes an `x-http-code` gRPC header (set by a
// handler via grpc.SetHeader) to the REST response status, then strips it
// so it isn't leaked back as a Grpc-Metadata-* response header. Used so
// gateway-backed create RPCs can return 201 like the REST handlers do.
func httpStatusFromMetadata(ctx context.Context, w http.ResponseWriter, _ proto.Message) error {
	md, ok := runtime.ServerMetadataFromContext(ctx)
	if !ok {
		return nil
	}
	if vals := md.HeaderMD.Get("x-http-code"); len(vals) > 0 {
		code, err := strconv.Atoi(vals[0])
		if err != nil {
			return err
		}
		delete(md.HeaderMD, "x-http-code")
		w.Header().Del("Grpc-Metadata-X-Http-Code")
		w.WriteHeader(code)
	}
	return nil
}

// newGatewayMux is the REST mux in front of the document gRPC server.
//
// UseProtoNames keeps JSON keys in snake_case (workspace_id) to
// match the frontend type definitions and the rest of the REST
// surface. Without this, grpc-gateway defaults to lowerCamelCase
// (workspaceId) and the frontend's doc.workspace_id reads as
// undefined — URLs like /workspaces/undefined/documents/... were
// the visible symptom.
func newGatewayMux() *runtime.ServeMux {
	return runtime.NewServeMux(
		runtime.WithMarshalerOption(runtime.MIMEWildcard, &runtime.JSONPb{
			MarshalOptions: protojson.MarshalOptions{
				UseProtoNames:   true,
				EmitUnpopulated: true,
			},
			UnmarshalOptions: protojson.UnmarshalOptions{
				DiscardUnknown: true,
			},
		}),
		// Let handlers override the default HTTP 200 for create RPCs.
		// A handler sets `x-http-code` in gRPC header metadata (e.g.
		// CreateWorkspace → 201) and this option promotes it to the REST
		// status, keeping the gateway-backed creates consistent with the
		// hand-written REST handlers that already return 201.
		runtime.WithForwardResponseOption(httpStatusFromMetadata),
		// BUG-08 — stop leaking gRPC internals to browsers. The default
		// outgoing matcher re-emits EVERY key of the gRPC response
		// metadata as a `Grpc-Metadata-*` HTTP header, and that metadata
		// includes the transport's own `content-type: application/grpc`
		// — which is exactly the `grpc-metadata-content-type:
		// application/grpc` header a client-side scan picked up. Nothing
		// in this platform's clients reads a Grpc-Metadata-* response
		// header (the one value that mattered, x-http-code, is consumed
		// by httpStatusFromMetadata above, which reads the metadata off
		// the context and never depends on this matcher), so drop them
		// all. Returning false for every key is grpc-gateway's own
		// supported way to suppress the headers — no post-hoc scrubbing
		// of the ResponseWriter.
		runtime.WithOutgoingHeaderMatcher(func(string) (string, bool) { return "", false }),
		// Same for trailers: without this, grpc-gateway advertises
		// `Trailer: Grpc-Trailer-...` and emits `Grpc-Trailer-*` after
		// the body, exposing internal status plumbing to the browser.
		runtime.WithOutgoingTrailerMatcher(func(string) (string, bool) { return "", false }),
		// FailedPrecondition is a 400 to grpc-gateway. A document that is held,
		// a declared record or WORM-locked answers 423 on every route, as the
		// hand-written REST handlers do; see gatewayErrorHandler.
		runtime.WithErrorHandler(gatewayErrorHandler),
	)
}

// gatewayErrorHandler answers a held document's refusal with 423 Locked, and a
// coded conflict (WORKFLOW_ACTIVE) with 409, each with the {type, message}
// body the REST routes use, and leaves every other error to grpc-gateway.
func gatewayErrorHandler(ctx context.Context, mux *runtime.ServeMux, m runtime.Marshaler, w http.ResponseWriter, r *http.Request, err error) {
	held, ok := vdmserr.HTTPErrorFromGRPC(err, auth.GetCorrelationID(ctx))
	if !ok {
		runtime.DefaultHTTPErrorHandler(ctx, mux, m, w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(held.Code)
	_ = json.NewEncoder(w).Encode(held)
}

func main() {
	cfg, err := config.Load(serviceName)
	if err != nil {
		fmt.Fprintf(os.Stderr, "config load: %v\n", err)
		os.Exit(1)
	}
	cfg.ServiceVersion = version

	log := logger.New(serviceName, cfg.ServiceVersion, cfg.LogLevel)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Distributed tracing (OpenTelemetry). No-op unless SEDOC_TRACING_ENABLED
	// or OTEL_EXPORTER_OTLP_ENDPOINT is set, so a deploy with no collector
	// pays nothing. Init installs the global TracerProvider + W3C propagator;
	// the outbox Insert then stamps trace context onto each row so the
	// async NATS hop stays connected (see pkg/tracing docs). Sampling is
	// env-configurable via SEDOC_TRACE_SAMPLE_RATIO (default 1%).
	if tracing.Enabled() {
		shutdownTracing, terr := tracing.Init(ctx, serviceName, cfg.ServiceVersion)
		if terr != nil {
			log.Warn(ctx).Err(terr).Msg("tracing init failed; continuing without traces")
		} else {
			defer func() {
				sc, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				_ = shutdownTracing(sc)
			}()
		}
	}

	// ADR 0095 — license validation. Init reads SEDOC_LICENSE_JWT (or
	// /etc/vaultdms/license.jwt), verifies the RS256 signature against the
	// public key bundled in pkg/license/dev_pubkey.go, and caches the
	// parsed claims for license.Current() readers. Absent license is OK
	// (unlicensed_dev_mode); only a *present but invalid* license is fatal,
	// unless SEDOC_REQUIRE_LICENSE=true escalates absence to fatal too.
	if err := license.Init(); err != nil {
		log.Fatal(ctx).Err(err).Msg("license init")
	}
	license.StartReloader(ctx)

	// ---- Dependencies ------------------------------------------------------

	pool, err := database.NewPool(ctx, cfg.DatabaseURL, database.DefaultPoolConfig())
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("postgres connect")
	}
	defer pool.Close()
	// FIX-7: refuse to boot under an unexpected RLS posture. Prod
	// connects as dms_app (NOBYPASSRLS); dev sets
	// SEDOC_ALLOW_BYPASS_RLS=1 to opt into the superuser
	// connection. Either drift produces a clear startup error rather
	// than the silent zero-row Inserts that motivated the audit.

	rdb := redis.NewClient(&redis.Options{Addr: cfg.RedisURL, Password: cfg.RedisPassword, DB: cfg.RedisDB})
	defer func() { _ = rdb.Close() }()

	nc, js, err := events.ConnectNATS(cfg.NATSURL)
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("nats connect")
	}
	defer nc.Close()

	var s3c *storage.S3Client
	if cfg.MinIOEndpoint != "" {
		s3c, err = storage.NewS3Client(cfg.MinIOEndpoint, cfg.MinIOAccessKey, cfg.MinIOSecretKey, cfg.MinIOUseSSL)
		if err != nil {
			log.Fatal(ctx).Err(err).Msg("minio connect")
		}
	}

	// ---- Policy gRPC client ------------------------------------------------
	// Dev wiring uses insecure credentials and a static address. In production
	// this is swapped for mTLS via pkg/middleware and a service discovery step.
	policyConn, err := grpc.DialContext(ctx, cfg.PolicyServiceAddr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithBlock(),
		grpc.WithTimeout(5*time.Second),
	)
	if err != nil {
		log.Warn(ctx).Err(err).Str("addr", cfg.PolicyServiceAddr).
			Msg("policy service unreachable at startup; service will deny on checks until reachable")
	}
	var policyClient sedocv1.PolicyServiceClient
	if policyConn != nil {
		policyClient = sedocv1.NewPolicyServiceClient(policyConn)
		defer func() { _ = policyConn.Close() }()
	} else {
		policyClient = denyAllPolicyClient{}
	}

	// ---- Storage gRPC client (for the REST upload/download proxy) ---------
	// The storage service is gRPC-only; this service owns the browser-facing
	// REST surface and proxies to storage over gRPC. If storage is down at
	// boot, the proxy will surface 503s — same pattern as the policy client.
	storageConn, err := grpc.DialContext(ctx, cfg.StorageServiceAddr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithBlock(),
		grpc.WithTimeout(5*time.Second),
	)
	if err != nil {
		log.Warn(ctx).Err(err).Str("addr", cfg.StorageServiceAddr).
			Msg("storage service unreachable at startup; proxy will 503 until reachable")
	}
	var storageClient sedocv1.StorageServiceClient
	if storageConn != nil {
		storageClient = sedocv1.NewStorageServiceClient(storageConn)
		defer func() { _ = storageConn.Close() }()
	}

	// ---- Wire repos → service → handler -----------------------------------
	repos := repository.New(pool)
	holdsService := compliance.NewHoldsService(pool)
	recordsService := records.New(pool)
	svc := service.New(pool, repos, policyClient, *log.Z())
	svc.SetHoldsChecker(holdsService)
	// Records immutability gate: declared (non-disposed) records refuse
	// edit/move/delete/new-version on the document write paths.
	svc.SetRecordsChecker(recordsService)
	svc.SetEnvironment(cfg.Environment)
	// WS3 — routing confidence gate (default 0.85 when unset/invalid).
	if thr := os.Getenv("SEDOC_INGEST_MATCH_THRESHOLD"); thr != "" {
		if v, perr := strconv.ParseFloat(thr, 64); perr == nil {
			svc.SetMatchThreshold(v)
		} else {
			log.Warn(ctx).Err(perr).Str("value", thr).Msg("SEDOC_INGEST_MATCH_THRESHOLD invalid; using default 0.85")
		}
	}
	// WS6 — customer-folder sharding scheme (default hash/2 when unset).
	if mode := os.Getenv("SEDOC_FOLDER_BUCKET_MODE"); mode != "" {
		scheme := service.FolderBucketScheme{Mode: mode}
		if pl := os.Getenv("SEDOC_FOLDER_BUCKET_PREFIX_LEN"); pl != "" {
			if v, perr := strconv.Atoi(pl); perr == nil {
				scheme.PrefixLen = v
			}
		}
		svc.SetFolderBucketScheme(scheme)
	}
	// ADR 0078 — base64-decode SEDOC_LOCAL_KEK so the NER api-key
	// Set/Clear endpoints can encrypt with AES-256-GCM. Same key the
	// auth service uses for MFA secrets and the intelligence worker
	// uses to decrypt the per-tenant LLM key. Empty / wrong-size KEK
	// leaves the path disabled — Set returns 500 with a clear error.
	if kekB64 := os.Getenv("SEDOC_LOCAL_KEK"); kekB64 != "" {
		if kek, err := base64.StdEncoding.DecodeString(kekB64); err == nil {
			svc.SetLocalKEK(kek)
		} else {
			log.Warn(ctx).Err(err).Msg("SEDOC_LOCAL_KEK base64 decode failed; tenant secrets disabled")
		}
	}
	// Admin Trash purge needs the S3 client to delete blob bytes
	// alongside the DB rows. Nil-safe — when MinIO isn't wired,
	// PurgeDocument fails with a clear "s3 not configured" error.
	if s3c != nil {
		svc.SetS3Client(s3c)
	}
	// LocalKeyManager — same KEK used by storage's encrypt-at-rest path.
	// The decrypt-stream handler unwraps per-blob DEKs through this so
	// downloads of envelope-encrypted blobs return plaintext. Nil leaves
	// decrypt-stream working only for unencrypted blobs.
	var docKMS pkgcrypto.KeyManager
	if kekB64 := os.Getenv("SEDOC_LOCAL_KEK"); kekB64 != "" {
		if lkm, kerr := pkgcrypto.NewLocalKeyManager(kekB64, func(msg string) {
			log.Warn(ctx).Msg(msg)
		}); kerr != nil {
			log.Warn(ctx).Err(kerr).Msg("local kek invalid; decrypt-stream falls back to passthrough only")
		} else {
			docKMS = lkm
		}
	}
	docHandler := handler.New(svc, *log.Z(), cfg.PublicURL)
	holdsHandler := handler.NewHoldsHandler(holdsService, *log.Z())
	// ADR 0061 — gate /compliance/holds/{id}/release behind a
	// 5-min fresh-passkey grant. Pool is the same one the rest of
	// the service uses; nil disables the gate (dev deploys without
	// WebAuthn configured).
	holdsHandler.SetStepUpPool(pool)

	// Temporal client for DSR workflow dispatch (Wave 8.3). Best-effort:
	// if Temporal is unreachable at boot the handler surface still
	// works; rows sit in privacy_dsr_requests.status='pending' until an
	// operator re-dispatches.
	var tcDSR temporalclient.Client
	if cfg.TemporalAddr != "" {
		// Default namespace, matching every other Temporal client in the
		// repo — the workflow service's worker (which hosts Export/Erase/
		// AnonymizeWorkflow on vaultdms-default) polls the DEFAULT
		// namespace. The previous Namespace:"vaultdms" pointed at a
		// namespace that never existed, so every DSR dispatch failed with
		// "Namespace vaultdms is not found" and requests sat pending
		// forever.
		if c, terr := temporalclient.Dial(temporalclient.Options{HostPort: cfg.TemporalAddr}); terr == nil {
			tcDSR = c
			defer c.Close()
		} else {
			log.Warn(ctx).Err(terr).Str("addr", cfg.TemporalAddr).
				Msg("temporal unreachable; DSR requests will queue as pending")
		}
	}
	// D-13: the dev salt is accepted only in the dev environment. Outside
	// dev an unset (or dev-default) SEDOC_DSR_ANONYMIZE_SALT leaves the salt
	// empty and POST /api/v1/privacy/dsr/anonymize answers 503 — identical
	// salts across installs would make GDPR pseudonyms predictable.
	// The dev fallback keys on the RAW SEDOC_ENVIRONMENT (unset ≠ dev), not
	// cfg.Environment, which defaults to dev.
	dsrSalt, dsrSaltErr := handler.ResolveDSRSalt()
	if dsrSaltErr != nil {
		log.Error(ctx).Str("sedoc_environment", service.RawEnvironment()).
			Msg("SEDOC_DSR_ANONYMIZE_SALT is not set (or is the dev default) outside dev; DSR anonymisation will return 503")
	}
	privacyHandler := handler.NewPrivacyHandler(pool, tcDSR, string(dsrSalt), *log.Z())
	dsrVerifyHandler := handler.NewDSRVerifyHandler(pool, rdb, *log.Z())
	redactionHandler := handler.NewRedactionHandler(pool, holdsService, *log.Z())
	residencyHandler := handler.NewResidencyHandler(pool, tcDSR, *log.Z())
	shareLinksAdminHandler := handler.NewShareLinksAdminHandler(svc, *log.Z())
	retentionPolicyHandler := handler.NewRetentionPolicyHandler(pool, svc, *log.Z())

	// FIX-2 (2026-05-31): both download surfaces now take *svc so they
	// can call EnsureCanViewDocument before producing presigned URLs
	// (storageProxy) or streaming decrypted bytes (decryptStreamHandler).
	storageProxy := handler.NewStorageProxy(storageClient, pool, svc)
	decryptStreamHandler := handler.NewDecryptStreamHandler(pool, s3c, docKMS, svc, *log.Z())

	// §5 dynamic viewer watermark: the document service resolves identity +
	// config and delegates the drawing to the preview service's internal
	// stamping endpoints. Empty env => preview client disabled (viewer falls
	// back to the unwatermarked "Original" path).
	previewClient := docwatermark.NewPreviewClient(os.Getenv("SEDOC_PREVIEW_URL"),
		os.Getenv("SEDOC_SERVICE_API_KEY"), os.Getenv("SEDOC_INTERNAL_API_KEY"), os.Getenv("SEDOC_GATEWAY_SECRET"))
	watermarkHandler := handler.NewWatermarkHandler(svc, previewClient, pool, s3c, docKMS, *log.Z())

	// §5/§8 IRM protected-container export: seals a document version under a
	// fresh payload DEK (per-recipient wrapped), gates opens through an online
	// license-check callback, and streams decrypted bytes to authorised
	// recipients. Runs against docKMS (LocalKeyManager in dev) + MinIO.
	irmSvc := service.NewIRMService(pool, repos, s3c, docKMS, svc, *log.Z())
	irmHandler := handler.NewIRMHandler(irmSvc, *log.Z())
	irmAdminHandler := handler.NewIRMAdminHandler(irmSvc, *log.Z())

	// ---- Health ------------------------------------------------------------
	hs := health.NewServerWithMeta("document", cfg.Region, pool, rdb, nc, s3c)
	go func() {
		addr := fmt.Sprintf(":%d", cfg.HealthPort)
		if err := hs.Start(addr); err != nil {
			log.Error(ctx).Err(err).Msg("health server")
		}
	}()

	// ---- gRPC --------------------------------------------------------------
	grpcSrv := grpc.NewServer(grpc.ChainUnaryInterceptor(
		middleware.RecoveryInterceptor(log),
		middleware.CorrelationInterceptor(),
		middleware.TenantInterceptor(pool),
		// CLAUDE.md: missing this interceptor causes auth.GetUserID/Role
		// to return zero values inside handlers, which makes OPA Rule 5
		// (workspace admin) and Rule 6 (owner/admin) silently deny —
		// surfacing as PermissionDenied on every authenticated read.
		middleware.UserIdentityInterceptor(),
		middleware.RequestLogInterceptor(log),
	))
	sedocv1.RegisterDocumentServiceServer(grpcSrv, docHandler)
	// CollaborationService (read side) — comments + annotations live in
	// this service; the graphql-gateway resolves DocumentDetail's
	// comments/annotations fields through this server. The Node Yjs
	// process never speaks gRPC. See internal/handler/collab_grpc.go.
	sedocv1.RegisterCollaborationServiceServer(grpcSrv, handler.NewCollabGRPC(svc))

	// ADR 0075 — bulk import + export. Lives in the document service
	// because workspaces, folders, and documents are document-owned.
	// User + group bulk dispatches outbound to auth via the auth gRPC
	// client (nil-safe — when authConn is nil those rows return
	// "auth service not configured" without aborting the batch).
	var authClient sedocv1.AuthServiceClient
	if authConn := dialAuthOpt(ctx, log, cfg.AuthServiceAddr); authConn != nil {
		authClient = sedocv1.NewAuthServiceClient(authConn)
		defer func() { _ = authConn.Close() }()
	}
	bulkRepo := bulk.NewRepo(pool)
	bulkSvc := bulk.NewService(pool, repos, bulkRepo, authClient, *log.Z())
	bulkSvc.SetIntegrityGuard(svc)
	// WS7 — bound the bulk-import document worker pool (default 8). Keep ≤ the
	// DB pool size; each parallel item opens its own tx.
	if c := os.Getenv("SEDOC_BULK_IMPORT_CONCURRENCY"); c != "" {
		if n, perr := strconv.Atoi(c); perr == nil {
			bulkSvc.SetConcurrency(n)
		}
	}
	sedocv1.RegisterBulkServiceServer(grpcSrv, bulk.NewGRPCServer(bulkSvc))
	bulkHTTP := bulk.NewHTTPHandler(bulkSvc, *log.Z())

	grpcLis, err := net.Listen("tcp", fmt.Sprintf(":%d", cfg.GRPCPort))
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("grpc listen")
	}
	go func() {
		log.Info(ctx).Int("port", cfg.GRPCPort).Msg("grpc listening")
		if err := grpcSrv.Serve(grpcLis); err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			log.Error(ctx).Err(err).Msg("grpc serve")
		}
	}()

	// ---- HTTP (grpc-gateway proxies REST → gRPC on localhost) --------------
	// grpc-gateway's default header matcher only forwards
	// Grpc-Metadata-* headers into gRPC metadata. The auth/tenant
	// interceptors look at x-tenant-id / x-user-id metadata keys
	// which come from the upstream X-Tenant-ID / X-User-ID HTTP
	// headers (injected by the gateway in prod, by Vite in host dev).
	// Whitelist them explicitly or every request arrives with empty
	// tenant context → 401.
	gwMux := newGatewayMux()

	// grpcGatewayInject turns the AUTHENTICATED identity on ctx (session /
	// API key / internal caller, with TenantHTTP having fixed the tenant)
	// into the Grpc-Metadata-X-* headers grpc-gateway forwards as gRPC
	// metadata, plus client IP / UA / correlation id (QA SD-23). It drops
	// every client-supplied Grpc-Metadata-* header and never copies the
	// raw X-Tenant-ID / X-User-ID / X-User-Role request headers — those
	// used to override the session (C-6, DEC-3).
	grpcGatewayInject := middleware.GatewayIdentityMetadata()
	gwConn, err := grpc.DialContext(ctx, fmt.Sprintf("localhost:%d", cfg.GRPCPort),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithBlock(),
		grpc.WithTimeout(5*time.Second),
	)
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("gateway dial")
	}
	defer func() { _ = gwConn.Close() }()
	if err := sedocv1.RegisterDocumentServiceHandler(ctx, gwMux, gwConn); err != nil {
		log.Fatal(ctx).Err(err).Msg("gateway register")
	}

	// Rate limit only /api/v1/shared/{token} — public, anonymous endpoint.
	// Spec is 10 req/min per IP; burst matches steady rate so a quick
	// click-through (peek + verify-password = 2 calls) doesn't trip the
	// limiter on the first interaction.
	shareLimiter := middleware.NewIPRateLimiter(10, 10, time.Minute)

	// Custom mux to wrap only the share endpoint
	rootMux := http.NewServeMux()
	// FIX-10 follow-up: the anonymous bytes endpoint sits in its own
	// mux and binds the EXACT path so Go 1.22's ServeMux gives it
	// priority over the /api/v1/shared/ prefix below (longer pattern
	// wins). Same rate-limiter wraps it so the 10 req/min/IP budget
	// covers downloads too.
	shareDownloadMux := http.NewServeMux()
	handler.NewShareDownloadHandler(pool, s3c, docKMS, svc, *log.Z()).Register(shareDownloadMux)
	rootMux.Handle("GET /api/v1/shared/{token}/download", shareLimiter(shareDownloadMux))
	// StripGRPCMetadata: this route reaches grpc-gateway without
	// grpcGatewayInject, so drop client-sent Grpc-Metadata-* headers that
	// the gateway would otherwise forward as trusted gRPC metadata.
	rootMux.Handle("/api/v1/shared/", shareLimiter(middleware.StripGRPCMetadata(gwMux)))

	// Storage REST proxy — forwards to the storage gRPC service. The
	// proxy reads X-Tenant-ID / X-User-ID from the inbound HTTP request
	// (same pattern as the grpc-gateway) and copies them onto outbound
	// gRPC metadata.
	storageMux := http.NewServeMux()
	storageProxy.Register(storageMux)
	// The same handler is exposed at a second URL shape (see proxy.RegisterDownloadAlias
	// godoc) so browser-native loaders like `<img src=".../versions/{vid}/download">`
	// find the route they expect. Lives on its own mux because the path
	// doesn't share the /api/v1/storage/ prefix.
	downloadAliasMux := http.NewServeMux()
	storageProxy.RegisterDownloadAlias(downloadAliasMux)
	// SessionAuth populates auth.UserInfo on ctx from the dms_session
	// cookie; the proxy's outbound() reads tenant + user from ctx and
	// injects them into outbound gRPC metadata. Without this the
	// upstream Kong path wasn't in play (Vite host-mode proxy bypasses
	// Kong) so X-Tenant-ID never reached the proxy and InitiateUpload
	// failed with INVALID_ARGUMENT before doing any work.
	// ERP outbound push accepts a Bearer API key (scope "upload") here in
	// addition to the session cookie, so the sync worker can drive the
	// initiate → PUT → complete flow service-to-service. SessionOrAPIKey
	// stamps the same tenant/user identity either way, which the proxy's
	// outbound() injects into the storage gRPC metadata.
	// WS5 — idempotency on the upload flow (POST uploads/initiate +
	// uploads/{id}/complete). IdempotencyRequired forces the header for API-key
	// callers so a re-fired sync can't double-initiate / double-finalize a blob;
	// GET proxy routes pass through (safe methods) and the web UI (session) is
	// exempt. SessionOrAPIKey stamps the tenant the middleware scopes the key by.
	rootMux.Handle("/api/v1/storage/", middleware.CorrelationHTTP(
		middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "upload")(
			middleware.IdempotencyRequired(pool)(storageMux)),
	))
	// Download alias — handled by storageProxy.download but addressed at
	// /api/v1/documents/{id}/versions/{vid}/download for backward compat
	// with viewers + OnlyOffice + redaction_review. Same SessionAuth chain
	// so the cookie resolves the user/tenant; the proxy then injects them
	// into outbound gRPC metadata.
	rootMux.Handle("GET /api/v1/documents/{document_id}/versions/{version_id}/download",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(downloadAliasMux),
		))
	// Decrypt-stream — for envelope-encrypted blobs, the existing
	// presigned MinIO URL streams raw ciphertext that browser viewers
	// can't parse. This route reads the encrypted_dek metadata, unwraps
	// via the tenant KEK, AES-GCM decrypts, and streams plaintext.
	// Unencrypted blobs pass through unchanged so callers can use one
	// URL regardless of encryption state.
	decryptStreamMux := http.NewServeMux()
	decryptStreamHandler.Register(decryptStreamMux)
	// SessionOrAPIKey (not SessionAuth) so trusted internal services — e.g.
	// the signature service's seal pipeline (ADR 0025) — can fetch a version's
	// decrypted bytes with X-Internal-Service-Key + X-Auth-Tenant-ID. The
	// gateway strips client-supplied internal keys, so this stays service-only.
	rootMux.Handle("GET /api/v1/documents/{document_id}/versions/{version_id}/decrypt-stream",
		middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:read")(decryptStreamMux),
		))
	// Current-version content alias (signature validation + signing flows
	// fetch GET /documents/{id}/content). Same handler/mux + auth.
	rootMux.Handle("GET /api/v1/documents/{id}/content",
		middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:read")(decryptStreamMux),
		))

	// §5 watermarked viewer + download/print. CorrelationHTTP populates the
	// client IP for the {ip} token; the global SessionAuthOptional wrap has
	// already put the viewer's identity on ctx, and each handler runs
	// EnsureCanViewDocument before stamping.
	watermarkMux := http.NewServeMux()
	watermarkHandler.Register(watermarkMux)
	for _, route := range []string{
		"GET /api/v1/documents/{document_id}/versions/{version_id}/wm/status",
		"GET /api/v1/documents/{document_id}/versions/{version_id}/wm/pages/{page_number}",
		"GET /api/v1/documents/{document_id}/versions/{version_id}/wm/thumbnail",
		"GET /api/v1/documents/{document_id}/versions/{version_id}/wm/download",
	} {
		rootMux.Handle(route, middleware.CorrelationHTTP(watermarkMux))
	}

	// §5/§8 IRM protected export. export requires a session; check + content are
	// token-authenticated (external recipients have no session — the global
	// SessionAuthOptional still binds a session when a cookie is present so
	// internal-bound licenses are enforced). CorrelationHTTP supplies the client
	// IP for the open log.
	irmMux := http.NewServeMux()
	irmHandler.Register(irmMux)
	for _, route := range []string{
		"POST /api/v1/irm/export",
		"POST /api/v1/irm/licenses/check",
		"GET /api/v1/irm/licenses/content",
	} {
		rootMux.Handle(route, middleware.CorrelationHTTP(irmMux))
	}

	// ADR 0090 — iPaaS trigger endpoints (Zapier / Make / n8n).
	// Authenticated by API key (Bearer vdms_...) with scope
	// integrations:read; tenant is stamped on ctx by APIKeyAuth.
	integrationsMux := http.NewServeMux()
	handler.NewIntegrationTriggersHandler(pool).Register(integrationsMux)
	// Per-tenant rate limit (ADR 0090). 60/min/tenant is generous for poll
	// triggers (Zapier polls every 1-15 min) but caps abusive polling PER
	// TENANT — not per-IP, so distinct keys behind one NAT can't pool a
	// budget. Overridable via redis ratelimit:config:{tenant}:integrations.
	// Nested INSIDE APIKeyAuth so the tenant the key resolved to is on ctx.
	integrationsRL := middleware.NewRateLimiter(rdb, 60)
	// License gate (ADR 0095): iPaaS/integration triggers are the `ipaas`
	// licensed feature. 402 when not licensed; no-op in unlicensed-dev.
	// Innermost so auth + rate-limit establish the tenant first.
	rootMux.Handle("/api/v1/integrations/triggers/documents", middleware.CorrelationHTTP(
		middleware.APIKeyAuth(middleware.APIKeyAuthConfig{
			Pool:          pool,
			RequiredScope: "integrations:read",
		})(middleware.RateLimitPerTenantHTTP(integrationsRL, "integrations")(
			middleware.RequireLicenseFeature("ipaas")(integrationsMux))),
	))

	// ADR 0112 — Outlook add-in ingest. Uses session auth (not API
	// key) because the add-in establishes a SeDoc session via
	// the /auth/m365/exchange endpoint and then attaches it as a
	// Bearer header on this route.
	m365IngestMux := http.NewServeMux()
	handler.NewM365IngestHandler(pool, svc, storageClient, s3c, *log.Z()).Register(m365IngestMux)
	// Per-IP rate limit so a compromised Outlook session can't spam
	// document creation and exhaust tenant storage quota. 60 req/min
	// is plenty for an honest user (the add-in only POSTs on explicit
	// "Save to SeDoc" click).
	m365IngestLimiter := middleware.NewIPRateLimiter(60, 60, time.Minute)
	rootMux.Handle("/api/v1/integrations/m365/", middleware.CorrelationHTTP(
		m365IngestLimiter(middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(m365IngestMux)),
	))

	// Compliance REST endpoints (legal holds — Wave 8.2). Uses its own
	// mux so 423 Locked + validation errors flow through the handler's
	// own writer rather than being rewrapped by the gateway.
	complianceMux := http.NewServeMux()
	holdsHandler.Register(complianceMux)
	rootMux.Handle("/api/v1/compliance/", middleware.CorrelationHTTP(complianceMux))

	// Records management (file plan + schedules + declare/dispose). The
	// per-document record lookup lives under /api/v1/documents/ so it's
	// registered as a second specific route into the same mux.
	recordsMux := http.NewServeMux()
	recordsHandler := handler.NewRecordsHandler(recordsService, *log.Z())
	recordsHandler.Register(recordsMux)
	rootMux.Handle("/api/v1/records/", middleware.CorrelationHTTP(recordsMux))
	rootMux.Handle("GET /api/v1/documents/{id}/record", middleware.CorrelationHTTP(recordsMux))

	// WORM object-lock: admin lock action + status, registered as specific
	// routes under /api/v1/documents/ into a dedicated mux.
	wormMux := http.NewServeMux()
	handler.NewWORMHandler(pool, *log.Z()).Register(wormMux)
	rootMux.Handle("POST /api/v1/documents/{id}/worm-lock", middleware.CorrelationHTTP(wormMux))
	rootMux.Handle("GET /api/v1/documents/{id}/worm", middleware.CorrelationHTTP(wormMux))

	// Privacy (GDPR DSR) REST endpoints — Wave 8.3.
	privacyMux := http.NewServeMux()
	privacyHandler.Register(privacyMux)
	dsrVerifyHandler.Register(privacyMux)
	rootMux.Handle("/api/v1/privacy/", middleware.CorrelationHTTP(privacyMux))

	// Residency dashboard + migrate-documents — Wave 8.4.
	residencyMux := http.NewServeMux()
	residencyHandler.Register(residencyMux)
	rootMux.Handle("/api/v1/residency/", middleware.CorrelationHTTP(residencyMux))

	// Share-link admin — Wave 10. Shares the /api/v1/admin/ prefix
	// with the auth service's /api/v1/admin/users + /api/v1/admin/groups,
	// but the document service owns share-links so it routes here.
	//
	// SessionAuth runs first so the handler's enrich() can read the
	// caller's role from auth.User(ctx). Without it, host-mode (no
	// Kong in front) admins hit a 403 because the policy check sees
	// an empty user_role and Rule 6 (owner allow) doesn't fire.
	shareLinksAdminMux := http.NewServeMux()
	shareLinksAdminHandler.Register(shareLinksAdminMux)
	shareLinksAdminWrapped := middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(shareLinksAdminMux),
	)
	rootMux.Handle("/api/v1/admin/share-links", shareLinksAdminWrapped)
	rootMux.Handle("/api/v1/admin/share-links/", shareLinksAdminWrapped)

	// ADR 0075 — bulk import + export HTTP facade. Same SessionAuth
	// chain as the other admin handlers so the calling user's role
	// reaches OPA via auth.User(ctx).
	bulkAdminMux := http.NewServeMux()
	bulkHTTP.Register(bulkAdminMux)
	bulkAdminWrapped := middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(bulkAdminMux),
	)
	rootMux.Handle("/api/v1/admin/bulk/", bulkAdminWrapped)
	rootMux.Handle("/api/v1/admin/documents/", shareLinksAdminWrapped)

	// §note — note/wiki creation. SessionAuth so CreateNote can resolve the
	// caller and enforce the folder "edit" permission, like every other
	// authenticated document mutation.
	//
	// Saving a note's text as a version (owner decision 5): the editor's Save
	// on the same SessionAuth chain, and the collaboration service's automatic
	// save on /internal/ (internal service key + the editing user, re-read
	// from the database). Both upload through storage and write through
	// CreateVersion (handler/note_save.go). Their bodies carry the note's
	// text, so each mount caps its own body (selfLimitedRoutes).
	notesMux := http.NewServeMux()
	notesH := handler.NewNotesHandler(svc, *log.Z()).
		WithVersions(handler.NewDBNoteSaver(pool, s3c, storageClient, svc, *log.Z()), pool)
	notesH.Register(notesMux)
	notesAuth := middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(notesMux),
	)
	rootMux.Handle("POST /api/v1/notes", notesAuth)
	rootMux.Handle("POST /api/v1/notes/{document_id}/versions", notesAuth)
	notesInternalMux := http.NewServeMux()
	notesH.RegisterInternal(notesInternalMux)
	rootMux.Handle("POST /internal/v1/notes/{document_id}/versions",
		middleware.CorrelationHTTP(notesInternalMux))

	// Retention policies admin — Wave 10 + Phase 5 preview/exempt.
	retentionPolicyMux := http.NewServeMux()
	retentionPolicyHandler.Register(retentionPolicyMux)
	rootMux.Handle("/api/v1/admin/retention-policies", middleware.CorrelationHTTP(retentionPolicyMux))
	rootMux.Handle("/api/v1/admin/retention-policies/", middleware.CorrelationHTTP(retentionPolicyMux))

	// Phase 5 — per-document retention exemption (distinct from legal
	// hold; see service.SetDocumentRetentionExempt + migration 000054).
	retentionExemptMux := http.NewServeMux()
	handler.NewRetentionExemptHandler(svc).Register(retentionExemptMux)
	rootMux.Handle("POST /api/v1/documents/{id}/retention-exempt",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(retentionExemptMux),
		))

	// Shared-with-me — cross-workspace discovery of folders the
	// caller holds a grant for (direct or via group). SessionAuth
	// populates ctx; no role gate (any authenticated user can read
	// their own grants).
	sharedWithMeMux := http.NewServeMux()
	handler.NewSharedWithMeHandler(svc).Register(sharedWithMeMux)
	rootMux.Handle("GET /api/v1/folders/shared-with-me",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(sharedWithMeMux),
		))

	// Folder cascade-restore (FIX-5). DeleteFolder is the gRPC rpc
	// that triggers SoftDeleteSubtree; this side-mux exposes the
	// matching restore action without a proto regen. Service-layer
	// requirePermission ("admin" on the folder) gates internally.
	folderRestoreMux := http.NewServeMux()
	handler.NewFolderRestoreHandler(svc).Register(folderRestoreMux)
	rootMux.Handle("POST /api/v1/folders/{folder_id}/restore",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(folderRestoreMux),
		))

	// Workspace members — per-workspace ACL surface. Gating lives in
	// the service layer (creator OR tenant admin for writes; any
	// member for reads).
	workspaceMembersMux := http.NewServeMux()
	handler.NewWorkspaceMembersHandler(svc).Register(workspaceMembersMux)
	workspaceMembersAuth := middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(workspaceMembersMux)
	rootMux.Handle("GET /api/v1/workspaces/{workspace_id}/members", middleware.CorrelationHTTP(workspaceMembersAuth))
	rootMux.Handle("POST /api/v1/workspaces/{workspace_id}/members", middleware.CorrelationHTTP(workspaceMembersAuth))
	rootMux.Handle("PATCH /api/v1/workspaces/{workspace_id}/members/{user_id}", middleware.CorrelationHTTP(workspaceMembersAuth))
	rootMux.Handle("DELETE /api/v1/workspaces/{workspace_id}/members/{user_id}", middleware.CorrelationHTTP(workspaceMembersAuth))

	// Admin Trash — list soft-deleted docs + restore + permanent
	// purge (S3 + DB). All three routes role-gate to owner/admin
	// inside the handler. SessionAuth populates ctx so the service
	// layer's requireRole + tx wrapper see the right tenant/user.
	trashMux := http.NewServeMux()
	handler.NewTrashHandler(svc).Register(trashMux)
	trashAuth := middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(trashMux)
	rootMux.Handle("GET /api/v1/admin/trash", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("GET /api/v1/admin/trash/folders", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("POST /api/v1/admin/trash/{id}/restore", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("DELETE /api/v1/admin/trash/{id}", middleware.CorrelationHTTP(trashAuth))
	// Folder permanent delete (cohort purge) + Empty Trash bulk purge.
	rootMux.Handle("DELETE /api/v1/admin/trash/folders/{id}", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("DELETE /api/v1/admin/trash", middleware.CorrelationHTTP(trashAuth))
	// Per-user Trash — same handler + session auth, no role gate. Every
	// route is scoped to rows the caller soft-deleted, and its DELETE only
	// clears the item from that caller's own view (the bytes stay, the
	// admin Trash keeps listing it). Members previously had no way to see
	// or recover their own deletions at all.
	rootMux.Handle("GET /api/v1/trash", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("POST /api/v1/trash/{id}/restore", middleware.CorrelationHTTP(trashAuth))
	rootMux.Handle("DELETE /api/v1/trash/{id}", middleware.CorrelationHTTP(trashAuth))

	// Pre-upload duplicate check — GET /documents/duplicates?sha256=&workspace_id=.
	// Any authenticated user; the service permission-filters matches to
	// folders the caller can access.
	dupCheckMux := http.NewServeMux()
	handler.NewDuplicateCheckHandler(svc).Register(dupCheckMux)
	rootMux.Handle("GET /api/v1/documents/duplicates", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(dupCheckMux),
	))

	// Admin maintenance — empty-folder cleanup (dry-run list + execute).
	// Owner/admin only (handler role-gates). Removes the orphaned empty
	// folders that accumulate from aborted ingests; deletions are soft
	// (recoverable via Trash) and audited via dms.folder.deleted.v1.
	folderCleanupMux := http.NewServeMux()
	handler.NewFolderCleanupHandler(svc).Register(folderCleanupMux)
	folderCleanupAuth := middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(folderCleanupMux)
	rootMux.Handle("GET /api/v1/admin/folders/empty", middleware.CorrelationHTTP(folderCleanupAuth))
	rootMux.Handle("POST /api/v1/admin/folders/cleanup", middleware.CorrelationHTTP(folderCleanupAuth))

	// Compliance dashboard real-data feed. Replaces the mocked
	// docs-by-state / storage-by-region / encryption-coverage props
	// that previously rendered fictional numbers (94% / 67 GB
	// me-south-1) in /admin/compliance.
	complianceOverviewMux := http.NewServeMux()
	handler.NewComplianceOverviewHandler(pool).Register(complianceOverviewMux)
	rootMux.Handle("GET /api/v1/admin/compliance/overview", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(complianceOverviewMux),
	))

	// Phase 9 — named versions. PATCH the optional `label` on an existing
	// version row (migration 000055). Authorization mirrors the document
	// title-update rule ("edit" on the document).
	versionLabelMux := http.NewServeMux()
	handler.NewVersionLabelHandler(svc).Register(versionLabelMux)
	rootMux.Handle("PATCH /api/v1/documents/{document_id}/versions/{version_id}/label",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(versionLabelMux),
		))

	// Redaction endpoint — Wave 11.5. Uses Go 1.22 method+pattern
	// routing so only the /redact suffix lands here; everything else
	// under /api/v1/documents/ still flows to the grpc-gateway via
	// the root `/` handler below.
	redactionMux := http.NewServeMux()
	redactionHandler.Register(redactionMux)
	rootMux.Handle("POST /api/v1/documents/{id}/redact", middleware.CorrelationHTTP(redactionMux))

	// OCR results read API + re-OCR trigger. Owned by document
	// service because ocr_results lives in the document migration set;
	// intelligence service writes the rows, document serves them.
	//
	// The read returns the document's text and is where ADR 0124 sends
	// event receivers. It takes a session or a documents:read API key (like
	// GET /documents/{id}), and the handler authorises it as a version
	// download, checking the version belongs to the document (DEF-15).
	//
	// Mount owns all three OCR routes and their chains. The PATCH page
	// correction (web: OcrTextReview → correctOCRPage) was never mounted
	// here before and fell through to the gRPC-gateway catch-all. It now
	// takes a session or a documents:write key, and the handler requires
	// edit on the document plus no legal hold. The re-OCR trigger also
	// requires edit on the document now, like POST /documents/{id}/reprocess.
	handler.NewOCRHandler(pool, svc, *log.Z()).Mount(rootMux, pool)

	// §9.5 / G9 — eDiscovery signed-ZIP export. D-13: unless
	// SEDOC_ENVIRONMENT is explicitly dev, SEDOC_EDISCOVERY_SIGNING_KEY is
	// required (no gateway-secret fallback); the signing routes answer 503.
	if _, keyErr := service.EDiscoverySigningKey(); keyErr != nil {
		log.Error(ctx).Str("sedoc_environment", service.RawEnvironment()).
			Msg("SEDOC_EDISCOVERY_SIGNING_KEY is not set outside dev; e-discovery export will return 503")
	} else if service.EDiscoveryUsesDevFallback() {
		log.Warn(ctx).Msg("SEDOC_EDISCOVERY_SIGNING_KEY unset in dev; signing e-discovery manifests with SEDOC_GATEWAY_SECRET")
	}
	ediscoveryMux := http.NewServeMux()
	handler.NewEDiscoveryHandler(svc, *log.Z()).Register(ediscoveryMux)
	// Whole prefix → the mux (sync export + hold-scoped scope/jobs/download).
	rootMux.Handle("/api/v1/admin/ediscovery/",
		middleware.CorrelationHTTP(ediscoveryMux))

	// ADR 0094 — admin DB-info surface (driver + version + feature
	// matrix). Read-only; future alt-driver work updates the matrix
	// without UI changes. M-31: SessionAuth here; the handler requires
	// the tenant owner role AND an active platform_admins grant.
	dbInfoMux := http.NewServeMux()
	handler.NewDBInfoHandler(pool).Register(dbInfoMux)
	rootMux.Handle("/api/v1/admin/platform/db-info", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(dbInfoMux),
	))

	// Per-tenant upload format allowlist (migration 000060). Storage
	// service reads the same table on InitiateUpload; this surface is
	// the single source of truth admins write to. Owner/admin gated
	// inside the handler.
	uploadPolicyMux := http.NewServeMux()
	handler.NewUploadPolicyHandler(pool).Register(uploadPolicyMux)
	rootMux.Handle("/api/v1/admin/tenant/upload-policy", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(uploadPolicyMux),
	))

	// Phase 3 — workspace owner transfer. Outside the grpc-gateway
	// surface because it's an explicit owner-only action (not an
	// admin-capability rename) and benefits from a dedicated route
	// that the FE settings page can call without proto regen.
	wsTransferMux := http.NewServeMux()
	handler.NewWorkspaceTransferHandler(svc).Register(wsTransferMux)
	rootMux.Handle("POST /api/v1/workspaces/{workspace_id}/transfer-ownership",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(wsTransferMux),
		))

	// ADR 0095 — admin license-state surface (stub). Today returns
	// `unlicensed_dev_mode`; future JWT validator wires through here
	// without UI changes.
	licenseMux := http.NewServeMux()
	handler.NewLicenseHandler().Register(licenseMux)
	rootMux.Handle("/api/v1/admin/tenant/license", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(licenseMux),
	))

	// ADR 0098 — zero-trust view-only share. Admin routes require
	// SessionAuth; recipient routes (/api/v1/zt/{token}/*) are public
	// — the token IS the auth. Pepper is part of cfg so it can rotate
	// without rebuilding (env: SEDOC_ZT_TOKEN_PEPPER). D-13: the dev
	// pepper is accepted only in the dev environment; elsewhere a missing
	// pepper leaves it nil and the zt routes answer 503.
	ztPepper, ztPepperErr := handler.ResolveZTPepper() // raw SEDOC_ENVIRONMENT; unset ≠ dev
	if ztPepperErr != nil {
		log.Error(ctx).Str("sedoc_environment", service.RawEnvironment()).
			Msg("SEDOC_ZT_TOKEN_PEPPER is not set (or is the dev default) outside dev; zero-trust share routes will return 503")
	}
	ztHandler := handler.NewZTShareHandler(pool, svc, s3c, docKMS, ztPepper)

	ztAdminMux := http.NewServeMux()
	ztHandler.RegisterAdmin(ztAdminMux)
	rootMux.Handle("POST /api/v1/admin/share-links/zt", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(ztAdminMux),
	))
	rootMux.Handle("POST /api/v1/admin/share-links/zt/{token_id}/revoke",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(ztAdminMux),
		))
	rootMux.Handle("GET /api/v1/admin/share-links/zt/{token_id}/telemetry",
		middleware.CorrelationHTTP(
			middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(ztAdminMux),
		))

	ztPublicMux := http.NewServeMux()
	ztHandler.RegisterPublic(ztPublicMux)
	// Per-IP rate limit on the public token-auth routes. 30 req/min
	// is comfortable for an honest viewer (page navigation + scroll
	// telemetry on a 50-page PDF) but caps brute-force token guessing
	// and telemetry spam from a single source. Matches the policy
	// already in place for /api/v1/shared/.
	ztPublicLimiter := middleware.NewIPRateLimiter(30, 30, time.Minute)
	rootMux.Handle("GET /api/v1/zt/{token_id}/manifest", middleware.CorrelationHTTP(ztPublicLimiter(ztPublicMux)))
	rootMux.Handle("GET /api/v1/zt/{token_id}/stream", middleware.CorrelationHTTP(ztPublicLimiter(ztPublicMux)))
	rootMux.Handle("POST /api/v1/zt/{token_id}/telemetry", middleware.CorrelationHTTP(ztPublicLimiter(ztPublicMux)))

	// ADR 0101 — cross-format compare. Single POST endpoint; no
	// new state. Reads canonical text from ocr_results; SessionAuth
	// sets tenant + user on ctx.
	compareMux := http.NewServeMux()
	handler.NewCompareHandler(pool).Register(compareMux)
	rootMux.Handle("POST /api/v1/compare", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(compareMux),
	))

	// ADR 0102 — predictive filing suggestions. Pre-upload predict +
	// post-decision feedback.
	pfMux := http.NewServeMux()
	handler.NewPredictiveFilingHandler(pool).Register(pfMux)
	rootMux.Handle("POST /api/v1/uploads/predict", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(pfMux),
	))
	rootMux.Handle("POST /api/v1/uploads/predict/feedback", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(pfMux),
	))

	// ADR 0104 — clause library CRUD + search. Five routes share one
	// SessionAuth chain; tenantOwnerOrFail (misleading name) only
	// checks authentication, so mutating clause CRUD here is
	// authenticated-tenant-gated, not role-gated. Approval state is
	// separately admin/owner-gated via the dedicated POST/DELETE
	// /api/v1/clauses/{id}/approve endpoints below.
	clMux := http.NewServeMux()
	handler.NewClausesHandler(pool).Register(clMux)
	clauseAuth := middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(clMux)
	rootMux.Handle("GET /api/v1/clauses", middleware.CorrelationHTTP(clauseAuth))
	rootMux.Handle("GET /api/v1/clauses/{id}", middleware.CorrelationHTTP(clauseAuth))
	rootMux.Handle("POST /api/v1/clauses", middleware.CorrelationHTTP(clauseAuth))
	rootMux.Handle("PATCH /api/v1/clauses/{id}", middleware.CorrelationHTTP(clauseAuth))
	rootMux.Handle("DELETE /api/v1/clauses/{id}", middleware.CorrelationHTTP(clauseAuth))

	// ADR 0104 Phases 2/4 + approval — detection results, variations,
	// approve/revoke. Same SessionAuth chain as the CRUD routes;
	// admin/owner gate for approve lives in the handler.
	cmMux := http.NewServeMux()
	handler.NewClauseMatchesHandler(pool).Register(cmMux)
	clauseMatchAuth := middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(cmMux)
	rootMux.Handle("GET /api/v1/documents/{id}/clause-matches", middleware.CorrelationHTTP(clauseMatchAuth))
	rootMux.Handle("GET /api/v1/clauses/{id}/variations", middleware.CorrelationHTTP(clauseMatchAuth))
	rootMux.Handle("POST /api/v1/clauses/{id}/approve", middleware.CorrelationHTTP(clauseMatchAuth))
	rootMux.Handle("DELETE /api/v1/clauses/{id}/approve", middleware.CorrelationHTTP(clauseMatchAuth))

	// ADR 0099 — contract intelligence graph. GET is read-only and
	// uses SessionAuth (so the tenant + user context is set); the
	// two mutating routes also require admin/owner role at the
	// handler layer.
	cgMux := http.NewServeMux()
	handler.NewContractGraphHandler(pool, svc).Register(cgMux)
	rootMux.Handle("GET /api/v1/contracts/{document_id}/graph", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(cgMux),
	))
	rootMux.Handle("POST /api/v1/contracts/{document_id}/edges", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(cgMux),
	))
	rootMux.Handle("DELETE /api/v1/contracts/{document_id}/edges/{edge_id}", middleware.CorrelationHTTP(
		middleware.SessionAuth(middleware.SessionAuthConfig{Pool: pool})(cgMux),
	))

	// §9.4 / G5 — internal retention-sweep endpoint for the
	// vaultdms-retention CronJob.
	retentionSweepMux := http.NewServeMux()
	handler.NewRetentionSweepHandler(svc, *log.Z()).Register(retentionSweepMux)
	rootMux.Handle("POST /internal/v1/retention/sweep",
		middleware.CorrelationHTTP(retentionSweepMux))

	// Records cutoff sweep — the "janitor proposes disposition" step. Driven
	// per-tenant by the same daily CronJob pattern as the retention sweep:
	// flips declared records past cutoff to cutoff_pending (review queue).
	recordsSweepMux := http.NewServeMux()
	recordsHandler.RegisterInternal(recordsSweepMux)
	rootMux.Handle("POST /internal/v1/records/cutoff-sweep",
		middleware.CorrelationHTTP(recordsSweepMux))

	// Search reconcile — rebuilds a tenant's OpenSearch projection from
	// source of truth via dms.document.reindexed.v1 outbox events. Run
	// once after deploying the indexer partial-update fix (see
	// docs/runbooks/search-reindex.md); kept for future drift repair.
	searchReindexMux := http.NewServeMux()
	handler.NewSearchReindexHandler(svc, *log.Z()).RegisterInternal(searchReindexMux)
	// The handler reads the tenant off the context, so the identity
	// middleware has to run — without TenantHTTP the documented repair
	// tool 401'd on every call no matter what headers were sent, which
	// made it useless exactly when it was needed (backfilling the index
	// after an indexer fix). Gateway signature first: this route is on
	// the internal mux and must not be reachable from outside.
	rootMux.Handle("POST /internal/v1/search/reindex",
		middleware.CorrelationHTTP(
			middleware.RequireGatewaySignature()(
				middleware.TenantHTTP(pool)(searchReindexMux))))

	// ADR 0065 — the concrete WOPI file resolver: token → (tenant, doc,
	// version), GetFile streams (decrypting) blobs, PutFile commits a
	// NEW version through storage upload + CreateVersion (permission,
	// legal hold, WORM, outbox events). Shared with the OnlyOffice
	// callback below so both editors save through one write path.
	wopiResolver := handler.NewDBWOPIResolver(pool, s3c, docKMS, storageClient, svc, *log.Z())

	// §10.3 / E6 — OnlyOffice editor config + save callback.
	onlyOfficeMux := http.NewServeMux()
	onlyOfficeH := handler.NewOnlyOfficeHandler(*log.Z())
	// D-13: unless SEDOC_ENVIRONMENT is explicitly dev, SEDOC_ONLYOFFICE_JWT
	// must be set and must not be the compose dev default; otherwise
	// config/callback answer 503 (the handler reads the raw variable).
	// Status 2/6 (ready-to-save / force-save) download-and-commit. Redis
	// carries the WOPI locks so a version locked by another editor
	// session rejects the save-back.
	onlyOfficeH.Saver = wopiResolver
	onlyOfficeH.Redis = rdb
	// D-6: the edit config (with its write-capable callback token) is only
	// minted for callers who hold edit on the version's document.
	onlyOfficeH.Authz = svc
	onlyOfficeH.Register(onlyOfficeMux)
	rootMux.Handle("GET /api/v1/documents/{id}/versions/{vid}/onlyoffice/config",
		middleware.CorrelationHTTP(onlyOfficeMux))
	rootMux.Handle("POST /api/v1/documents/{id}/versions/{vid}/onlyoffice/callback",
		middleware.CorrelationHTTP(onlyOfficeMux))

	// ADR 0065 — WOPI host. Mounted at /wopi/* so editors (Collabora,
	// OnlyOffice over WOPI, future Office Web) hit the spec-compliant
	// surface alongside the legacy /onlyoffice/* path.
	//
	// IMPORTANT: WOPI does NOT carry the gateway signature header —
	// editors call us directly. The middleware chain wrapping rootMux
	// includes RequireGatewaySignature which would 403 every WOPI
	// call, so we mount the WOPI mux at the very top before the
	// signature gate. The access_token query param is the auth
	// boundary instead.
	wopiMux := http.NewServeMux()
	wopiH := handler.NewWOPIHandler(rdb, *log.Z())
	// ADR 0065 — concrete auditor wired to the existing outbox so
	// session_started / session_ended events flow through the same
	// publisher every other audit row uses.
	wopiH.Auditor = handler.NewOutboxWOPIAuditor(pool, database.NewOutboxRepository(), *log.Z())
	// The resolver that makes CheckFileInfo/GetFile/PutFile real —
	// previously left nil, which 503'd every WOPI file route and made
	// edit-in-Collabora dead on arrival.
	wopiH.FileResolver = wopiResolver
	wopiH.Register(wopiMux)

	// ADR 0065 — POST /api/v1/documents/{id}/versions/{vid}/coauth/start
	// mints WOPI access_tokens for the calling user and returns the
	// iframe URL. This route IS gateway-signed (it's the
	// authenticated kickoff from the FE), so it lives on rootMux.
	coauthStartMux := http.NewServeMux()
	handler.NewCoauthStartHandler(svc, *log.Z()).Register(coauthStartMux)
	rootMux.Handle("POST /api/v1/documents/{id}/versions/{vid}/coauth/start",
		middleware.CorrelationHTTP(coauthStartMux))

	// ADR 0066 — threaded comments + reactions. Real-time fan-out
	// happens via the collaboration WS service which consumes the
	// dms.comment.* outbox subjects we emit on every transition.
	commentsMux := http.NewServeMux()
	handler.NewCommentsHandler(svc, *log.Z()).Register(commentsMux)
	rootMux.Handle("POST /api/v1/documents/{id}/comments", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("GET /api/v1/documents/{id}/comments", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("POST /api/v1/comments/{cid}/replies", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("PATCH /api/v1/comments/{cid}", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("DELETE /api/v1/comments/{cid}", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("POST /api/v1/comments/{cid}/resolve", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("POST /api/v1/comments/{cid}/unresolve", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("POST /api/v1/comments/{cid}/reactions", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("DELETE /api/v1/comments/{cid}/reactions", middleware.CorrelationHTTP(commentsMux))
	rootMux.Handle("GET /api/v1/comments/{cid}/reactions", middleware.CorrelationHTTP(commentsMux))

	// Tasks (ADR 0068) moved to services/task on 2026-07-28 — routes,
	// service, repository and the hourly sweep all live there now. Still
	// distinct from workflow_tasks (approval-step state) in
	// services/workflow.

	// ADR 0118 — workspace templates: gallery CRUD + ProvisionFromTemplate.
	// Provision walks the template tree in ONE tenant tx (folders +
	// placeholder docs + grants + outbox events).
	templatesMux := http.NewServeMux()
	handler.NewTemplatesHandler(svc, *log.Z()).Register(templatesMux)
	rootMux.Handle("GET /api/v1/templates", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("POST /api/v1/templates", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("GET /api/v1/templates/{id}", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("PUT /api/v1/templates/{id}", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("DELETE /api/v1/templates/{id}", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("GET /api/v1/templates/{id}/variables", middleware.CorrelationHTTP(templatesMux))
	rootMux.Handle("POST /api/v1/templates/{id}/provision", middleware.CorrelationHTTP(templatesMux))

	// ADR 0119 — governed analytics query API + saved/scheduled reports.
	analyticsMux := http.NewServeMux()
	handler.NewAnalyticsHandler(svc, *log.Z()).Register(analyticsMux)
	rootMux.Handle("/api/v1/analytics/", middleware.CorrelationHTTP(analyticsMux))

	// §17.3 / D10 — annotation CRUD. Pinned method+path patterns so
	// only the annotation surface lands here; other
	// /api/v1/documents/* paths continue to the grpc-gateway.
	annotationsMux := http.NewServeMux()
	handler.NewAnnotationsHandler(svc, *log.Z()).Register(annotationsMux)
	rootMux.Handle("POST /api/v1/documents/{id}/versions/{vid}/annotations",
		middleware.CorrelationHTTP(annotationsMux))
	rootMux.Handle("GET /api/v1/documents/{id}/versions/{vid}/annotations",
		middleware.CorrelationHTTP(annotationsMux))
	rootMux.Handle("PATCH /api/v1/annotations/{id}", middleware.CorrelationHTTP(annotationsMux))
	rootMux.Handle("DELETE /api/v1/annotations/{id}", middleware.CorrelationHTTP(annotationsMux))

	// ADR 0052 — auto-tagging review surface. Pinned method+path so
	// only the auto-tag sub-paths land here; other /api/v1/documents/*
	// continues to the gRPC-gateway.
	autoTagMux := http.NewServeMux()
	handler.NewAutoTagHandler(svc, *log.Z()).Register(autoTagMux)
	rootMux.Handle("GET /api/v1/documents/{id}/tag-suggestions",
		middleware.CorrelationHTTP(autoTagMux))
	rootMux.Handle("POST /api/v1/documents/{id}/tag-suggestions/review",
		middleware.CorrelationHTTP(autoTagMux))
	rootMux.Handle("GET /api/v1/admin/tag-suggestions",
		middleware.CorrelationHTTP(autoTagMux))
	rootMux.Handle("GET /api/v1/admin/auto-tag-config",
		middleware.CorrelationHTTP(autoTagMux))
	rootMux.Handle("PUT /api/v1/admin/auto-tag-config",
		middleware.CorrelationHTTP(autoTagMux))

	// ADR 0053 — smart-routing review surface + admin rule CRUD.
	smartRouteMux := http.NewServeMux()
	handler.NewSmartRouteHandler(svc, *log.Z()).Register(smartRouteMux)
	rootMux.Handle("GET /api/v1/documents/{id}/route-suggestions",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("POST /api/v1/documents/{id}/route-suggestions/{sid}/accept",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("POST /api/v1/documents/{id}/route-suggestions/{sid}/dismiss",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("GET /api/v1/admin/routing-rules",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("POST /api/v1/admin/routing-rules",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("PUT /api/v1/admin/routing-rules/{id}",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("DELETE /api/v1/admin/routing-rules/{id}",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("GET /api/v1/admin/smart-routing-config",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("PUT /api/v1/admin/smart-routing-config",
		middleware.CorrelationHTTP(smartRouteMux))
	rootMux.Handle("GET /api/v1/admin/filing-analytics",
		middleware.CorrelationHTTP(smartRouteMux))

	// ADR 0054 — compliance PII/PHI review surface + admin config.
	// Distinct mux from the legal-hold complianceMux above.
	piiComplianceMux := http.NewServeMux()
	handler.NewComplianceHandler(svc, *log.Z()).Register(piiComplianceMux)
	rootMux.Handle("GET /api/v1/documents/{id}/compliance",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("POST /api/v1/documents/{id}/compliance/{fid}/review",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("GET /api/v1/admin/compliance/dashboard",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("GET /api/v1/admin/compliance/findings",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("GET /api/v1/admin/compliance/config",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("PUT /api/v1/admin/compliance/config",
		middleware.CorrelationHTTP(piiComplianceMux))
	rootMux.Handle("POST /api/v1/admin/compliance/rescan/{id}",
		middleware.CorrelationHTTP(piiComplianceMux))

	// ADR 0057 — OCR quality scoring review surface + admin config.
	ocrQualityMux := http.NewServeMux()
	handler.NewOCRQualityHandler(svc, *log.Z()).Register(ocrQualityMux)
	rootMux.Handle("GET /api/v1/documents/{id}/ocr-quality",
		middleware.CorrelationHTTP(ocrQualityMux))
	rootMux.Handle("POST /api/v1/documents/{id}/ocr-quality/{vid}/{page}/review",
		middleware.CorrelationHTTP(ocrQualityMux))
	rootMux.Handle("GET /api/v1/admin/ocr-quality/review-queue",
		middleware.CorrelationHTTP(ocrQualityMux))
	rootMux.Handle("GET /api/v1/admin/ocr-quality/stats",
		middleware.CorrelationHTTP(ocrQualityMux))
	rootMux.Handle("GET /api/v1/admin/ocr-quality/config",
		middleware.CorrelationHTTP(ocrQualityMux))
	rootMux.Handle("PUT /api/v1/admin/ocr-quality/config",
		middleware.CorrelationHTTP(ocrQualityMux))

	// ADR 0058 — anomaly detection review surface (the trigger lives
	// on the intelligence service, POST /api/v1/intelligence/anomaly/run).
	anomalyMux := http.NewServeMux()
	handler.NewAnomalyHandler(svc, *log.Z()).Register(anomalyMux)
	rootMux.Handle("GET /api/v1/admin/anomalies",
		middleware.CorrelationHTTP(anomalyMux))
	rootMux.Handle("GET /api/v1/admin/anomalies/{id}",
		middleware.CorrelationHTTP(anomalyMux))
	rootMux.Handle("POST /api/v1/admin/anomalies/findings/{fid}/resolve",
		middleware.CorrelationHTTP(anomalyMux))
	rootMux.Handle("GET /api/v1/admin/anomaly-config",
		middleware.CorrelationHTTP(anomalyMux))
	rootMux.Handle("PUT /api/v1/admin/anomaly-config",
		middleware.CorrelationHTTP(anomalyMux))

	// §8 — classification-based access control admin surface.
	classificationMux := http.NewServeMux()
	handler.NewClassificationAdminHandler(svc, *log.Z()).Register(classificationMux)
	for _, route := range []string{
		"GET /api/v1/admin/classification/config",
		"PUT /api/v1/admin/classification/config",
		"GET /api/v1/admin/classification/rules",
		"POST /api/v1/admin/classification/rules",
		"DELETE /api/v1/admin/classification/rules/{id}",
		"PUT /api/v1/admin/classification/users/{userID}/clearance",
		"PUT /api/v1/admin/documents/{id}/classification",
	} {
		rootMux.Handle(route, middleware.CorrelationHTTP(classificationMux))
	}

	// §5 — dynamic viewer watermark admin surface.
	watermarkAdminMux := http.NewServeMux()
	handler.NewWatermarkAdminHandler(svc, *log.Z()).Register(watermarkAdminMux)
	for _, route := range []string{
		"GET /api/v1/admin/watermark/config",
		"PUT /api/v1/admin/watermark/config",
		"GET /api/v1/admin/watermark/overrides",
		"POST /api/v1/admin/watermark/overrides",
		"DELETE /api/v1/admin/watermark/overrides/{id}",
	} {
		rootMux.Handle(route, middleware.CorrelationHTTP(watermarkAdminMux))
	}

	// §5/§8 — IRM protected-export license dashboard.
	irmAdminMux := http.NewServeMux()
	irmAdminHandler.Register(irmAdminMux)
	for _, route := range []string{
		"GET /api/v1/admin/irm/containers",
		"GET /api/v1/admin/irm/containers/{id}/licenses",
		"POST /api/v1/admin/irm/containers/{id}/revoke",
		"POST /api/v1/admin/irm/licenses/{license_id}/revoke",
	} {
		rootMux.Handle(route, middleware.CorrelationHTTP(irmAdminMux))
	}

	// ADR 0059 — classification correction surface (single + bulk).
	classifyCorrectionsMux := http.NewServeMux()
	handler.NewClassifyCorrectionHandler(svc, *log.Z()).Register(classifyCorrectionsMux)
	rootMux.Handle("POST /api/v1/documents/{id}/classify/correct",
		middleware.CorrelationHTTP(classifyCorrectionsMux))
	rootMux.Handle("GET /api/v1/documents/{id}/classify/corrections",
		middleware.CorrelationHTTP(classifyCorrectionsMux))
	rootMux.Handle("POST /api/v1/admin/documents/bulk-reclassify",
		middleware.CorrelationHTTP(classifyCorrectionsMux))

	// ADR 0079 — redaction review queue + apply + gated unredacted download.
	redactionReviewMux := http.NewServeMux()
	handler.NewRedactionReviewHandler(svc, *log.Z()).Register(redactionReviewMux)
	rootMux.Handle("GET /api/v1/documents/{id}/redaction-candidates",
		middleware.CorrelationHTTP(redactionReviewMux))
	rootMux.Handle("POST /api/v1/documents/{id}/redaction/candidates/{cid}/review",
		middleware.CorrelationHTTP(redactionReviewMux))
	rootMux.Handle("POST /api/v1/documents/{id}/redaction/apply",
		middleware.CorrelationHTTP(redactionReviewMux))
	rootMux.Handle("GET /api/v1/documents/{id}/versions/{vid}/unredacted",
		middleware.CorrelationHTTP(redactionReviewMux))

	// ADR 0078 — NER read + correction surface.
	nerMux := http.NewServeMux()
	handler.NewNERHandler(svc, *log.Z()).Register(nerMux)
	rootMux.Handle("GET /api/v1/documents/{id}/entities",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("POST /api/v1/documents/{id}/entities/correct",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("GET /api/v1/documents/{id}/entities/corrections",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("GET /api/v1/admin/ner-config",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("PUT /api/v1/admin/ner-config",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("PUT /api/v1/admin/ner-config/api-key",
		middleware.CorrelationHTTP(nerMux))
	rootMux.Handle("DELETE /api/v1/admin/ner-config/api-key",
		middleware.CorrelationHTTP(nerMux))

	// ADR 0115 — document processing-status surface + reprocess.
	processingMux := http.NewServeMux()
	handler.NewProcessingHandler(svc).Register(processingMux)
	rootMux.Handle("GET /api/v1/documents/{id}/processing",
		middleware.CorrelationHTTP(processingMux))
	rootMux.Handle("POST /api/v1/documents/{id}/reprocess",
		middleware.CorrelationHTTP(processingMux))

	// ADR 0060 — active-learning model management surface (owner/admin gated).
	activeLearningMux := http.NewServeMux()
	handler.NewActiveLearningHandler(svc, *log.Z()).Register(activeLearningMux)
	rootMux.Handle("GET /api/v1/admin/models",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("GET /api/v1/admin/models/{id}",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("POST /api/v1/admin/models/{id}/promote",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("POST /api/v1/admin/models/{id}/retire",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("POST /api/v1/admin/models/retrain",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("GET /api/v1/admin/training-examples/stats",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("DELETE /api/v1/admin/training-examples/{id}",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("GET /api/v1/admin/active-learning/config",
		middleware.CorrelationHTTP(activeLearningMux))
	rootMux.Handle("PUT /api/v1/admin/active-learning/config",
		middleware.CorrelationHTTP(activeLearningMux))

	// ERP outbound push (integrations) — these specific gRPC-gateway routes
	// also accept a Bearer API key (per-route scope) so the ERP sync worker
	// can ingest documents service-to-service. Every other gRPC-gateway
	// route stays cookie-only via the catch-all below. Same
	// TenantHTTP + grpcGatewayInject chain so the identity stamped by either
	// auth path propagates into the outbound gRPC metadata.
	apiKeyGateway := func(scope string) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, scope)(
				middleware.TenantHTTP(pool)(grpcGatewayInject(gwMux))))
	}
	// Same chain, plus the Idempotency layer (after auth+tenant so the key is
	// tenant-scoped). Two flavours (Workstream 5):
	//   - apiKeyGatewayIdem    — resource-CREATING POSTs. IdempotencyRequired
	//     forces the header for API-key callers (the ERP integration) so a
	//     re-fired webhook can't duplicate; the web UI (session) stays exempt.
	//   - apiKeyGatewayMutate  — non-creating mutations (PATCH / move / batch).
	//     Idempotency is honoured when a key is supplied but not required.
	apiKeyGatewayIdem := func(scope string) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, scope)(
				middleware.TenantHTTP(pool)(
					middleware.IdempotencyRequired(pool)(grpcGatewayInject(gwMux)))))
	}
	apiKeyGatewayMutate := func(scope string) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, scope)(
				middleware.TenantHTTP(pool)(
					middleware.Idempotency(pool)(grpcGatewayInject(gwMux)))))
	}
	// Resource-creating POSTs → idempotency required for the integration.
	rootMux.Handle("POST /api/v1/documents", apiKeyGatewayIdem("documents:write"))
	rootMux.Handle("GET /api/v1/documents/{document_id}", apiKeyGateway("documents:read"))
	rootMux.Handle("POST /api/v1/documents/{document_id}/versions", apiKeyGatewayIdem("documents:write"))
	rootMux.Handle("GET /api/v1/workspaces/{workspace_id}/folders", apiKeyGateway("documents:read"))
	// Document + version reads — the ERP file explorer (Files BFF) lists a
	// folder's documents and inspects a document's versions with the service
	// key, the same way it already lists folders above. Permission-filtered in
	// the handler; the BFF additionally scopes to the authorized customer subtree.
	rootMux.Handle("GET /api/v1/workspaces/{workspace_id}/documents", apiKeyGateway("documents:read"))
	rootMux.Handle("GET /api/v1/documents/{document_id}/versions", apiKeyGateway("documents:read"))
	rootMux.Handle("POST /api/v1/workspaces/{workspace_id}/folders", apiKeyGatewayIdem("documents:write"))
	// Non-creating mutations the integration may re-fire → idempotency honoured.
	rootMux.Handle("PATCH /api/v1/folders/{folder_id}", apiKeyGatewayMutate("documents:write"))
	rootMux.Handle("POST /api/v1/folders/{folder_id}/visibility", apiKeyGatewayMutate("documents:write"))
	rootMux.Handle("POST /api/v1/documents/{document_id}/move", apiKeyGatewayMutate("documents:write"))
	rootMux.Handle("POST /api/v1/documents/batch/metadata", apiKeyGatewayMutate("documents:write"))
	// Metadata update — the ERP sync worker PATCHes the document (title /
	// tags / custom metadata) after it attaches a version. Without this
	// registration the route fell through to the cookie-only catch-all and
	// the whole push was reported failed on a misleading 401, so the ERP
	// retried and stacked duplicate versions.
	rootMux.Handle("PATCH /api/v1/documents/{document_id}", apiKeyGatewayMutate("documents:write"))
	// Delete — lets the ERP clean up documents it created. Same soft-delete
	// (→ Trash) handler the UI uses; its own scope, documents:delete, so a
	// write-only key never silently gains destructive power. Without this
	// registration the route fell through to the cookie-only catch-all and
	// API-key callers got a misleading 401 "missing or invalid tenant".
	rootMux.Handle("DELETE /api/v1/documents/{document_id}", apiKeyGatewayMutate("documents:delete"))
	// Folder delete cascades (soft) over the subtree as one restorable
	// cohort and needs "admin" on the folder — same scope, so the ERP can
	// also retire the per-customer folders it provisions.
	rootMux.Handle("DELETE /api/v1/folders/{folder_id}", apiKeyGatewayMutate("documents:delete"))

	// §3/§5 sync delta + device API. Session (web UI) OR API key (headless sync
	// agent, documents:read/write). Same SessionOrAPIKey + TenantHTTP chain as
	// the ERP integration routes above so a vdms_… key works.
	syncMux := http.NewServeMux()
	handler.NewSyncHandler(svc, *log.Z()).Register(syncMux)
	syncChain := func(scope string) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, scope)(
				middleware.TenantHTTP(pool)(syncMux)))
	}
	rootMux.Handle("GET /api/v1/sync/delta", syncChain("documents:read"))
	rootMux.Handle("GET /api/v1/sync/devices", syncChain("documents:read"))
	rootMux.Handle("GET /api/v1/sync/devices/{id}", syncChain("documents:read"))
	rootMux.Handle("POST /api/v1/sync/devices", syncChain("documents:write"))
	rootMux.Handle("PUT /api/v1/sync/devices/{id}/cursor", syncChain("documents:write"))
	rootMux.Handle("PUT /api/v1/sync/devices/{id}/folders", syncChain("documents:write"))
	rootMux.Handle("DELETE /api/v1/sync/devices/{id}", syncChain("documents:write"))

	// Stable external key (Workstream "Stable external key + upsert-by-
	// external-key"). The ERP create-or-versions + resolves documents by its
	// own business key. upsert reuses the SAME SessionOrAPIKey + TenantHTTP +
	// Idempotency chain as the document create/version writes above (manual
	// handler instead of the gateway because of the nested body + ":upsert"
	// custom verb); byExternalKey is a permission-filtered read.
	// WS7 — app-layer rate limit on the high-volume integration write routes
	// (:upsert + /ingest) as defense-in-depth behind Kong. Per-tenant fixed
	// window, 600/min default (generous for an ERP backfill burst but caps a
	// runaway), overridable via redis ratelimit:config:{tenant}:integration_write.
	// Placed AFTER TenantHTTP so the bucket keys on the resolved tenant, and
	// before Idempotency so a flood is shed before touching the idempotency store.
	integrationRL := middleware.NewRateLimiter(rdb, 600)
	externalKeyMux := http.NewServeMux()
	handler.NewExternalKeyHandler(svc).Register(externalKeyMux)
	rootMux.Handle("POST /api/v1/workspaces/{workspace_id}/documents:upsert",
		middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:write")(
				middleware.TenantHTTP(pool)(
					middleware.RateLimitPerTenantHTTP(integrationRL, "integration_write")(
						middleware.IdempotencyRequired(pool)(externalKeyMux))))))
	rootMux.Handle("GET /api/v1/documents:byExternalKey",
		middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:read")(
				middleware.TenantHTTP(pool)(externalKeyMux))))

	// WS3 — pre-commit ingestion pipeline. POST /ingest stages a completed
	// blob (no document/version yet). WS4 — the native review/triage queue at
	// /api/v1/review-queue lets a human resolve low-confidence routing. Same
	// SessionOrAPIKey + TenantHTTP chain as the document writes; the POSTs add
	// the Idempotency layer so a retry replays instead of re-staging /
	// double-committing.
	ingestMux := http.NewServeMux()
	handler.NewIngestionHandler(svc).Register(ingestMux)
	reviewMux := http.NewServeMux()
	handler.NewReviewQueueHandler(svc).Register(reviewMux)
	// createChain — resource-creating POSTs: idempotency required for the
	// integration (POST /ingest stages a new item). mutateChain — non-creating
	// mutations: idempotency honoured but not required (review resolve is
	// already self-idempotent on review status). readChain — GETs.
	createChain := func(h http.Handler) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:write")(
				middleware.TenantHTTP(pool)(
					middleware.RateLimitPerTenantHTTP(integrationRL, "integration_write")(
						middleware.IdempotencyRequired(pool)(h)))))
	}
	mutateChain := func(h http.Handler) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:write")(
				middleware.TenantHTTP(pool)(
					middleware.Idempotency(pool)(h))))
	}
	readChain := func(h http.Handler) http.Handler {
		return middleware.CorrelationHTTP(
			middleware.SessionOrAPIKey(middleware.SessionAuthConfig{Pool: pool}, "documents:read")(
				middleware.TenantHTTP(pool)(h)))
	}
	rootMux.Handle("POST /api/v1/ingest", createChain(ingestMux))
	rootMux.Handle("GET /api/v1/ingest/items", readChain(ingestMux))
	rootMux.Handle("GET /api/v1/review-queue", readChain(reviewMux))
	rootMux.Handle("GET /api/v1/review-queue/{id}", readChain(reviewMux))
	rootMux.Handle("POST /api/v1/review-queue/{id}/resolve", mutateChain(reviewMux))

	// All other routes (including gRPC-Gateway) go through default chain.
	// SessionAuthOptional populates ctx from the session cookie when
	// present — that lets TenantHTTP serve browser-native loaders
	// (`<img src>`, `<video src>`, `<a download>`) which can only send
	// cookies and can't attach the X-Tenant-ID header. Standard axios
	// callers continue to work via the header path (checked first).
	rootMux.Handle("/", middleware.RequestLogHTTP(log)(middleware.CorrelationHTTP(
		middleware.SessionAuthOptional(middleware.SessionAuthConfig{Pool: pool})(
			middleware.TenantHTTP(pool)(grpcGatewayInject(gwMux))))))

	// ADR 0065 — WOPI bypass. Editors hit /wopi/* directly (no
	// gateway in front), so we route /wopi/* to wopiMux without the
	// gateway-signature check. Auth is via the access_token query
	// param (see wopi_handler.go IssueWOPIToken).
	wopiAndRoot := http.NewServeMux()
	wopiAndRoot.Handle("/wopi/", wopiMux)
	mountPostReads(wopiAndRoot, func(next http.Handler) http.Handler {
		return middleware.RequireGatewaySignature()(
			middleware.SessionAuthOptional(middleware.SessionAuthConfig{Pool: pool})(
				middleware.CorrelationHTTP(next)))
	}, analyticsMux, irmMux)
	// FIX-1 (2026-05-31): wrap rootMux with SessionAuthOptional so every
	// authenticated request lands at downstream handlers with a
	// populated auth.UserInfo on ctx (trusted DB-derived role/tenant/
	// user). Handlers using callers()/authedContext() now read from ctx
	// and reject sessionless requests themselves; sessionless paths
	// (anonymous share links, ZT public viewer, OAuth callbacks) still
	// work because Optional just no-ops when the cookie is absent.
	wopiAndRoot.Handle("/",
		middleware.RequireGatewaySignature()(
			middleware.SessionAuthOptional(middleware.SessionAuthConfig{Pool: pool})(
				// License grace write-gate (ADR 0095): mutating requests return
				// 423 once the license is in grace/expired; reads stay open so a
				// tenant can export + wind down. No-op when active/unlicensed-dev.
				// A read that has to POST is exempt: see mountPostReads.
				middleware.LicenseWriteGate(rootMux),
			),
		))

	// otelhttp extracts the inbound W3C trace context and opens a SERVER
	// span per request. Inert (global no-op provider/propagator) unless
	// tracing.Init ran above, so it's safe to wrap unconditionally.
	// BUG-08 — response security headers, wrapped outermost so they also
	// land on the 401/403/429 responses written by the middleware below.
	// Endpoints that deliberately serve same-origin framed content (the
	// IRM protected stream) relax X-Frame-Options on their own response.
	secHeaders := middleware.SecurityHeaders(middleware.SecurityHeadersFromConfig(cfg))
	// DEC-19: body limits in front of the whole route tree (1 MiB default,
	// 64 MiB on document-carrying routes) and server timeouts — see
	// bodylimits.go.
	httpSrv := newHTTPServer(fmt.Sprintf(":%d", cfg.HTTPPort),
		secHeaders(otelhttp.NewHandler(withBodyLimits(wopiAndRoot), "document.http")))
	go func() {
		log.Info(ctx).Int("port", cfg.HTTPPort).Msg("http listening")
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error(ctx).Err(err).Msg("http serve")
		}
	}()

	// ---- Outbox publisher --------------------------------------------------
	outbox := database.NewOutboxPublisher(pool, js, serviceName, *log.Z())
	go outbox.Start(ctx)

	// ---- WS3 ingestion routing (embedded Temporal worker + consumer) ------
	// The worker serves IngestAndRoute on its own task queue; its activities
	// call the service layer in-process. The processed-event consumer starts
	// the workflow when the intelligence worker finishes OCR + key extraction.
	// Best-effort: without a Temporal client the staging + REST surface still
	// works and items sit at 'processed' until a worker comes up.
	var ingestWorker worker.Worker
	if tcDSR != nil {
		ingestWorker = worker.New(tcDSR, ingestroute.TaskQueue, worker.Options{})
		ingestWorker.RegisterWorkflow(ingestroute.IngestAndRoute)
		ingestWorker.RegisterActivity(ingestroute.NewActivities(svc, *log.Z()))
		if werr := ingestWorker.Start(); werr != nil {
			log.Error(ctx).Err(werr).Msg("ingestion-route worker start failed; auto-routing disabled")
			ingestWorker = nil
		} else if js != nil {
			if cerr := ingestroute.NewConsumer(js, tcDSR, *log.Z()).Start(ctx); cerr != nil {
				log.Error(ctx).Err(cerr).Msg("ingestion-route consumer start failed; processed events won't auto-route")
			}
		}
	} else {
		log.Warn(ctx).Msg("temporal client unavailable; WS3 ingestion auto-routing disabled (items stage but won't route)")
	}

	// ---- §8 classification denormalisation --------------------------------
	// Mirror the compliance scan (PII/PHI, ADR 0054) onto the documents row so
	// the read-path classification gate can evaluate sensitivity without a
	// cross-table join. Best-effort: without NATS the gate still works off any
	// manually-set classification.
	if js != nil {
		if cerr := classification.NewConsumer(js, pool, repos, *log.Z()).Start(ctx); cerr != nil {
			log.Error(ctx).Err(cerr).Msg("classification denorm consumer start failed; sensitivity won't auto-sync from scans")
		}
	}

	// ---- Metadata auto-linking ---------------------------------------------
	// Materialises document relationships (erp_* pointers, shared document
	// numbers) as contract-graph `references` edges on create/update events.
	// Best-effort: without NATS the manual edge API still works.
	if js != nil {
		if cerr := autolink.NewConsumer(js, autolink.NewStore(pool), *log.Z()).Start(ctx); cerr != nil {
			log.Error(ctx).Err(cerr).Msg("autolink consumer start failed; relationships won't auto-link")
		}
		// Default-workspace membership: every new user (dms.user.created.v1)
		// is enrolled into their tenant's is_default workspace so they see
		// exactly one workspace on first login. Best-effort: the list/get
		// paths also treat is_default as visible-to-all as a fallback.
		if cerr := onboarding.NewConsumer(js, pool, *log.Z()).Start(ctx); cerr != nil {
			log.Error(ctx).Err(cerr).Msg("default-membership consumer start failed; new users won't be auto-enrolled")
		}
	}

	// ---- Orphan-document GC -----------------------------------------------
	// Sweeps documents rows whose upload never produced a version (client
	// crash between create-row and complete-upload). Hourly tick, 24h grace.
	orphanGC := janitor.New(pool, *log.Z())
	go orphanGC.Start(ctx)

	// Sealed objects of purged documents whose delete did not finish.
	go svc.RunIRMSealedSweep(ctx)

	log.Info(ctx).Str("version", version).Msg(serviceName + " started")
	<-ctx.Done()
	log.Info(context.Background()).Msg(serviceName + " shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	grpcSrv.GracefulStop()
	_ = httpSrv.Shutdown(shutdownCtx)
	_ = hs.Shutdown(shutdownCtx)
	outbox.Stop()
	orphanGC.Stop()
	if ingestWorker != nil {
		ingestWorker.Stop()
	}
}

// ---- deny-all fallback when Policy Service is unreachable -----------------

// denyAllPolicyClient is used if the policy connection fails at startup.
// Every check returns allowed=false so the service fails closed until the
// dependency is available.
type denyAllPolicyClient struct{}

func (denyAllPolicyClient) CheckPermission(ctx context.Context, in *sedocv1.CheckPermissionRequest, _ ...grpc.CallOption) (*sedocv1.CheckPermissionResponse, error) {
	return &sedocv1.CheckPermissionResponse{Allowed: false, Reason: "policy service unavailable"}, nil
}

func (denyAllPolicyClient) BatchCheckPermission(ctx context.Context, in *sedocv1.BatchCheckPermissionRequest, _ ...grpc.CallOption) (*sedocv1.BatchCheckPermissionResponse, error) {
	out := &sedocv1.BatchCheckPermissionResponse{Results: make([]*sedocv1.CheckPermissionResponse, 0, len(in.GetChecks()))}
	for range in.GetChecks() {
		out.Results = append(out.Results, &sedocv1.CheckPermissionResponse{Allowed: false, Reason: "policy service unavailable"})
	}
	return out, nil
}

// dialAuthOpt opens a 5s-deadlined gRPC connection to the auth
// service. Returns nil + warns on failure so the bulk import path
// can degrade gracefully — user / group items return "auth service
// not configured" rather than tripping the whole batch.
func dialAuthOpt(ctx context.Context, log *logger.Logger, addr string) *grpc.ClientConn {
	if addr == "" {
		log.Warn(ctx).Msg("AUTH_SERVICE_ADDR empty; bulk user / group items will be skipped")
		return nil
	}
	dialCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	conn, err := grpc.DialContext(dialCtx, addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithBlock(),
	)
	if err != nil {
		log.Warn(ctx).Err(err).Str("addr", addr).
			Msg("auth gRPC dial failed; bulk user / group items will be skipped")
		return nil
	}
	return conn
}
