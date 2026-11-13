package handler

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

type recordingNoteSaver struct{ calls []NoteSaveInput }

func (s *recordingNoteSaver) SaveNote(_ context.Context, in NoteSaveInput) (*NoteSaveResult, error) {
	s.calls = append(s.calls, in)
	return &NoteSaveResult{VersionID: uuid.New(), VersionNumber: 1, Created: true}, nil
}

func noteMux(saver NoteVersionSaver) *http.ServeMux {
	mux := http.NewServeMux()
	h := NewNotesHandler(nil, zerolog.Nop()).WithVersions(saver, nil)
	h.Register(mux)
	h.RegisterInternal(mux)
	return mux
}

// The note's text arrives JSON-escaped, so the routes take more than the 1 MiB
// JSON default, and refuse anything past their own cap before the save runs.
func TestNoteSave_BodyCap(t *testing.T) {
	saver := &recordingNoteSaver{}
	mux := noteMux(saver)
	tenant, user := uuid.New(), uuid.New()
	path := "/api/v1/notes/" + uuid.NewString() + "/versions"

	text := strings.Repeat("line\n", (1<<20)/5) // ~1 MiB of text, ~1.2 MiB escaped
	body := []byte(fmt.Sprintf(`{"content":%q}`, text))
	require.Greater(t, int64(len(body)), int64(MaxJSONBody))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, ztAsRole(httptest.NewRequestWithContext(context.Background(), http.MethodPost, path, bytes.NewReader(body)), tenant, user, "member"))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	require.Len(t, saver.calls, 1)
	require.Equal(t, text, saver.calls[0].Content)
	require.False(t, saver.calls[0].Automatic, "the session route is the editor's own Save")

	huge := bytes.Repeat([]byte("a"), noteSaveBodyLimit+1)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, ztAsRole(httptest.NewRequestWithContext(context.Background(), http.MethodPost, path, bytes.NewReader(huge)), tenant, user, "member"))
	require.Equal(t, http.StatusRequestEntityTooLarge, rec.Code)
	require.Len(t, saver.calls, 1, "an over-cap body never reaches the save")
}

// The internal route is refused without the key, whatever identity it names.
func TestNoteSave_InternalRouteNeedsTheKey(t *testing.T) {
	t.Setenv("SEDOC_INTERNAL_API_KEY", "the-key")
	saver := &recordingNoteSaver{}
	mux := noteMux(saver)
	for _, key := range []string{"", "the-kez", "the-key-and-more"} {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost,
			"/internal/v1/notes/"+uuid.NewString()+"/versions", strings.NewReader(`{"content":"x"}`))
		if key != "" {
			req.Header.Set("X-Internal-Service-Key", key)
		}
		req.Header.Set("X-Auth-Tenant-ID", uuid.NewString())
		req.Header.Set("X-User-ID", uuid.NewString())
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		require.Equal(t, http.StatusUnauthorized, rec.Code, "key %q", key)
	}
	t.Setenv("SEDOC_INTERNAL_API_KEY", "")
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost,
		"/internal/v1/notes/"+uuid.NewString()+"/versions", strings.NewReader(`{"content":"x"}`))
	req.Header.Set("X-Internal-Service-Key", "")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	require.Equal(t, http.StatusUnauthorized, rec.Code, "an unset key never authorizes")
	require.Empty(t, saver.calls)
}

func TestNoteFileName(t *testing.T) {
	for title, want := range map[string]string{
		"Meeting notes":           "Meeting notes.md",
		"Agreement with acme.com": "Agreement with acme.com.md",
		"readme.md":               "readme.md",
		"todo.TXT":                "todo.TXT",
		"notes.markdown":          "notes.markdown.md",
		"a/b\\c":                  "a-b-c.md",
		"  ":                      "note.md",
		".md":                     ".md.md",
		"ملاحظات الاجتماع":        "ملاحظات الاجتماع.md",
	} {
		require.Equal(t, want, noteFileName(title), title)
	}
}

// A storage refusal reaches the editor as its own sentence and status, never
// as "internal error".
func TestStorageRefusal(t *testing.T) {
	wrapped := func(c codes.Code, msg string) error {
		return fmt.Errorf("initiate upload: %w", status.Error(c, msg))
	}
	cases := []struct {
		err      error
		httpCode int
		message  string
	}{
		{wrapped(codes.InvalidArgument, "file type text/markdown is not allowed"), http.StatusBadRequest, "file type text/markdown is not allowed"},
		{wrapped(codes.FailedPrecondition, "file failed the virus scan"), http.StatusBadRequest, "file failed the virus scan"},
		{wrapped(codes.PermissionDenied, "no upload permission on this folder"), http.StatusForbidden, "no upload permission on this folder"},
		{wrapped(codes.Unavailable, "storage down"), http.StatusInternalServerError, "internal error"},
		{fmt.Errorf("complete upload: %w", vdmserr.ErrWORMLocked), http.StatusLocked, vdmserr.ErrWORMLocked.Message},
		{fmt.Errorf("put object: boom"), http.StatusInternalServerError, "internal error"},
	}
	for _, c := range cases {
		got := vdmserr.ToHTTPError(storageRefusal(c.err), "")
		require.Equal(t, c.httpCode, got.Code, c.err.Error())
		require.Equal(t, c.message, got.Message, c.err.Error())
	}
}
