package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

// selServer is a delta feed whose selective-sync "selection" hash the test can
// change between cycles. It records the cursor each delta call arrived with and
// serves whatever documents are currently "in scope".
type selServer struct {
	mu        sync.Mutex
	selection string
	docs      []map[string]any
	cursors   []string
	downloads int
}

func (s *selServer) set(selection string, docs ...map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.selection, s.docs = selection, docs
}

func (s *selServer) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/sync/delta", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.cursors = append(s.cursors, r.URL.Query().Get("cursor"))
		resp := map[string]any{"changes": s.docs, "next_cursor": "c" + string(rune('0'+len(s.cursors))), "has_more": false}
		if s.selection != "" { // an older server omits the field entirely
			resp["selection"] = s.selection
		}
		_ = json.NewEncoder(w).Encode(resp)
	})
	mux.HandleFunc("GET /api/v1/documents/{id}/content", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.downloads++
		s.mu.Unlock()
		_, _ = w.Write([]byte("body-" + r.PathValue("id")))
	})
	return mux
}

func newSelAgent(t *testing.T, s *selServer) *agent {
	t.Helper()
	srv := httptest.NewServer(s.handler())
	t.Cleanup(srv.Close)
	return &agent{client: newClient(srv.URL, "k"), root: t.TempDir(), ws: "ws", deviceID: "dev-1", device: "dev", state: newState()}
}

func docChange(id, name, version string) map[string]any {
	return map[string]any{"kind": "document", "op": "upsert", "id": id, "name": name, "version_id": version}
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// A changed selection invalidates the stored cursor: folders that just joined
// the set hold rows older than the cursor, which the server would never send
// again. The agent must go back to an empty cursor — once — and the re-pull
// must not re-download what it already has.
func TestSelection_ChangeRestartsFromEmptyCursor(t *testing.T) {
	s := &selServer{}
	s.set("s1", docChange("d1", "a.txt", "v1"))
	a := newSelAgent(t, s)
	ctx := context.Background()

	if err := a.cycle(ctx); err != nil {
		t.Fatal(err)
	}
	if a.state.Selection != "s1" {
		t.Fatalf("state.Selection = %q, want s1", a.state.Selection)
	}

	// The admin widens the selection: d2 is now in scope (and old).
	s.set("s2", docChange("d1", "a.txt", "v1"), docChange("d2", "b.txt", "v1"))
	if err := a.cycle(ctx); err != nil {
		t.Fatal(err)
	}

	// call 1: ""; call 2: stored cursor, sees the new hash; call 3: restart.
	want := []string{"", "c1", ""}
	if !equalStrings(s.cursors, want) {
		t.Fatalf("delta cursors = %q, want %q", s.cursors, want)
	}
	if a.state.Selection != "s2" {
		t.Fatalf("state.Selection = %q, want s2", a.state.Selection)
	}
	if s.downloads != 2 {
		t.Fatalf("downloads = %d, want 2 (d1 once, d2 once; d1 must not be re-fetched)", s.downloads)
	}
}

func TestSelection_UnchangedKeepsCursor(t *testing.T) {
	s := &selServer{}
	s.set("s1", docChange("d1", "a.txt", "v1"))
	a := newSelAgent(t, s)
	ctx := context.Background()

	for i := 0; i < 3; i++ {
		if err := a.cycle(ctx); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"", "c1", "c2"}
	if !equalStrings(s.cursors, want) {
		t.Fatalf("delta cursors = %q, want %q (no restart when the selection is unchanged)", s.cursors, want)
	}
}

// First-ever pull has nothing to invalidate: learning the hash for the first
// time must not trigger a second, identical request.
func TestSelection_FirstPullDoesNotRepeat(t *testing.T) {
	s := &selServer{}
	s.set("s1", docChange("d1", "a.txt", "v1"))
	a := newSelAgent(t, s)

	if err := a.cycle(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !equalStrings(s.cursors, []string{""}) {
		t.Fatalf("delta cursors = %q, want a single empty-cursor request", s.cursors)
	}
}

// A server that predates the field (or a device with no selection) never sends
// it; the agent must behave exactly as before.
func TestSelection_AbsentFieldNeverRestarts(t *testing.T) {
	s := &selServer{}
	s.set("", docChange("d1", "a.txt", "v1"))
	a := newSelAgent(t, s)
	ctx := context.Background()

	for i := 0; i < 3; i++ {
		if err := a.cycle(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if !equalStrings(s.cursors, []string{"", "c1", "c2"}) {
		t.Fatalf("delta cursors = %q", s.cursors)
	}
}

// Clearing the selection (back to the whole workspace) is also a change.
func TestSelection_ClearedRestarts(t *testing.T) {
	s := &selServer{}
	s.set("s1", docChange("d1", "a.txt", "v1"))
	a := newSelAgent(t, s)
	ctx := context.Background()
	if err := a.cycle(ctx); err != nil {
		t.Fatal(err)
	}

	s.set("", docChange("d1", "a.txt", "v1"), docChange("d9", "z.txt", "v1"))
	if err := a.cycle(ctx); err != nil {
		t.Fatal(err)
	}
	if !equalStrings(s.cursors, []string{"", "c1", ""}) {
		t.Fatalf("delta cursors = %q, want a restart after the selection was cleared", s.cursors)
	}
	if a.state.Selection != "" {
		t.Fatalf("state.Selection = %q, want empty", a.state.Selection)
	}
}

// The hash must survive a restart of the agent, or every start would look like
// a selection change.
func TestSelection_PersistedInState(t *testing.T) {
	dir := t.TempDir()
	st := newState()
	st.Cursor, st.Selection = "c9", "s1"
	if err := st.save(dir); err != nil {
		t.Fatal(err)
	}
	got, err := loadState(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got.Selection != "s1" || got.Cursor != "c9" {
		t.Fatalf("loaded state = %+v", got)
	}
}
