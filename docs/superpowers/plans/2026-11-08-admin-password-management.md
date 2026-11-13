# Admin Password Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin recover a user who forgot their password (single-use reset link), force a user created with an admin-set password to choose their own at first sign-in, and let an admin set the tenant's password strength.

**Architecture:** A per-tenant `tenant_password_policy` row (mirroring `tenant_mfa_policy`: Redis-cached, fail-closed) feeds one validator used by every path that sets a password. Forced change is a pre-session token minted in `finishLogin` (the choke point all seven local sign-in paths pass through) and spent at a new public endpoint. The reset link reuses the existing `password_reset_tokens` table and `ResetPassword`; only the minting and the admin route are new.

**Tech Stack:** Go 1.26 (chi, pgx, Redis, bcrypt, testify, testcontainers), Postgres RLS, React 18 + TanStack Router/Query + vitest, i18n en/ar.

**Spec:** `docs/superpowers/specs/2026-11-08-admin-password-management-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- Policy defaults: `min_length` 12, `require_upper/lower/digit/special` true, `require_change_on_admin_set` false. `min_length` bounds 8..72. Max stays 72 bytes (not configurable). Special set stays `!@#$%^&*`. Lengths are bytes.
- Reset-link and reset tokens: `"<tenant_id>.<64 hex chars>"`, 30 min, single use. Change token: same shape, Redis `pwchange:<tenant>:<sha256(token)>`, 10 min, burned after 5 refused submissions. Tokens are never in a URL (change token) / log / outbox event, and responses carrying them send `Cache-Control: no-store`.
- Reset-link rules: target in caller's tenant, `active`, has a local password, not the caller; an owner may target anyone else; an admin only member, guest, viewer, compliance_officer. Per-admin limit 20 per hour (`vdmserr.ErrRateLimited`). A new link voids the previous unused one.
- New routes go in **all** of: `deploy/gateway/routes.yaml`, `deploy/gateway/kong.yaml`, `deploy/helm/sedoc/files/kong.yaml`, `tests/contract/paths.txt`; `go test ./pkg/archtest/...` must pass.
- Migration `000135_password_policy` lives in `services/document/migrations` (shared schema directory; 000134 is the latest on new-ui 5bc2393d; if 000135 is taken by merge time, renumber to the next free number). Additive; down migration included.
- New event types must be added to `PublishedSubjects` in `pkg/events/coverage.go`; `go test ./pkg/events/...` must pass.
- en and ar strings for every new UI string; layouts must hold in RTL; the axe gate must pass.
- Go test commands run from the repo root as `go test -race -run <Name> ./services/auth/internal/<pkg>/...`; add `-tags integration` for `*_integration_test.go` (testcontainers; never set `SEDOC_TEST_DATABASE_URL` to the live database). Web: `cd web && npx vitest run <path>`.
- This 15 GB box is shared and hosts the live site: run every heavy command (`go test` on a package, any `-tags integration` run, vitest, `tsc`, `npm run build`, lint, Playwright, docker builds) through the machine-wide limiter, `flock /tmp/sedoc-heavy.lock <command>`, and run vitest with `--maxWorkers=2`. Write long outputs to a file instead of piping through `tail`.
- **Workspace and commits:** work only in the worktree `/home/sedoc/DOCMS/.worktrees/admin-password-mgmt` (branch `feat/admin-password-mgmt`, off `new-ui` 5bc2393d; `web/node_modules` is installed). Never touch the main checkout, `new-ui`, the live database or live containers. Commit only your own paths: `git add <paths> && git commit -m "<msg>" -- <paths>`, then `git show --stat HEAD`. Never `git add -A`. End each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

Behaviors the spec implies that no obvious test covers; each has a test in the owning task, tagged `(RF n)`.

1. **Multi-byte passwords:** the cap is 72 *bytes*, so 37 Arabic letters (74 bytes) must be a field validation error, never a 500. (T2, T6)
2. **Policy tightened after a token was minted:** the policy at submission time applies, and a refused password must not consume the token. (T4, T11)
3. **Replay and double submit** (two tabs, Back button): a second use of a change or reset token gives one generic failure and no second session. (T11, T14)
4. **MFA user abandons mid-change:** after MFA but before choosing a password nothing is issued; the next sign-in repeats MFA then the change step. (T10)
5. **Reset-link targets:** a suspended, never-activated or other-tenant user; two links requested back to back; an admin aimed at an admin or owner. (T14)

---

## Phase 1: Tenant password policy

### Task 1: Migration 000135 and seeding support

**Files:**
- Create: `services/document/migrations/000135_password_policy.up.sql`, `.down.sql`
- Modify: `services/auth/internal/testenv/testenv.go` (`UserSpec`, `SeedUser`)
- Test: `services/auth/internal/service/password_policy_prodposture_test.go`

