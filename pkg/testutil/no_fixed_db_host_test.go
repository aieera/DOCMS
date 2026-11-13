package testutil

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The dev box that runs these tests is also a live server: its Postgres is
// published on the loopback port below, with the stack's own credentials. A
// test that falls back to that address when an env var is unset writes
// fixtures into real tenants (and the purge cascade test DELETEs rows). Tests
// get their database from a testcontainer, or skip; they never dial a fixed
// host.
//
// The needles are split so this file does not match itself.
var liveDatabaseNeedles = []string{
	":" + "15432",                // the dev stack's published Postgres port
	"devpassword@" + "localhost", // the dev stack's credentials on a fixed host
	"devpassword@" + "127.0.0.1",
}

func isTestSource(name string) bool {
	switch {
	case strings.HasSuffix(name, "_test.go"):
		return true
	case strings.HasSuffix(name, ".py") && (strings.HasPrefix(name, "test_") || name == "conftest.py"):
		return true
	case strings.Contains(name, ".test.") || strings.Contains(name, ".spec."):
		return true
	}
	return false
}

func repoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.work")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("no go.work above the test directory")
		}
		dir = parent
	}
}

func TestNoTestDialsTheLiveDatabase(t *testing.T) {
	root := repoRoot(t)
	var offenders []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case ".git", ".worktrees", "node_modules", "dist", "build", ".venv", "venv", "gen":
				return filepath.SkipDir
			}
			return nil
		}
		if !isTestSource(d.Name()) {
			return nil
		}
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, needle := range liveDatabaseNeedles {
			if strings.Contains(string(body), needle) {
				rel, _ := filepath.Rel(root, path)
				offenders = append(offenders, rel+" contains "+needle)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(offenders) > 0 {
		t.Fatalf("tests must use a testcontainer database (testutil.NewPostgresContainer) or skip, never the dev stack's:\n  %s",
			strings.Join(offenders, "\n  "))
	}
}
