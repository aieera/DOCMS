# Runbook — Session cookies + CSRF (Wave 6 Prompt 6.2)

**Last rehearsed:** 2026-04-17 (dev box; login sets both cookies, POST
w/o CSRF returns 403, POST w/ matching CSRF returns 2xx — all live-verified).
**On-call:** security + platform.

## What this covers

The auth service now issues **two** cookies on successful login, MFA
verify, or MFA recovery:

| Cookie | HttpOnly | Purpose |
|---|---|---|
| `dms_session` | ✅ | Bearer of identity. Resolved by the session middleware on every request. Invisible to JS. |
| `dms_csrf` | ❌ | Double-submit token. Frontend reads via `document.cookie` and echoes in `X-CSRF-Token` header on mutations. |

Both cookies are `Path=/`. `dms_session` is `SameSite=Lax` (it has to survive
the OAuth redirects back from vendors) and `dms_csrf` is `SameSite=Strict`.
Both are `Secure` in prod and staging, and on a dev stack when the web server
terminates TLS (see "HTTPS on :3000"). Both are cleared on logout
(`Max-Age=-1`).

## Enforcement

The rule, in `pkg/middleware/csrf.go`: reject any non-GET/HEAD/OPTIONS request
where:

- the `dms_csrf` cookie is missing or empty, OR
- the `X-CSRF-Token` header is missing or empty, OR
- they don't match (constant-time comparison).

The answer is `403` with a stable body:

```json
{"type":"FORBIDDEN","code":"CSRF_FAILED","message":"csrf: missing header","correlation_id":"…"}
```

The check runs where a session cookie becomes an identity, once the session has
resolved, so a dead cookie stays a `401`. That point is behind both ways in,
Kong and the `:3000` proxy, which is why it is not a gateway plugin.

| Where | How |
|---|---|
| Every Go service using `SessionAuth`, `SessionAuthOptional` or `SessionOrAPIKey` | Built in (`enforceSessionCSRF`). A new service gets it by using them. |
| `services/auth` routes | `CSRFDoubleSubmit()` after its own `AuthMiddleware`. `pkg/archtest` fails the build on an unpaired one. |
| `services/intelligence` | `require_identity` in `app/identity.py`, which resolves the cookie itself. The body sits under FastAPI's `detail`. |

Not checked, on purpose:

- **Pre-session routes** (login, register, MFA verify, password reset, SSO
  callbacks): no session is resolved.
- **API keys** (`Authorization: Bearer vdms_*`): no ambient credential.
- **Bearer sessions with no `dms_session` cookie** (mobile, add-ins, extension,
  ADR 0117): no ambient credential. A request carrying both the cookie and a
  Bearer *is* checked, because the cookie is what the middleware uses.
- **Internal callers** with `X-Internal-Service-Key`, webhooks and WOPI: they
  carry no session cookie.
- **Preview REST** (internal keys only) and **collaboration** (WebSocket only:
  upgrades carrying the cookie must pass the `SEDOC_ALLOWED_ORIGINS` check).

A backend acting for a user sends the session as a Bearer (connector Drive
import). The one exception is collaboration's cookie-mode comment writes, which
forward the browser's cookies and echo `dms_csrf` from the upgrade.

## Frontend

[web/src/api/client.ts](../../web/src/api/client.ts) reads the
`dms_csrf` cookie in a request interceptor and sets `X-CSRF-Token` on
every non-safe method. Safe methods (GET/HEAD/OPTIONS) skip the
header; server skips the check. Anything that goes around the `api` instance
spreads `csrfHeaders()` from `web/src/lib/csrf.ts` into its own headers, and
`src/test/rawMutationCsrf.test.ts` fails the build on one that does not.

A script that logs in with a cookie jar has to do the same: read `dms_csrf`
from the jar and send it on every mutation (see `dms-provision.sh`).

Zustand auth store already in-memory only — no `localStorage` for the
session token (confirmed by grep; no action needed).

## Common failure modes

### 403 "csrf: missing cookie" on every mutation

Client reached this page without having ever logged in via the Wave
6.2 code (session predates the upgrade, or cookies were cleared).
Fix: log out + log in again. The cookie is re-issued on every login.

### 403 "csrf: missing header"

The request went around the axios interceptor (a direct `fetch()`, a bare
`axios` call) or came from a script. Use `csrfHeaders()` or `api.post(...)`.

### 403 "csrf: token mismatch"

The header does not match the cookie. The web client reads the cookie on every
request, so this points at a script holding a token from an earlier login, or a
forged request.

## Rollback

The check is defense-in-depth; if an urgent incident requires disabling it,
make `enforceSessionCSRF` in `pkg/middleware/csrf.go` return true and redeploy
the services, and comment out `r.Use(vdmsmw.CSRFDoubleSubmit())` in
`services/auth/internal/handler/router.go` if the auth routes are affected.
`require_identity` in intelligence has its own call. **Do not revert the
cookie issuance** — harmless if set and unchecked.

## HTTPS on :3000

The `:3000` web server (`vite preview`, the `sedoc-web` unit) terminates TLS
when `web/.env` holds both of these. Unset, it serves plain HTTP as before.

```
SEDOC_WEB_TLS_CERT=/path/server.pem
SEDOC_WEB_TLS_KEY=/path/server.key
```

