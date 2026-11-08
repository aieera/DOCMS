package archtest

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The CSRF double-submit check runs where a dms_session cookie becomes an
// identity: pkg/middleware (SessionAuth, SessionAuthOptional, SessionOrAPIKey)
// and, for the auth service's own routes, CSRFDoubleSubmit after
// AuthMiddleware. These two guards keep that the only way in.

// TestCSRF_OnlySharedMiddlewareResolvesSessions fails when a service resolves
// a session itself, which would be a cookie path the check never sees.
func TestCSRF_OnlySharedMiddlewareResolvesSessions(t *testing.T) {
	root := findRepoRoot(t)
	var offenders []string
	err := filepath.WalkDir(filepath.Join(root, "services"), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if strings.Contains(string(src), "auth_session_identity(") {
			rel, _ := filepath.Rel(root, path)
			offenders = append(offenders, rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(offenders) > 0 {
		t.Fatalf("resolve sessions through pkg/middleware so the CSRF check runs; found auth_session_identity in:\n  %s",
			strings.Join(offenders, "\n  "))
	}
}

// TestCSRF_AuthRouterChecksEveryAuthMiddleware pins the pairing in the auth
// service, whose AuthMiddleware is its own: each one is followed directly by
// CSRFDoubleSubmit.
func TestCSRF_AuthRouterChecksEveryAuthMiddleware(t *testing.T) {
	path := filepath.Join(findRepoRoot(t), "services", "auth", "internal", "handler", "router.go")
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(string(src), "\n")
	seen := 0
	for i, line := range lines {
		if strings.TrimSpace(line) != "r.Use(h.AuthMiddleware)" {
			continue
		}
		seen++
		if i+1 >= len(lines) || strings.TrimSpace(lines[i+1]) != "r.Use(vdmsmw.CSRFDoubleSubmit())" {
			t.Errorf("router.go:%d: AuthMiddleware without CSRFDoubleSubmit on the next line", i+1)
		}
	}
	if seen == 0 {
		t.Fatal("found no AuthMiddleware in router.go; has the wiring moved?")
	}
}
