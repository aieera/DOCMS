/**
 * O-4 — the bus requires user/password, and SEDOC_NATS_URL carries them as
 * nats://USER:PASSWORD@nats:4222. nats.js does not accept credentials in
 * `servers` (it throws ERR_INVALID_URL), so the bridge must hand them over
 * as the user/pass connect options. A fake server captures the CONNECT the
 * real client sends.
 */

import net from 'node:net'
import { describe, expect, test, onTestFinished } from 'vitest'

import { startAnnotationBridge } from '../src/nats-bridge.js'

/** Minimal NATS server: sends INFO, captures the client's CONNECT, hangs up. */
function startFakeNats() {
  return new Promise((resolve) => {
    let gotConnect
    const connect = new Promise((r) => { gotConnect = r })
    const server = net.createServer((sock) => {
      sock.write('INFO {"server_id":"fake","version":"2.10.0","proto":1,"max_payload":1048576}\r\n')
      let buf = ''
      sock.on('data', (d) => {
        buf += d
        const m = buf.match(/^CONNECT (.*)\r\n/m)
        if (m) {
          gotConnect(JSON.parse(m[1]))
          sock.destroy()
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: server.address().port, connect, close: () => server.close() })
    })
  })
}

/** Start the bridge against `url`; resolve the CONNECT options it sent. */
async function connectOptionsSentFor(url) {
  const nats = await startFakeNats()
  onTestFinished(() => nats.close())
  const bridge = startAnnotationBridge(null, url.replace('PORT', nats.port), 'test')
  bridge.catch(() => {}) // the fake server hangs up right after CONNECT
  return Promise.race([nats.connect, bridge])
}

describe('annotation bridge NATS connection', () => {
  test('sends credentials embedded in the URL as CONNECT user/pass', async () => {
    const sent = await connectOptionsSentFor('nats://sedoc:s3cret@127.0.0.1:PORT')
    expect(sent).toMatchObject({ user: 'sedoc', pass: 's3cret' })
  })

  test('percent-decodes the credentials, as the Go clients do', async () => {
    const sent = await connectOptionsSentFor('nats://sedoc:p%40ss%3Aw@127.0.0.1:PORT')
    expect(sent.pass).toBe('p@ss:w')
  })

  test('a URL without credentials sends none', async () => {
    const sent = await connectOptionsSentFor('nats://127.0.0.1:PORT')
    expect(sent.user).toBeUndefined()
    expect(sent.pass).toBeUndefined()
  })
})
