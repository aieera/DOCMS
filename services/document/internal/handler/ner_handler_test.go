package handler

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/repository"
)

// spaCy gives no score for an entity. The API has to say so: null, not a
// number, and not a missing field a client would read as undefined.
func TestEntityDTO_NoConfidenceIsNull(t *testing.T) {
	body, err := json.Marshal(entityToDTO(&repository.Entity{
		ID: uuid.New(), EntityType: "party_name", EntityValue: "Acme",
		Source: "spacy", DetectedAt: time.Now(),
	}))
	require.NoError(t, err)

	var got map[string]any
	require.NoError(t, json.Unmarshal(body, &got))
	value, present := got["confidence"]
	require.True(t, present, "the field is always there")
	require.Nil(t, value)
}

func TestEntityDTO_ConfidenceIsCarried(t *testing.T) {
	conf := float32(0.95)
	dto := entityToDTO(&repository.Entity{
		ID: uuid.New(), Source: "regex", Confidence: &conf, DetectedAt: time.Now(),
	})
	require.NotNil(t, dto.Confidence)
	require.InDelta(t, 0.95, *dto.Confidence, 0.0001)
}
