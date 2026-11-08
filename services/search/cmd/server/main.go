// Package main boots the SeDoc search service.
//
// Responsibilities:
//   - Lexical search via OpenSearch (semantic via Qdrant stubbed for Phase 11)
//   - NATS consumers for document/permission/OCR/classification/entity events
//   - REST API: search, autocomplete, saved searches
//   - Index template bootstrap on startup
package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"google.golang.org/grpc"

	"github.com/aieera/sedoc/pkg/config"
	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/events"
	"github.com/aieera/sedoc/pkg/health"
	"github.com/aieera/sedoc/pkg/license"
	"github.com/aieera/sedoc/pkg/logger"
	"github.com/aieera/sedoc/pkg/middleware"
	"github.com/aieera/sedoc/pkg/tracing"
	"github.com/aieera/sedoc/services/search/internal/handler"
	"github.com/aieera/sedoc/services/search/internal/opensearch"
	"github.com/aieera/sedoc/services/search/internal/repository"
	"github.com/aieera/sedoc/services/search/internal/service"
	"github.com/aieera/sedoc/services/search/internal/vector"
)

const serviceName = "search"

var version = "dev"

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
	// or OTEL_EXPORTER_OTLP_ENDPOINT is set. The indexer's handlerCtx extracts
	// the trace context the outbox publisher stamped onto each NATS message,
	// so search-index spans link back to the upload that produced the event.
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
	// public key bundled in pkg/license/dev_pubkey.go, and caches the parsed
	// claims for license.Current() readers. Absent license is OK
	// (unlicensed_dev_mode); a present-but-invalid license is fatal, and
	// SEDOC_REQUIRE_LICENSE=true escalates absence to fatal too.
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
	// FIX-7 follow-up: RLS posture gate. Refuses to start when the
	// connection role unexpectedly has BYPASSRLS; set
	// SEDOC_ALLOW_BYPASS_RLS=1 in dev to opt in.

	rdb := redis.NewClient(&redis.Options{Addr: cfg.RedisURL, Password: cfg.RedisPassword, DB: cfg.RedisDB})
	defer func() { _ = rdb.Close() }()

	nc, js, err := events.ConnectNATS(cfg.NATSURL)
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("nats connect")
	}
	defer nc.Close()

	// ---- OpenSearch --------------------------------------------------------
	osCli, err := opensearch.NewReal(ctx, opensearch.Config{
		URL:      cfg.OpenSearchURL,
		Username: cfg.OpenSearchUsername,
		Password: cfg.OpenSearchPassword,
		Insecure: cfg.Environment != "prod",
		Logger:   *log.Z(),
	})
	if err != nil {
		log.Fatal(ctx).Err(err).Msg("opensearch connect")
	}

	// ---- Service layer -----------------------------------------------------
	repo := repository.New(pool)

	// §7.1 / D6 part 2 — optional dense-vector path. Wires only when
	// both env vars are set (dev without intelligence running leaves
	// them empty, and hybrid mode degrades to lexical).
	var vecClient *vector.Client
	if embedURL, qdrantURL := os.Getenv("SEDOC_INTELLIGENCE_EMBED_URL"),
		os.Getenv("SEDOC_QDRANT_URL"); embedURL != "" && qdrantURL != "" {
		coll := os.Getenv("SEDOC_QDRANT_COLLECTION")
		if coll == "" {
			coll = "vaultdms_chunks"
		}
		// Relevance floor for the ANN leg; 0/unset → vector.DefaultMinScore.
		minScore, _ := strconv.ParseFloat(os.Getenv("SEDOC_SEMANTIC_MIN_SCORE"), 64)
		vecClient, err = vector.New(vector.Config{
			IntelligenceEmbedURL: embedURL,
			QdrantBaseURL:        qdrantURL,
			Collection:           coll,
			MinScore:             minScore,
			InternalKey:          os.Getenv("SEDOC_INTERNAL_API_KEY"),
		})
		if err != nil {
			log.Warn(ctx).Err(err).Msg("vector client init failed; hybrid search disabled")
			vecClient = nil
		} else if os.Getenv("SEDOC_INTERNAL_API_KEY") == "" {
			// C-8: intelligence rejects keyless /internal/v1 calls; the
			// vector leg fails closed and hybrid degrades to lexical.
			log.Warn(ctx).Msg("SEDOC_INTERNAL_API_KEY unset; semantic search will fail closed (lexical only)")
		}
	}

	svc := service.New(service.Config{
		OS:     osCli,
		Repo:   repo,
		Redis:  rdb,
		Vector: vecClient,
		Logger: *log.Z(),
	})

	// ---- ADR 0083 permission-event debouncer ------------------------------
	// Coalesces dms.permission.changed.v1 events on a 5s window per
	// (tenant, resource_type, resource_id) so a bulk grant rollout
	// fans out as one OpenSearch update per resource, not N.
	lagObserver := service.NewLagObserver()
	debouncer := service.NewPermissionDebouncer(svc, *log.Z(), lagObserver)
	go debouncer.Run(ctx)
	defer debouncer.Close()

	// ---- NATS indexer ------------------------------------------------------
	indexer := service.NewIndexer(svc, debouncer, js, *log.Z())
	defer indexer.Stop()

	// ---- Health ------------------------------------------------------------
	hs := health.NewServerWithMeta("search", cfg.Region, pool, rdb, nc, nil)
	go func() {
		if err := hs.Start(fmt.Sprintf(":%d", cfg.HealthPort)); err != nil {
			log.Error(ctx).Err(err).Msg("health server")
		}
	}()

	// ---- gRPC (still available for inter-service calls) --------------------
	grpcSrv := grpc.NewServer(grpc.ChainUnaryInterceptor(
		middleware.RecoveryInterceptor(log),
		middleware.CorrelationInterceptor(),
		middleware.TenantInterceptor(pool),
		middleware.UserIdentityInterceptor(),
		middleware.RequestLogInterceptor(log),
	))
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

	// ---- HTTP REST ---------------------------------------------------------
	mux := http.NewServeMux()
	h := handler.New(svc, debouncer, *log.Z())
	h.Register(mux)

	// BUG-08 — response security headers, wrapped outermost so they also
	// land on the 401/403/429 responses written by the middleware below.
	secHeaders := middleware.SecurityHeaders(middleware.SecurityHeadersFromConfig(cfg))
	// DEC-19: bounded read/write/idle timeouts (no streaming routes).
	httpSrv := &http.Server{
		Addr: fmt.Sprintf(":%d", cfg.HTTPPort),
		// otelhttp opens a SERVER span per request (inert without tracing.Init).
		Handler:           secHeaders(otelhttp.NewHandler(newHTTPHandler(pool, mux), "search.http")),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	go func() {
		log.Info(ctx).Int("port", cfg.HTTPPort).Msg("http listening")
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error(ctx).Err(err).Msg("http serve")
		}
	}()

	// ---- Outbox publisher --------------------------------------------------
	outbox := database.NewOutboxPublisher(pool, js, serviceName, *log.Z())
	go outbox.Start(ctx)

	// Last, so the ports above are up while this runs: it can take minutes,
	// Helm's startupProbe gives /healthz 60 s, and /readyz does not look past
	// Postgres, Redis and NATS.
	if err := startIndexing(ctx, osCli.MigrateTitleParts, indexer.Start, log); err != nil {
		log.Fatal(ctx).Err(err).Msg("indexer start")
	}

	log.Info(ctx).Str("version", version).Msg(serviceName + " started")
	<-ctx.Done()
	log.Info(context.Background()).Msg(serviceName + " shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	grpcSrv.GracefulStop()
	_ = httpSrv.Shutdown(shutdownCtx)
	_ = hs.Shutdown(shutdownCtx)
	outbox.Stop()
}

// silence unused
var _ zerolog.Logger

// startIndexing migrates the indices, then consumes. In that order: a write
// refused while an index is closed is Nak'd straight back and would burn through
// MaxDeliver within the close.
//
// The migration is bounded so a slow cluster cannot hold up consuming, and its
// failure is not fatal: an index left unmigrated still answers, without matching
// inside file names, and what is left runs on the next start. An index left
// closed answers nothing, so that one stops the start; the restart reopens it.
func startIndexing(ctx context.Context, migrate, consume func(context.Context) error, log *logger.Logger) error {
	migrateCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	if err := migrate(migrateCtx); err != nil {
		if errors.Is(err, opensearch.ErrIndexClosed) {
			return err
		}
		log.Error(ctx).Err(err).Msg("title.parts index migration incomplete; it resumes on the next start")
	}
	return consume(ctx)
}
