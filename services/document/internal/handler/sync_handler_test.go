// Sync delta wire shape: the "selection" field is how a headless client learns
// that the device's selective-sync folder set changed since its last pull.
package handler

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func TestDeltaResponse_CarriesSelectionHash(t *testing.T) {
	id := uuid.Must(uuid.NewV7())
	res := &service.SyncDeltaResult{
		Changes: []model.SyncChange{{
			Kind: model.SyncKindFolder, Op: model.SyncOpUpsert, ID: id, Name: "A",
			UpdatedAt: time.Date(2026, 11, 8, 0, 0, 0, 0, time.UTC),
		}},
		NextCursor:    "next",
		HasMore:       true,
		SelectionHash: "abc123",
	}

	got := deltaResponse(res)

	require.Equal(t, "next", got["next_cursor"])
	require.Equal(t, true, got["has_more"])
	require.Equal(t, "abc123", got["selection"])
	changes, ok := got["changes"].([]map[string]any)
	require.True(t, ok)
	require.Len(t, changes, 1)
	require.Equal(t, id.String(), changes[0]["id"])
}

func TestDeltaResponse_EmptySelectionIsAnEmptyString(t *testing.T) {
	// Always present (never null/missing) so a client can compare it with the
	// hash it stored from its last pull without a nil check.
	got := deltaResponse(&service.SyncDeltaResult{})

	sel, present := got["selection"]
	require.True(t, present)
	require.Equal(t, "", sel)
	require.Empty(t, got["changes"])
}
