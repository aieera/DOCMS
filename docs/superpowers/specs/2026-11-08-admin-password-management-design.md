# Admin password management: reset link, forced first-sign-in change, tenant password policy

Status: draft for review · 2026-11-08 · services/auth, services/document (migration), web

## 1. Problem

A user who forgets their password cannot get back in, and an administrator cannot help:

- The admin surface has create (with password), invite, suspend, reactivate, reset-MFA and change-role, and nothing that resets a password. `InviteUser` answers 409 for an existing email (`service/admin.go:219-221`). Backlog item BB-648.
- The self-service forgot-password endpoints exist, but nothing emails the link (BB-604) and no SMTP is configured on the live box (`notification` logs `would send email (SMTP not configured)`). The web forms are hidden behind `auth.passwordReset` (`web/src/lib/capabilities.ts:91`).
- An admin who creates a user with a password knows that user's password forever; nothing makes the user replace it. There is also no signed-in "change my password" (BB-607, `security.changePassword` disabled).
- The password rule is hardcoded in `validatePassword` (`service.go:181`): 12..128 bytes plus upper, lower, digit and one of `!@#$%^&*`. The web keeps its own copy (`web/src/lib/passwordPolicy.ts`). The server's 128 ceiling is wrong: bcrypt refuses more than 72 bytes, so 73..128 is a 500 on every retry (BB-641).

## 2. Goals and non-goals

Goals, three independently shippable parts, built in this order:

1. **Tenant password policy** an admin can set: minimum length and which character classes are required.
2. **Forced change at first sign-in** for users created with an admin-set password, controllable per tenant (default) and per user (override).
3. **Admin "Generate reset link"** on a user: a single-use, 30-minute link the admin copies and shares. No email involved.

Non-goals (explicitly out of scope): password history or expiry/rotation, forcing existing users to re-pick passwords when the policy tightens, the signed-in Settings "Change password" (BB-607), the email forms and the BB-604 mail consumer, SSO/LDAP/SCIM users (no local password), languages other than en and ar.

## 3. Decisions taken (from the review conversation)

- Forced change is controlled by a **tenant default plus a per-user checkbox** in the create dialog, pre-filled from the default.
- Tenant default is **off**: nothing changes on upgrade until an admin enables it.
- Policy defaults equal today's rules, so nothing changes on upgrade there either.
- An admin cannot generate a reset link for an owner or another admin; only an owner can (otherwise it is an account-takeover path).
- The forced change uses a **pre-session token** (the MFA pattern), not a restricted session and not a client-side flag.

## 4. Data model

One additive migration, `services/document/migrations/000135_password_policy.{up,down}.sql` (that directory holds the shared `users` and `tenant_mfa_policy` DDL; the latest is 000134).

```sql
CREATE TABLE tenant_password_policy (
  tenant_id                   UUID PRIMARY KEY REFERENCES organizations(id),
  min_length                  INT  NOT NULL DEFAULT 12 CHECK (min_length BETWEEN 8 AND 72),
  require_upper               BOOL NOT NULL DEFAULT true,
  require_lower               BOOL NOT NULL DEFAULT true,
  require_digit               BOOL NOT NULL DEFAULT true,
  require_special             BOOL NOT NULL DEFAULT true,
  require_change_on_admin_set BOOL NOT NULL DEFAULT false,
  updated_by                  UUID,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- ENABLE + FORCE ROW LEVEL SECURITY, tenant_isolation USING / INSERT WITH CHECK
-- on current_setting('app.current_tenant'), as every tenant table.
ALTER TABLE users ADD COLUMN password_must_change BOOL NOT NULL DEFAULT false;
```

No row means the defaults. The special-character set stays `!@#$%^&*` and the maximum stays 72 bytes; neither is configurable. Lengths are counted in bytes, as `validatePassword` does today (equal to characters for ASCII).

## 5. Part 1: password policy

**Service.** `validatePassword(pw)` becomes `validatePasswordAgainst(policy, pw)`. `LoadPasswordPolicy(ctx, tenantID)` follows `LoadMFAPolicy`: Redis cache (key `password_policy:<tenant>`), DB row, defaults when absent, cache dropped on save. A load error **fails closed** (the request errors); it never falls back to a weaker policy. Every caller loads the tenant's policy: create-user (`admin.go:268`), accept-invite (`admin.go:351`), reset (`password_reset.go:130`), register (`registration.go:35`) and the new endpoints below.