The same setting makes the proxy add `Secure` to every cookie passing through
it and send `Strict-Transport-Security`. Setting one path without the other, or
pointing at an unreadable file, stops the server rather than falling back to
HTTP. A production stack does not use this: its host TLS proxy terminates TLS
and `SEDOC_ENVIRONMENT=prod` sets `Secure` in the auth service.

Why bother on a LAN: without TLS, session cookies and documents cross the
network in the clear, and the browser withholds secure-context APIs. Uploads
still work on HTTP, but `crypto.subtle` is missing, so the browser sends no
SHA-256 and the pre-upload duplicate warning and storage's early dedup do not
run. Passkeys are unavailable too.

### Cut-over

1. Make the certificates. `scripts/gen-local-tls.sh` keeps a local CA and issues
   a server certificate for `localhost`, `127.0.0.1` and `192.168.70.22`; pass
   more names as arguments. Output defaults to `~/.local/share/sedoc/tls`.
2. Import `ca.pem` as a trusted root on every client machine (Windows: Trusted
   Root Certification Authorities; macOS: System keychain, Always Trust;
   Firefox has its own store unless `security.enterprise_roots.enabled` is on).
3. Add the two lines the script prints to `web/.env`.
4. In the root `.env`, set the values below that apply, then
   `docker compose up -d` the services named.

   | Setting | Value | Service | Without it |
   |---|---|---|---|
   | `SEDOC_ALLOWED_ORIGINS` | add `https://192.168.70.22:3000` (exact origin) | collaboration | `/ws` and `/yjs` upgrades are refused with 403 |
   | `SEDOC_ONLYOFFICE_PUBLIC_URL` | an `https://` URL. `docker-compose.yml` pins this one, so change it there | document | the browser blocks the editor as mixed content |
   | `SEDOC_ESIGN_*_REDIRECT_URI` | `https://…/api/v1/signatures/esign/oauth/callback`, and the same in the vendor's console | signature | the vendor redirects to the dead `http://` URL |
   | `SEDOC_WEBAUTHN_RPID`, `SEDOC_WEBAUTHN_ORIGINS` | a hostname and its `https://` origin | auth | passkeys stay off: an RP ID cannot be an IP address |

   `SEDOC_PUBLIC_URL` builds SSO callback and editor links. The dev compose file
   does not pass it to any container today; if those flows come into use, add
   it there with the `https://` URL.

   Leave `SEDOC_S3_PUBLIC_BASE` alone. At its default the web client rewrites
   the presigned URL to the same-origin `/s3` proxy, which works under HTTPS; a
   LAN `http://` address there would be blocked as mixed content.
5. `systemctl --user restart sedoc-web` (it rebuilds; the unit needs no change,
   because Vite reads `web/.env`).
6. Verify. `curl --cacert ca.pem -i https://192.168.70.22:3000/api/v1/auth/me`
   must answer 401 with an app error, never "missing gateway signature", and
   carry `Strict-Transport-Security`. Sign in with a browser, confirm both
   cookies show `Secure`, and upload a file.

Plain `http://…:3000` stops answering at this point; it is one port, and it is
TLS or not. Sessions from before the cut-over carry on working over HTTPS, and
gain `Secure` at the next sign-in.

### Who needs a URL change

| Caller | Today | After cut-over |
|---|---|---|
| Browsers | `http://192.168.70.22:3000` | `https://192.168.70.22:3000`, CA trusted |
| Browser extension | `dms_base` option, default `http://localhost:3000` | set `dms_base`; `host_permissions` in its manifest must list the new origin, so it needs a rebuild |
| ERP (crmapp) | Its configured API base. Last recorded as `:3000` on the test server 192.168.70.237, a different box; this box's ERP key was last used 2026-08-29 | if it points at a `:3000` being cut over, move it to Kong `:8080`, the supported base, or have it trust the CA |
| Local scripts and agent harnesses | `http://127.0.0.1:3000` | `https://`, with `--cacert` |
| Mobile, `cmd/dms-sync`, integration BFF | Kong `:8080` | nothing |
| Outlook and Word add-ins | `SEDOC_API_BASE` at build; manifests are HTTPS-only | nothing here |

Kong's `:8080` stays plain HTTP and is the one port published on all interfaces,
so API-key traffic to it still crosses the LAN unencrypted. Terminating TLS
there, or binding it to loopback, is a separate decision.

### Rollback

Remove the two lines from `web/.env` and restart `sedoc-web`. Browsers ignore
HSTS on an IP address, so nothing lingers there. On a hostname, browsers refuse
plain HTTP until the HSTS `max-age` (two years) runs out; clear it per browser
(`chrome://net-internals/#hsts`). Try a hostname with a short-lived test first.

## Deferred (logged in out-of-scope)

- **Refresh token (`dms_refresh`)** — spec mentions a separate long-
  lived cookie on `/auth` path. Not implemented: sessions are
  one-shot with 24h absolute expiry. Adding refresh requires a new DB
  table + rotation logic; post-G1.
- **Bearer-session deprecation warning** — spec says to log when
  `Authorization: Bearer <sessionToken>` is used (non-API-key). Not
  implemented; existing clients would drown the logs. Add when the
  30-day clock starts.
