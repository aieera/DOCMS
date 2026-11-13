package errors

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestConstructors(t *testing.T) {
	tests := []struct {
		name    string
		err     *Error
		kind    Kind
		code    string
		message string
		field   string
	}{
		{"validation", Validation("email", "required"), KindValidation, "INVALID_ARGUMENT", "required", "email"},
		{"validation no field", Validation("", "bad input"), KindValidation, "INVALID_ARGUMENT", "bad input", ""},
		{"not found", NotFound("doc not found"), KindNotFound, "NOT_FOUND", "doc not found", ""},
		{"conflict", Conflict("already processed"), KindConflict, "CONFLICT", "already processed", ""},
		{"forbidden", Forbidden("no access"), KindForbidden, "FORBIDDEN", "no access", ""},
		{"unauthorized", Unauthorized("invalid token"), KindUnauthorized, "UNAUTHORIZED", "invalid token", ""},
		{"internal", Internal("db crashed"), KindInternal, "INTERNAL", "db crashed", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.err.Kind != tt.kind {
				t.Errorf("Kind: got %v, want %v", tt.err.Kind, tt.kind)
			}
			if tt.err.Code != tt.code {
				t.Errorf("Code: got %q, want %q", tt.err.Code, tt.code)
			}
			if tt.err.Message != tt.message {
				t.Errorf("Message: got %q, want %q", tt.err.Message, tt.message)
			}
			if tt.err.Field != tt.field {
				t.Errorf("Field: got %q, want %q", tt.err.Field, tt.field)
			}
		})
	}
}

func TestToGRPCError(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want codes.Code
	}{
		{"nil", nil, codes.OK},
		{"validation", Validation("x", "bad"), codes.InvalidArgument},
		{"not found", NotFound("missing"), codes.NotFound},
		{"already exists", ErrAlreadyExists, codes.AlreadyExists},
		// Aborted (not FailedPrecondition) so the grpc-gateway's default
		// mapping emits HTTP 409 — clients key conflict handling on 409.
		{"conflict", Conflict("foo"), codes.Aborted},
		{"legal hold", ErrLegalHold, codes.FailedPrecondition},
		{"region violation", ErrRegionViolation, codes.FailedPrecondition},
		{"forbidden", Forbidden("denied"), codes.PermissionDenied},
		{"unauthorized", Unauthorized("who"), codes.Unauthenticated},
		{"rate limited", ErrRateLimited, codes.ResourceExhausted},
		{"internal typed", Internal("boom"), codes.Internal},
		{"internal plain", errors.New("plain"), codes.Internal},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ToGRPCError(tt.err)
			if tt.err == nil {
				if got != nil {
					t.Fatalf("nil err: got %v, want nil", got)
				}
				return
			}
			st, ok := status.FromError(got)
			if !ok {
				t.Fatalf("not a status error: %v", got)
			}
			if st.Code() != tt.want {
				t.Errorf("code: got %v, want %v", st.Code(), tt.want)
			}
		})
	}
}

func TestToHTTPError(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantCode int
		wantType string
	}{
		{"nil", nil, http.StatusOK, ""},
		{"validation", Validation("x", "bad"), http.StatusBadRequest, "INVALID_ARGUMENT"},
		{"not found", NotFound("missing"), http.StatusNotFound, "NOT_FOUND"},
		{"already exists", ErrAlreadyExists, http.StatusConflict, "ALREADY_EXISTS"},
		{"conflict", Conflict("foo"), http.StatusConflict, "CONFLICT"},
		{"legal hold", ErrLegalHold, http.StatusLocked, "LEGAL_HOLD"},
		{"forbidden", Forbidden("denied"), http.StatusForbidden, "FORBIDDEN"},
		{"unauthorized", Unauthorized("who"), http.StatusUnauthorized, "UNAUTHORIZED"},
		{"rate limited", ErrRateLimited, http.StatusTooManyRequests, "RATE_LIMITED"},
		{"internal typed", Internal("boom"), http.StatusInternalServerError, "INTERNAL"},
		{"internal plain", errors.New("plain"), http.StatusInternalServerError, "INTERNAL"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ToHTTPError(tt.err, "corr-1")
			if got.Code != tt.wantCode {
				t.Errorf("Code: got %d, want %d", got.Code, tt.wantCode)
			}
			if tt.wantType != "" && got.Type != tt.wantType {
				t.Errorf("Type: got %q, want %q", got.Type, tt.wantType)
			}
		})
	}
}

