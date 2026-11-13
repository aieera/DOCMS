package handler

import (
	"context"
	"errors"
	"net/http"

	"github.com/aieera/sedoc/services/signature/internal/service"
)

// The refusal of a signature request on a non-PDF, in both of the product's
// languages: API clients (the ERP, the add-ins) show the message as given;
// the web client maps the code to its own catalogue (common:errors.signature_not_pdf).
const (
	notPDFCode      = "SIGNATURE_NOT_PDF"
	notPDFMessageEN = "Only a PDF can be signed. Convert the file to PDF, upload it as a new version, then request signatures."
	notPDFMessageAR = "لا يمكن توقيع إلا ملفات PDF. حوِّل الملف إلى PDF وارفعه كإصدار جديد، ثم اطلب التوقيعات."
)

// requireSignablePDF runs the PDF check for a new request and answers the
// refusal itself; false means the response is written.
func (h *Handler) requireSignablePDF(w http.ResponseWriter, r *http.Request, tenantID, documentID, versionID string) bool {
	check := h.pdfCheck
	if check == nil {
		check = h.svc.RequirePDFVersion
	}
	err := check(r.Context(), tenantID, documentID, versionID)
	switch {
	case err == nil:
		return true
	case errors.Is(err, service.ErrNotPDF):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{
			// "CODE: detail" is the shape the web client's error reader maps.
			"error":      notPDFCode + ": " + err.Error(),
			"code":       notPDFCode,
			"message":    notPDFMessageEN,
			"message_ar": notPDFMessageAR,
		})
	case errors.Is(err, service.ErrInvalidRequest):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		h.log.Error().Err(err).Msg("create signature request: version type check")
		writeError(w, http.StatusInternalServerError, "create signature request failed")
	}
	return false
}

// pdfCheckFunc is Service.RequirePDFVersion's shape; tests substitute it.
type pdfCheckFunc func(ctx context.Context, tenantID, documentID, versionID string) error
