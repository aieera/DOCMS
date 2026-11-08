# Redesign SP6: identity and self-service (sign in, My settings)

Date: 2026-10-27 · Status: built; brought to the build on 2026-11-08 (what differs is in the hand-back, sections 4 and 5) · Base: `main` @ 01f5d546 · Sub-project 6 of 7. Binding: SP1 (`2026-10-27-redesign-sp1-foundation-shell-design.md`, cited "SP1 §n"). Visual source: `Login.dc.html`, `Settings.dc.html` (canvas `canvas-1793083648-e6f9`); gap analysis: `redesign-inventory.md` §4, §12. Paths are under `web/` unless they start with `docs/` or `services/`.

## 1. Goal

Sign-in and My settings match the canvas on today's backend: a two-pane sign-in that keeps every working method (passkey first, password, MFA, recovery code) with all copy in en + ar, and one tabbed settings page with one save model that keeps every section of the four old routes.

Success: `/login`, `/accept-invite`, `/forgot-password`, `/reset-password` and `/settings` match the artboards at 1440, 1180 and 390 px in light, dark and RTL; no English literal is left in auth or settings code; journeys 01, 43, 45, 51, 70, 72 pass retargeted and new journeys 65 and 66 pass; `tsc`, lint (`lint:rtl`), vitest, build, Playwright and catalogue parity stay green.

## 2. Scope

**In:** `layout/auth-shell.tsx` (two panes), `layout/brand-mark.tsx` (props), routes `login`, `accept-invite`, `forgot-password` and a new `reset-password` (`/register` is already a redirect to `/login` from the DEF-09 fix, which ships before SP6); `components/auth/*` (`AuthPanel`, `TenantField`, `AuthAlert`, `PasswordPolicyList`); a caps-lock option on `ui/PasswordInput`; `routes/_authenticated/settings/index.tsx` as the tabbed page with `components/settings/*`; `shared/UnsavedChangesBar.tsx` (built reusable; SP7 imports it, SP1 §7); redirects from the old settings routes; `lib/{authErrors,passwordPolicy,lastTenant,dateFormatPref}.ts`; date formats in `lib/formatters.ts`; the `auth` namespace and `common:settings.*` in en and ar; capability keys; tests; the `VITE_INCOMPLETE_LOCALES` gate for Arabic stays (PF-5: the user decides, hand-back 6.1; SP1 §8.1 and §10 step 14 are held).

**Out:** backend work (section 12); personal API keys (stay at `/admin/api-keys`, SP7); the tenant MFA policy page (SP7); mobile and add-in sign-in.

## 3. Rulings