func TestToHTTPErrorScrubsInternalMessage(t *testing.T) {
	got := ToHTTPError(Internal("database password = hunter2"), "")
	if got.Message != "internal error" {
		t.Errorf("internal message must be scrubbed; got %q", got.Message)
	}
}

func TestWrapPreservesIsChain(t *testing.T) {
	cause := errors.New("underlying io failure")
	wrapped := Wrap(NotFound("doc"), cause)

	if !errors.Is(wrapped, cause) {
		t.Error("errors.Is should find wrapped cause")
	}
	if KindOf(wrapped) != KindNotFound {
		t.Errorf("KindOf: got %v, want %v", KindOf(wrapped), KindNotFound)
	}

	// Double-wrapped via fmt.Errorf %w still reachable.
	doubleWrapped := Wrap(Validation("f", "m"), cause)
	if !errors.Is(doubleWrapped, cause) {
		t.Error("errors.Is should find cause through Wrap")
	}

	// Nil base falls back to internal.
	nb := Wrap(nil, cause)
	if nb.Kind != KindInternal {
		t.Errorf("nil base Wrap: got Kind %v, want %v", nb.Kind, KindInternal)
	}
	if !errors.Is(nb, cause) {
		t.Error("errors.Is should find cause in nil-base Wrap")
	}
}

func TestKindOf(t *testing.T) {
	if KindOf(nil) != KindUnknown {
		t.Error("nil should be KindUnknown")
	}
	if KindOf(errors.New("plain")) != KindUnknown {
		t.Error("plain error should be KindUnknown")
	}
	if KindOf(Validation("x", "y")) != KindValidation {
		t.Error("Validation should be KindValidation")
	}
	if KindOf(Wrap(NotFound("x"), errors.New("cause"))) != KindNotFound {
		t.Error("wrapped NotFound should report KindNotFound")
	}
}

func TestFromPgError(t *testing.T) {
	tests := []struct {
		name     string
		err      error
		wantKind Kind
	}{
		{"nil", nil, KindUnknown},
		{"no rows", pgx.ErrNoRows, KindNotFound},
		{"unique violation", &pgconn.PgError{Code: "23505", Message: "duplicate"}, KindAlreadyExists},
		{"fk violation", &pgconn.PgError{Code: "23503", Message: "fk"}, KindConflict},
		{"check violation", &pgconn.PgError{Code: "23514", Message: "check"}, KindValidation},
		{"not null violation", &pgconn.PgError{Code: "23502", ColumnName: "email"}, KindValidation},
		{"unmapped pg error", &pgconn.PgError{Code: "42601", Message: "syntax"}, KindInternal},
		{"plain error", errors.New("other"), KindInternal},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := FromPgError(tt.err)
			if tt.err == nil {
				if got != nil {
					t.Fatalf("nil input: got %v, want nil", got)
				}
				return
			}
			if k := KindOf(got); k != tt.wantKind {
				t.Errorf("Kind: got %v, want %v", k, tt.wantKind)
			}
			// The original pg error must remain reachable via errors.Is.
			if !errors.Is(got, tt.err) {
				t.Error("original pg error should be reachable via errors.Is")
			}
		})
	}
}

