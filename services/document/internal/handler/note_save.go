// A note's text, saved as a document version (owner decision 5, 2026-11-08).
//
// A note's text lives in its collaborative editing room (services/
// collaboration, Yjs). Saving it — the editor's Save, or collaboration's
// automatic save after a few idle minutes — makes it a normal version: the
// bytes go through the storage upload pipeline (InitiateUpload → put →
// CompleteUpload: permission, MIME check, virus scan, envelope encryption)
// and the version row through DocumentService.CreateVersion (permission,
// legal hold, declared record, WORM, the approved-goes-back-to-draft rule,
// dms.version.uploaded.v1). So a saved note is searchable, reaches the text
// pipeline and AI, downloads, exports, and can be submitted for approval.
//
// The version is the text as UTF-8 markdown (text/markdown, "<title>.md"):
// the editor holds plain text, the intelligence pipeline extracts every
// text/* type as is, and the viewer's Text mode renders markdown.
package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	pkgstorage "github.com/aieera/sedoc/pkg/storage"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

const (
	// noteMIME is the type of every version a note save makes.
	noteMIME = "text/markdown"
	// noteObjectContentType is what the stored object is served as.
	noteObjectContentType = "text/markdown; charset=utf-8"
	// noteMaxBytes caps one save: the collaboration service carries a room
	// in frames of at most 1 MiB, so a note's text is smaller than this.
	noteMaxBytes = 1 << 20
	// noteSaveBodyLimit caps the request: noteMaxBytes of text, escaped in
	// JSON (a newline or a quote takes two bytes, a control character six).
	noteSaveBodyLimit = 4 << 20
)

// errNotANote: only a note or a wiki page is saved from the note editor. A
// text file keeps its uploaded content until a file is uploaded over it.
var errNotANote = &vdmserr.Error{
	Kind:    vdmserr.KindConflict,
	Code:    "NOT_A_NOTE",
	Message: "only a note or a wiki page can be saved from the note editor",
}

// NoteSaveInput is one save of a note's text.
type NoteSaveInput struct {
	DocumentID uuid.UUID
	Content    string
	// BaseVersionID is the version the editor's text is based on. When it
	// is set and the document's head has moved past it (someone uploaded a
	// file over the note meanwhile), the save is refused with 409 instead of
	// silently burying that upload. Nil skips the check.
	BaseVersionID *uuid.UUID
	// Automatic marks collaboration's idle save: its own change summary,
	// and no "Document uploaded" inbox notice.
	Automatic bool
}

// NoteSaveResult is the version that holds the text.
type NoteSaveResult struct {
	VersionID     uuid.UUID
	VersionNumber int
	// Created is false when the text was already the head version's: no
	// version was made, and VersionID names the head.
	Created   bool
	CreatedAt time.Time
}

// NoteVersionSaver saves a note's text as a version, as the caller on ctx.
type NoteVersionSaver interface {
	SaveNote(ctx context.Context, in NoteSaveInput) (*NoteSaveResult, error)
}

// DBNoteSaver is the production NoteVersionSaver.
type DBNoteSaver struct {
	pool    *pgxpool.Pool
	s3      *pkgstorage.S3Client
	storage sedocv1.StorageServiceClient
	svc     *service.DocumentService
	log     zerolog.Logger
}

// NewDBNoteSaver wires the note saver: storage + s3 store the bytes, svc
// gates and writes the version.
func NewDBNoteSaver(pool *pgxpool.Pool, s3 *pkgstorage.S3Client, storageClient sedocv1.StorageServiceClient, svc *service.DocumentService, log zerolog.Logger) *DBNoteSaver {
	return &DBNoteSaver{pool: pool, s3: s3, storage: storageClient, svc: svc, log: log}
}