- **Passkey takes the canvas's primary slot.** Default: keep the canvas start step, passkey first (ADR 0061), and skip it when passkeys are unavailable; the user may override at review. The emailed sign-in link has no backend (BB-601, hidden), so the start step is: primary "Sign in with passkey", "or", outline "Sign in with password", outline SSO. The "Check your email" step is specified and ships hidden.
- **SSO shows only from an SSO link.** `GET /api/v1/auth/{saml|oidc}/{slug}/login` exist and Kong routes them, but with no discovery the page cannot tell whether a tenant has SSO or which protocol it uses; a wrong guess ends on a plain-text 401 outside the app (`resolveTenantID` → `http.Error`), and the routes exist only where the deploy wires SAML or OIDC. So the SSO button and step render only for `?tenant=<slug>&sso=saml|oidc`, a link the tenant admin shares (SP7 §6 item 5 prints it on the SSO admin tab once BB-701 gives the page the tenant slug). Discovery (BB-603) later turns the button on for every SSO tenant.
- **Tenant** resolves from `?tenant=` (must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$`, else ignored), then the last tenant that signed in on this device (`localStorage` `sedoc.lastTenant`, written on success, try/catch), then the deployment's configured default (`VITE_DEFAULT_TENANT`: configuration, not a capability, SP1 §9.4; local dev may set `acme` there), else an empty editable field. Default: the hard-coded `acme` in `login.tsx` goes (`register.tsx` is gone); the user may override at review.
- **English and Arabic only**; French and the Settings artboard's Hindi are dropped. All auth copy moves to the `auth` namespace (loaded at init, empty today) and settings copy to `common:settings.*`, en and ar together. Arabic punctuation comes from the catalogue ("نسيت كلمة المرور؟"), which ends today's stray "?".
- **Hidden (SP1 §9.4):** keep-me-signed-in, change password, name and job-title edit, photo, "Start in", two notification events. "Get new codes" is not hidden: it calls the proper regenerate endpoint that DEF-01's fix adds (5.6). **Date format ships per device** (default; the user may override at review), as theme does ("Changes right away on this device"); the synced copy comes later through the preferences row BB-609.
- **Defects** (listed in the backlog file's Defects section): DEF-01 "Regenerate recovery codes" calls `/auth/mfa/setup`, which replaces the TOTP secret and breaks the user's authenticator while two-step is on (fixed independently with a regenerate endpoint; SP6 carries the "Get new codes" UI on it); DEF-05 recovery codes cannot be used at sign-in though `POST /auth/mfa/recovery` exists; DEF-06 TOTP cannot be turned on anywhere though `setupMFA`, `confirmMFA`, `disableMFA` exist (`api/security.ts`); DEF-07 the matrix never writes `is_enabled=false`, so emitter consent re-enables email the user switched off (and it shows push off where the server default is on); DEF-08 the MFA picker's Passkey row opens a code box that cannot succeed. SP6 carries the UI fix of DEF-05 to DEF-08 (4.3, 5.5, 5.6). Also fixed on the way: an empty `mfa_methods` (the server's legacy "TOTP only" signal) shows "No methods enrolled"; accept-invite accepts any symbol while the server takes only `!@#$%^&*`.

## 4. Sign in

### 4.1 Shell (`layout/auth-shell.tsx`)

`AuthShell(p: { stepKey: string; children: ReactNode })`; headings move into the steps. DOM order is `<main>` (form) then `<aside>` (panel); from 961px a `grid-cols-2` grid puts the aside `order-first`, at the inline start, while Tab and screen readers reach the form first. At ≤960px the aside is hidden (canvas). Root `min-h-dvh bg-background`.

| | 1440 | 1180 | 390 |
|---|---|---|---|
| columns | 720 · 720 | 590 · 590 | form only |
| panel | `px-12 py-10`, content max 520 | same | hidden |
| top bar | language + theme at the inline end, `px-5 py-4`, gap 4 | same | BrandMark 32 + "SeDoc" at the start, language + theme at the end |
| form column | max 380, centred, padding 24 | same | padding 16 |

Top bar: the shared `LanguageSelector` (SP1 §8.1 options and gate; signed out it only switches the UI) and `ThemeToggle`. Form column: `data-testid="auth-card"`, `data-step`, keyed by `stepKey`, `flex flex-col gap-6`; h1 26/32 600 −0.025em (0 in Arabic); lead 14/20 muted, 6px above. Footer `border-t pt-5 gap-2.5`: "Need access? Ask your SeDoc administrator to invite you." (`panel.need_access`), shown on every auth page, including accept-invite and forgot-password, where it reads oddly to someone already invited (an open product call, hand-back 6.1); plus the 12/18 terms line only when `VITE_TERMS_URL` and `VITE_PRIVACY_URL` are set (deployment configuration, SP1 §9.4; no pages exist). There is no "Create an account" link: the user decided on 2026-10-27 that accounts come only from invitations, SSO/SCIM or admins (canvas divergence; self-registration is switched off by DEF-09). Auth inputs and buttons are 40px (`h-10`; Button `size="lg"` with `px-4`).

### 4.2 Panel (`components/auth/AuthPanel.tsx`)

`<aside aria-label={t('auth:panel.label')}>` ("About SeDoc") with class `dark`, so the dark token set applies in both themes (`bg-background` #0a0a0a, `text-foreground`, `text-muted-foreground` #a1a1a1 for the canvas #a3a3a3, `bg-card` #171717); in dark theme it adds `border-e`. `flex flex-col justify-between gap-10`. Brand: BrandMark `size={36} tone="inverse"` + "SeDoc" 16 600, gap 10. Middle, `max-w-[520px] gap-8`: h2 36/42 600 −0.03em "Your documents, organized and answerable."; lead 16/26 muted, 14px above; three items, gap 18 (36px tile radius 9 `bg-white/[.08]` with a 16px icon; title 14 500; body muted): Search inside every file (Search), Ask in plain language (Sparkles), Approvals, retention and audit (Shield). Sample card, `aria-hidden`, hidden below 760px viewport height: max 460, radius 14, `border-white/[.12]`, `bg-card`, padding 14, gap 10; a 36px query row "renewal notice period"; two hits (28px `FileTypeTile` pdf and sheet, name 13 500, snippet 12/18 muted with the match in `<mark>` `rounded-[3px] bg-white/[.12] px-0.5 text-foreground`), the second with `border-t border-white/[.08]`. No foot: the form column's footer carries "Need access?" and from 961px both would show at once (PF-39, deviation 23). Everything, the sample included, is translated.

### 4.3 Steps (`routes/login.tsx`)

`type Step = 'start' | 'password' | 'sso' | 'sent' | 'mfa-picker' | 'mfa-verify' | 'mfa-recovery'`. Each step is `<form aria-labelledby={h1Id} noValidate>`, a named form landmark, so focus entering it announces the step.

| Step | When | Content, in order | Focus on entry |
|---|---|---|---|
| start | passkeys usable (`isWebAuthnSupported()`, secure context, no 501 this visit) or an SSO link | h1 "Sign in to SeDoc", lead "Welcome back. Use a passkey, or sign in with your password."; Tenant; Work email; primary "Sign in with passkey" (Fingerprint, `login-passkey`); "or" rule 12px muted; outline "Sign in with password" (Lock); outline "Single sign-on (SSO)" (Shield, SSO link only); buttons gap 12 | empty tenant input, else email |
| password | first step otherwise; from start | h1 "Sign in with password", lead "Enter the password for your SeDoc account."; Tenant; Work email; Password with "Forgot password?" (13 muted, underlined) at the end of its label row and the caps-lock line; [Checkbox "Keep me signed in on this device", `auth.rememberMe`]; primary "Sign in"; ghost "Use a passkey instead" when passkeys are usable | password if the email is valid, else email |
| sso | SSO on start | h1 "Single sign-on", lead "Use the account your organization manages for you."; note (padding 12, radius 10, border, `bg-muted`, ShieldCheck, 13/19) "You'll continue to {tenant}'s identity provider, then come straight back to SeDoc."; primary "Continue with SSO" → `location.assign('/api/v1/auth/{sso}/{slug}/login')`; ghost "Use another way to sign in" | primary button |
| sent (`auth.magicLink`) | after "Email me a sign-in link" | 48px Mail tile radius 12 `bg-muted`; h1 "Check your email"; "We sent a sign-in link to {email} for {tenant}. Open it on this device to finish signing in."; after Resend a muted note with Check in `text-chart-2`; outline "Resend link"; ghost "Use a different email"; "Rather type a password? Sign in with password" | h1 (`tabIndex=-1`) |
| mfa-picker | `mfa_required` with methods | h1 "Two-step verification", lead "Choose how to confirm it's you. Stronger methods are listed first."; 52px rows `mfa-pick-<m>` (32px `bg-muted` tile, method name, masked destination `dir="ltr"`); ghost "Back" | first row |
| mfa-verify | method chosen, or `mfa_required` with an empty list (TOTP) | h1 by method: "Enter the code from your authenticator app" / "Enter the code we emailed you" / "Enter the code we texted you" / "Approve the sign-in on your phone"; "We sent a code to {destination}."; code (`mfa-code`, numeric, `one-time-code`, `dir="ltr"`) or the push note; primary "Verify and continue"; links "Use a recovery code" and "Use a different method" (more than one method) | code |
| mfa-recovery | "Use a recovery code" | h1 "Use a recovery code", lead "Enter one of the codes you saved when you turned on two-step verification. Each code works once."; input (`font-mono`, `dir="ltr"`); primary "Verify and continue"; ghost "Back" | input |

Picking Passkey runs `loginWithPasskey({ tenant_slug, email })` (DEF-08: today it opens a code box); email, SMS and push start as today. The mfa-recovery step is DEF-05's fix. The MFA session allows 5 minutes and 3 attempts (`MFASessionTTL`, `MFAAttemptsMax` in `services/auth`); the page counts both and at either limit drops the token and returns to the first step with `error.mfa_expired`. Back returns focus to the control that opened the step. Every success goes through `finalizeLoginResult` (unchanged), writes `sedoc.lastTenant`, then honours `?redirect=` (L-12).

**Build notes.** (1) Push cannot succeed from a browser (ADR 0122: the ack must be a signed `<device>.<hmac>`), so a refused push reads "Not approved yet", counts no attempt, and "Use a different method" and "Use a recovery code" stay visible (PF-14). (2) A refused or replayed TOTP code reads the hedged "a code works once; wait for the next one", because the server folds a replay into the wrong-code 401 (BB-630); the attempt still counts. (3) A one-method email or SMS code step has "Send a new code"; a one-method TOTP step has no Back, so that user leaves only through a recovery code or a reload (an open product call, hand-back 6.1). (4) "Use a passkey instead" lands on the passkey button, or on the start step's own field when tenant or email would stop it. (5) The steps are not history entries: Back leaves the page and abandons the challenge (an open product call). (6) A refused value is never sent again on the same challenge; the guard clears the field before it is released.

### 4.4 Fields and errors

- **Tenant** (`TenantField`). Locked when resolved: label `<p>` "Tenant"; chip `role="group"`, 44px, radius 10, border, `bg-muted`, `ps-3 pe-1.5`, gap 10; 26px tile radius 7 `bg-primary` with the initial 12/700; slug 14 500, truncated, `dir="ltr"`; ghost sm "Change" (named "Change tenant {slug}") swaps in the input, focused with its text selected. Editable: input (`autoComplete="organization"`, placeholder "e.g. acme", `dir="ltr"`) and help 12/16 muted "Your organization's ID in SeDoc. Ask your admin if you're not sure."
- **Work email**: `type=email`, `autoComplete="username"` (BUG-C), `dir="ltr"`, placeholder "you@company.com"; checked on blur and submit; error 12/16 `text-destructive` "Enter a full email address, like name@company.com." with `aria-invalid`, `aria-describedby` and the canvas ring (`border-destructive`, 3px `destructive/20`).
- **Password**: `PasswordInput` gains `capsLockWarning?: boolean`: it reads `getModifierState('CapsLock')` on keydown and keyup, clears on blur, and shows 12/16 `text-warning-strong` + TriangleAlert 14 "Caps Lock is on" (`role="status"`, joined to `aria-describedby`). The canvas colour `--chart-5` is 2.1:1 on white; `--warning-strong` passes AA.
- Passkey and password actions check tenant and email first and focus the first invalid field instead of sitting disabled as drawn.
- **AuthAlert** under the lead: `role="alert"`, radius 10, padding 12, gap 10, 13/19, `bg-destructive/10 border-destructive/30`, CircleAlert in `text-destructive`; cleared on edit. Auth API functions pass `suppressErrorToast: true`, so one failure shows one message. `lib/authErrors.ts` exports `classifyAuthError(err)` and `retryAfterSeconds(err)`:

| Response | Message | Then |
|---|---|---|
| 401 on login (also an unknown tenant) | "Check your tenant, email and password, and try again." | password cleared and focused |
| 429 with a text body (IP limiter) | "Too many sign-in attempts from this network. Try again in {count} seconds." | submit off until `Retry-After` |
| 429 "account temporarily locked" | "This account is locked for up to 15 minutes after too many failed attempts. Try again later." (the spec added "or ask your administrator", but no administrator can lift the lock: it is a counter that expires, PF-17) | — |
| 403 `MFA_ENROLLMENT_REQUIRED` / `ACCOUNT_NOT_ACTIVE` | "Your organization requires two-step verification, and this account has no second step set up, so it can't sign in. An administrator can let it in by changing the organization's two-step verification policy." (the spec promised an administrator would set it up; no admin enrolment exists, BB-617, PF-17) / "This account isn't active. Ask your administrator." | — |
| passkey 401 / 404 / 501 / `NotAllowedError` | 401 and 404 read the same sentence, so the page does not say which accounts exist (PF-12, deviation 14): "We couldn't find a passkey for this tenant and email. Sign in with your password, then add one in My settings." / "Passkeys aren't turned on for this SeDoc. Sign in with your password." (passkey controls hide for the visit) / muted "Passkey sign-in was cancelled." | stay |
| MFA verify 401 / 409 | "That code didn't work. Check it and try again." (a TOTP code just used says to wait for the next one) / "That method isn't available right now. Choose another." | attempt counted (not for push or the liveness probe); a 401 on a start call, or the probe finding the session dead, ends the challenge with `error.mfa_expired` |
| 5xx / no response | "SeDoc couldn't sign you in right now. Try again in a moment." + "Reference: {correlation_id}" (`dir="ltr"`) / "Can't reach SeDoc. Check your connection and try again." | — |

### 4.5 Accept invite, forgot and reset password

Same shell, one step each, same fields and alert. **Accept invite**: tenant chip from the link (no Change); New password, Confirm, the list; "Activate account"; the invalid-link and done states keep their content; success → `/login?tenant=`. **`PasswordPolicyList`** (`lib/passwordPolicy.ts` mirrors the server's `validatePassword` as it can be honoured: 12–72 bytes (UTF-8, as Go's `len` counts; bcrypt refuses more than 72, so the server's own 128 would pass every rule and then answer 500: BB-641, deviation 19), upper, lower, digit, one of `!@#$%^&*` shown `dir="ltr"`, both fields match): `<ul>` 12/16 with 16px Check or X circles. **Forgot password**: while `auth.passwordReset` is off (the endpoint exists but nothing emails the link, remediation hand-back §6) the page says "Ask your administrator for help getting back into your account." with "Back to sign in" (PF-17: the spec's promise of a re-invite is refused by the server, `InviteUser` answers 409 for an existing email, and no admin password reset exists, BB-648); the "Backend pending" eyebrow and admin bullets go. The invalid-invite line says the link lasts 3 days (72 h), not 7. When on: Tenant + Work email → `forgotPassword` → the `sent` layout with the server's generic wording. **`/reset-password?token=`** (same gate): New, Confirm, the list → `resetPassword` (204 → `/login` with `replace: true`, so Back does not land on the invalid link, and no word is said about the change: an open product call; 401 or 410 → "This reset link has expired or was already used." + "Request a new link"). The reset token is read once and removed from the address bar; the invite token stays (single-use, 72 h, never logged: ledger ruling).

## 5. My settings

### 5.1 Page (`routes/_authenticated/settings/index.tsx`)

`validateSearch` → `{ section: 'profile' | 'preferences' | 'notifications' | 'security' }`, default and fallback `profile`. `PageLayout` → `PageHeader` "My settings" / "Your profile, how SeDoc looks for you, and what it tells you about." → body `flex items-start gap-8`: `SubNav` (`mode="links"`, width 220, `idleTone="muted"`, `sticky`, name "Settings sections"; items Profile, Preferences, Notifications, Security, each `to: '/settings'` with `search: { section }`) and the form column `min-w-0 flex-1 max-w-[760px] flex flex-col gap-5`. A section mounts on first visit and then stays mounted under `hidden`, so a draft survives switching sections. At ≤800px the SubNav wraps into a row above (SP1 6.18; the canvas stacks at 1100px, but at 1180 the form column still gets 640px). Old routes redirect in `beforeLoad`: `/settings/security` → `section=security`; `/settings/security/mfa` → `security#two-step`; `/settings/security/mfa/recovery` → `security#recovery-codes`; `/settings/notifications` → `notifications`.

Cards use the SP1 card frame; header `px-6 py-5`, h2 16/20 600 −0.01em (`tabIndex=-1`), lead 14 muted 4px below. `components/settings/SettingsField.tsx`: `grid grid-cols-[200px_minmax(0,1fr)] items-start gap-6 border-t px-6 py-[18px]`; label 14/14 500 (`pt-2.5` beside a 36px input); help 12/16 muted, 6px below; at ≤800px one column, gap 10, `px-4`.

### 5.2 Save model and `UnsavedChangesBar` (`components/shared/UnsavedChangesBar.tsx`)

Values (name, job title, language, date format, notification cells, DND times) form a draft. Actions on objects (theme, two-step, passkeys, sessions, MFA methods, snoozes, "Turn off" DND) apply at once and never touch the draft. Each section registers `{ id, dirty, save(): Promise<void>, discard(): void }` with `useSettingsDraft()` (page context). Save runs every dirty section's `save` through `Promise.allSettled`; saved sections take their new baseline; a failure keeps the bar with an error naming the sections ("Notifications weren't saved. Try again."). Discard resets every section without a confirm and focuses the active card's h2. Leaving `/settings` with a draft: `useBlocker({ shouldBlockFn, withResolver: true, enableBeforeUnload: true })` + `ConfirmDialog` "Leave without saving?" / "Your changes on this page will be lost." (Leave, destructive; Stay). Changing `section` is not blocked, with one exception: Back or Forward to another `section` is refused while a dialog, alert dialog, menu or listbox is open (`useOverlaySectionGuard`), because the section stays mounted under `hidden` and a surviving overlay would edit a draft nobody can see.

```ts
export function UnsavedChangesBar(p: { state: 'hidden' | 'dirty' | 'saving' | 'saved'; onSave: () => void; onDiscard: () => void;
  onDismiss: () => void; error?: string | null; message?: string; className?: string }): JSX.Element | null
```

Last child of the form column, `sticky bottom-4 z-[5]` (`bottom-3` at ≤800px); card radius 14, border, `bg-card`, `shadow-lg`, `flex flex-wrap items-center gap-3 py-3 pe-3 ps-5`. **dirty / saving**: `role="region"` named "Unsaved changes"; CircleAlert 16 `text-chart-5` `aria-hidden`; "You have unsaved changes" 14 500 `flex-1`, spoken once through a polite live region when the bar appears (focus never moves); ghost sm "Discard"; primary sm "Save changes" (`data-testid="unsaved-save"`, spinner while saving; both buttons disabled while saving); the error sits on its own row, 12/16 `text-destructive`, `role="alert"`: "Couldn't save {sections}. Try again." for a failure (deviation 4), preceded by "Check {section}: {reason}" when a part refuses its own value (for example "Check Notifications: Set both times, or clear both."), so a refusal and a failure can both show. The Discard and Save buttons share one `ms-auto` group beside a message with `min-w-40` (deviation 18). **saved**: `role="status"`, CircleCheck 16 `text-chart-2`, "Your settings are saved.", 32px ghost icon "Dismiss" (X 14); focus moves to Dismiss when it replaces a focused Save; hides after 6000 ms (the timer pauses while keyboard focus is inside the bar, WCAG 2.2.1), on Dismiss or on the next edit; Dismiss with focus in the bar moves focus to the active card's h2 rather than the column. No slide animation.

### 5.3 Profile

- **Photo** ("Shown next to your comments and uploads"): `Avatar` 56 with initials (`/auth/me` has no `avatar_url`); outline sm "Upload photo" and ghost sm "Remove" behind `profile.avatar`.
- **Full name**: read-only input (`bg-muted text-muted-foreground`, `dir="auto"`) with "Your organization manages your name. Ask an admin to change it." until `profile.edit`; then editable in the draft (1–100, trimmed).
- **Email**: read-only, `dir="ltr"`, "Used to sign in. Ask an admin to change it."
- **Job title**: behind `profile.edit` (0–100, placeholder "e.g. Contracts manager").
- Kept read-only rows (old hub and security page): Role, Organization ID (`formatShortId('tnt', …)`, `dir="ltr"`, full id in `title`), Member since, Last sign-in.

### 5.4 Preferences

- **Language**: `Select` (SP1 6.12) over SP1's `visibleLocales()` (SP1 §8.1: English, and Arabic only while the gate is lifted or Arabic is current; the gate stays, PF-5, so an English build shows one option); options show the own-script name plus the UI-language name from `Intl.DisplayNames` ("العربية (Arabic)"). In the draft; Save → `updateLocale`, `i18n.changeLanguage`, `applyDocumentDir`, `updateUser({ locale })`.
- **Theme** ("Changes right away on this device"): `role="group"` of three `aria-pressed` buttons, gap 12; each `flex-1`, padding 8, gap 8, radius 10, border, 13 500; preview 56px, radius 6, bordered, a 60% × 6px bar over 85% and 70% × 4px lines in fixed colours (Light #ffffff/#171717/#e5e5e5, Dark #0a0a0a/#e5e5e5/#404040, Match system #f5f5f5/#525252/#d4d4d4; the cards are built from `THEME_MODES`, and the third card's label is "Match system" while the header's theme menu says "System" for the same mode: two words, one setting, PF-38); pressed `border-foreground ring-1 ring-foreground`; `useTheme().setMode` at once.
- **Date format** ("Applies on this device"): `auto` "Automatic ({today})", `dmy` "27/10/2026", `iso` "2026-10-27", examples built from today. `lib/dateFormatPref.ts` (`getDateFormatPref`/`setDateFormatPref`, `localStorage` `sedoc.dateFormat`, try/catch); `formatDate` and `formatDateTime` honour it (dmy and iso from `formatToParts`, Latin digits, wrapped in LRI…PDI); `auto` is today's output, so nothing changes until a user opts in.
- **Start in**: behind `preferences.startIn` (no default-workspace concept exists anywhere).

### 5.5 Notifications

**Notifications** card (canvas, lead "Choose what reaches you, and where"): head band `bg-table-head`, 12 500 muted, `grid-cols-[minmax(0,1fr)_80px_80px] gap-4 px-6 py-2.5` (Event / In SeDoc / Email); rows `py-3.5 border-t`, label 14 500 over a 12/16 muted description; centred `Switch` named "{event} in SeDoc" / "{event} by email", test id `prefs-cell-<event>-<channel>` kept. Rows are the event types the API knows (`EVENT_TYPES`; 11 on this branch, and 12 once QA2 lands, which adds `signature.completed` after Signature requests; an id without copy falls back to a readable label, never a raw key) in canvas order: Mentions in comments, Replies to my comments, Mentions in tasks, Tasks assigned to me, Task due soon, Task overdue, Task completed, Approval requests (`workflow.step_assigned`), Signature requests, Shared with me (`document.shared`), New versions. "AI tag suggestions" and "Weekly summary" rows sit behind `notifications.aiTagSuggestions` and `notifications.weeklySummary`. At ≤800px the columns are 64px and padding `px-4`.

Kept cards, in this order: **Other channels** (same rows × Push, Slack, Microsoft Teams, SMS; 64px columns; `min-w-[560px]` inside `overflow-x-auto`; lead "Delivered only on channels your administrator has connected."); **Digests** (same rows × the six channels, `Checkbox` "Bundle {event} on {channel} into a digest", disabled while that cell is off); **Do not disturb** (lead "Only in-app notifications reach you during these hours."; From and To time inputs; Time zone input `dir="ltr"` with a `datalist` from `Intl.supportedValuesOf('timeZone')`, browser zone by default; draft: both set → `putDND`, both cleared → `deleteDND`; outline sm "Turn off" (`dnd-clear`) acts at once); **Snoozed** (event, "until {datetime}", reason; ghost sm "Cancel snooze" at once; an empty text points to the notifications inbox, where snoozes are made). Test ids `prefs-matrix-section`, `prefs-dnd-section`, `prefs-snoozes-section`, `dnd-start`, `dnd-end`, `dnd-tz` kept.

Matrix rules: a cell without a row shows the server default (in-app and push on, the rest off: `services/notification/internal/service/decide.go`). Save sends every loaded row unchanged plus each cell the user changed with an explicit `is_enabled` (false included, so emitter consent cannot switch it back on: DEF-07's fix) and its `digest_enabled`. Because the server applies the in-app and push default only while an event has no enabled row and `PUT /matrix` replaces every row, an edit that leaves an event with no enabled row first writes the default-on channels the screen shows as explicit rows (deviation 3), and a cell edited during a save is never lost to the reply (the draft keeps what was sent apart from what came after). **The matrix shows the stored choice, not what the server delivers** (deviation 26, BB-613, BB-633 to BB-636): `decide.go:97` keeps the default for an event with no *enabled* row and `service.go:106` writes the in-app row whenever any channel survives, so one static sentence sits under the Notifications card: "Anything sent to you also appears in SeDoc. An event with every channel off still arrives in SeDoc and by push." It comes off when the server honours an explicit off. Three of the four Other-channels columns (Slack, Teams, SMS) and 33 of the 66 digest boxes change nothing today (BB-634).

### 5.6 Security

**Security** card (canvas; its Password row is behind `security.changePassword`):
- **Two-step verification** (`id="two-step"`), help "Ask for a code from an authenticator app when you sign in": `Switch` (`aria-labelledby` and `aria-describedby` to the row's label and help) and a muted "On"/"Off" (`aria-hidden`), from `user.mfa_enabled`. Turning it on (DEF-06's fix) opens **Set up** (Dialog 480): `setupMFA()` → QR code (a 192px image with a 4-module quiet zone on a 208px white tile, radius 8, from `qr_code_uri` with `qrcode` 1.5.x, dialog chunk lazy-loaded; the first build had a 176px image with 8px of padding, about 1.7 modules, which a phone may refuse in dark), the secret in groups of four (`font-mono`, `dir="ltr"`, Copy), an "Open in authenticator app" link (`otpauth:`), a code field → `confirmMFA`; step 2 lists the 8 recovery codes (two mono columns, Copy all, Download .txt) and needs the Checkbox "I've saved these codes" before Finish; then `updateUser({ mfa_enabled: true })` **at the moment the code is confirmed, not at Finish**, because the server turns two-step on in `confirmMFA` (PF-3, deviation 13). Closing before the code is confirmed leaves the switch off and the pending secret unused; after it, the codes step cannot be dismissed (no X, Escape, outside press or browser Back) and only Finish closes it, ticked or not (deviation 25), since an unticked close loses nothing a tick would save and Finish is always reachable. Each set-up replaces the pending secret, so a re-scan leaves two authenticator entries (the dialog says so). Turning it off opens **Turn off** (AlertDialog): a code field, or "Use a recovery code instead" → `disableMFA`; when `listMyEnrolledMethods()` shows no other usable method (or the list is unknown) it warns, in a box with the weight of an alert and announced to screen readers: "If your organization requires two-step verification, turning it off can stop you signing in again. If it does, turn this back on now." The spec's "until an administrator resets it" is gone: an administrator's reset cannot restore access (BB-617), and a promise the product cannot keep is worse than a spec mismatch (ledger ruling, deviation 27). A reply that never arrives, or a 502, 503 or 504, is "outcome unknown": the dialog asks `/auth/me` and either carries on or says it could not tell and re-reads the list (deviation 28).
- **Recovery codes** (`id="recovery-codes"`), shown while two-step is on: "Each code works once. Getting new codes replaces the old ones." Outline sm "Get new codes" opens a Dialog (480): a code field for the current authenticator code → `regenerateRecoveryCodes(totp_code)` → `POST /auth/mfa/recovery-codes` (the regenerate endpoint DEF-01's fix adds; the TOTP secret is untouched), then the 8 new codes as in Set up step 2 (Copy all, Download .txt, "I've saved these codes" before Finish). The server answers 400 on `totp_code` (not 401), 400 `TOTP_CODE_USED` for a replay and 409 when two-step is off (PF-2); a wrong code reads "That code didn't work.", a replayed one says to wait for the next code, and a reply that may have been lost says the old codes may already be dead. While two-step is off the row is not drawn (codes come with turning it on). The old `/auth/mfa/setup` call is never used for this again.
- **Where you're signed in**, help "Sign out anywhere you don't recognize": rows (gap 10; padding 12, radius 10, border, gap 12) with a 36px `bg-muted` tile (Monitor, or Smartphone for mobile agents), "{os} · {browser}" 14 500 from `parseUA`, subline 12/16 muted "This device · Active now" on the current row (marked by the server's `is_current`, PF-1) and, for the others, the sign-in time and address ("{ip} · Signed in {relative}", IP `dir="ltr"`): the server's `last_activity_at` moves only on auth-service validation, so "Active" is claimed for no other row (BB-640). The caller's own row has no Sign out; with no row marked current no row draws one; current row: `StatusBadge tone="chart-2"` "Current"; other rows: ghost sm "Sign out" named "Sign out of {device}". Below: outline sm destructive "Sign out of all other sessions" (`revoke-all-sessions`, ConfirmDialog, shown with more than one session). Loading, error with Retry (`sessions-retry`) and empty states kept.

**Passkeys** card (kept): list, add Dialog, remove through ConfirmDialog (replaces `window.confirm`), synced badge, insecure-context and unsupported notices; every test id kept. **Other verification methods** card (kept from `/settings/security/mfa`): enrolled methods with a strength `StatusBadge`, disable through ConfirmDialog for email and SMS only (PF-15: the server answers 204 and changes nothing for TOTP, passkey and push), email and SMS enrol + verify (the SIM-swap warning stays), the push note.

### 5.7 Kept features (SP1 §9.5)

| Feature today | Pattern | Place |
|---|---|---|
| Role, organization ID, member since, last sign-in | 3, extra rows | Profile card, after Email |
| Passkeys | 3, extra card | Security, after the drawn card |
| Email, SMS, push methods, strengths, disable | 3, extra card | Security, last |
| Recovery codes | 3, extra row | Security card, after two-step |
| Per-session sign-out, IP, last active | in the drawn rows | Security card |
| Push, Slack, Teams, SMS; digests; DND; snoozes | 3, extra cards | Notifications, in that order |
| Old URLs | redirects | 5.1 |

## 6. Data mapping

| Field or action | Status | Client function |
|---|---|---|
| Password sign-in, accept invite | EXISTS | `login`, `acceptInvite` (+ `suppressErrorToast`) |
| Passkey sign-in, picker passkey | EXISTS | `loginWithPasskey` |
| MFA start and verify | EXISTS | `startEmailOTP`, `startSMSOTP`, `startPushChallenge`, `verifyMFA`, `verifyEmailOTP`, `verifySMSOTP`, `verifyPushChallenge` |
| Recovery code at sign-in | EXISTS, no client (DEF-05) | new `verifyRecoveryCode(token, code)` → `POST /auth/mfa/recovery` |
| SSO | EXISTS from a link | `location.assign('/api/v1/auth/{saml,oidc}/{slug}/login')` |
| Sign-in link, check email, keep signed in, SSO discovery | HIDDEN | BB-601, BB-602, BB-603 |
| Forgot and reset password | PARTIAL, nothing emails the link | new `forgotPassword`, `resetPassword`; BB-604 |
| Name, email, role, organization, dates | EXISTS, read | `useCurrentUser()` |
| Edit name and job title; photo | HIDDEN | BB-605; BB-606 |
| Language; theme; date format | EXISTS; client; client | `updateLocale`; `useTheme().setMode`; `setDateFormatPref` |
| Start in | HIDDEN | BB-609 |
| Matrix, DND, snoozes | EXISTS | `getMatrix`, `putMatrix`, `getDND`, `putDND`, `deleteDND`, `listSnoozes`, `deleteSnooze` |
| AI tag suggestions, weekly summary | HIDDEN | BB-610, BB-611 |
| Change password | HIDDEN | BB-607 |
| New recovery codes | EXISTS once DEF-01's fix lands (BB-608 points there) | new `regenerateRecoveryCodes(totp_code)` → `POST /auth/mfa/recovery-codes` |
| Two-step on and off | EXISTS, no UI (DEF-06) | `setupMFA`, `confirmMFA`, `disableMFA` (`api/security.ts`) |
| Sessions | EXISTS | `listSessions`, `revokeSession`, `revokeAllSessions` |
| Passkeys; other methods | EXISTS | `listPasskeys`, `registerPasskey`, `deletePasskey`; `listMyEnrolledMethods`, `enrollEmailMFA`, `enrollSMSMFA`, `verifyEmailEnrollment`, `verifySMSEnrollment`, `disableMFAMethod` |

## 7. RTL and bidi

Logical utilities only (`lint:rtl`); the artboards' `left`, `right`, `padding-left` and `text-align:left` are ported. Always `dir="ltr"` (SP1 §9.6): tenant slug (chip, input, invite, SSO note), every email (inputs, the check-email text, Profile), masked destinations, verification and recovery codes, the TOTP secret, IPs, correlation ids, the time zone, `!@#$%^&*`, dmy and iso dates (LRI…PDI). Examples inside sentences ("like name@company.com") go through `<Trans>` with a `<bdi dir="ltr">` component. `dir="auto"`: full name, passkey names. The panel sits at the inline start and its sample card mirrors; the password toggle and "Change" sit at the inline end; the SubNav is at the start; Switch thumbs and the bar follow SP1. Arabic: no negative tracking on the 36px and 26px headings (extend the step-1 `:lang(ar)` rule); IBM Plex Sans Arabic (ADR 0107). The Arabic gate (`VITE_INCOMPLETE_LOCALES`) applies to sign-in and settings exactly as to the header until SP6's last task removes it for Arabic (SP1 §8.1).

## 8. Strings

`auth` namespace, en and ar in the same commit: `panel.*`, `shell.*`, `start.*`, `password.*`, `sso.*`, `sent.*`, `field.*`, `action.*`, `mfa.*` (method names: Passkey, Authenticator app, Approve on your phone, Email code, Text message), `error.*` (`rate_limited` with all six Arabic plural forms), `footer.*`, `invite.*`, `forgot.*`, `reset.*`, `policy.*`. `common`: `settings.*` (existing keys reused; new `section.*`, `profile.*`, `prefs.*`, `notif.event.<id>.{label,desc}`, `notif.other_*`, `notif.digest_*`, `security.*`, `totp.*`) and `unsaved.*`. `FINALIZE_TENANT_MISSING_MESSAGE` becomes `auth:error.tenant_missing`. The pages read `useTranslation('auth')` and render the form column only when `ready`. A unit test renders every step and section under a pseudo-locale and fails on any text node that did not come from `t()`.

| key | en | ar |
|---|---|---|
| `start.title` | Sign in to SeDoc | تسجيل الدخول إلى SeDoc |
| `start.lead` | Welcome back. Use a passkey, or sign in with your password. | مرحبًا بعودتك. استخدم مفتاح مرور، أو سجّل الدخول بكلمة المرور. |
| `field.tenant`, `field.tenant_help` | Tenant · Your organization's ID in SeDoc. Ask your admin if you're not sure. | المؤسسة · معرّف مؤسستك في SeDoc. اسأل المسؤول إن لم تكن متأكدًا. |
| `field.email`, `field.email_invalid` | Work email · Enter a full email address, like name@company.com. | البريد الإلكتروني للعمل · أدخل عنوان بريد إلكتروني كاملًا، مثل name@company.com. |
| `field.password`, `field.forgot`, `field.caps_lock` | Password · Forgot password? · Caps Lock is on | كلمة المرور · نسيت كلمة المرور؟ · مفتاح Caps Lock مفعَّل |
| `action.passkey`, `action.with_password`, `action.sign_in`, `action.or` | Sign in with passkey · Sign in with password · Sign in · or | تسجيل الدخول بمفتاح المرور · تسجيل الدخول بكلمة المرور · تسجيل الدخول · أو |
| `mfa.title`, `mfa.verify` | Two-step verification · Verify and continue | التحقق بخطوتين · تحقَّق وتابِع |
| `error.invalid` | Check your tenant, email and password, and try again. | تحقَّق من المؤسسة والبريد الإلكتروني وكلمة المرور، ثم أعد المحاولة. |
| `panel.headline` | Your documents, organized and answerable. | مستنداتك، منظَّمة وجاهزة للإجابة عن أسئلتك. |
| `panel.need_access` | Need access? Ask your SeDoc administrator to invite you. | تحتاج إلى صلاحية وصول؟ اطلب من مسؤول SeDoc أن يدعوك. |
| `common:settings.title` | My settings | إعداداتي |
| `common:unsaved.message`, `.save`, `.discard` | You have unsaved changes · Save changes · Discard | لديك تغييرات غير محفوظة · حفظ التغييرات · تجاهل |

## 9. Tests

- **Unit** (vitest, Testing Library, user-event; `expectNoAxeViolations` from `src/test/axe.ts` in light, dark and RTL): `AuthShell` (main before aside, `order-first`, `.dark` panel, small-screen brand row, `auth-card` keyed by step); `TenantField` (resolution order, slug pattern, Change focus and selection); `PasswordInput` caps lock; `classifyAuthError` over every 4.4 row; the login step machine (start skipped without WebAuthn, SSO only from a link, picker Passkey → `loginWithPasskey`, empty methods → TOTP, recovery path, 3-attempt and 5-minute expiry, `Retry-After`, focus on entry and Back, `lastTenant` written only on success); accept invite, forgot, reset (policy list equals the server rule, field errors, gates); `UnsavedChangesBar` (states, names, live region, focus to Dismiss, 6 s hide); the settings draft (save across sections, partial failure, discard, blocker, section switch keeps the draft); the matrix save rule (explicit false, untouched cells absent, defaults); date formats in en and ar; both TOTP dialogs and the Get new codes dialog (calls `/auth/mfa/recovery-codes`, never `/auth/mfa/setup`); each capability gate hides its control; the pseudo-locale literal test; catalogue parity.
- **Existing:** `auth-shell.test.tsx` and `security/__tests__/mfa.enroll.test.tsx` rewritten for the new structure; `-login.finalize`, `-login.redirect`, `LanguageSelector`, `PasswordInput` kept.
- **E2E** (SP1 §10 recipe): `e2e/support/auth.ts` `signInWithPassword(page, { email, password, tenant? })` clicks "Sign in with password" when the start step shows and fills an editable tenant; the 15 specs that type a password on `/login` (01, 08, 36–43, 45, 56–58, 71) call it. Retarget 01 (heading "Sign in to SeDoc"; an inline `role=alert` instead of a toast), 43 (passkey from the start step; settings through the redirect), 45 (picker ids kept; methods card on the Security section), 51 (Switch `aria-checked`, the bar's `unsaved-save`, DND through the bar), 70-a11y (every auth page and step, the four sections, the bar open; light, dark, RTL), 72-rtl-geometry (`/settings?section=*`, `/login`), i18n-rtl-shell (sign-in in Arabic). New: `65-sign-in-steps.spec.ts` (start, password, SSO link, MFA, recovery, rate limit, on mocks) and `66-my-settings.spec.ts` (sections, a draft across sections, save and partial failure, the leave blocker, two-step set-up). None is deleted.
- **Screenshots** in the hand-back: sign-in start, password and MFA picker; the four sections and the bar; 1440, 1180, 390; light, dark, RTL.

## 10. Migration order (one commit each, en and ar inside each)

1. Foundations: the `auth` catalogue skeleton, `lib/authErrors.ts`, `suppressErrorToast` on auth calls, `verifyRecoveryCode`, `forgotPassword`, `resetPassword`, `lib/passwordPolicy.ts`, `lib/lastTenant.ts`, SP6 capability keys (rows BB-601…BB-612 already in the backlog file); the `acme` defaults removed.
2. `AuthShell` two panes, `AuthPanel`, BrandMark `size` and `tone`, top bar, `AuthAlert`, `TenantField`, `PasswordInput` caps lock.
3. Sign-in start, password, SSO and hidden sent steps; validation, errors, focus.
4. MFA picker, verify, recovery code, push, expiry.
5. E2E `signInWithPassword` helper; the 15 specs; 01, 43 and 45 retargeted.
6. Accept invite, forgot password, `/reset-password`, `PasswordPolicyList`.
7. `shared/UnsavedChangesBar` and its tests.
8. Settings frame: `section` search, SubNav, lazy sections, `useSettingsDraft`, blocker, `SettingsField`, old-route redirects.
9. Profile.
10. Preferences: language (through SP1's `visibleLocales()`), theme cards, date-format preference in the formatters.
11. Notifications: matrix, other channels, digests, DND, snoozes, the save rule; 51 retargeted.
12. Security A: two-step switch, the set-up and turn-off dialogs, `qrcode`, recovery-codes row with "Get new codes" (first step: check DEF-01's regenerate endpoint has landed; the task waits for it rather than call `/auth/mfa/setup`).
13. Security B: sessions, passkeys card, other-methods card; old route bodies deleted.
14. 70, 72 and i18n-rtl retargets, journeys 65 and 66, screenshots, hand-back; last, remove the `VITE_INCOMPLETE_LOCALES` gate for Arabic so it is visible in every picker by default (SP1 §8.1). **Held (PF-5):** the gate stays, the flip waits for the user's decision (hand-back 6.1), and Task 17's Steps 1 to 3 (the flip and its `visibleLocales` test changes) are skipped.

## 11. Risks

- **One more click for password users** (start step) while passkeys are opt-in. Mitigated: the step is skipped when passkeys are unusable, focus lands in the first empty field, and the password step offers the way back.
- **15 E2E specs change in one commit**, through the helper only; no assertion changes.
- **No `acme` default.** `VITE_DEFAULT_TENANT` is build-time, so prebuilt images get none: on a new device the first sign-in asks for the tenant, then remembers it; `?tenant=` links (invites already carry one) cover onboarding.
- **Matrix semantics change**: switching email off now writes a false row that beats emitter consent (intended). Cells never touched still show the no-row default even where consent would deliver; BB-612 fixes the display.
- **Turning off TOTP under a "required" policy** can block the next sign-in; the dialog warns when no other method exists.
- **"Get new codes" depends on DEF-01's fix** (a regenerate endpoint that leaves the TOTP secret alone); task 12 waits for it, because today's call replaces the secret and breaks the authenticator.
- **Arabic stays behind its gate** (PF-5). The risk the draft named was real and larger than it said: about 440 hard-coded English strings survive across public pages (shared links, the protected and zero-trust viewers), the e-signature ceremony and admin, so "they already ship ar strings" is false, and a switcher that promises Arabic and delivers a mixed page is worse than none (QA SD-07). SP6 ships its own Arabic and mirrored pages (reachable by the `dms_locale` cookie or a `VITE_INCOMPLETE_LOCALES=true` build); a native read of it is still owed.
- **Date format applies app-wide** through `formatDate`; `auto` keeps every current output and test.
- **New dependency** `qrcode` (~25 KB gzip, lazy chunk). **The panel is dark in both themes** (canvas); the dark-theme seam gets `border-e`.
- **Today's sketch restyle** (6de5106f) and its screenshot doc (ec629fa9) are superseded within a day; the hand-back replaces the screenshots.
- **Self-registration** is off: DEF-09's fix makes `POST /auth/register` return 403 unless the deployment sets the self-registration flag, and `/register` redirects to `/login`. Bookmarks to `/register` land on sign-in.

## 12. Backend backlog

SP6's block is `BB-601…` (SP1 9.4); these rows exist in `docs/superpowers/specs/redesign-backend-backlog.md` and SP6's plan updates them.

| id | feature | backend needed | key |
|---|---|---|---|
| BB-601 | Emailed sign-in link and "Check your email" | `POST /auth/magic-link {tenant_slug, email}` → always 200 with a generic message, IP and per-email throttles, timing floor; outbox `dms.auth.magic_link_requested.v1` carrying a ref, never the token; notification emails `{WEB_BASE_URL}/login/link?token=` (15 min, single use, user's locale); `POST /auth/magic-link/verify {token}` → the login response (may be `mfa_required`) | `auth.magicLink` |
| BB-602 | Keep me signed in | `remember_me: bool` on `POST /auth/login`, `/auth/mfa/verify`, `/auth/mfa/recovery`, `/auth/webauthn/login/finish`; true → persistent cookie, max lifetime 30 days (tenant cap); false → session cookie with today's 24 h sliding, 7-day max | `auth.rememberMe` |
| BB-603 | SSO discovery | public `GET /auth/sso/discover?tenant_slug=` → `{ tenant_name?: string, providers: { protocol: 'saml' \| 'oidc', name: string, login_url: string }[], password_enabled: boolean }`; empty `providers` for unknown slugs; IP-limited | `auth.ssoDiscovery` |
| BB-604 | Password-reset email | notification consumer of `dms.auth.password_reset_requested.v1`: GETDEL `pwreset:ref:<reset_ref>`, email `{WEB_BASE_URL}/reset-password?token=` in `locale` (endpoints already exist) | `auth.passwordReset` |
| BB-605 | Edit name and job title | `PATCH /auth/me {display_name?: 1–100, job_title?: 0–100}` → PublicView plus `job_title` and `profile_managed_by: 'scim' \| 'ldap' \| null`; 409 `MANAGED_BY_DIRECTORY` | `profile.edit` |
| BB-606 | Photo | `PUT /auth/me/avatar` (PNG, JPEG, WebP ≤ 2 MB; server crops to 256×256) → `{ avatar_url }`; `DELETE /auth/me/avatar` → 204; `avatar_url` in PublicView | `profile.avatar` |
| BB-607 | Change password while signed in | `POST /auth/me/password {current_password, new_password}` → 204, revokes the other sessions; 401 `INVALID_CURRENT_PASSWORD`; 400 policy; 5 per minute | `security.changePassword` |
| BB-608 | New recovery codes, TOTP untouched | defect DEF-01 (fix independently of the redesign): `POST /auth/mfa/recovery-codes {totp_code}` → `{ recovery_codes: string[] }`, and today's `mfa_.recovery.tsx` repointed to it | — (not hidden; SP6 task 12 waits for the fix) |
| BB-609 | Per-user preferences: "Start in", synced date format, admin pins across devices (SP7) | `GET /auth/me/preferences` and `PATCH /auth/me/preferences` on one JSON object with namespaced keys (`start.workspace_id`: uuid \| null; `format.date`: `'auto' \| 'dmy' \| 'iso'`; `admin.pins`: string[]), stored in `users.settings`, merged per key on PATCH, unknown namespaces rejected; the upload paths honour `start.workspace_id`. The single preferences row: other SPs add keys here | `preferences.startIn` (Start in); date format and pins have no key (they work per device until then) |
| BB-610 | AI tag suggestions notice | intelligence emits event type `intelligence.tags_suggested` to the uploader through notification | `notifications.aiTagSuggestions` |
| BB-611 | Weekly summary | scheduled Monday email of workspace changes, event type `summary.weekly`, email channel only | `notifications.weeklySummary` |
| BB-612 | True defaults in the matrix | `GET /notifications/preferences/matrix?effective=true` adds per-cell `effective: boolean` (rows, defaults and emitter consent) | — |
| BB-613 | Every channel off for an event | `decide.go:97` applies the default while an event has no *enabled* row, so an event cannot be switched off on every channel; an explicit off must win | — (a static sentence under the Notifications card says so until it ships) |

SP6's server-side findings from the build are tracked in a private copy of the backend backlog and are held back from this public copy until they are fixed; the web-side `DEF-24` to `DEF-28` are in the backlog file.

## 13. Relies on SP1

- `BrandMark` draws `Files` (SP1 §8.3); SP6 adds only `size?: 32 | 36` and `tone?: 'primary' | 'inverse'`.
- Backlog id block `BB-601…` (SP1 §9.4).
- `visibleLocales()` from `src/i18n`, shared by header, sign-in and settings (SP1 §8.1).
- `ui/Dialog` restyled to the 6.24 frame with `width` (SP1 6.24).
- Terms and Privacy URLs and the default tenant are deployment configuration, not capabilities (SP1 §9.4).
- `UnsavedChangesBar` is SP6's, in `components/shared/` for SP7 to import (SP1 §7).
- Journey numbers 65 and 66 (SP1 §10).

## 14. Open questions

Decided by the user on 2026-10-27: no "Create an account" option; self-registration is switched off (DEF-09). **Open after the build, for the user** (hand-back 6.1): lift the Arabic gate or not (PF-5); DEF-22; a way out of the code step for a one-method user; what "Choose another" says when no method is left; a word after a successful password reset; the "Need access?" footer under invite and forgot; sign-in steps as history entries; and PF-19's own commit (`PATCH /auth/me/locale` through Kong).

Decided at consolidation, each stated where it applies (the user may override at review): the canvas start step with passkey first (section 3); no hard-coded `acme` default (section 3); "Get new codes" on the regenerate endpoint of DEF-01's fix, not hidden (5.6); date format per device now, synced later through BB-609 (5.4).