// A foreign-key violation says nothing about anyone else's edit. The two
// directions Postgres reports mean different things to the caller.
func TestFromPgError_ForeignKeyDirections(t *testing.T) {
	missing := &pgconn.PgError{
		Code:           "23503",
		ConstraintName: "irm_licenses_tenant_id_container_id_fkey",
		Message:        `insert or update on table "irm_licenses" violates foreign key constraint "irm_licenses_tenant_id_container_id_fkey"`,
	}
	stillUsed := &pgconn.PgError{
		Code:           "23503",
		ConstraintName: "documents_tenant_id_folder_id_fkey",
		Message:        `update or delete on table "folders" violates foreign key constraint "documents_tenant_id_folder_id_fkey" on table "documents"`,
	}

	t.Run("a write that names a row that does not exist is a bad request", func(t *testing.T) {
		got := FromPgError(missing)
		if !errors.Is(got, ErrInvalidReference) {
			t.Fatalf("got %v", got)
		}
		wire := ToHTTPError(got, "c")
		if wire.Code != http.StatusBadRequest || wire.Type != "INVALID_REFERENCE" {
			t.Errorf("HTTP: %+v", wire)
		}
		if st, _ := status.FromError(ToGRPCError(got)); st.Code() != codes.InvalidArgument ||
			st.Message() != "INVALID_REFERENCE: referenced item does not exist" {
			t.Errorf("gRPC: %v", st)
		}
	})

	t.Run("deleting a row others still point at is a conflict", func(t *testing.T) {
		got := FromPgError(stillUsed)
		if !errors.Is(got, ErrStillReferenced) {
			t.Fatalf("got %v", got)
		}
		if KindOf(got) != KindConflict {
			t.Errorf("Kind: %v", KindOf(got))
		}
		wire := ToHTTPError(got, "c")
		if wire.Code != http.StatusConflict || wire.Type != "STILL_REFERENCED" {
			t.Errorf("HTTP: %+v", wire)
		}
		if st, _ := status.FromError(ToGRPCError(got)); st.Code() != codes.Aborted {
			t.Errorf("gRPC: %v", st)
		}
	})

	t.Run("neither tells the client someone else got there first", func(t *testing.T) {
		for _, pg := range []*pgconn.PgError{missing, stillUsed} {
			var e *Error
			if !errors.As(FromPgError(pg), &e) {
				t.Fatal("not a domain error")
			}
			if e.Code == "CONFLICT" {
				t.Errorf("%s carries the generic concurrency code", pg.ConstraintName)
			}
		}
	})

	t.Run("the constraint stays reachable for the log", func(t *testing.T) {
		var pg *pgconn.PgError
		if !errors.As(FromPgError(missing), &pg) || pg.ConstraintName != missing.ConstraintName {
			t.Fatalf("got %v", pg)
		}
	})

	t.Run("a message in another lc_messages keeps the old status", func(t *testing.T) {
		got := FromPgError(&pgconn.PgError{Code: "23503", Message: "viola restricción de llave foránea"})
		if KindOf(got) != KindConflict {
			t.Errorf("Kind: %v", KindOf(got))
		}
	})
}

// The grpc-gateway only sees a gRPC status, and maps FailedPrecondition to 400.
// A held document's refusal has to survive that hop as the 423 and the code the
// REST routes answer, without the gRPC code other services read changing.
func TestHeldRefusal_SurvivesTheGRPCHop(t *testing.T) {
	for _, held := range []*Error{ErrLegalHold, ErrRecordDeclared, ErrWORMLocked} {
		t.Run(held.Code, func(t *testing.T) {
			wire := ToGRPCError(held)
			st, _ := status.FromError(wire)
			if st.Code() != codes.FailedPrecondition || st.Message() != held.Message {
				t.Fatalf("gRPC status changed: %v", st)
			}
			got, ok := HTTPErrorFromGRPC(wire, "corr-1")
			if !ok {
				t.Fatal("the refusal did not survive the status")
			}
			want := ToHTTPError(held, "corr-1")
			if got != want {
				t.Errorf("got %+v, want the REST routes' %+v", got, want)
			}
			if got.Code != http.StatusLocked {
				t.Errorf("Code: %d", got.Code)
			}
		})
	}
}

func TestHTTPErrorFromGRPC_LeavesEverythingElseAlone(t *testing.T) {
	for name, err := range map[string]error{
		"region violation": ToGRPCError(ErrRegionViolation),
		"conflict":         ToGRPCError(Conflict("stale base version")),
		"validation":       ToGRPCError(Validation("title", "required")),
		"plain status":     status.Error(codes.FailedPrecondition, "document is under legal hold"),
		"not a status":     errors.New("boom"),
	} {
		if got, ok := HTTPErrorFromGRPC(err, ""); ok {
			t.Errorf("%s: mapped to %+v", name, got)
		}
	}
}

func TestErrorString(t *testing.T) {
	// Base error string format.
	e := Validation("email", "required")
	if e.Error() != "INVALID_ARGUMENT: required" {
		t.Errorf("got %q", e.Error())
	}
	// Wrapped includes the cause.
	w := Wrap(NotFound("gone"), errors.New("db gone"))
	if got := w.Error(); got != "NOT_FOUND: gone: db gone" {
		t.Errorf("got %q", got)
	}
}