**Interfaces:**
- Produces: table `tenant_password_policy` and column `users.password_must_change` exactly as spec §4; `testenv.UserSpec.MustChangePassword bool` (written by `SeedUser`).

- [ ] **Step 1: Failing test** `TestProdPosture_PasswordPolicyIsTenantIsolated`, in the style of `background_prodposture_test.go` (build tags `//go:build integration && prodposture`, `testutil.AssertProdPosture(t)` first, NOBYPASSRLS app role via `testenv.ProdPosture`): insert a row for tenant A inside `database.WithTenantTx(A)`; assert reading inside `WithTenantTx(B)` returns 0 rows and an insert for A under tenant B's context fails.
- [ ] **Step 2:** Run `flock /tmp/sedoc-heavy.lock go test -tags 'integration prodposture' -run TestProdPosture_PasswordPolicy ./services/auth/internal/service/...`. Expected: FAIL (`relation "tenant_password_policy" does not exist`).
- [ ] **Step 3:** Write the up/down migrations. Copy the RLS/grant block from `000029_mfa_complete.up.sql`'s `tenant_mfa_policy`; down drops the column and the table. Add the `MustChangePassword` field and write it in `SeedUser`'s INSERT.
- [ ] **Step 4:** Rerun Step 2's command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(auth): password policy table and users.password_must_change`.

### Task 2: Policy type and validator

**Files:**
- Create: `services/auth/internal/service/password_policy.go`, `services/auth/internal/service/password_policy_test.go`
- Modify: `services/auth/internal/service/service.go` (`validatePassword` becomes a wrapper), `service_test.go` (move its cases)

**Interfaces:**
- Produces:
  ```go
  type PasswordPolicy struct {
      MinLength int `json:"min_length"`
      RequireUpper, RequireLower, RequireDigit, RequireSpecial bool // json: require_upper … require_special
      RequireChangeOnAdminSet bool `json:"require_change_on_admin_set"`
  }
  var DefaultPasswordPolicy PasswordPolicy // spec defaults
  const MaxPasswordBytes = 72
  func (p PasswordPolicy) Validate() error                          // MinLength in 8..72, else vdmserr.Validation("min_length", …)
  func validatePasswordAgainst(p PasswordPolicy, pw string) error   // vdmserr.Validation("password", …)
  ```

- [ ] **Step 1: Failing tests** (table tests, `package service`): default policy accepts `"Abcdefghij1!"` and refuses an 11-byte one, one missing each class, and a 73-byte one; `{MinLength:8}` with all `Require*` false accepts `"abcdefgh"`; **(RF 1)** with all `Require*` false and `MinLength:8`, 36 `"ا"` (72 bytes) passes and 37 (74 bytes) returns a `Validation` error on field `password`; `Validate()` rejects `MinLength` 7 and 73 and accepts 8 and 72.
- [ ] **Step 2:** Run `go test -run 'TestValidatePasswordAgainst|TestPasswordPolicy' ./services/auth/internal/service/...`. Expected: FAIL (undefined).
- [ ] **Step 3:** Implement. Same classification as today (`unicode.IsUpper/IsLower/IsDigit`, `specialRE`); error messages state the unmet rules for this policy. Keep `validatePassword(pw)` as a one-line wrapper over `validatePasswordAgainst(DefaultPasswordPolicy, pw)` so its callers still compile (Task 4 moves them to the tenant policy and deletes the wrapper); port its tests to the new function.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS. Commit `feat(auth): configurable password validator with 72-byte cap`.

### Task 3: Load and save the policy

**Files:**
- Modify: `service/password_policy.go`, `pkg/events/coverage.go`
- Test: `service/password_policy_integration_test.go`

**Interfaces:**
- Consumes: `PasswordPolicy`, `DefaultPasswordPolicy`, `Validate`.
- Produces:
  ```go
  func (s *Service) LoadPasswordPolicy(ctx context.Context, tenantID uuid.UUID) (PasswordPolicy, error)
  func (s *Service) SavePasswordPolicy(ctx context.Context, tenantID, actorID uuid.UUID, p PasswordPolicy) error
  func (s *Service) validatePasswordFor(ctx context.Context, tenantID uuid.UUID, pw string) error
  ```

