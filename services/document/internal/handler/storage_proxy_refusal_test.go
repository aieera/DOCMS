package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
)

// The web words a refused upload from the code at the head of the message, so
// the code has to survive the hop from storage through this proxy.
func TestStorageProxy_RefusedUploadKeepsItsReason(t *testing.T) {
	for _, refused := range []*vdmserr.Error{vdmserr.ErrUploadExecutable, vdmserr.ErrUploadInfected} {
		rec := httptest.NewRecorder()
		writeGRPCErr(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/", nil), vdmserr.ToGRPCError(refused))

		require.Equal(t, http.StatusBadRequest, rec.Code)
		var body struct {
			Message string `json:"message"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		require.Equal(t, refused.Code+": "+refused.Message, body.Message)
	}
}
