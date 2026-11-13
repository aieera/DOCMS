package opensearch

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"
)

// fakeCluster is one OpenSearch index as the migration sees it. It records the
// calls that change state, in order, and answers the read calls from state.
type fakeCluster struct {
	mu           sync.Mutex
	status       string
	hasAnalyzer  bool
	hasMapping   bool
	pending      int
	failSettings bool
	failRead     bool // GET _settings refused
	failList     bool // _cat/indices refused
	failOpens    int  // how many _open calls to refuse; negative: all of them
	calls        []string
	bodies       map[string]string
}

const fakeIndex = "dms-documents-t1"

func (f *fakeCluster) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	raw, _ := io.ReadAll(r.Body)
	key := r.Method + " " + r.URL.Path
	reply := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	switch key {
	case "GET /_cat/indices/dms-documents-*":
		if f.failList {
			http.Error(w, `{"error":"boom"}`, http.StatusServiceUnavailable)
			return
		}
		reply([]map[string]string{{"index": fakeIndex, "status": f.status}})
	case "GET /" + fakeIndex + "/_settings":
		if f.failRead {
			http.Error(w, `{"error":"boom"}`, http.StatusServiceUnavailable)
			return
		}
		analyzers := map[string]any{"autocomplete_analyzer": map[string]any{}}
		if f.hasAnalyzer {
			analyzers[FilenameAnalyzer] = map[string]any{}
		}
		reply(map[string]any{fakeIndex: map[string]any{"settings": map[string]any{"index": map[string]any{
			"analysis": map[string]any{"analyzer": analyzers},
		}}}})
	case "GET /" + fakeIndex + "/_mapping/field/" + titlePartsField:
		mappings := map[string]any{}
		if f.hasMapping {
			mappings[titlePartsField] = map[string]any{}
		}
		reply(map[string]any{fakeIndex: map[string]any{"mappings": mappings}})
	case "POST /" + fakeIndex + "/_count":
		reply(map[string]any{"count": f.pending})
	case "POST /" + fakeIndex + "/_close":
		f.calls = append(f.calls, "close")
		f.status = "close"
		reply(map[string]any{"acknowledged": true})
	case "POST /" + fakeIndex + "/_open":
		f.calls = append(f.calls, "open")
		if f.failOpens != 0 {
			f.failOpens--
			http.Error(w, `{"error":"boom"}`, http.StatusServiceUnavailable)
			return
		}
		f.status = "open"
		reply(map[string]any{"acknowledged": true})
	case "PUT /" + fakeIndex + "/_settings":
		f.calls = append(f.calls, "settings")
		f.bodies["settings"] = string(raw)
		if f.failSettings {
			http.Error(w, `{"error":"boom"}`, http.StatusInternalServerError)
			return
		}
		if f.status != "close" {
			http.Error(w, `{"error":"non dynamic settings on open index"}`, http.StatusBadRequest)
			return
		}
		f.hasAnalyzer = true
		reply(map[string]any{"acknowledged": true})
	case "PUT /" + fakeIndex + "/_mapping":
		f.calls = append(f.calls, "mapping")
		f.bodies["mapping"] = string(raw)
		f.hasMapping = true
		reply(map[string]any{"acknowledged": true})
	case "POST /" + fakeIndex + "/_update_by_query":
		f.calls = append(f.calls, "backfill")
		f.bodies["backfill"] = string(raw) + "?" + r.URL.RawQuery
		reply(map[string]any{"task": "node:1"})
	default:
		http.Error(w, "unexpected "+key, http.StatusNotImplemented)
	}
}

func runMigration(t *testing.T, f *fakeCluster) error {
	t.Helper()
	if f.bodies == nil {
		f.bodies = map[string]string{}
	}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	c := &RealClient{raw: newRawClient(srv.URL, "", "", false), log: zerolog.Nop()}
	err := c.MigrateTitleParts(context.Background())
	// The handler releases f.mu after it has answered. The tests read the fake's
	// state without the lock, and the race detector cannot see the HTTP round trip
	// as ordering, so wait here for the last handler to be done.
	f.mu.Lock()
	f.mu.Unlock() //nolint:staticcheck // SA2001: the empty critical section is the barrier
	return err
}

func wantCalls(t *testing.T, f *fakeCluster, want ...string) {
	t.Helper()
	if got := strings.Join(f.calls, " "); got != strings.Join(want, " ") {
		t.Fatalf("calls = %q, want %q", got, strings.Join(want, " "))
	}
}

func TestMigrateTitleParts_UpgradesAnOldIndex(t *testing.T) {
	f := &fakeCluster{status: "open", pending: 13}
	if err := runMigration(t, f); err != nil {
		t.Fatal(err)
	}
	wantCalls(t, f, "close", "settings", "open", "mapping", "backfill")
	if f.status != "open" {
		t.Fatalf("index left %s", f.status)
	}
	if !strings.Contains(f.bodies["settings"], FilenameAnalyzer) {
		t.Errorf("settings body = %s", f.bodies["settings"])
	}
	for _, want := range []string{`"parts"`, `"keyword"`, `"autocomplete"`} {
		if !strings.Contains(f.bodies["mapping"], want) {
			t.Errorf("mapping body lacks %s: %s", want, f.bodies["mapping"])
		}
	}
	for _, want := range []string{"title.parts", "must_not", "conflicts=proceed", "wait_for_completion=false"} {
		if !strings.Contains(f.bodies["backfill"], want) {
			t.Errorf("backfill lacks %s: %s", want, f.bodies["backfill"])
		}
	}
}

