package handler

import (
	"errors"
	"net/http"

	"github.com/google/uuid"

	"github.com/aieera/sedoc/services/signature/internal/service"
)

// verifyVersion validates a stored document version on the server:
//
//	GET /api/v1/signatures/documents/{documentId}/versions/{versionId}/verification
//
// It answers the same report as verify-bytes, which stays for files that
// are not stored (an upload checked before filing it). The caller needs view
// on the document: the bytes are read as the caller (VerifyVersion).
func (h *Handler) verifyVersion(w http.ResponseWriter, r *http.Request) {
	docID, verID := r.PathValue("documentId"), r.PathValue("versionId")
	// The ids are put into the document service's URL: only uuids.
	if _, err := uuid.Parse(docID); err != nil {
		writeError(w, http.StatusBadRequest, "documentId is not a uuid")
		return
	}
	if _, err := uuid.Parse(verID); err != nil {
		writeError(w, http.StatusBadRequest, "versionId is not a uuid")
		return
	}
	// A per-user answer (it depends on the caller's view right).
	w.Header().Set("Cache-Control", "private, no-store")
	rep, err := h.svc.VerifyVersion(r.Context(), actorFromRequest(r), docID, verID)
	switch {
	case rep != nil:
		// A report, even with an error (not a PDF, no signatures): as verify-bytes.
		writeJSON(w, http.StatusOK, rep)
	case errors.Is(err, service.ErrForbidden):
		writeError(w, http.StatusForbidden, "you cannot view this document")
	case errors.Is(err, service.ErrRequestNotFound):
		writeError(w, http.StatusNotFound, "document version not found")
	default:
		h.log.Error().Err(err).Str("document_id", docID).Str("version_id", verID).Msg("verify stored version")
		writeError(w, http.StatusBadGateway, "could not read the document version")
	}
}