**Endpoints.**

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /api/v1/admin/password-policy` | admin, owner | read the policy |
| `PUT /api/v1/admin/password-policy` | admin, owner | save it (validates 8 <= min_length <= 72); emits an audit event |
| `GET /api/v1/auth/password-policy?tenant=<slug or tenant id>` | public, per-IP rate limited | the five rule fields only, for the forms that must show the rules before sign-in (accept-invite, reset, forced change) |

The public endpoint returns the defaults for an unknown tenant, in the same shape, so it is not a tenant-existence oracle. It never returns `require_change_on_admin_set`.

**Web.** `evaluatePasswordPolicy(password, confirm, policy)` takes the policy; `PasswordPolicyList` shows only the enabled rules and the real minimum. The accept-invite, reset and forced-change forms fetch the public policy. A new admin route `admin/password-policy.tsx`, a sibling of `mfa-policy.tsx` and linked from the same place, holds the form: length input, four switches, and the forced-change default switch.

## 6. Part 2: forced change at first sign-in

**Setting the flag.** `POST /api/v1/admin/users` accepts optional `must_change_password`. If absent it takes `require_change_on_admin_set`. The user row stores `password_must_change`. Invited users choose their own password and never get the flag.

**Gate.** `finishLogin` (`login.go:209`) is the one place a session is issued for all seven local paths (password-only, TOTP, recovery code, WebAuthn, SMS, push, generic MFA method), so the gate lives there and runs **after MFA**. When `password_must_change` is true it issues no session. It mints a change token and returns a typed "password change required" outcome. Requirements for the outcome, whatever mapping the plan picks:

- every handler that can call `finishLogin` returns the same body, `{password_change_required: true, password_change_token}`, and **no session or CSRF cookie**;
- a test enumerates all seven call sites, so a handler that forgets to map it fails a test instead of shipping.

**Token.** `"<tenant_id>.<256-bit random hex>"`, like the reset token. Stored in Redis as `pwchange:<tenant>:<sha256>` with a 10-minute TTL, never in a URL, never logged. At most 5 wrong attempts, then it is burned.

**Endpoint.** `POST /api/v1/auth/password/change-required {token, new_password}`, public, per-IP rate limited. It validates the token, applies the tenant policy, rejects a password equal to the current temporary one, then in one transaction sets the hash, clears `password_must_change`, clears the login-attempt counter, revokes any other sessions, and deletes the token. It then completes the login exactly as the normal path does (session plus CSRF cookies, `login_success` audit with method `password_change`) and emits `dms.auth.password_changed.v1` with `reason: "forced_change"`. A bad or expired token answers one generic 401.

**Web.** `api/auth.ts` login and MFA response types gain the two fields. A new `ChangePasswordStep` in `components/auth/steps/` appears in the sign-in flow in place of the MFA step; the token stays in component state. After success the user is signed in as after any login. The create-user dialog (`direct` mode only) gets the checkbox, pre-filled from the policy's default.

## 7. Part 3: admin reset link

`POST /api/v1/admin/users/{id}/reset-link` (admin, owner) returns `{reset_token, expires_at}`; the web composes `/reset-password?token=` (the same shape as the invite flow, which returns `invite_token` and the web builds the link).

Rules:

- The target must be in the caller's tenant, `active`, and have a local password (a pending invite with no password gets a 409 that says to re-send the invite).
- Role: an owner may target anyone except themselves; an admin may target members, guests, viewers and compliance officers only. Self-targeting is rejected (there is no current-password check on this path).
- A new link voids any previous unused link for that user.
- The plaintext token exists only in the response. The audit event `dms.user.password_reset_issued.v1` carries actor, target and expiry, never the token. Per-admin rate limit (20 per hour).
- Minting is factored out of `RequestPasswordReset` (token and hash storage, 30-minute TTL) without the Redis parking or the email event.

Consuming the link reuses `ResetPassword`, extended to apply the tenant policy, clear `password_must_change`, and clear the login-attempt counter (today it does neither). It already revokes every session of the user and emits `password_changed`.

**Web.** A "Reset password" row action in `UserTable.tsx` opens a dialog styled like the invite `ActivationLinkPanel`: the link, a copy button, the 30-minute expiry, and a note that using it signs the user out everywhere. `/reset-password` stops being gated by `auth.passwordReset`; `/forgot-password` and its sent state stay gated, since no mail goes out.

## 8. Routing touchpoints

Routing configs drift independently in this repo, so every new route is added to each of: `deploy/gateway/routes.yaml` (the two new `auth: public` routes and `/api/v1/admin/password-policy`), `deploy/gateway/kong.yaml`, `deploy/helm/sedoc/files/kong.yaml`, `tests/contract/paths.txt`, and the web e2e support lists. The routing guard tests must pass.

## 9. Security notes

- bcrypt ceiling fixed at 72 bytes; the 73..128 500 disappears.
- All tokens are 256-bit, stored hashed (DB) or by hash (Redis), single-use, and never logged; reset and change responses are `Cache-Control: no-store`.
- No tenant or user enumeration: the public policy endpoint answers unknown tenants with defaults; token failures are one generic 401.
- A tightened policy applies to new passwords only. Nobody is locked out and nobody is forced to rotate.
- The admin-set temporary password travels in the create request over TLS and is stored only as a bcrypt hash; the forced change exists because the admin knows it.

## 10. Testing

- **Go unit:** table tests for `validatePasswordAgainst` (every rule, min/max bounds, the 72-byte cap, multi-byte input), policy cache and fail-closed behavior, the role matrix for reset links, token TTL and single use, and attempt burning.
- **Go integration** (`-tags integration`, testcontainers; they must point at a throwaway database through `SEDOC_TEST_DATABASE_URL`, never the live one): forced change with and without MFA over all seven paths, reset-link end to end including session revocation and lockout clearing, and `TestProdPosture_*` row-level-security checks for `tenant_password_policy` under the NOBYPASSRLS role.
- **Web (vitest):** policy card, dialogs, the checklist driven by a policy, the change-password step, and en/ar rendering.
- **E2E and a11y:** sign-in with a temporary password through to the new password; the axe gate (`70-a11y.spec.ts`) extended to the new card, dialog and step in light mode and in RTL.

## 11. Build order and rollout

Three phases, each shippable alone and default-off:

1. Migration 000135 plus the policy (sections 4, 5).
2. Forced change (section 6).
3. Reset link and the `/reset-password` ungate (section 7).

Work happens on a feature branch off `new-ui` in a worktree, to stay clear of the other session's uncommitted sync work, and each phase is merged after its tests pass. Going live means applying the migration, rebuilding and recreating the `auth` container, and restarting `sedoc-web` (which rebuilds). The live box is this machine, so each deploy is confirmed with the owner first.

## 12. Left to the implementation plan

The exact mapping of the "password change required" outcome across the seven handlers; the nav location of the policy page; the policy cache TTL (same as the MFA policy's); the i18n key names.