// SaveNote stores in.Content as the note's next version. Text equal to the
// head version's makes no version (Created false). Every refusal comes before
// any byte is uploaded, and leaves the editor's text where it is.
func (s *DBNoteSaver) SaveNote(ctx context.Context, in NoteSaveInput) (*NoteSaveResult, error) {
	if s.svc == nil || s.storage == nil {
		return nil, vdmserr.Internal("note saving is not configured")
	}
	switch {
	case in.Content == "":
		return nil, vdmserr.Validation("content", "an empty note can't be saved")
	case len(in.Content) > noteMaxBytes:
		return nil, vdmserr.Validation("content", "the note is too large to save (1 MiB at most)")
	case !utf8.ValidString(in.Content):
		return nil, vdmserr.Validation("content", "the note's text is not valid UTF-8")
	}
	// The gates CreateVersion applies, before anything moves.
	doc, err := s.svc.EnsureCanCreateVersion(ctx, in.DocumentID)
	if err != nil {
		return nil, err
	}
	if doc.DocType != model.DocTypeNote && doc.DocType != model.DocTypeWiki {
		return nil, errNotANote
	}
	tenantID := doc.TenantID
	userID, _ := auth.GetUserID(ctx) // EnsureCanCreateVersion refused a caller without one

	sum := sha256.Sum256([]byte(in.Content))
	sha := hex.EncodeToString(sum[:])
	if unchanged := s.headWith(ctx, tenantID, doc.ID, sha); unchanged != nil {
		return unchanged, nil
	}
	if service.StaleBaseVersion(in.BaseVersionID, doc.CurrentVersionID) {
		return nil, vdmserr.Conflict("the note has a newer version than this text was based on")
	}
	// The version the text is going over, so a save that lands between this
	// read and the write (the editor's Save and the automatic one at once,
	// or two collaboration instances) is caught by CreateVersion's check.
	expectedHead := uuid.Nil
	if doc.CurrentVersionID != nil {
		expectedHead = *doc.CurrentVersionID
	}

	data := []byte(in.Content)
	blobID, err := storeVersionBlob(ctx, blobStore{pool: s.pool, s3: s.s3, storage: s.storage}, blobUpload{
		TenantID:          tenantID,
		UserID:            userID,
		DocumentID:        doc.ID,
		RegionPin:         doc.RegionPin,
		Filename:          noteFileName(doc.Title),
		MimeType:          noteMIME,
		ObjectContentType: noteObjectContentType,
		SHA256:            sha,
		Data:              data,
	})
	if err != nil {
		return nil, storageRefusal(err)
	}

	summary := "Note saved"
	if in.Automatic {
		summary = "Note saved automatically"
	}
	v, err := s.svc.CreateVersion(ctx, &service.CreateVersionInput{
		DocumentID:     doc.ID,
		ContentBlobID:  blobID,
		SizeBytes:      int64(len(data)),
		MimeType:       noteMIME,
		SHA256Hash:     sha,
		ChangeSummary:  summary,
		BaseVersionID:  &expectedHead,
		NoUploadNotice: in.Automatic,
	})
	if err != nil {
		// Lost a race to a save of the very same text: that version is ours.
		if vdmserr.KindOf(err) == vdmserr.KindConflict {
			if same := s.headWith(ctx, tenantID, doc.ID, sha); same != nil {
				return same, nil
			}
		}
		return nil, err
	}
	s.log.Info().
		Str("document_id", doc.ID.String()).
		Str("version_id", v.ID.String()).
		Bool("automatic", in.Automatic).
		Msg("note saved as a new version")
	return &NoteSaveResult{VersionID: v.ID, VersionNumber: v.VersionNumber, Created: true, CreatedAt: v.CreatedAt}, nil
}

// headWith returns the document's head version when it holds exactly the
// text with this sha256, and nil otherwise (or when it cannot tell).
func (s *DBNoteSaver) headWith(ctx context.Context, tenantID, docID uuid.UUID, sha string) *NoteSaveResult {
	if s.pool == nil {
		return nil
	}
	var (
		id     uuid.UUID
		number int
		hash   string
		at     time.Time
	)
	err := database.WithTenantTx(ctx, s.pool, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT v.id, v.version_number, v.sha256_hash, v.created_at
			  FROM documents d
			  JOIN document_versions v ON v.tenant_id = d.tenant_id AND v.id = d.current_version_id
			 WHERE d.tenant_id = $1 AND d.id = $2`, tenantID, docID).Scan(&id, &number, &hash, &at)
	})
	if err != nil || !strings.EqualFold(hash, sha) {
		return nil
	}
	return &NoteSaveResult{VersionID: id, VersionNumber: number, Created: false, CreatedAt: at}
}

// noteFileName is the upload's file name: the title, with ".md" unless it
// already ends in ".md" or ".txt" (the two text extensions a tenant's upload
// allow-list is likely to name). Path separators and control characters are
// replaced, since the name becomes part of the object key.
func noteFileName(title string) string {
	name := strings.TrimSpace(strings.Map(func(r rune) rune {
		if r == '/' || r == '\\' || r < 0x20 || r == 0x7f {
			return '-'
		}
		return r
	}, title))
	if name == "" {
		name = "note"
	}
	lower := strings.ToLower(name)
	for _, ext := range []string{".md", ".txt"} {
		if strings.HasSuffix(lower, ext) && len(lower) > len(ext) {
			return name
		}
	}
	return name + ".md"
}

// storageRefusal turns a storage service refusal into the domain error the
// editor shows: a held document stays 423, a refused file (type, size,
// scan) is a validation error with storage's own sentence, a denied upload
// is 403. Anything else is an internal failure (and logged as one).
func storageRefusal(err error) error {
	var domain *vdmserr.Error
	if errors.As(err, &domain) {
		return err
	}
	// The status itself, not the wrapped error: a wrapped status's message
	// would carry the whole "initiate upload: rpc error: …" chain.
	var carrier interface{ GRPCStatus() *status.Status }
	if !errors.As(err, &carrier) || carrier.GRPCStatus() == nil {
		return err
	}
	st := carrier.GRPCStatus()
	if held, ok := vdmserr.HTTPErrorFromGRPC(st.Err(), ""); ok {
		return &vdmserr.Error{Kind: vdmserr.KindLegalHold, Code: held.Type, Message: held.Message, Cause: err}
	}
	switch st.Code() {
	case codes.InvalidArgument, codes.FailedPrecondition, codes.OutOfRange:
		return &vdmserr.Error{Kind: vdmserr.KindValidation, Code: "UPLOAD_REFUSED", Field: "content", Message: st.Message(), Cause: err}
	case codes.PermissionDenied:
		return &vdmserr.Error{Kind: vdmserr.KindForbidden, Code: "FORBIDDEN", Message: st.Message(), Cause: err}
	case codes.NotFound:
		return &vdmserr.Error{Kind: vdmserr.KindNotFound, Code: "NOT_FOUND", Message: st.Message(), Cause: err}
	}
	return err
}
