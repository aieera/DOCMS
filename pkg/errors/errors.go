// Package errors defines SeDoc domain errors and the translation rules
// between them and gRPC / HTTP wire errors. Handlers return domain errors;
// transport layers call ToGRPCError / ToHTTPError at the edge.
package errors

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Kind enumerates high-level error categories used for wire-level translation.
type Kind int

const (
	KindUnknown Kind = iota
	KindNotFound
	KindAlreadyExists
	KindForbidden
	KindUnauthorized
	KindValidation
	KindConflict
	KindRateLimited
	KindRegionViolation
	KindLegalHold
	KindInternal
)

// Error is the base domain error. Callers construct concrete errors via the
// helpers below and wrap them with fmt.Errorf / errors.Join freely.
type Error struct {
	Kind    Kind
	Code    string
	Message string
	Field   string
	Cause   error
}

func (e *Error) Error() string {
	if e.Cause != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.Cause)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func (e *Error) Unwrap() error { return e.Cause }

// Is implements errors.Is so wrapped sentinels still match. Wrap()
// copies the sentinel and sets Cause; the resulting pointer is not
// the same as the sentinel, so the default pointer-equality check
// in errors.Is fails. Two domain errors are "the same" when they
// share Kind + Code — the human-readable Message and the wrapped
// Cause are decorations, not identity.
func (e *Error) Is(target error) bool {
	t, ok := target.(*Error)
	if !ok {
		return false
	}
	return e.Kind == t.Kind && e.Code == t.Code
}

// Sentinel errors allow callers to use errors.Is / errors.As naturally.
var (
	ErrNotFound        = &Error{Kind: KindNotFound, Code: "NOT_FOUND", Message: "resource not found"}
	ErrAlreadyExists   = &Error{Kind: KindAlreadyExists, Code: "ALREADY_EXISTS", Message: "resource already exists"}
	ErrForbidden       = &Error{Kind: KindForbidden, Code: "FORBIDDEN", Message: "permission denied"}
	ErrUnauthorized    = &Error{Kind: KindUnauthorized, Code: "UNAUTHORIZED", Message: "authentication required"}
	ErrRateLimited     = &Error{Kind: KindRateLimited, Code: "RATE_LIMITED", Message: "rate limit exceeded"}
	ErrRegionViolation = &Error{Kind: KindRegionViolation, Code: "REGION_VIOLATION", Message: "region policy violation"}
	ErrLegalHold       = &Error{Kind: KindLegalHold, Code: "LEGAL_HOLD", Message: "document is under legal hold"}
	// ErrRecordDeclared blocks mutation of a document declared as a record
	// (records management). Maps to 423 Locked like legal hold — the document
	// is immutable until a certified disposition.
	ErrRecordDeclared = &Error{Kind: KindLegalHold, Code: "RECORD_DECLARED", Message: "document is a declared record; immutable until disposition"}
	// ErrWORMLocked blocks overwrite/delete of a document whose blob is under
	// S3 object-lock (WORM) retention. Maps to 423 Locked like legal hold.
	ErrWORMLocked = &Error{Kind: KindLegalHold, Code: "WORM_LOCKED", Message: "document is WORM-locked until its retention date"}
	ErrInternal   = &Error{Kind: KindInternal, Code: "INTERNAL", Message: "internal error"}
	// ErrInvalidReference: a write named a row that does not exist. Either
	// the caller sent a bad id or the row went away under it, and sending
	// the same request again cannot help, so it is a 400 and not a 409.
	ErrInvalidReference = &Error{Kind: KindValidation, Code: "INVALID_REFERENCE", Message: "referenced item does not exist"}
	// ErrUploadExecutable and ErrUploadInfected refuse an upload after its
	// bytes were read: the content is a program, whatever its name says, or a
	// virus scan flagged it. The file stays refused however often the client
	// retries, so these are 400s, and a client can word each reason itself.
	ErrUploadExecutable = &Error{Kind: KindValidation, Code: "UPLOAD_EXECUTABLE", Field: "file", Message: "file content is an executable program"}
	ErrUploadInfected   = &Error{Kind: KindValidation, Code: "UPLOAD_INFECTED", Field: "file", Message: "file failed the virus scan"}
	// ErrStillReferenced: a delete hit a row other rows still point at. That
	// is a conflict with the current state (409), and not a concurrent edit,
	// so it carries its own code instead of the generic CONFLICT.
	ErrStillReferenced = &Error{Kind: KindConflict, Code: "STILL_REFERENCED", Message: "still referenced by other records"}
	// ErrWorkflowActive refuses a direct lifecycle decision (approve, reject,
	// or any other way out of review) on a document an approval workflow run
	// is deciding: its approvers decide through their approval task. A 409 with
	// a code of its own, which crosses the grpc-gateway (HTTPErrorFromGRPC),
	// so a client can say so in the user's language.
	ErrWorkflowActive = &Error{Kind: KindConflict, Code: "WORKFLOW_ACTIVE",
		Message: "an approval workflow is running for this document: its approvers decide it from their approval task"}
)

