// One port, HTTPS and http:// bookmarks (decision 2026-11-08: :3000 moves to
// https://192.168.70.22:3000 and plain http:// must redirect there).
//
// A server socket is either TLS or not, so the front listens on the public port
// and reads each connection's first byte:
//
//   * 0x16, a TLS handshake record: the socket is handed, as it is, to the HTTPS
//     server vite preview built (emit 'connection', which is how a listening
//     server takes it). Same socket and same process: no relay hop, no copy, the
//     client address stays the real one (the proxy's X-Forwarded-For and so the
//     audit and session IPs depend on it, QA SD-23), WebSocket upgrades and
//     uploads run through vite's own proxy unchanged.
//   * anything else: a small HTTP server answers 301 (GET, HEAD) or 308 (keeps
//     the method and body of an upload) to the same URL on https://.
//
// The first byte is put back with unshift(); tls.TLSSocket reads data already
// buffered on the socket it wraps, and so does the HTTP parser.
// web/server/serve-https.mjs wires this to vite preview; the unit file is
// scripts/tls/sedoc-web-https.service.
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

export const TLS_HANDSHAKE = 0x16
const DEFAULT_FIRST_BYTE_TIMEOUT_MS = 30_000

// Host header: a DNS name, an IPv4 address or a bracketed IPv6 address, with an
// optional port. Anything else (spaces, slashes, @, userinfo) is not echoed into
// a Location header.
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::(\d{1,5}))?$/

function redirectTarget(req, fallbackHost) {
  const path = typeof req.url === 'string' && req.url.startsWith('/') ? req.url : '/'
  const raw = req.headers.host
  const m = typeof raw === 'string' ? HOST_RE.exec(raw) : null
  if (!m) return `https://${fallbackHost}${path}`
  if (m[1]) return `https://${raw}${path}`
  const port = req.socket.localPort
  return `https://${raw}${port && port !== 443 ? `:${port}` : ''}${path}`
}

function createRedirector(fallbackHost) {
  return http.createServer((req, res) => {
    const keepsMethod = req.method !== 'GET' && req.method !== 'HEAD'
    res.writeHead(keepsMethod ? 308 : 301, {
      Location: redirectTarget(req, fallbackHost),
      // A permanent redirect is cached for good unless told otherwise; then a
      // rollback to plain HTTP would leave browsers stuck on https://.
      'Cache-Control': 'no-store',
      'Content-Length': '0',
      Connection: 'close',
    })
    res.end()
    // Whatever body an upload started sending is not read.
    req.resume()
  })
}

// createTLSFront returns an unlistened net.Server; the caller listens on it.
export function createTLSFront({ tlsServer, fallbackHost, firstByteTimeoutMs = DEFAULT_FIRST_BYTE_TIMEOUT_MS }) {
  const redirector = createRedirector(fallbackHost)
  return net.createServer((socket) => {
    // Until a server owns the socket, a reset must not crash the process. The
    // listener stays: both servers add their own handling after the hand-over.
    socket.on('error', () => socket.destroy())
    socket.setTimeout(firstByteTimeoutMs, () => socket.destroy())
    socket.once('data', (chunk) => {
      socket.setTimeout(0)
      socket.pause()
      socket.unshift(chunk)
      if (chunk[0] === TLS_HANDSHAKE) {
        tlsServer.emit('connection', socket)
      } else {
        redirector.emit('connection', socket)
        socket.resume()
      }
    })
  })
}

function portFrom(env, name, fallback) {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${name} must be a TCP port, got "${raw}"`)
  return n
}

// frontOptionsFromEnv reads the unit's settings:
//   SEDOC_WEB_PORT           public port (3000)
//   SEDOC_WEB_BIND           public bind address (unset: every interface, as `vite preview --host`)
//   SEDOC_WEB_INTERNAL_PORT  where vite preview itself listens, on 127.0.0.1 only (3443)
//   SEDOC_WEB_PUBLIC_HOST    redirect host when a request has no usable Host header
export function frontOptionsFromEnv(env) {
  const port = portFrom(env, 'SEDOC_WEB_PORT', 3000)
  const internalPort = portFrom(env, 'SEDOC_WEB_INTERNAL_PORT', 3443)
  if (internalPort === port) throw new Error('SEDOC_WEB_PORT and SEDOC_WEB_INTERNAL_PORT must differ')
  const host = env.SEDOC_WEB_BIND?.trim() || undefined
  const fallbackHost = env.SEDOC_WEB_PUBLIC_HOST?.trim() || `localhost:${port}`
  return { port, host, internalPort, fallbackHost }
}

// assertTLSServer stops the start when vite preview built a plain HTTP server:
// the front would then redirect every request to an https:// nobody serves.
export function assertTLSServer(server) {
  if (!(server instanceof tls.Server)) {
    throw new Error(
      'The HTTPS front needs TLS: set SEDOC_WEB_TLS_CERT and SEDOC_WEB_TLS_KEY in web/.env ' +
        '(docs/runbooks/06-session-cookies-csrf.md, "HTTPS on :3000").',
    )
  }
}

// EX_CONFIG, listed in the unit's RestartPreventExitStatus. Every start of the
// unit rebuilds the app first (minutes, GBs of memory on a shared box), and a
// start that failed (a setting, a port another process holds) fails the same
// way next time, so serve-https.mjs exits with this and systemd leaves it failed.
// A crash after a good start exits otherwise and is restarted as before.
export const EXIT_CONFIG = 78
