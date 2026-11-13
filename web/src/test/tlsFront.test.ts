// @vitest-environment node
// HTTPS and http:// bookmarks on one port (web/server/tlsFront.mjs). The front
// on :3000 reads each connection's first byte. A TLS handshake (0x16) is handed,
// on the same socket, to the HTTPS server vite preview built; anything else is
// answered with a redirect to the https:// URL. The HTTPS server in these tests
// never listens: every request reaches it through the front, so a pass proves
// the hand-over, not a second route.
//
// Raw net/tls clients on purpose: MSW (src/test/setup.ts) patches http.request,
// and its socket layer may buffer a body, which the streaming test must rule out.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'

type FrontOptions = { tlsServer: net.Server; fallbackHost: string; firstByteTimeoutMs?: number }
type Mod = {
  createTLSFront: (opts: FrontOptions) => net.Server
  frontOptionsFromEnv: (env: Record<string, string | undefined>) => {
    port: number
    host: string | undefined
    internalPort: number
    fallbackHost: string
  }
  assertTLSServer: (server: unknown) => void
  EXIT_CONFIG: number
}

let mod: Mod
let dir: string
let key: Buffer
let cert: Buffer
const servers: net.Server[] = []
const progress = new EventEmitter()

beforeAll(async () => {
  // Loaded by absolute path: web/server is plain Node, outside the tsconfig projects.
  const modPath = new URL('../../server/tlsFront.mjs', import.meta.url).pathname
  mod = (await import(/* @vite-ignore */ modPath)) as unknown as Mod
  dir = mkdtempSync(join(tmpdir(), 'sedoc-tls-front-'))
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { stdio: 'ignore' })
  key = readFileSync(join(dir, 'k.pem'))
  cert = readFileSync(join(dir, 'c.pem'))
})
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
})
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(() => r(undefined)))
})

// The stand-in for vite preview's HTTPS server: never listening.
function backend() {
  const server = https.createServer({ key, cert }, (req, res) => {
    if (req.url === '/ip') {
      res.end(req.socket.remoteAddress)
      return
    }
    if (req.url === '/upload') {
      const hash = createHash('sha256')
      let bytes = 0
      req.on('data', (c: Buffer) => {
        bytes += c.length
        hash.update(c)
        progress.emit('bytes', bytes)
      })
      req.on('end', () => res.end(`${bytes} ${hash.digest('hex')}`))
      return
    }
    res.setHeader('Strict-Transport-Security', 'max-age=63072000')
    res.end(`tls ${req.url}`)
  })
  server.on('upgrade', (_req, socket: net.Socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n')
    socket.pipe(socket)
  })
  return server
}

async function startFront(extra: Partial<FrontOptions> = {}) {
  const front = mod.createTLSFront({ tlsServer: backend(), fallbackHost: '192.168.70.22:3000', ...extra })
  servers.push(front)
  front.listen(0, '127.0.0.1')
  await once(front, 'listening')
  return (front.address() as net.AddressInfo).port
}

function readAll(socket: net.Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = ''
    socket.setEncoding('utf8')
    socket.on('data', (d: string) => (out += d))
    socket.on('end', () => resolve(out))
    socket.on('error', reject)
  })
}

// localAddress reaches net.connect at runtime; the tls typings leave it out.
function tlsConnect(port: number, extra: tls.ConnectionOptions & { localAddress?: string } = {}): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host: '127.0.0.1', port, ca: cert, ...extra }, () => resolve(s))
    s.on('error', reject)
  })
}

async function plain(port: number, request: string) {
  const s = net.connect(port, '127.0.0.1')
  s.write(request)
  const raw = await readAll(s)
  const [head] = raw.split('\r\n\r\n')
  const [status, ...lines] = head.split('\r\n')
  const headers = Object.fromEntries(
    lines.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]),
  )
  return { status, headers }
}