// Validation constructs a validation error for a single field.
func Validation(field, message string) *Error {
	return &Error{Kind: KindValidation, Code: "INVALID_ARGUMENT", Field: field, Message: message}
}

// Conflict constructs a conflict / failed-precondition error.
func Conflict(reason string) *Error {
	return &Error{Kind: KindConflict, Code: "CONFLICT", Message: reason}
}

// NotFound constructs a not-found error with a specific message.
func NotFound(message string) *Error {
	return &Error{Kind: KindNotFound, Code: "NOT_FOUND", Message: message}
}

// Forbidden constructs a permission-denied error with a specific message.
func Forbidden(message string) *Error {
	return &Error{Kind: KindForbidden, Code: "FORBIDDEN", Message: message}
}

// Unauthorized constructs an authentication-required error with a specific
// message. Maps to HTTP 401 / gRPC Unauthenticated.
func Unauthorized(message string) *Error {
	return &Error{Kind: KindUnauthorized, Code: "UNAUTHORIZED", Message: message}
}

// Internal constructs an internal error with an operator-visible message.
// The message is scrubbed on the wire by ToHTTPError / ToGRPCError.
func Internal(message string) *Error {
	return &Error{Kind: KindInternal, Code: "INTERNAL", Message: message}
}

// Wrap attaches a cause to a domain error, preserving its Kind and Code.
func Wrap(base *Error, cause error) *Error {
	if base == nil {
		return &Error{Kind: KindInternal, Code: "INTERNAL", Message: "internal error", Cause: cause}
	}
	cp := *base
	cp.Cause = cause
	return &cp
}

// ---- Classification --------------------------------------------------------

// KindOf reports the Kind of err, looking through wraps. Returns KindUnknown
// for nil / non-domain errors.
func KindOf(err error) Kind {
	var e *Error
	if errors.As(err, &e) {
		return e.Kind
	}
	return KindUnknown
}

// ForeignKey maps a foreign_key_violation (23503) by its direction, which
// only the message says: Postgres fills the same fields for both, and always
// names the child table. An unrecognized message (a non-English lc_messages)
// keeps the 409 every FK violation used to be.
func ForeignKey(pgErr *pgconn.PgError) *Error {
	if strings.HasPrefix(pgErr.Message, "insert or update on") {
		return Wrap(ErrInvalidReference, pgErr)
	}
	return Wrap(ErrStillReferenced, pgErr)
}

