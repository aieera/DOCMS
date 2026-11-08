package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/aieera/sedoc/pkg/logger"
	"github.com/aieera/sedoc/services/search/internal/opensearch"
)

// An index left unmigrated still answers, so the start carries on.
func TestStartIndexing_ConsumesAfterAnIncompleteMigration(t *testing.T) {
	var order []string
	err := startIndexing(t.Context(),
		func(context.Context) error { order = append(order, "migrate"); return errors.New("slow cluster") },
		func(context.Context) error { order = append(order, "consume"); return nil },
		logger.New("search", "test", "error"))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(order, " "); got != "migrate consume" {
		t.Fatalf("order = %q", got)
	}
}

// A closed index refuses every write: consuming would burn each event's
// MaxDeliver, and only a restart would notice.
func TestStartIndexing_StopsOnAClosedIndex(t *testing.T) {
	consumed := false
	err := startIndexing(t.Context(),
		func(context.Context) error { return fmt.Errorf("t1: %w", opensearch.ErrIndexClosed) },
		func(context.Context) error { consumed = true; return nil },
		logger.New("search", "test", "error"))
	if !errors.Is(err, opensearch.ErrIndexClosed) {
		t.Fatalf("want ErrIndexClosed, got %v", err)
	}
	if consumed {
		t.Fatal("must not consume with an index closed")
	}
}

// The migration can take minutes and Helm's startupProbe gives /healthz 60 s, so
// the health port has to be up first; and /readyz, which only pings Postgres,
// Redis and NATS, must not send traffic to a port nobody is listening on yet.
// main() cannot run in a test, so this reads the order off its source.
func TestMain_ServesBeforeItMigrates(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	body := string(src)
	migrate := strings.Index(body, "startIndexing(ctx,")
	if migrate < 0 {
		t.Fatal("main does not call startIndexing")
	}
	for _, listener := range []string{"hs.Start(", "grpcSrv.Serve(", "httpSrv.ListenAndServe("} {
		i := strings.Index(body, listener)
		if i < 0 || i > migrate {
			t.Errorf("%s must come before the migration", listener)
		}
	}
}
