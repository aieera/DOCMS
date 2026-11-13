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
terminates TLS, as `:3000` on this box does after the cut-over in "HTTPS on
:3000". Both are cleared on logout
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

Decided 2026-11-08: the web server answers on `https://192.168.70.22:3000`, with a
certificate from a local CA. Plain `http://192.168.70.22:3000` redirects there, on the
same port. Kong's `:8080` stays plain HTTP.

### How it works

One port can't be both TLS and plain HTTP in `vite preview`, so the `sedoc-web` unit
runs `web/server/serve-https.mjs` instead of `vite preview --host --port 3000`.

- **vite preview.** It uses the same `vite.config.ts`, proxy and `web/.env` as before.
  It serves TLS because `web/.env` holds both of these:

  ```
  SEDOC_WEB_TLS_CERT=/home/sedoc/sedoc-tls/server.pem
  SEDOC_WEB_TLS_KEY=/home/sedoc/sedoc-tls/server.key
  ```

  It listens on `127.0.0.1:3443` only. That port is handy for a check on the box.
- **The front on `:3000`** (`web/server/tlsFront.mjs`) reads the first byte of each
  connection.
  - `0x16` (a TLS handshake) hands the socket to vite's HTTPS server, in the same
    process. There is no relay hop, so the proxy's `X-Forwarded-For`, and therefore the
    audit and session IPs, still show the real client. WebSocket upgrades and uploads
    stream through vite's proxy as before.
  - Anything else gets `301` (GET, HEAD) or `308` (other methods, which keeps an upload's
    method) to the same URL on `https://`. The response carries `Cache-Control: no-store`
    so a rollback doesn't strand browsers on `https://`.

With TLS on, the proxy also does two things:

- **`Secure` on cookies.** It adds `Secure` to every cookie passing through, so
  `dms_session` (HttpOnly, Lax) and `dms_csrf` (Strict) both gain it.
- **`Strict-Transport-Security`.** It sends this header. Browsers ignore HSTS for an IP
  address, so on `192.168.70.22` the redirect is what moves people over.

A production stack does not use this: its own TLS proxy terminates TLS, and
`SEDOC_ENVIRONMENT=prod` makes the auth service set `Secure`.

A start that fails exits 78:

- TLS settings missing or unreadable;
- half a TLS setting (only the certificate or only the key);
- a port that is taken.

The unit lists 78 in `RestartPreventExitStatus`, so systemd leaves the unit failed
instead of rebuilding in a loop. Fix the cause and run `systemctl --user restart
sedoc-web`.

Why bother on a LAN: without TLS, session cookies and documents cross the network in
the clear, and the browser withholds secure-context APIs. Over plain HTTP,
`crypto.subtle` is missing, so the browser sends no SHA-256 and the pre-upload
duplicate warning does not run. Passkeys are still unavailable on an IP address (see
below).

### Cut-over

Run as `sedoc` on the box, from `/home/sedoc/DOCMS`, after the branch with
`web/server/` is merged into `new-ui` there:

```
scripts/tls-cutover.sh --dry-run    # prints every change; changes nothing
scripts/tls-cutover.sh              # makes them, restarts, verifies
scripts/tls-cutover.sh --verify-only
```

It is idempotent: a second run changes nothing and only verifies. It does the
following, backing up first:

1. **Certificates.** It makes a CA and a server certificate in `~/sedoc-tls`, with SANs
   `192.168.70.22`, `localhost` and `127.0.0.1` (`scripts/gen-local-tls.sh`). A
   certificate that is still valid for 30 days is kept. The file for users' machines is
   `~/sedoc-tls/sedoc-local-ca.crt`, and the script prints its SHA-256 fingerprint.
   `ca.key` stays on the box: anyone holding it can mint certificates the users'
   machines trust.
2. **`web/.env`.** It sets the two lines above.
3. **`.env`.** It sets these three keys:

   | Key | Value | Why |
   |---|---|---|
   | `SEDOC_S3_PUBLIC_BASE` | `https://192.168.70.22:3000` | Storage signs presigned upload and download URLs for this address. A bare host takes MinIO's scheme (`http://`), and the browser blocks that as mixed content on an `https://` page. The signature covers the host, not the scheme. |
   | `SEDOC_ALLOWED_ORIGINS` | `https://192.168.70.22:3000,https://localhost:3000,https://127.0.0.1:3000` | Collaboration matches the `Origin` of a cookie-carrying `/ws` or `/yjs` upgrade exactly (scheme, host and port), and refuses others with 403. The compose default listed only `http://localhost` and `http://127.0.0.1`, so LAN users were already refused. |
   | `SEDOC_PUBLIC_URL` | `https://192.168.70.22:3000` | No container reads it today; set so it is right when one does. |
4. **Unit.** It installs `scripts/tls/sedoc-web-https.service` as
   `~/.config/systemd/user/sedoc-web.service`.
5. **Restart.** It runs `daemon-reload` and `restart --no-block sedoc-web`. The restart
   rebuilds, so `:3000` is down for about 1.5 minutes.
6. **Containers.** While that builds, it recreates storage, connector, signature and
   collaboration (`docker compose up -d --no-deps --no-build`), but only those whose
   value actually changes. It refuses if a local image tag is newer than what the
   container runs.
7. **Verify.** It checks the following:
   - `https://` answers 200 against the CA, also on `127.0.0.1`;
   - `http://` answers 301 to the same URL;
   - HSTS is sent;
   - `/api/v1/auth/me` answers 401 `invalid credentials`. "missing gateway signature"
     would mean the proxy is not signing.
   - a `/ws` upgrade gives 101;
   - collaboration accepts the new Origin;
   - storage's public base is the `https://` one.

Backups:

