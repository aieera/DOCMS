package handler

import (
	"net/http"

	"github.com/aieera/sedoc/services/auth/internal/service"
)

type changeRequiredRequest struct {
	Token       string `json:"token"`
	NewPassword string `json:"new_password"`
}

// ChangeRequiredPassword handles POST /api/v1/auth/password/change-required
// (spec §6). Public: the change token sign-in answered with is the only
// credential. Success sets the session and CSRF cookies and answers with
// the same body as Login. A refused password is a 400. Every bad token
// (unknown, expired, burned or spent) gets the one generic 401. No answer
// may be cached, success or failure.
func (h *Handler) ChangeRequiredPassword(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var req changeRequiredRequest
	if err := h.readJSON(r, &req); err != nil {
		h.writeError(w, r, err)
		return
	}
	ip, ua := clientMeta(r)
	sess, err := h.svc.ChangeRequiredPassword(r.Context(), service.ChangeRequiredInput{
		Token:       req.Token,
		NewPassword: req.NewPassword,
		IPAddress:   ip,
		UserAgent:   ua,
	})
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	h.issueSessionCookies(w, sess.Token, sess.Session.ExpiresAt)
	h.writeJSON(w, http.StatusOK, loginResponse{
		SessionToken: sess.Token,
		ExpiresAt:    &sess.Session.ExpiresAt,
		User:         sess.UserView,
	})
}
