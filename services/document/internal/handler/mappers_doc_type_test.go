package handler

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
)

// The explorer opens a note with a plain link. The viewer only knows to mount
// the editor if the document it loads says what it is: a note has no version
// and no mime type, so without this it reads as an empty file with an upload
// button, and its text is out of reach.
func TestDocumentToProto_CarriesDocType(t *testing.T) {
	for _, docType := range []string{model.DocTypeFile, model.DocTypeNote, model.DocTypeWiki} {
		got := documentToProto(&model.Document{DocType: docType}, nil)
		require.Equal(t, docType, got.GetDocType())
	}
}