// FromPgError maps a pgx / pgconn error to a domain error. Unique violation
// becomes ErrAlreadyExists; no-rows becomes ErrNotFound; foreign-key
// violation goes through ForeignKey. Other errors are wrapped as Internal.
//
// If err is already a domain *Error (e.g. a handler inside a tx closure
// returned vdmserr.NotFound), it is passed through unchanged — otherwise
// every typed not-found / validation returned from inside WithTenantTx
// would be flattened to a 500.
func FromPgError(err error) error {
	if err == nil {
		return nil
	}
	var domain *Error
	if errors.As(err, &domain) {
		return err
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return Wrap(ErrNotFound, err)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505": // unique_violation
			return Wrap(ErrAlreadyExists, err)
		case "23503": // foreign_key_violation
			return ForeignKey(pgErr)
		case "23514": // check_violation
			return Wrap(Validation("", pgErr.Message), err)
		case "23502": // not_null_violation
			return Wrap(Validation(pgErr.ColumnName, "field is required"), err)
		}
	}
	return Wrap(ErrInternal, err)
}

// ---- gRPC translation ------------------------------------------------------

// internalErrorMessage is the only text an internal / non-domain error
// carries on the wire (gRPC status → grpc-gateway → HTTP body).
const internalErrorMessage = "internal error"

// scrubbedStatus is what ToGRPCError returns for internal and non-domain
// errors (M-17). The gRPC server and grpc-gateway only ever see the
// generic status (GRPCStatus / Error), so DB connection strings,
// constraint names and driver text never reach a client; the original
// error stays reachable through Unwrap for server-side logging
// (middleware.RequestLogInterceptor logs it as "cause").
type scrubbedStatus struct {
	st    *status.Status
	cause error
}

func (s *scrubbedStatus) Error() string              { return s.st.Err().Error() }
func (s *scrubbedStatus) GRPCStatus() *status.Status { return s.st }
func (s *scrubbedStatus) Unwrap() error              { return s.cause }

func scrubbed(cause error) error {
	return &scrubbedStatus{st: status.New(codes.Internal, internalErrorMessage), cause: cause}
}

// ToGRPCError maps a domain error to a gRPC status error. Internal and
// non-domain errors are scrubbed to "internal error" — the grpc-gateway
// copies the status message into the HTTP response body verbatim.
func ToGRPCError(err error) error {
	if err == nil {
		return nil
	}
	var e *Error
	if !errors.As(err, &e) {
		return scrubbed(err)
	}
	switch e.Kind {
	case KindNotFound:
		return status.Error(codes.NotFound, e.Message)
	case KindAlreadyExists:
		return status.Error(codes.AlreadyExists, e.Message)
	case KindForbidden:
		return status.Error(codes.PermissionDenied, e.Message)
	case KindUnauthorized:
		return status.Error(codes.Unauthenticated, e.Message)
	case KindValidation:
		// "<CODE>: <message>" — the shape web/src/api/client.ts
		// humanizeStatusMessage keys on — but never e.Error(), which
		// appends the wrapped cause (pg check_violation detail etc.).
		return status.Error(codes.InvalidArgument, e.Code+": "+e.Message)
	case KindConflict:
		// Aborted, not FailedPrecondition: optimistic-concurrency
		// conflicts (e.g. CreateVersion's stale base_version_id) must
		// surface as HTTP 409 through the grpc-gateway, whose default
		// mapping sends FailedPrecondition to 400. Clients (Word add-in,
		// dms-sync, integration BFF) key their conflict handling on 409.
		if codedConflicts[e.Code] {
			return codedStatus(codes.Aborted, e)
		}
		return status.Error(codes.Aborted, e.Message)
	case KindLegalHold:
		return heldStatus(e)
	case KindRateLimited:
		return status.Error(codes.ResourceExhausted, e.Message)
	case KindRegionViolation:
		return status.Error(codes.FailedPrecondition, e.Message)
	default:
		// KindInternal, KindUnknown and anything new: never echo the
		// operator-facing message (Internal("…") is documented as
		// scrubbed on the wire).
		return scrubbed(err)
	}
}

// heldStatusDomain marks the ErrorInfo a held refusal carries.
const heldStatusDomain = "sedoc.errors"

