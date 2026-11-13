package handler

import (
	"net/http"

	"github.com/aieera/sedoc/services/auth/internal/service"
)

// GetPasswordPolicy handles GET /api/v1/admin/password-policy: the caller's
// tenant policy, all six fields. A stored policy that fails validation is
// the server's fault and surfaces as a 500 (writeError never echoes it).
func (h *Handler) GetPasswordPolicy(w http.ResponseWriter, r *http.Request) {
	tenantID, _, _, err := requireUser(r)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	p, err := h.svc.LoadPasswordPolicy(r.Context(), tenantID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	h.writeJSON(w, http.StatusOK, p)
}

// PutPasswordPolicy handles PUT /api/v1/admin/password-policy: replaces the
// caller's tenant policy with the body. Responds with the saved policy. An
// out-of-range min_length is a 400.
func (h *Handler) PutPasswordPolicy(w http.ResponseWriter, r *http.Request) {
	tenantID, actorID, _, err := requireUser(r)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	var p service.PasswordPolicy
	if err := h.readJSON(r, &p); err != nil {
		h.writeError(w, r, err)
		return
	}
	if err := h.svc.SavePasswordPolicy(r.Context(), tenantID, actorID, p); err != nil {
		h.writeError(w, r, err)
		return
	}
	h.writeJSON(w, http.StatusOK, p)
}

// publicPasswordPolicyResponse is the sign-in pages' view of a policy: the
// rules a password must meet, and nothing about how an admin handles
// accounts (require_change_on_admin_set stays admin-only).
type publicPasswordPolicyResponse struct {
	MinLength      int  `json:"min_length"`
	RequireUpper   bool `json:"require_upper"`
	RequireLower   bool `json:"require_lower"`
	RequireDigit   bool `json:"require_digit"`
	RequireSpecial bool `json:"require_special"`
}

// PublicPasswordPolicy handles GET /api/v1/auth/password-policy?tenant=<slug|uuid>.
// Public, so the reset and invite pages can show the rules before anyone is
// signed in. An unknown tenant gets the defaults with a 200, not a 404.
func (h *Handler) PublicPasswordPolicy(w http.ResponseWriter, r *http.Request) {
	p := h.svc.PublicPasswordPolicy(r.Context(), r.URL.Query().Get("tenant"))
	h.writeJSON(w, http.StatusOK, publicPasswordPolicyResponse{
		MinLength:      p.MinLength,
		RequireUpper:   p.RequireUpper,
		RequireLower:   p.RequireLower,
		RequireDigit:   p.RequireDigit,
		RequireSpecial: p.RequireSpecial,
	})
}