- [ ] **Step 1: Failing tests** (integration, `integrationEnv`): no row → defaults; Save then Load returns the saved value immediately (cache dropped on save); Save with `MinLength` 7 → `Validation` error and no row; Save writes one outbox row `dms.auth.password_policy_changed.v1` whose payload has `actor_id` and the policy; Load with a cancelled context returns an error and **not** the defaults.
- [ ] **Step 2:** Run `go test -tags integration -run TestPasswordPolicy ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement like `LoadMFAPolicy`/`SaveMFAPolicy` (`mfa_methods.go:587-650`): Redis key `password_policy:<tenant>`, 60 s TTL, `Del` on save, upsert with `updated_by`. A load error is returned, never defaulted. Add the event to `PublishedSubjects`; run `go test ./pkg/events/...`.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS. Commit `feat(auth): load/save tenant password policy`.

### Task 4: Apply the tenant policy on every password-setting path

**Files:**
- Modify: `service/admin.go` (`CreateUserAdmin` ~L268, `AcceptInvite` ~L351), `service/password_reset.go` (`ResetPassword` ~L130), `service/registration.go` (`Register` ~L35)
- Test: `service/password_policy_wiring_integration_test.go`

**Interfaces:** Consumes `validatePasswordFor`. Produces: no new API. `AcceptInvite` and `Register` must resolve the tenant (`FindOrganizationBySlug`) **before** validating; `ResetPassword` validates with the tenant parsed from the token, **before** the token is consumed.

- [ ] **Step 1: Failing tests** (table over the four paths): policy `{MinLength:8, no classes}` accepts `"abcdefgh"`; default policy refuses it; policy `{MinLength:16}` refuses a 12-byte compliant password. **(RF 2)** a reset token minted under the default policy, then the tenant raises `MinLength` to 20: `ResetPassword` with a 14-byte password returns a `Validation` error, the token row's `used_at` is still NULL, and a 20-byte password then succeeds.
- [ ] **Step 2:** Run `go test -tags integration -run TestPasswordPolicyWiring ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement the swaps and reorderings, then delete the `validatePassword` wrapper from Task 2 (no callers remain).
- [ ] **Step 4:** Run Step 2's command, then `go test -race ./services/auth/internal/service/...` (existing tests). Expected: PASS. Commit `feat(auth): enforce the tenant password policy everywhere`.

### Task 5: Policy HTTP endpoints and gateway wiring

**Files:**
- Create: `services/auth/internal/handler/password_policy.go`, `handler/password_policy_integration_test.go`
- Modify: `handler/router.go`, `service/password_policy.go`, `deploy/gateway/routes.yaml`, `deploy/gateway/kong.yaml`, `deploy/helm/sedoc/files/kong.yaml`, `tests/contract/paths.txt`

**Interfaces:**
- Produces: `GET`/`PUT /api/v1/admin/password-policy` (`RequireRole("admin","owner")`, CSRF, like `/admin/mfa`; PUT body = `PasswordPolicy` JSON, 400 on `Validate()` failure); `GET /api/v1/auth/password-policy?tenant=<slug|uuid>` public with `vdmsmw.NewIPRateLimiter(30, 10, time.Minute)`; `func (s *Service) PublicPasswordPolicy(ctx context.Context, tenant string) PasswordPolicy` (unknown tenant → `DefaultPasswordPolicy`); public JSON has the five rule fields only.

