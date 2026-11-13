package service

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// sessionIssuerFiles are the files allowed to reference createSessionInTx
// outside finishLogin. Each is an SSO exchange whose user is identity-proofed
// by the IdP (SAML, Microsoft 365, Google Workspace) and never holds an
// admin-set local password, so the forced-change gate in finishLogin does not
// apply to them. Every other path must go through finishLogin, which refuses
// a session while users.password_must_change is set. A new entry here is a
// security decision: add one only for a path that cannot be reached with a
// temporary local password.
var sessionIssuerFiles = map[string]bool{
	"saml_provision.go":  true,
	"m365_exchange.go":   true,
	"google_exchange.go": true,
}

// TestOnlyGatedPathsIssueSessions fails when createSessionInTx is used
// (called, or taken as a method value) anywhere other than
// (*Service).finishLogin or the SSO files above, so a new sign-in path cannot
// mint a session while skipping the password-change gate.
func TestOnlyGatedPathsIssueSessions(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	var violations []string
	finishLoginRefs := 0
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		f, err := parser.ParseFile(fset, name, src, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", name, err)
		}
		for _, decl := range f.Decls {
			inFinishLogin := isServiceMethod(decl, "finishLogin")
			ast.Inspect(decl, func(n ast.Node) bool {
				sel, ok := n.(*ast.SelectorExpr)
				if !ok || sel.Sel.Name != "createSessionInTx" {
					return true
				}
				switch {
				case inFinishLogin:
					finishLoginRefs++
				case sessionIssuerFiles[name]:
				default:
					violations = append(violations, fset.Position(sel.Pos()).String())
				}
				return true
			})
		}
	}
	if finishLoginRefs == 0 {
		t.Fatal("no createSessionInTx call found in (*Service).finishLogin; the guard is no longer looking at the right code")
	}
	if len(violations) > 0 {
		sort.Strings(violations)
		t.Fatalf("createSessionInTx used outside (*Service).finishLogin and the SSO allow-list; "+
			"route the new sign-in path through finishLogin so the password-change gate applies:\n  %s",
			strings.Join(violations, "\n  "))
	}
}

// isServiceMethod reports whether decl is `func (s *Service) <name>(...)`.
func isServiceMethod(decl ast.Decl, name string) bool {
	fn, ok := decl.(*ast.FuncDecl)
	if !ok || fn.Name.Name != name || fn.Recv == nil || len(fn.Recv.List) != 1 {
		return false
	}
	star, ok := fn.Recv.List[0].Type.(*ast.StarExpr)
	if !ok {
		return false
	}
	id, ok := star.X.(*ast.Ident)
	return ok && id.Name == "Service"
}