describe('createTLSFront', () => {
  it('hands a TLS connection to the HTTPS server', async () => {
    const port = await startFront()
    const s = await tlsConnect(port)
    s.write('GET /documents?x=1 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
    const raw = await readAll(s)
    expect(raw).toMatch(/^HTTP\/1\.1 200/)
    expect(raw).toContain('tls /documents?x=1')
  })

  it('redirects plain HTTP to the same URL over https, on the same port', async () => {
    const port = await startFront()
    const r = await plain(port, 'GET /documents/abc?tab=versions&q=a%20b HTTP/1.1\r\nHost: 192.168.70.22:3000\r\n\r\n')
    expect(r.status).toBe('HTTP/1.1 301 Moved Permanently')
    expect(r.headers.location).toBe('https://192.168.70.22:3000/documents/abc?tab=versions&q=a%20b')
    // Not cached for good, so a rollback to plain HTTP does not strand browsers on https://.
    expect(r.headers['cache-control']).toBe('no-store')
    expect(r.headers['strict-transport-security']).toBeUndefined()
  })

  it('keeps the method for a redirected upload (308)', async () => {
    const port = await startFront()
    const r = await plain(port, 'PUT /dms-x/obj?X-Amz-Signature=s HTTP/1.1\r\nHost: localhost:3000\r\nContent-Length: 3\r\n\r\nabc')
    expect(r.status).toBe('HTTP/1.1 308 Permanent Redirect')
    expect(r.headers.location).toBe('https://localhost:3000/dms-x/obj?X-Amz-Signature=s')
  })

  it('adds the port the request came in on when Host has none', async () => {
    const port = await startFront()
    const r = await plain(port, 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n')
    expect(r.headers.location).toBe(`https://127.0.0.1:${port}/`)
  })

  it('falls back to the configured host for a missing or malformed Host', async () => {
    const port = await startFront()
    const missing = await plain(port, 'GET /a HTTP/1.0\r\n\r\n')
    expect(missing.headers.location).toBe('https://192.168.70.22:3000/a')
    const bad = await plain(port, 'GET /a HTTP/1.1\r\nHost: evil.example/x@y\r\n\r\n')
    expect(bad.headers.location).toBe('https://192.168.70.22:3000/a')
  })

  it('never builds a Location from an absolute-form request target', async () => {
    const port = await startFront()
    const r = await plain(port, 'GET http://evil.example/p HTTP/1.1\r\nHost: 192.168.70.22:3000\r\n\r\n')
    expect(r.headers.location).toBe('https://192.168.70.22:3000/')
  })

  it('passes a WebSocket upgrade through and keeps the stream open both ways', async () => {
    const port = await startFront()
    const s = await tlsConnect(port)
    s.write('GET /yjs/t HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    let got = ''
    s.setEncoding('utf8')
    s.on('data', (d: string) => (got += d))
    await vi_waitFor(() => got.includes('\r\n\r\n'))
    expect(got).toMatch(/^HTTP\/1\.1 101/)
    s.write('ping-1')
    await vi_waitFor(() => got.endsWith('ping-1'))
    s.write('ping-2')
    await vi_waitFor(() => got.endsWith('ping-2'))
    s.destroy()
  })

  it('streams a large upload instead of buffering it', async () => {
    const port = await startFront()
    const s = await tlsConnect(port)
    const total = 32 * 1024 * 1024
    const chunk = Buffer.alloc(1024 * 1024, 7)
    const expected = createHash('sha256')
    for (let i = 0; i < 32; i++) expected.update(chunk)
    s.write(`PUT /upload HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: ${total}\r\nConnection: close\r\n\r\n`)
    // Send 1 MiB and wait until the server has it: a front that buffered the
    // body until the end would never get past this line.
    const arrived = new Promise<void>((resolve) => {
      const on = (n: number) => {
        if (n >= chunk.length) {
          progress.off('bytes', on)
          resolve()
        }
      }
      progress.on('bytes', on)
    })
    s.write(chunk)
    await arrived
    for (let i = 1; i < 32; i++) {
      if (!s.write(chunk)) await once(s, 'drain')
    }
    const raw = await readAll(s)
    expect(raw).toContain(`${total} ${expected.digest('hex')}`)
  })

  it('keeps the client address visible to the HTTPS server', async () => {
    const port = await startFront()
    // A second loopback address, so a relaying front (which would show its own
    // 127.0.0.1) cannot pass.
    const s = await tlsConnect(port, { localAddress: '127.0.0.7' })
    s.write('GET /ip HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
    expect(await readAll(s)).toMatch(/\r\n\r\n127\.0\.0\.7$/)
  })

  it('copes with a handshake that arrives one byte first', async () => {
    const port = await startFront()
    // A relay that delivers the first byte alone, then the rest a moment later.
    const relay = net.createServer((client) => {
      const upstream = net.connect(port, '127.0.0.1')
      client.once('data', (first: Buffer) => {
        upstream.write(first.subarray(0, 1))
        setTimeout(() => {
          upstream.write(first.subarray(1))
          client.pipe(upstream)
        }, 30)
      })
      upstream.pipe(client)
      // pipe() pauses `client` once `upstream` is gone, so it would never read
      // the FIN and relay.close() would wait forever: tie the two ends.
      upstream.on('close', () => client.destroy())
      client.on('close', () => upstream.destroy())
    })
    servers.push(relay)
    relay.listen(0, '127.0.0.1')
    await once(relay, 'listening')
    const s = await tlsConnect((relay.address() as net.AddressInfo).port)
    s.write('GET /split HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
    expect(await readAll(s)).toContain('tls /split')
  })

  it('closes a connection that never sends a byte', async () => {
    const port = await startFront({ firstByteTimeoutMs: 100 })
    const s = net.connect(port, '127.0.0.1')
    const started = Date.now()
    await once(s, 'close')
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('frontOptionsFromEnv', () => {
  it('defaults to :3000 in front of an internal 127.0.0.1:3443', () => {
    expect(mod.frontOptionsFromEnv({})).toEqual({
      port: 3000,
      host: undefined,
      internalPort: 3443,
      fallbackHost: 'localhost:3000',
    })
  })

  it('reads the ports, the bind address and the public host', () => {
    expect(
      mod.frontOptionsFromEnv({
        SEDOC_WEB_PORT: '3999',
        SEDOC_WEB_BIND: '127.0.0.1',
        SEDOC_WEB_INTERNAL_PORT: '3998',
        SEDOC_WEB_PUBLIC_HOST: '192.168.70.22:3999',
      }),
    ).toEqual({ port: 3999, host: '127.0.0.1', internalPort: 3998, fallbackHost: '192.168.70.22:3999' })
  })

  it('refuses a bad port or the same port twice', () => {
    expect(() => mod.frontOptionsFromEnv({ SEDOC_WEB_PORT: 'x' })).toThrow(/SEDOC_WEB_PORT/)
    expect(() => mod.frontOptionsFromEnv({ SEDOC_WEB_INTERNAL_PORT: '70000' })).toThrow(/SEDOC_WEB_INTERNAL_PORT/)
    expect(() => mod.frontOptionsFromEnv({ SEDOC_WEB_INTERNAL_PORT: '3000' })).toThrow(/differ/)
  })
})

describe('assertTLSServer', () => {
  // Without the TLS settings vite preview builds a plain HTTP server, and the
  // front would answer every request with a redirect to itself.
  it('refuses a plain HTTP server', async () => {
    const http = await import('node:http')
    expect(() => mod.assertTLSServer(http.createServer())).toThrow(/SEDOC_WEB_TLS_CERT/)
    expect(() => mod.assertTLSServer(https.createServer({ key, cert }))).not.toThrow()
  })
})

// The unit's own entry point, run for real: vite preview with this repo's
// vite.config.ts, on free loopback ports.
describe('serve-https.mjs', () => {
  const entry = new URL('../../server/serve-https.mjs', import.meta.url).pathname

  async function freePort() {
    const s = net.createServer().listen(0, '127.0.0.1')
    await once(s, 'listening')
    const { port } = s.address() as net.AddressInfo
    await new Promise((r) => s.close(() => r(undefined)))
    return port
  }

  // Explicit values win over web/.env (vite.config.ts loads it with process.env
  // taking priority), so a checkout whose web/.env has TLS still tests "no TLS".
  function start(env: Record<string, string>) {
    const child = spawn(process.execPath, [entry], {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SEDOC_WEB_BIND: '127.0.0.1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d))
    child.stderr.on('data', (d: Buffer) => (out += d))
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
    return { child, exited, output: () => out }
  }

  // Every start rebuilds the app first (minutes, GBs of memory on a shared box),
  // so a start that fails must not be retried by systemd: exit 78, which the
  // unit lists in RestartPreventExitStatus.
  it('exits 78 without TLS settings', async () => {
    const run = start({
      SEDOC_WEB_TLS_CERT: '',
      SEDOC_WEB_TLS_KEY: '',
      SEDOC_WEB_PORT: String(await freePort()),
      SEDOC_WEB_INTERNAL_PORT: String(await freePort()),
    })
    expect(await run.exited).toBe(mod.EXIT_CONFIG)
    expect(run.output()).toMatch(/SEDOC_WEB_TLS_CERT/)
  }, 60_000)

  it('exits 78 when the public port is taken', async () => {
    const taken = net.createServer().listen(0, '127.0.0.1')
    servers.push(taken)
    await once(taken, 'listening')
    const run = start({
      SEDOC_WEB_TLS_CERT: join(dir, 'c.pem'),
      SEDOC_WEB_TLS_KEY: join(dir, 'k.pem'),
      SEDOC_WEB_PORT: String((taken.address() as net.AddressInfo).port),
      SEDOC_WEB_INTERNAL_PORT: String(await freePort()),
    })
    expect(await run.exited).toBe(mod.EXIT_CONFIG)
    expect(run.output()).toMatch(/EADDRINUSE/)
  }, 60_000)

  it('serves TLS and redirects plain HTTP on the public port', async () => {
    const port = await freePort()
    const run = start({
      SEDOC_WEB_TLS_CERT: join(dir, 'c.pem'),
      SEDOC_WEB_TLS_KEY: join(dir, 'k.pem'),
      SEDOC_WEB_PORT: String(port),
      SEDOC_WEB_INTERNAL_PORT: String(await freePort()),
      SEDOC_WEB_PUBLIC_HOST: '192.168.70.22:3000',
    })
    try {
      await vi_waitFor(() => /https on/.test(run.output()), 50_000)
      const s = await tlsConnect(port)
      s.write('GET /index.html HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
      // 200 with a build in web/dist, 404 without one: either way vite answered over TLS.
      expect(await readAll(s)).toMatch(/^HTTP\/1\.1 (200|404)/)
      const r = await plain(port, 'GET /x?y=1 HTTP/1.1\r\nHost: 192.168.70.22:3000\r\n\r\n')
      expect(r.status).toBe('HTTP/1.1 301 Moved Permanently')
      expect(r.headers.location).toBe('https://192.168.70.22:3000/x?y=1')
    } finally {
      run.child.kill('SIGTERM')
      await run.exited
    }
  }, 60_000)
})

async function vi_waitFor(cond: () => boolean, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 5))
  }
}
