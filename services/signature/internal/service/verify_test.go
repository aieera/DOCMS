package service

import (
	"os"
	"path/filepath"
	"testing"
)

// SEDOC_PADES_TRUST_ROOTS: unset configures nothing; a configured bundle that
// cannot be read stops the start. Docker creates a directory where a missing
// bind-mount source should be, so that case must fail too, not read as empty.
func TestLoadPAdESTrustRoots(t *testing.T) {
	if certs, err := LoadPAdESTrustRoots(""); err != nil || certs != nil {
		t.Fatalf("unset: certs=%v err=%v", certs, err)
	}
	dir := t.TempDir()
	for name, path := range map[string]string{
		"missing file": filepath.Join(dir, "absent.pem"),
		"a directory":  dir,
	} {
		if _, err := LoadPAdESTrustRoots(path); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	empty := filepath.Join(dir, "empty.pem")
	if err := os.WriteFile(empty, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if certs, err := LoadPAdESTrustRoots(empty); err != nil || len(certs) != 0 {
		t.Fatalf("empty bundle (/dev/null mount): certs=%d err=%v", len(certs), err)
	}
	if certs, err := LoadPAdESTrustRoots(os.DevNull); err != nil || len(certs) != 0 {
		t.Fatalf("/dev/null: certs=%d err=%v", len(certs), err)
	}
}
