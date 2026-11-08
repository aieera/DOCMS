// Host-mode Vite dev-proxy helpers (imported by vite.config.ts; unit-
// tested by src/test/devProxyStripsIdentity.test.ts).
//
// Kong normally injects X-Gateway-Signature and strips client identity
// headers. In host mode (make run-all) we bypass Kong, so the proxy has
// to do both itself:
//
//   * add X-Gateway-Signature (backends 401 without it), and
//   * DEC-3: strip every client-supplied identity header. A signed
//     request is "trusted gateway traffic"; forwarding a browser's
//     X-Tenant-ID / X-User-* alongside a valid signature is exactly the
//     C-6 forged-identity path. Identity comes from the dms_session
//     cookie only.
//
// Both rules apply to HTTP requests (`proxyReq`) and to WebSocket
// upgrades (`proxyReqWs`) — http-proxy fires only the latter for an
// Upgrade, so a ws entry that only hooks `proxyReq` is unsigned (CB-6).

import { readFileSync } from 'node:fs'

const MISSING_SECRET =
  '\nSEDOC_GATEWAY_SECRET is required for the Vite dev proxy.\n' +
  '  → Copy web/.env.example to web/.env.local and fill it in.\n' +
  '  → Generate a fresh value with: openssl rand -hex 32\n' +
  '  → Use the SAME value in scripts/run-all-services.sh.\n'

// proxyGatewaySecret decides which secret the proxy signs with.
//   * `vite` (dev server): the secret is required; fail at startup, not on
//     the first proxied request.
//   * `vite preview`: Vite wires server.proxy into preview too. The
//     sedoc-web unit serves :3000 this way against the real backends, so
//     it signs whenever the secret is configured (web/.env is loaded in
//     every mode). Without one it still starts, unsigned: CI's Playwright
//     preview mocks every backend in-page.
//   * `vite build` and vitest never proxy.
export function proxyGatewaySecret(opts: {
  command: 'serve' | 'build'
  isPreview: boolean
  isTest: boolean
  env: Record<string, string | undefined>
}): string {
  if (opts.command !== 'serve' || opts.isTest) return ''
  const v = opts.env.SEDOC_GATEWAY_SECRET?.trim() ? (opts.env.SEDOC_GATEWAY_SECRET as string) : ''
  if (opts.isPreview) return v
  if (!v) throw new Error(MISSING_SECRET)
  return v
}

// s3ProxyRoutes are the web server's two routes to object storage. SigV4 signs
// the Host header, so what matters is the Host MinIO sees:
//
//   * '/s3' restores it. uploadToPresigned() sends a URL signed for this
//     machine's loopback (the compose default, localhost:9000) here, and
//     changeOrigin puts the MinIO target back as the Host. Only the frontend
//     can use it: a client handed that URL elsewhere dials its own loopback.
//   * the bucket route keeps it, for SEDOC_S3_PUBLIC_BASE set to this web
//     server. The URL then works as signed for any client that reaches this
//     server (mobile, add-ins, extension, dms-sync, the ERP), so MinIO can stay
//     off the network. changeOrigin must stay false: it would rename the Host
//     and MinIO would answer 403 SignatureDoesNotMatch.
//
// Vite treats a key starting with ^ as a regular expression. Buckets are named
// dms-{region}-{tier}, a path no app route uses. The target is VITE_S3_TARGET
// when MinIO is not on localhost:9000.
export function s3ProxyRoutes(target: string) {
  return {
    '/s3': {
      target,
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/s3/, ''),
    },
    '^/dms-[a-z0-9-]+/': {
      target,
      changeOrigin: false,
    },
  }
}

export const IDENTITY_HEADERS = [
  'x-tenant-id',
  'x-auth-tenant-id',
  'x-auth-user-id',
  'x-auth-user-role',
  'x-auth-user-email',
  'x-user-id',
  'x-user-role',
  'x-user-email',
  'x-user-groups',
  'x-group-ids',
  // Internal-only credentials must never be accepted from a browser.
  'x-internal-service-key',
  'x-gateway-signature',
] as const

// Anything in these families is identity the gateway owns; strip by
// prefix too, so a header added to a backend later cannot be forged from
// the browser before someone remembers to list it above.
export const IDENTITY_HEADER_PREFIXES = ['x-auth-', 'x-user-', 'x-tenant-'] as const