- `~/sedoc-backups/tls-cutover-original/` holds the state before the first cut-over.
  `scripts/tls-rollback.sh` restores from it.
- `~/sedoc-backups/tls-cutover-<UTC>/` holds each run's copies of the files it touched.

After the script, as a person:

1. Install the CA on the clients. See `docs/howto/install-sedoc-ca.md`.
2. Sign in from a browser on another machine. Check that both cookies show `Secure`,
   upload a file, and open a document that has comments.
3. Tell users to reload any open tab.

Sessions from before the cut-over keep working, and gain `Secure` at the next sign-in.

### Settings checked and left alone

| Setting | Today | Why it stays |
|---|---|---|
| `SEDOC_COAUTH_PROVIDER`, `SEDOC_COAUTH_URL` | unset: co-authoring is off | When it is turned on, `SEDOC_COAUTH_URL` must be an `https://` URL the browser trusts. The OnlyOffice container serves plain HTTP on `127.0.0.1:8195`, so it needs a TLS route first. `SEDOC_ONLYOFFICE_PUBLIC_URL` is read by no code. The WOPI and OnlyOffice callback URLs are fetched server to server, not by the browser. |
| `SEDOC_WEBAUTHN_RPID`, `SEDOC_WEBAUTHN_ORIGINS` | `localhost`, `http://localhost:3000`; no passkey is registered | An RP ID cannot be an IP address, so passkeys need a hostname, which is an owner decision. |
| `SEDOC_ESIGN_DOCUSIGN_REDIRECT_URI` | `http://localhost:3000/…/esign/oauth/callback` | It points at the user's own machine, so it was already broken off the box. Fixing it means changing it to `https://192.168.70.22:3000/api/v1/signatures/esign/oauth/callback` both here and in the DocuSign console, then recreating signature. That is an owner step, because the console has to match. |
| Connector OAuth callback | Compose passes no `SEDOC_PUBLIC_URL` to connector, so it uses `http://localhost:3000/api/v1/connectors/oauth/callback` | Same as DocuSign: pass the public URL to connector and register it with each vendor. |
| Kong `:8080` | plain HTTP | Unchanged by decision. |
| CSP, CORS, CSRF | The SPA has no CSP. API responses carry `connect-src 'self'`. There is no CORS anywhere. CSRF does not check Origin. | Everything stays same-origin, and `/yjs` and `/ws` already build `wss://` from the page. |
| Email links | Notification builds no absolute links; signer links are relative (`/sign/…`) | Nothing points at `http://`. |

### Who needs a URL change

| Caller | Today | After cut-over |
|---|---|---|
| Browsers | `http://192.168.70.22:3000` | `https://192.168.70.22:3000`, CA installed. Old bookmarks redirect. |
| Mobile app (API via Kong `:8080`) | unchanged | Uploads PUT to the presigned URL, which is now `https://` with the local CA. iOS trusts it once the profile is installed and fully trusted. **Android apps ignore user-installed CAs**, so Android uploads fail until the app trusts the CA (a `network_security_config` in a new build) or the URL comes from a public CA. |
| `cmd/dms-sync`, Word add-in, extension uploads | presigned PUT to `http://…:3000` | The same `https://` URL. They need the CA in the OS store; Go and Office use it. A redirected PUT gets 308, which keeps the method. |
| Browser extension | `dms_base` option, default `http://localhost:3000` | Set `dms_base` to `https://192.168.70.22:3000`. Its `host_permissions` list only `http://localhost:3000/*`, so it needs a manifest change and a rebuild to reach the LAN origin. |
| ERP (crmapp) | Its configured API base. Last recorded as `:3000` on the test server 192.168.70.237, a different box | If it points at this `:3000`, move it to Kong `:8080`, the supported base, or have it trust the CA. |
| Local scripts and agent harnesses | `http://127.0.0.1:3000` | `https://127.0.0.1:3000` with `--cacert ~/sedoc-tls/ca.pem`. Plain HTTP now only redirects, and a POST gets 308, which `curl` without `-L` does not follow. |
| `cmd/dms-sync` API calls, integration BFF | Kong `:8080` | nothing |
| Outlook and Word add-ins | `SEDOC_API_BASE` at build; manifests are HTTPS-only | Nothing, unless pointed at `:3000`; then the CA must be in the OS store. |

Kong's `:8080` stays plain HTTP and is the one port published on all interfaces, so
API-key traffic to it still crosses the LAN unencrypted. Terminating TLS there, or
binding it to loopback, is a separate decision.

### Rollback

```
scripts/tls-rollback.sh --dry-run
scripts/tls-rollback.sh
```

It does the following:

- puts the managed keys back to their values from before the cut-over (other keys are
  left alone);
- reinstalls the previous unit;
- restarts `sedoc-web`, which rebuilds (about 1.5 minutes);
- recreates the containers whose value changes back;
- checks plain HTTP: 200 on `/`, 401 `invalid credentials` on `/api/v1/auth/me`, and no
  TLS left.

Browsers keep nothing. The redirect was never cached, and HSTS does not apply to an IP.
`~/sedoc-tls` stays, so a later cut-over reuses the CA users already installed. On a
hostname, browsers would refuse plain HTTP until the two-year HSTS `max-age` runs out
(`chrome://net-internals/#hsts`), so try a hostname with a short-lived test first.

## Deferred (logged in out-of-scope)

- **Refresh token (`dms_refresh`)** — spec mentions a separate long-
  lived cookie on `/auth` path. Not implemented: sessions are
  one-shot with 24h absolute expiry. Adding refresh requires a new DB
  table + rotation logic; post-G1.
- **Bearer-session deprecation warning** — spec says to log when
  `Authorization: Bearer <sessionToken>` is used (non-API-key). Not
  implemented; existing clients would drown the logs. Add when the
  30-day clock starts.
