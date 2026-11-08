package handler

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
)

// The viewer words its page from the status. A trashed source document is not a
// revoke, since a restore brings the copy back, so it does not answer 410.
func TestIRMReasonStatus_DocumentUnavailableReadsAsNotFound(t *testing.T) {
	require.Equal(t, http.StatusNotFound, irmReasonStatus(model.LicenseDocumentUnavailable))
	require.Equal(t, http.StatusGone, irmReasonStatus(model.LicenseRevoked))
}