func TestMigrateTitleParts_NothingToDoOnAMigratedIndex(t *testing.T) {
	f := &fakeCluster{status: "open", hasAnalyzer: true, hasMapping: true}
	if err := runMigration(t, f); err != nil {
		t.Fatal(err)
	}
	wantCalls(t, f)
}

// A crash between the settings write and the backfill leaves a half-migrated
// index; the next start finishes it without closing the index again.
func TestMigrateTitleParts_ResumesWithoutClosing(t *testing.T) {
	f := &fakeCluster{status: "open", hasAnalyzer: true, pending: 2}
	if err := runMigration(t, f); err != nil {
		t.Fatal(err)
	}
	wantCalls(t, f, "mapping", "backfill")
}

func TestMigrateTitleParts_ReopensAnIndexACrashLeftClosed(t *testing.T) {
	f := &fakeCluster{status: "close", hasAnalyzer: true, hasMapping: true}
	if err := runMigration(t, f); err != nil {
		t.Fatal(err)
	}
	wantCalls(t, f, "open")
}

// Search and indexing are down while the index is closed, so no failure may
// leave it that way.
func TestMigrateTitleParts_ReopensWhenTheSettingsWriteFails(t *testing.T) {
	f := &fakeCluster{status: "open", failSettings: true, pending: 1}
	if err := runMigration(t, f); err == nil {
		t.Fatal("want the settings failure reported")
	}
	wantCalls(t, f, "close", "settings", "open")
	if f.status != "open" {
		t.Fatalf("index left %s", f.status)
	}
}

// The start gives the migration a budget; once spent it stops between indices
// instead of failing each remaining one in turn.
func TestMigrateTitleParts_StopsOnceTheContextEnds(t *testing.T) {
	f := &fakeCluster{status: "open", pending: 1, bodies: map[string]string{}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	c := &RealClient{raw: newRawClient(srv.URL, "", "", false), log: zerolog.Nop()}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := c.MigrateTitleParts(ctx); err == nil {
		t.Fatal("want the cancellation reported")
	}
	wantCalls(t, f)
}

// fastReopen keeps the reopen's retries out of the test's run time.
func fastReopen(t *testing.T) {
	t.Helper()
	budget, delay := reopenBudget, reopenRetryDelay
	reopenBudget, reopenRetryDelay = 100*time.Millisecond, time.Millisecond
	t.Cleanup(func() { reopenBudget, reopenRetryDelay = budget, delay })
}

// The deferred _open can fail like any other call, and running on with the
// index closed fails that tenant's search and burns MaxDeliver on every event.
func TestMigrateTitleParts_RetriesAReopenThatFails(t *testing.T) {
	fastReopen(t)
	f := &fakeCluster{status: "open", failOpens: 1, pending: 1}
	err := runMigration(t, f)
	if errors.Is(err, ErrIndexClosed) {
		t.Fatalf("the index came back, so this is no closed-index failure: %v", err)
	}
	if f.status != "open" {
		t.Fatalf("index left %s", f.status)
	}
}

func TestMigrateTitleParts_ReportsAnIndexThatStaysClosed(t *testing.T) {
	fastReopen(t)
	f := &fakeCluster{status: "open", failOpens: -1, pending: 1}
	if err := runMigration(t, f); !errors.Is(err, ErrIndexClosed) {
		t.Fatalf("want ErrIndexClosed, got %v", err)
	}
	if got := strings.Count(strings.Join(f.calls, " "), "open"); got < 2 {
		t.Fatalf("want the reopen retried, got %d attempts", got)
	}
}

// A closed index the run never reached, from an earlier crash, must not stay
// closed because the budget ran out first.
func TestMigrateTitleParts_ReopensAClosedIndexOnceTheBudgetIsSpent(t *testing.T) {
	fastReopen(t)
	f := &fakeCluster{status: "close", hasAnalyzer: true, hasMapping: true, bodies: map[string]string{}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	c := &RealClient{raw: newRawClient(srv.URL, "", "", false), log: zerolog.Nop()}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := c.MigrateTitleParts(ctx); errors.Is(err, ErrIndexClosed) {
		t.Fatalf("reopened, so this is no closed-index failure: %v", err)
	}
	if f.status != "open" {
		t.Fatalf("index left %s", f.status)
	}
}

// A failed read of a crash-closed index returns before the step that reopens it.
func TestMigrateTitleParts_ReopensAClosedIndexItCouldNotRead(t *testing.T) {
	fastReopen(t)
	f := &fakeCluster{status: "close", failRead: true}
	if err := runMigration(t, f); errors.Is(err, ErrIndexClosed) {
		t.Fatalf("reopened, so this is no closed-index failure: %v", err)
	}
	if f.status != "open" {
		t.Fatalf("index left %s", f.status)
	}
}

// Not knowing is not good enough: the start must not consume on the guess that
// every index is open.
func TestMigrateTitleParts_ReportsWhenItCannotConfirmTheIndicesAreOpen(t *testing.T) {
	fastReopen(t)
	f := &fakeCluster{status: "open", failList: true}
	if err := runMigration(t, f); !errors.Is(err, ErrIndexClosed) {
		t.Fatalf("want ErrIndexClosed, got %v", err)
	}
}
