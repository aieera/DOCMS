#!/usr/bin/env node
// The :3000 web server over HTTPS, with http:// redirected on the same port.
// The sedoc-web unit runs this in place of `vite preview --host --port 3000`
// (unit file: scripts/tls/sedoc-web-https.service).
//
//   * vite preview: the same vite.config.ts, proxy and web/.env as before, so TLS
//     comes from SEDOC_WEB_TLS_CERT / SEDOC_WEB_TLS_KEY. It listens on
//     127.0.0.1:SEDOC_WEB_INTERNAL_PORT only, which is handy for a local check.
//   * the front (tlsFront.mjs) on SEDOC_WEB_BIND:SEDOC_WEB_PORT hands each TLS
//     connection to that same server object and redirects everything else.
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { assertTLSServer, createTLSFront, EXIT_CONFIG, frontOptionsFromEnv } from './tlsFront.mjs'

// vite.config.ts loads web/.env from the working directory.
process.chdir(fileURLToPath(new URL('..', import.meta.url)))

let server
try {
  const opts = frontOptionsFromEnv(process.env)
  server = await preview({ preview: { host: '127.0.0.1', port: opts.internalPort, strictPort: true } })
  assertTLSServer(server.httpServer)
  const front = createTLSFront({ tlsServer: server.httpServer, fallbackHost: opts.fallbackHost })
  await new Promise((resolve, reject) => {
    front.once('error', reject)
    front.listen(opts.port, opts.host, resolve)
  })
  front.on('error', (err) => console.error('[sedoc-web] front listener:', err))
  console.log(
    `[sedoc-web] https on ${opts.host ?? '*'}:${opts.port} (http:// there redirects), ` +
      `vite preview on https://127.0.0.1:${opts.internalPort}`,
  )
} catch (err) {
  console.error('[sedoc-web] not started:', err instanceof Error ? `${err.message}${'code' in err ? ` (${err.code})` : ''}` : err)
  await server?.close().catch(() => {})
  process.exit(EXIT_CONFIG)
}
