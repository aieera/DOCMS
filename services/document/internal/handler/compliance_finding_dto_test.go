package handler

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/repository"
)

// As for an entity: no score is null, not a number and not a missing field.
func TestFindingDTO_NoConfidenceIsNull(t *testing.T) {
	body, err := json.Marshal(findingToDTO(&repository.ComplianceFinding{
		ID: uuid.New(), EntityType: "ADDRESS", CreatedAt: time.Now(),
	}))
	require.NoError(t, err)

	var got map[string]any
	require.NoError(t, json.Unmarshal(body, &got))
	value, present := got["confidence"]
	require.True(t, present, "the field is always there")
	require.Nil(t, value)
}
