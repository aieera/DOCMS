package archtest

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// The stored-version validator (ADR 0072, services/signature
// verify_version.go) must reach the signature service through the gateway,
// for signed-in users, and must not fall to another service's prefix.
// Kong and routes.yaml both pick the longest matching prefix.
func TestSignatureVerificationRoute_ReachesTheSignatureService(t *testing.T) {
	root := findRepoRoot(t)
	const path = "/api/v1/signatures/documents/11111111-1111-1111-1111-111111111111/versions/22222222-2222-2222-2222-222222222222/verification"

	routes := loadRoutesYAML(t, filepath.Join(root, "deploy", "gateway", "routes.yaml"))
	best := -1
	for i, r := range routes.Routes {
		if strings.HasPrefix(path, r.Prefix) && (best < 0 || len(r.Prefix) > len(routes.Routes[best].Prefix)) {
			best = i
		}
	}
	if best < 0 {
		t.Fatalf("routes.yaml has no prefix for %s", path)
	}
	r := routes.Routes[best]
	if r.Service != "signature" || r.Auth != "required" {
		t.Fatalf("routes.yaml sends %s to %s (auth %s), want signature (auth required)", path, r.Service, r.Auth)
	}
	if len(r.Methods) > 0 && !contains(r.Methods, "GET") {
		t.Fatalf("routes.yaml allows %v on %s, want GET", r.Methods, r.Prefix)
	}

	data, err := os.ReadFile(filepath.Join(root, "deploy", "gateway", "kong.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var kong kongDoc
	if err := yaml.Unmarshal(data, &kong); err != nil {
		t.Fatal(err)
	}
	service, longest := "", ""
	for _, s := range kong.Services {
		for _, kr := range s.Routes {
			for _, p := range kr.Paths {
				if strings.HasPrefix(path, p) && len(p) > len(longest) {
					service, longest = s.Name, p
				}
			}
		}
	}
	if service != "signature" {
		t.Fatalf("kong.yaml routes %s to %q via %q, want the signature service", path, service, longest)
	}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