// TestToGRPCError_ScrubsInternal pins M-17: grpc-gateway has no custom
// error handler, so whatever message ToGRPCError puts on the status
// reaches the HTTP client verbatim. Non-domain errors (raw pgx / driver /
// io errors) and KindInternal domain errors must surface as the generic
// "internal error"; validation errors carry only their own message, not
// the wrapped cause (a check_violation's constraint name / pg detail).
func TestToGRPCError_ScrubsInternal(t *testing.T) {
	leak := "dial tcp 10.0.0.5:5432: password authentication failed for user \"vaultdms\""
	tests := []struct {
		name     string
		err      error
		wantCode codes.Code
		wantMsg  string
	}{
		{"plain error", errors.New(leak), codes.Internal, "internal error"},
		{"wrapped plain error", fmt.Errorf("repo: %w", errors.New(leak)), codes.Internal, "internal error"},
		{"typed internal", Internal(leak), codes.Internal, "internal error"},
		{"wrapped internal", Wrap(ErrInternal, errors.New(leak)), codes.Internal, "internal error"},
		{"unknown kind", &Error{Code: "X", Message: leak}, codes.Internal, "internal error"},
		{"validation with cause", Wrap(Validation("", "value out of range"), errors.New("check constraint \"documents_size_check\" "+leak)), codes.InvalidArgument, "INVALID_ARGUMENT: value out of range"},
		{"not found keeps message", NotFound("document not found"), codes.NotFound, "document not found"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			st, ok := status.FromError(ToGRPCError(tt.err))
			if !ok {
				t.Fatalf("not a status error")
			}
			if st.Code() != tt.wantCode {
				t.Errorf("code: got %v, want %v", st.Code(), tt.wantCode)
			}
			if st.Message() != tt.wantMsg {
				t.Errorf("message: got %q, want %q", st.Message(), tt.wantMsg)
			}
			if strings.Contains(st.Message(), "10.0.0.5") || strings.Contains(st.Message(), "vaultdms") {
				t.Errorf("status message leaks internal detail: %q", st.Message())
			}
		})
	}
}

// TestToGRPCError_KeepsCauseForLogs: the scrubbed status still unwraps to
// the original error so server-side logging (RequestLogInterceptor) can
// record the real cause without it ever reaching the wire.
func TestToGRPCError_KeepsCauseForLogs(t *testing.T) {
	cause := errors.New("pool exhausted")
	got := ToGRPCError(cause)
	if !errors.Is(got, cause) {
		t.Fatalf("scrubbed status must unwrap to its cause for server-side logging")
	}
	if strings.Contains(got.Error(), "pool exhausted") {
		t.Fatalf("Error() must not carry the cause (callers may echo it): %q", got.Error())
	}
}

// Hand-back decision 4: a direct approve or reject of a document a workflow
// run is deciding is refused with 409 and the stable code WORKFLOW_ACTIVE, on
// the REST routes and through the grpc-gateway alike, so a client can point
// the user to the approval task. Other services reading the gRPC code still
// see Aborted, the code every conflict has.
func TestWorkflowActive_IsAStable409OnEveryRoute(t *testing.T) {
	rest := ToHTTPError(ErrWorkflowActive, "corr-1")
	if rest.Code != http.StatusConflict || rest.Type != "WORKFLOW_ACTIVE" || rest.Message == "" {
		t.Fatalf("REST: %+v", rest)
	}

	wire := ToGRPCError(fmt.Errorf("update lifecycle: %w", ErrWorkflowActive))
	st, _ := status.FromError(wire)
	if st.Code() != codes.Aborted || st.Message() != ErrWorkflowActive.Message {
		t.Fatalf("gRPC status: %v", st)
	}
	got, ok := HTTPErrorFromGRPC(wire, "corr-1")
	if !ok {
		t.Fatal("the code did not survive the gRPC hop")
	}
	if got != rest {
		t.Errorf("gateway %+v, want the REST routes' %+v", got, rest)
	}
	if !errors.Is(fmt.Errorf("wrapped: %w", ErrWorkflowActive), ErrWorkflowActive) {
		t.Error("errors.Is must see through a wrap")
	}
}