interface OutgoingRequest {
  setHeader(name: string, value: string): void
  removeHeader(name: string): void
  getHeaderNames?(): string[]
}

interface ProxyEmitter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): unknown
}

// signOutgoing strips client identity headers from the proxied request
// and stamps the gateway signature.
export function signOutgoing(proxyReq: OutgoingRequest, secret: string): void {
  for (const h of IDENTITY_HEADERS) proxyReq.removeHeader(h)
  for (const name of proxyReq.getHeaderNames?.() ?? []) {
    const lower = name.toLowerCase()
    if (IDENTITY_HEADER_PREFIXES.some((p) => lower.startsWith(p))) proxyReq.removeHeader(name)
  }
  proxyReq.setHeader('X-Gateway-Signature', secret)
}

// HTTPS is one setting, off by default: SEDOC_WEB_TLS_CERT + SEDOC_WEB_TLS_KEY
// (PEM paths, in web/.env or the environment). Set, this server terminates
// TLS, and because it is then the edge it also marks the cookies passing
// through Secure and sends HSTS: the services behind it speak HTTP and, on a
// dev stack, issue plain cookies. Unset, none of that happens, so plain HTTP
// keeps working. docs/runbooks/06-session-cookies-csrf.md has the cut-over.
export const HSTS_VALUE = 'max-age=63072000; includeSubDomains'

// webTLS loads the certificate pair. Half a setting, or a file that cannot be
// read, stops the server: a box that expects TLS must not quietly serve HTTP.
export function webTLS(env: Record<string, string | undefined>): { cert: Buffer; key: Buffer } | undefined {
  const certPath = env.SEDOC_WEB_TLS_CERT?.trim()
  const keyPath = env.SEDOC_WEB_TLS_KEY?.trim()
  if (!certPath && !keyPath) return undefined
  if (!certPath || !keyPath) {
    const missing = certPath ? 'SEDOC_WEB_TLS_KEY' : 'SEDOC_WEB_TLS_CERT'
    throw new Error(`HTTPS is half configured: ${missing} is not set. Set both paths, or neither for plain HTTP.`)
  }
  return { cert: readFileSync(certPath), key: readFileSync(keyPath) }
}

interface ProxyResponse {
  headers: Record<string, string | string[] | undefined>
}

const SECURE_ATTRIBUTE = /;\s*secure\s*(;|$)/i

// hardenForTLS runs on each proxied response while this server terminates TLS.
export function hardenForTLS(proxyRes: ProxyResponse): void {
  const cookies = proxyRes.headers['set-cookie']
  if (cookies) {
    proxyRes.headers['set-cookie'] = [cookies].flat().map((c) => (SECURE_ATTRIBUTE.test(c) ? c : `${c}; Secure`))
  }
  proxyRes.headers['strict-transport-security'] ??= HSTS_VALUE
}

export function withSig(target: string, secret: string, tls = false) {
  return {
    target,
    changeOrigin: false,
    // QA SD-23: without xfwd the dev proxy dropped the browser's address,
    // so Kong only ever saw the Docker bridge and every audit row /
    // session listed 172.18.0.1. xfwd adds X-Forwarded-For with the real
    // client IP.
    xfwd: true,
    configure: (proxy: ProxyEmitter) => {
      proxy.on('proxyReq', (proxyReq: OutgoingRequest) => signOutgoing(proxyReq, secret))
      if (tls) proxy.on('proxyRes', hardenForTLS)
    },
  }
}

// withSigWs is withSig for WebSocket endpoints (/yjs, /ws): the upgrade
// carries the dms_session cookie (same-origin), and the proxy signs it
// and strips identity headers on `proxyReqWs`.
export function withSigWs(target: string, secret: string) {
  return {
    target,
    ws: true,
    changeOrigin: false,
    xfwd: true,
    configure: (proxy: ProxyEmitter) => {
      proxy.on('proxyReq', (proxyReq: OutgoingRequest) => signOutgoing(proxyReq, secret))
      proxy.on('proxyReqWs', (proxyReq: OutgoingRequest) => signOutgoing(proxyReq, secret))
    },
  }
}
