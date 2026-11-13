package main

import (
	"runtime"
	"strings"
	"testing"
)

// Support needs to know exactly which build is running on a client machine;
// release builds stamp version/commit with -ldflags -X main.version=...
func TestVersionLine_ReportsVersionCommitAndPlatform(t *testing.T) {
	oldV, oldC := version, commit
	t.Cleanup(func() { version, commit = oldV, oldC })
	version, commit = "1.4.0", "abc1234"

	got := versionLine()

	want := "dms-sync 1.4.0 (abc1234) " + runtime.GOOS + "/" + runtime.GOARCH
	if got != want {
		t.Fatalf("versionLine() = %q, want %q", got, want)
	}
}

func TestVersionLine_UnstampedBuildSaysDev(t *testing.T) {
	// `go build` / `go test` without ldflags must still produce something
	// readable rather than an empty version.
	if !strings.HasPrefix(versionLine(), "dms-sync ") || strings.Contains(versionLine(), "()") {
		t.Fatalf("unstamped versionLine() = %q", versionLine())
	}
}