- [ ] **Step 1: Failing tests** (handler integration, `newIntegrationHandler`, authenticate like `encryption_owner_integration_test.go`): admin GET returns defaults; PUT then GET round-trips; PUT `min_length` 7 → 400; member GET/PUT → 403; public GET by slug returns the rules **without** `require_change_on_admin_set`; public GET by tenant UUID works; public GET of an unknown slug → 200 with defaults.
- [ ] **Step 2:** Run `go test -tags integration -run TestPasswordPolicyHandlers ./services/auth/internal/handler/...`. Expected: FAIL (404).
- [ ] **Step 3:** Implement handlers, mount routes, add gateway entries (`auth: public` + `rate: auth-login` for the public route; `auth: admin` for `/api/v1/admin/password-policy`; matching Kong routes with the neighbours' rate-limit plugins) and the two contract lines.
- [ ] **Step 4:** Rerun Step 2, then `go test ./pkg/archtest/...`. Expected: PASS. Commit `feat(auth): password policy endpoints`.

### Task 6: Web: rules driven by the tenant policy

**Files:**
- Create: `web/src/api/passwordPolicy.ts`, `web/src/hooks/usePublicPasswordPolicy.ts`
- Modify: `web/src/lib/passwordPolicy.ts`, `components/auth/PasswordPolicyList.tsx`, `useNewPassword.ts`, `NewPasswordFields.tsx`, `steps/ResetSteps.tsx`, `steps/InviteSteps.tsx`, `public/locales/{en,ar}/auth.json` (`policy.length` becomes `"At least {{min}} characters"` and its ar twin)
- Test: extend the existing tests for each module (find with `ls web/src/lib/__tests__ web/src/components/auth/__tests__`)

**Interfaces:**
- Produces:
  ```ts
  export interface PasswordPolicy { min_length: number; require_upper: boolean; require_lower: boolean; require_digit: boolean; require_special: boolean }
  export const DEFAULT_PASSWORD_POLICY: PasswordPolicy   // 12, all true
  export const MAX_PASSWORD_BYTES = 72
  export function activeRules(p: PasswordPolicy): PolicyRule[]            // 'length', enabled classes, 'match'
  export function evaluatePasswordPolicy(password: string, confirm: string, policy?: PasswordPolicy): Record<PolicyRule, boolean>
  export function failingField(password: string, confirm: string, policy?: PasswordPolicy): 'password' | 'confirm' | null
  // api/passwordPolicy.ts
  export async function getPublicPasswordPolicy(tenant: string): Promise<PasswordPolicy>   // GET /auth/password-policy, SILENT
  // hooks/usePublicPasswordPolicy.ts
  export function usePublicPasswordPolicy(tenant: string | null): PasswordPolicy           // DEFAULT while loading or on error
  ```
  `PasswordPolicyList` and `useNewPassword` take an optional `policy` prop/arg and show only `activeRules`. The reset form derives the tenant from the token (`token.split('.')[0]`), the invite form from its tenant slug.

- [ ] **Step 1: Failing tests:** `evaluatePasswordPolicy` with `{min_length:8, require_special:false,…}` marks `"Abcdefg1"` valid; `activeRules` omits disabled classes; **(RF 1)** 37 Arabic letters fail `length` (bytes); `PasswordPolicyList` renders only enabled rules and "At least 8 characters" for `min_length: 8`; with no policy it still renders today's six rules (existing tests unchanged).
- [ ] **Step 2:** `cd web && npx vitest run src/lib src/components/auth`. Expected: FAIL.
- [ ] **Step 3:** Implement; the hook is a `useQuery` with `placeholderData: DEFAULT_PASSWORD_POLICY`.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS. Commit `feat(web): password rules follow the tenant policy`.

### Task 7: Web: admin "Password policy" page

**Files:**
- Create: `web/src/routes/_authenticated/admin/password-policy.tsx`, `routes/_authenticated/admin/__tests__/-password-policy.test.tsx`
- Modify: `web/src/api/passwordPolicy.ts`, `web/src/lib/routeMeta.ts`, `routes/_authenticated/admin/index.tsx` (card in the `admin.group.security` subgroup), `public/locales/{en,ar}/common.json` (route label, card desc, page strings), `web/src/routeTree.gen.ts` (regenerated by the router plugin during `npx vite build`; commit it)

**Interfaces:**
- Produces: `AdminPasswordPolicy = PasswordPolicy & { require_change_on_admin_set: boolean }`; `getAdminPasswordPolicy(): Promise<AdminPasswordPolicy>` (`GET /admin/password-policy`); `saveAdminPasswordPolicy(p: AdminPasswordPolicy): Promise<void>` (`PUT`). Route `/admin/password-policy`, label key `route.admin_password_policy`.

- [ ] **Step 1: Failing tests** (model on `-mfa-policy.test.tsx`): loaded values fill the form; changing min length to 10 and one switch then Save sends exactly that body; min length 7 or 73 disables Save with an inline error; a member sees the restricted state and no request is sent.
- [ ] **Step 2:** `npx vitest run src/routes/_authenticated/admin/__tests__/-password-policy.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement the page (length input, four switches, forced-change switch, `canManage` as in `mfa-policy.tsx`), the card and the strings.
- [ ] **Step 4:** Rerun Step 2. Expected: PASS. Commit `feat(web): admin password policy page`.

---

## Phase 2: Forced change at first sign-in

### Task 8: User flag in the model and repository

**Files:**
- Modify: `services/auth/internal/model/user.go`, `repository/user_repo.go` (`selectUserSQL`, `scanUser`, `Create`, `SetPasswordHash`)
- Test: `service/password_change_integration_test.go`

**Interfaces:** Produces `model.User.PasswordMustChange bool` (read by `GetByID`/`GetByEmail`, written by `Create`); `SetPasswordHash` also sets `password_must_change = false`.

- [ ] **Step 1: Failing tests:** a user seeded with `MustChangePassword: true` loads with `PasswordMustChange == true`; after `SetPasswordHash` it is false; a user `Create`d with the flag round-trips.
- [ ] **Step 2:** `go test -tags integration -run TestUserPasswordMustChange ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** Rerun. Expected: PASS. Commit `feat(auth): users.password_must_change in the model`.

### Task 9: Create user with `must_change_password`

**Files:**
- Modify: `service/admin.go` (`CreateUserDirectInput`, `CreateUserAdmin`), `handler/admin.go` (`createUserRequest`)
- Test: `service/admin_create_user_integration_test.go`

**Interfaces:** Consumes `LoadPasswordPolicy`. Produces `CreateUserDirectInput.MustChangePassword *bool`; request field `must_change_password` (optional). Resolution: `must := policy.RequireChangeOnAdminSet; if in.MustChangePassword != nil { must = *in.MustChangePassword }`.

- [ ] **Step 1: Failing test** (table, asserting the stored flag): (default off, nil) false; (default on, nil) true; (default on, `&false`) false; (default off, `&true`) true.
- [ ] **Step 2:** Run `go test -tags integration -run TestCreateUserMustChange ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement and set `user.PasswordMustChange`. **Step 4:** Rerun. Expected: PASS. Commit `feat(auth): admin-set password can require a change`.

### Task 10: Change token and the gate in `finishLogin`

**Files:**
- Create: `service/password_change.go`, `service/password_change_gate_test.go`, `handler/password_change_gate_integration_test.go`
- Modify: `service/login.go` (`finishLogin`), `handler/handler.go` (`writeError`, ~L92), `handler/endpoints.go` (`loginResponse`)

**Interfaces:**
- Produces:
  ```go
  type PasswordChangeRequiredError struct{ Token string }          // implements error
  const passwordChangeTTL = 10 * time.Minute
  func (s *Service) issuePasswordChangeToken(ctx context.Context, tenantID, userID uuid.UUID) (string, error)
  ```
  `finishLogin` returns `(nil, &PasswordChangeRequiredError{Token})` when `user.PasswordMustChange`, **before** opening the session transaction. `writeError` maps it (via `errors.As`) to 200 with `loginResponse{PasswordChangeRequired: true, PasswordChangeToken: tok}` (json `password_change_required`, `password_change_token`), header `Cache-Control: no-store`, no cookies. Every MFA handler already routes service errors through `writeError`; confirm this for `MFAVerify`, `MFARecovery` and the five methods in `handler/mfa_methods.go` and `handler/webauthn.go`.

- [ ] **Step 1: Failing tests:**
  - integration: `Login` for a seeded must-change user (hash from `bcryptHash`) returns `*PasswordChangeRequiredError`; the `sessions` table has 0 rows for the user; Redis key `pwchange:<tenant>:<sha256(token)>` exists with TTL ≤ 10 min and > 9 min; no `login_success` outbox row.
  - **(RF 4)** user with TOTP: `MFAVerify` with a correct code returns the same error; repeat the whole sequence (new login, new code) and get a **new** token, still no session.
  - handler: `POST /api/v1/auth/login` returns 200 with both JSON fields, no `Set-Cookie`, `Cache-Control: no-store`; `POST /api/v1/auth/mfa/verify` likewise.
  - guard `TestOnlyGatedPathsIssueSessions`: parse the non-test `.go` files of `package service` and assert `createSessionInTx(` is called only from `finishLogin`, `saml_provision.go`, `m365_exchange.go` and `google_exchange.go` (identity-proofed SSO paths; a user with a local temporary password never uses them). A new caller must be added to that list on purpose.
- [ ] **Step 2:** `go test -tags integration -run 'TestFinishLoginGate|TestLoginGateHandlers' ./services/auth/internal/...` and `go test -run TestOnlyGatedPathsIssueSessions ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement (token `"<tenant>.<randomToken(32)>"`, stored by hash with `passwordChangeTTL`). **Step 4:** Rerun. Expected: PASS. Commit `feat(auth): gate sign-in on a pending password change`.

### Task 11: Spend the change token: `POST /auth/password/change-required`

**Files:**
- Modify: `service/password_change.go`, `handler/router.go`, `deploy/gateway/routes.yaml`, `deploy/gateway/kong.yaml`, `deploy/helm/sedoc/files/kong.yaml`, `tests/contract/paths.txt`
- Create: `handler/password_change.go`
- Test: `service/password_change_integration_test.go`, `handler/password_change_integration_test.go`

**Interfaces:**
- Consumes: `issuePasswordChangeToken`, `finishLogin`, `validatePasswordFor`, `SetPasswordHash`.
- Produces:
  ```go
  type ChangeRequiredInput struct{ Token, NewPassword, IPAddress, UserAgent string }
  func (s *Service) ChangeRequiredPassword(ctx context.Context, in ChangeRequiredInput) (*CreatedSession, error)
  ```
  Route `POST /api/v1/auth/password/change-required` (public, `vdmsmw.NewIPRateLimiter(10, 5, time.Minute)`), body `{token, new_password}`, success = same cookies and body as `Login`. Unknown, expired or burned token → `vdmserr.ErrUnauthorized`. Refusals (policy, or equal to the current password via `bcryptCompare`) count toward `pwchange_attempts:<tenant>:<hash>`; the fifth deletes the token. Success: one tx sets the hash (clearing the flag), revokes all sessions and writes `dms.auth.password_changed.v1` with `reason: "forced_change"`; then delete the token, delete `loginAttemptsKey`, and `finishLogin(…, "password_change", …)` on the reloaded user.

- [ ] **Step 1: Failing tests:** success returns a session, clears the flag, the new password verifies and the temporary one no longer does, the token key is gone, the outbox row has `reason: "forced_change"`; a password equal to the temporary one is refused and the flag stays; a policy-failing password is refused. **(RF 2)** policy tightened between login and submit is enforced and the token is still usable. **(RF 3)** a second use of the same token → `ErrUnauthorized` and exactly one session exists; five refused submissions then a *valid* password with that token → `ErrUnauthorized`; a garbage token and an expired token (`env.Redis.Expire(key, time.Millisecond)`) → `ErrUnauthorized` with identical bodies. Handler: 200 plus session cookies and `no-store` on success; 401 body identical for every bad token.
- [ ] **Step 2:** `go test -tags integration -run TestChangeRequired ./services/auth/internal/...`. Expected: FAIL.
- [ ] **Step 3:** Implement, mount, wire the gateway and contract lines. **Step 4:** Rerun plus `go test ./pkg/archtest/...`. Expected: PASS. Commit `feat(auth): change-required password endpoint`.

### Task 12: Web: the "Choose a new password" step

**Files:**
- Create: `web/src/components/auth/steps/ChangePasswordStep.tsx`, `components/auth/__tests__/ChangePasswordStep.test.tsx`
- Modify: `web/src/api/auth.ts` (and the passkey/MFA API modules that return a session: widen their return types), `components/auth/signInTypes.ts`, `useSignIn.ts`, `useMfaChallenge.ts`, `lib/authErrors.ts` (`AuthFlow` adds `'change'`), `routes/login.tsx`, `useAuthRequest.ts` (accept `'change'`), `public/locales/{en,ar}/auth.json`

**Interfaces:**
- Produces:
  ```ts
  export interface PasswordChangeOutcome { password_change_required?: boolean; password_change_token?: string }
  export async function changeRequiredPassword(token: string, newPassword: string): Promise<{ user: User }>   // POST /auth/password/change-required, SILENT
  // signInTypes: SignInStep gains 'change-password'; SignInController gains
  //   beginPasswordChange(token: string): void
  //   changePassword(newPassword: string): Promise<'ok' | 'error'>
  ```
  Four entry points must call `beginPasswordChange` when the response has `password_change_required`: `signInWithPassword` and `signInWithPasskey` in `useSignIn.ts`, `attempt` and `pickPasskey` in `useMfaChallenge.ts`. The token lives only in a ref/state, never the URL or storage. The step uses `useNewPassword`, `NewPasswordFields`, `usePublicPasswordPolicy(c.tenant)`, and on success calls the same `onSignedIn` path.

- [ ] **Step 1: Failing tests:** password login returning `{password_change_required:true, password_change_token:'t'}` shows the step and does **not** call `onSignedIn`; the same after an MFA success and after a passkey success; submitting calls `changeRequiredPassword('t', pw)` once, then `onSignedIn`; `window.location` and `localStorage` never contain `t`; a server refusal shows the existing `password_policy` alert; the rules list reflects the tenant policy.
- [ ] **Step 2:** `npx vitest run src/components/auth`. Expected: FAIL.
- [ ] **Step 3:** Implement and add en/ar strings (`change.title`, `change.lead`, `change.submit`). **Step 4:** Rerun. Expected: PASS. Commit `feat(web): choose-a-new-password step at sign-in`.

### Task 13: Web: create-user checkbox, policy-driven length

**Files:**
- Modify: `web/src/api/admin.ts` (`createUser`), `routes/_authenticated/admin/users.tsx`, `public/locales/{en,ar}/common.json`
- Test: `web/src/routes/_authenticated/admin/__tests__/-users.create.test.tsx` (create, or extend the existing users page test)

**Interfaces:** `createUser(email, password, displayName, role, mustChangePassword?: boolean)` sends `must_change_password` only when defined. The dialog (direct mode) shows a checkbox "User must choose a new password at first sign-in", initial value `getAdminPasswordPolicy().require_change_on_admin_set`; the password check uses the admin policy's `min_length` and `MAX_PASSWORD_BYTES` (fixes the 128 ceiling).

- [ ] **Step 1: Failing tests:** checkbox pre-checked when the policy default is true and unchecked when false; unticking sends `must_change_password: false`; a 73-byte password shows the length error and does not submit; a password shorter than the policy's `min_length` shows it.
- [ ] **Step 2:** `npx vitest run src/routes/_authenticated/admin/__tests__/-users.create.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** Rerun. Expected: PASS. Commit `feat(web): must-change option when creating a user`.

---

## Phase 3: Admin reset link

### Task 14: Reset-link service

**Files:**
- Create: `service/admin_reset_link.go`, `service/admin_reset_link_integration_test.go`
- Modify: `service/password_reset.go` (factor `mintResetToken`), `repository/user_repo.go` and `repository/password_reset_repo.go` (+ `UserRepository` interface), `pkg/events/coverage.go`

**Interfaces:**
- Produces:
  ```go
  type IssueResetLinkInput struct { TenantID, ActorID, TargetID uuid.UUID; ActorRole, IP string }
  type ResetLink struct { Token string; ExpiresAt time.Time }
  func (s *Service) IssueAdminResetLink(ctx context.Context, in IssueResetLinkInput) (*ResetLink, error)
  func (s *Service) mintResetToken(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID, ip string) (token string, expiresAt time.Time, err error)
  // UserRepository: InvalidatePasswordResetTokens(ctx context.Context, tx pgx.Tx, tenantID, userID uuid.UUID) error  // used_at = now() WHERE used_at IS NULL
  ```
  Errors: unknown or other-tenant target → `vdmserr.ErrNotFound`; not active → `vdmserr.Conflict("user is not active")`; empty `password_hash` → `vdmserr.Conflict("user has not activated their account; re-send the invitation")`; self → `vdmserr.Conflict("cannot reset your own password this way")`; role breach → `vdmserr.Forbidden("only an owner can reset an owner or admin password")`; over 20/hour (Redis `pwresetlink:<tenant>:<actor>`) → `vdmserr.ErrRateLimited`. Event `dms.user.password_reset_issued.v1` payload: `actor_id`, `target_id`, `expires_at` (never the token).

- [ ] **Step 1: Failing tests:** role matrix (owner→member ok, owner→admin ok, owner→other owner ok, owner→self Conflict, admin→member ok, admin→admin Forbidden, admin→owner Forbidden). **(RF 5)** suspended target Conflict; never-activated target Conflict; target in another tenant NotFound; two links back to back: the first token's `ResetPassword` now returns `ErrResetTokenGone`, the second works; the 21st call in an hour is `ErrRateLimited`. The outbox payload has no token and no field containing `<tenant>.`. **(RF 3)** a used link cannot be used again (`ErrResetTokenGone`) and creates no second password change.
- [ ] **Step 2:** `go test -tags integration -run TestAdminResetLink ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement; refactor `RequestPasswordReset` to use `mintResetToken` with no behavior change (its existing integration test must still pass). Add the event to `PublishedSubjects`.
- [ ] **Step 4:** Rerun plus `go test -tags integration -run TestPasswordResetEvent ./services/auth/internal/service/...` and `go test ./pkg/events/...`. Expected: PASS. Commit `feat(auth): admin-issued password reset link`.

### Task 15: Reset clears lockout and the must-change flag

**Files:** Modify `service/password_reset.go` (`ResetPassword`); Test `service/password_reset_integration_test.go` (extend).

**Interfaces:** After a successful reset, delete `loginAttemptsKey(tenantID, email)` (read the user's email inside the tx). The flag is already cleared by `SetPasswordHash` (Task 8).

- [ ] **Step 1: Failing tests:** with `login_attempts:<tenant>:<email>` set to 10, a reset deletes it and `Login` with the new password succeeds; a user seeded with the flag has it false after a reset.
- [ ] **Step 2:** `go test -tags integration -run TestResetClears ./services/auth/internal/service/...`. Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** Rerun. Expected: PASS. Commit `fix(auth): password reset clears lockout`.

### Task 16: `POST /admin/users/{id}/reset-link`

**Files:**
- Modify: `handler/admin.go`, `handler/router.go` (inside the `/api/v1/admin/users` route), `tests/contract/paths.txt`
- Test: `handler/admin_reset_link_integration_test.go`

**Interfaces:** `func (h *Handler) IssueResetLinkAdmin(w http.ResponseWriter, r *http.Request)`; uses `requireUser(r)` for tenant, actor and role; 200 `{"reset_token": string, "expires_at": RFC3339}`, `Cache-Control: no-store`. The gateway needs no change (the `/api/v1/admin/users` prefix covers it).

- [ ] **Step 1: Failing tests:** admin → member 200 with both fields and `no-store`; member caller 403; admin → admin 403; self 409; unknown id 404; a CSRF-less request is refused as for the neighbouring admin routes.
- [ ] **Step 2:** `go test -tags integration -run TestResetLinkHandler ./services/auth/internal/handler/...`. Expected: FAIL (404).
- [ ] **Step 3:** Implement. **Step 4:** Rerun plus `go test ./pkg/archtest/...`. Expected: PASS. Commit `feat(auth): reset-link endpoint`.

### Task 17: Web: Reset-password dialog, row action, live `/reset-password`

**Files:**
- Create: `web/src/components/admin/ResetLinkDialog.tsx`, `components/admin/__tests__/ResetLinkDialog.test.tsx`
- Modify: `web/src/api/admin.ts`, `components/admin/UserTable.tsx`, `routes/reset-password.tsx`, `public/locales/{en,ar}/common.json` and `auth.json`
- Test: extend `components/admin/__tests__/UserTable.test.tsx`; add a route test for `reset-password` if none exists

**Interfaces:** `issueResetLink(id: string): Promise<{ reset_token: string; expires_at: string }>` (`POST /admin/users/{id}/reset-link`). The dialog shows `${window.location.origin}/reset-password?token=<reset_token>`, a copy button, the expiry, and the note "Using it signs the user out everywhere." (en and ar); closing it drops the token from state. The row action hides for the caller's own row, and for admin callers on owner/admin rows (the server remains the authority). `reset-password.tsx` no longer checks `can('auth.passwordReset')`; `forgot-password.tsx` keeps its gate.

- [ ] **Step 1: Failing tests:** clicking the action calls `issueResetLink(id)` and shows the link with that exact token; copy writes it to the clipboard; closing then reopening shows no stale token; row action absent for self and for admin-on-admin; `/reset-password?token=x` renders the form while `auth.passwordReset` is off, and `/forgot-password` still shows the ask-admin state.
- [ ] **Step 2:** `npx vitest run src/components/admin src/routes`. Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** Rerun. Expected: PASS. Commit `feat(web): admin reset-password link and live reset page`.

---

## Finish

### Task 18: Accessibility, docs and full verification

**Files:**
- Modify: `web/e2e/70-a11y.spec.ts` (and `e2e/support/auth-pages.ts` as needed), `docs/superpowers/specs/redesign-backend-backlog.md` (mark BB-641 and BB-648 resolved; BB-604/607 unchanged)
- Create: `docs/howto/admin-reset-user-password.md` (when to use the link vs forced change, the policy page, what each does to sessions)

- [ ] **Step 1:** Extend the axe gate with mocked scans of `/admin/password-policy`, the Reset-password dialog, the create-user dialog with the new checkbox, and the login "Choose a new password" step, each in light and RTL (`ar`).
- [ ] **Step 2:** Run the gate (needs Playwright's system libs on `LD_LIBRARY_PATH` and a dev server: `npm run dev -- --port 4173 --host 127.0.0.1`, then `CI= npx playwright test e2e/70-a11y.spec.ts`); then `npm run build` and run it once more against `npm run preview` on 4173, as CI does. Expected: no violations.
- [ ] **Step 3:** One at a time: `go build ./... ` per module touched, `make lint`, `go test -race ./services/auth/...`, `go test -tags integration ./services/auth/...`, `go test ./pkg/...`, then `cd web && npx tsc --noEmit && npm run lint && npx vitest run`. Expected: all green (a known flake: the `DocumentViewer` Quick-look test can time out under load; rerun it alone).
- [ ] **Step 4:** Commit `docs: admin password management how-to; test: a11y coverage`.

### Task 19: Deploy to the live box (owner approval required)

This machine is the live server. **Ask the owner before any step below.**

- [ ] **Step 1:** In the main checkout `git status`: the other session's uncommitted files (notably `web/public/locales/*/common.json`) may overlap this branch. If they do, wait for that session to commit, or merge by hand; never discard its work. Then `git merge --ff-only feat/admin-password-mgmt` into `new-ui`.
- [ ] **Step 2:** Record rollback points: `docker tag <current auth image> <name>:pre-pwmgmt` (find it with `docker inspect sedoc-auth --format '{{.Config.Image}}'`) and note the migration is additive (rollback = leave it).
- [ ] **Step 3:** `make migrate-up SERVICE=document`; confirm `\d tenant_password_policy` and `users.password_must_change` in `sedoc-postgres`.
- [ ] **Step 4:** Build and recreate only what changed, sequentially: `docker compose build auth` then `docker builder prune -af`; `docker compose up -d --no-deps auth`; restart the gateway container(s) that read `routes.yaml` and `kong.yaml` so the new routes load.
- [ ] **Step 5:** `systemctl --user restart sedoc-web` (rebuilds; blocks until done). Verify as before: `curl --cacert ~/sedoc-tls/ca.pem https://192.168.70.22:3000/api/v1/auth/me` body says "invalid credentials", not "missing gateway signature" (:3000 is HTTPS since the QA wave-3 deploy; plain http redirects).
- [ ] **Step 6:** Smoke: `curl --cacert ~/sedoc-tls/ca.pem 'https://192.168.70.22:3000/api/v1/auth/password-policy?tenant=artiflexit'` returns the five default fields; `/admin/password-policy` loads for the admin; generate a reset link for a test member, open it in a private window, set a new password, confirm sign-in; create a user with a temporary password and "must choose a new password" ticked, sign in as them, confirm the new-password step appears and the temporary password stops working. Report results to the owner.
