//go:build integration

// New note: CreateNote goes through CreateDocument without the UpdatedBy every
// other caller passes, and documents_updated_by_fkey rejects the zero UUID.
// Every test around CreateDocument passes UpdatedBy itself, so nothing ever
// drove the note path into the database.
package service_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func TestCreateNote_AtTheTopOfAWorkspace(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	root := mustCreateFolder(t, h, wsID, "Root")

	note, err := h.svc.CreateNote(h.ctx, service.CreateNoteInput{
		WorkspaceID: wsID, FolderID: root.ID, DocType: model.DocTypeNote,
	})
	require.NoError(t, err)
	require.Equal(t, "Untitled note", note.Title)
	require.Equal(t, h.user, note.UpdatedBy, "the creator is the first updater")

	// What the viewer loads after the redirect: the document, editable, with
	// its type, and with no version until something saves one.
	got, perms, err := h.svc.GetDocument(h.ctx, note.ID)
	require.NoError(t, err)
	require.Equal(t, model.DocTypeNote, got.DocType)
	require.True(t, perms.CanEdit)
	require.Nil(t, got.CurrentVersionID)

	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.document.created.v1' AND aggregate_id = $2`,
		h.tenant, note.ID))
}

func TestCreateNote_Wiki(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Handbook")

	wiki, err := h.svc.CreateNote(h.ctx, service.CreateNoteInput{
		WorkspaceID: wsID, FolderID: f.ID, Title: "Onboarding", DocType: model.DocTypeWiki,
	})
	require.NoError(t, err)
	require.Equal(t, model.DocTypeWiki, wiki.DocType)
}

// A note takes a version through the normal path once content is saved.
func TestCreateNote_TakesAVersion(t *testing.T) {
	h := newHarness(t, true)
	wsID := uuid.Must(uuid.NewV7())
	f := mustCreateFolder(t, h, wsID, "Notes")
	note, err := h.svc.CreateNote(h.ctx, service.CreateNoteInput{WorkspaceID: wsID, FolderID: f.ID})
	require.NoError(t, err)

	v := mustLinkVersion(t, h, h.svc, note.ID, seedUploadedBlob(t, h, h.user, "us-east-1"))

	got, _, err := h.svc.GetDocument(h.ctx, note.ID)
	require.NoError(t, err)
	require.NotNil(t, got.CurrentVersionID)
	require.Equal(t, v.ID, *got.CurrentVersionID)
	require.Equal(t, model.DocTypeNote, got.DocType)
}