// codedConflicts are the conflicts whose code a client acts on, so it crosses
// gRPC as an ErrorInfo detail. The generic CONFLICT (and STILL_REFERENCED)
// keep the bare Aborted status grpc-gateway renders as it always has.
var codedConflicts = map[string]bool{ErrWorkflowActive.Code: true}

// heldStatus is the status of a legal hold, declared record or WORM refusal:
// FailedPrecondition, which region violations share, plus the domain code as
// an ErrorInfo detail so the HTTP edge can tell them apart (HTTPErrorFromGRPC).
func heldStatus(e *Error) error {
	return codedStatus(codes.FailedPrecondition, e)
}

// codedStatus is a status of code carrying e's domain code as an ErrorInfo.
func codedStatus(code codes.Code, e *Error) error {
	st := status.New(code, e.Message)
	withInfo, err := st.WithDetails(&errdetails.ErrorInfo{Reason: e.Code, Domain: heldStatusDomain})
	if err != nil {
		return st.Err()
	}
	return withInfo.Err()
}

// HTTPErrorFromGRPC recovers the REST answer for a refusal whose code crossed
// gRPC as an ErrorInfo: for a held refusal 423 Locked, for a coded conflict
// (WORKFLOW_ACTIVE) 409, each with the same {type, message} body ToHTTPError
// gives. It is for a gRPC-to-HTTP edge, whose default maps FailedPrecondition
// to 400 and drops the code. Reports false for every other error.
func HTTPErrorFromGRPC(err error, correlationID string) (HTTPError, bool) {
	st, ok := status.FromError(err)
	if !ok {
		return HTTPError{}, false
	}
	for _, detail := range st.Details() {
		if info, isInfo := detail.(*errdetails.ErrorInfo); isInfo && info.GetDomain() == heldStatusDomain {
			kind := KindLegalHold
			if st.Code() == codes.Aborted {
				kind = KindConflict
			}
			return ToHTTPError(&Error{Kind: kind, Code: info.GetReason(), Message: st.Message()}, correlationID), true
		}
	}
	return HTTPError{}, false
}

// ---- HTTP translation ------------------------------------------------------

// HTTPError is the canonical HTTP error body returned to clients.
type HTTPError struct {
	Code          int    `json:"-"`
	Type          string `json:"type"`
	Message       string `json:"message"`
	Field         string `json:"field,omitempty"`
	CorrelationID string `json:"correlation_id,omitempty"`
}

// ToHTTPError maps a domain error to an HTTPError. The caller is responsible
// for writing it with the returned Code.
func ToHTTPError(err error, correlationID string) HTTPError {
	if err == nil {
		return HTTPError{Code: http.StatusOK}
	}
	var e *Error
	if !errors.As(err, &e) {
		return HTTPError{
			Code:          http.StatusInternalServerError,
			Type:          "INTERNAL",
			Message:       "internal error",
			CorrelationID: correlationID,
		}
	}
	out := HTTPError{
		Type:          e.Code,
		Message:       e.Message,
		Field:         e.Field,
		CorrelationID: correlationID,
	}
	switch e.Kind {
	case KindNotFound:
		out.Code = http.StatusNotFound
	case KindAlreadyExists, KindConflict:
		out.Code = http.StatusConflict
	case KindLegalHold:
		// Wave 8 P8.2 DoD: held documents return 423 Locked (not 409),
		// matching RFC 4918 semantics. gRPC translation stays
		// FailedPrecondition (CONFLICT moved to Aborted so the
		// grpc-gateway emits 409 for it; legal hold keeps its own code).
		out.Code = http.StatusLocked
	case KindForbidden:
		out.Code = http.StatusForbidden
	case KindUnauthorized:
		out.Code = http.StatusUnauthorized
	case KindValidation, KindRegionViolation:
		out.Code = http.StatusBadRequest
	case KindRateLimited:
		out.Code = http.StatusTooManyRequests
	default:
		out.Code = http.StatusInternalServerError
		// Never leak internal detail to the wire.
		out.Message = "internal error"
	}
	return out
}
