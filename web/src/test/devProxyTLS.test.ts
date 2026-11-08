// @vitest-environment node
// HTTPS on the :3000 preview server is one setting, SEDOC_WEB_TLS_CERT plus
// SEDOC_WEB_TLS_KEY. Set, the server terminates TLS, cookies that pass through
// the proxy gain Secure and responses carry HSTS. Unset, nothing changes, so
// plain HTTP keeps working.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UserConfig } from 'vite'

type ProxyRes = { headers: Record<string, string | string[] | undefined> }
type Mod = {
  webTLS: (env: Record<string, string | undefined>) => { cert: Buffer; key: Buffer } | undefined
  withSig: (target: string, secret: string, tls?: boolean) => { configure: (p: EventEmitter) => void }
  HSTS_VALUE: string
}

let mod: Mod
let dir: string
let certPath: string
let keyPath: string

beforeAll(async () => {
  // Loaded by absolute path: devProxy.ts belongs to the tsconfig.node project.
  const modPath = new URL('../../devProxy.ts', import.meta.url).pathname
  mod = (await import(/* @vite-ignore */ modPath)) as unknown as Mod
  dir = mkdtempSync(join(tmpdir(), 'sedoc-web-tls-'))
  certPath = join(dir, 'server.pem')
  keyPath = join(dir, 'server.key')
  writeFileSync(certPath, 'CERT')
  writeFileSync(keyPath, 'KEY')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('webTLS', () => {
  it('is off when neither path is set', () => {
    expect(mod.webTLS({})).toBeUndefined()
    expect(mod.webTLS({ SEDOC_WEB_TLS_CERT: ' ', SEDOC_WEB_TLS_KEY: '' })).toBeUndefined()
  })

  it('loads both files when both paths are set', () => {
    const tls = mod.webTLS({ SEDOC_WEB_TLS_CERT: certPath, SEDOC_WEB_TLS_KEY: keyPath })
    expect(tls?.cert.toString()).toBe('CERT')
    expect(tls?.key.toString()).toBe('KEY')
  })

  // Half a setting must not quietly serve plain HTTP on a box that expects TLS.
  it('refuses to start with only one of the two', () => {
    expect(() => mod.webTLS({ SEDOC_WEB_TLS_CERT: certPath })).toThrow(/SEDOC_WEB_TLS_KEY/)
    expect(() => mod.webTLS({ SEDOC_WEB_TLS_KEY: keyPath })).toThrow(/SEDOC_WEB_TLS_CERT/)
  })

  it('refuses to start when a file cannot be read', () => {
    expect(() => mod.webTLS({ SEDOC_WEB_TLS_CERT: join(dir, 'nope.pem'), SEDOC_WEB_TLS_KEY: keyPath })).toThrow(
      /nope\.pem/,
    )
  })
})

function proxied(tls: boolean | undefined, headers: ProxyRes['headers']): ProxyRes {
  const em = new EventEmitter()
  mod.withSig('http://localhost:8180', 's', tls).configure(em)
  const res: ProxyRes = { headers }
  em.emit('proxyRes', res, {}, {})
  return res
}

describe('the proxy under TLS', () => {
  const COOKIES = [
    'dms_session=abc; Path=/; HttpOnly; SameSite=Lax',
    'dms_csrf=def; Path=/; SameSite=Strict',
  ]

  it('marks every cookie Secure', () => {
    expect(proxied(true, { 'set-cookie': [...COOKIES] }).headers['set-cookie']).toEqual([
      `${COOKIES[0]}; Secure`,
      `${COOKIES[1]}; Secure`,
    ])
  })

  it('does not mark a cookie twice, whatever the case', () => {
    const c = 'dms_session=abc; Path=/; secure; HttpOnly'
    expect(proxied(true, { 'set-cookie': [c] }).headers['set-cookie']).toEqual([c])
  })

  it('does not mistake a value containing "secure" for the attribute', () => {
    expect(proxied(true, { 'set-cookie': ['x=secure; Path=/'] }).headers['set-cookie']).toEqual([
      'x=secure; Path=/; Secure',
    ])
  })

  it('adds HSTS, and leaves one a backend already sent', () => {
    expect(proxied(true, {}).headers['strict-transport-security']).toBe(mod.HSTS_VALUE)
    expect(
      proxied(true, { 'strict-transport-security': 'max-age=1' }).headers['strict-transport-security'],
    ).toBe('max-age=1')
  })
})

describe('the proxy on plain HTTP', () => {
  it('leaves cookies and headers alone', () => {
    const cookies = ['dms_session=abc; Path=/; HttpOnly; SameSite=Lax']
    const res = proxied(undefined, { 'set-cookie': [...cookies] })
    expect(res.headers['set-cookie']).toEqual(cookies)
    expect(res.headers).not.toHaveProperty('strict-transport-security')
  })
})

describe('vite.config under the setting', () => {
  const savedEnv = { ...process.env }
  afterEach(() => {
    delete process.env.SEDOC_WEB_TLS_CERT
    delete process.env.SEDOC_WEB_TLS_KEY
    Object.assign(process.env, savedEnv)
  })

  async function config(env: { command: string; mode: string; isPreview?: boolean }) {
    const configPath = new URL('../../vite.config.ts', import.meta.url).pathname
    const loaded = (await import(/* @vite-ignore */ configPath)) as { default: unknown }
    return (loaded.default as (e: typeof env) => UserConfig)(env)
  }

  it('serves HTTPS with HSTS and hardens the proxy, preview included', async () => {
    process.env.SEDOC_WEB_TLS_CERT = certPath
    process.env.SEDOC_WEB_TLS_KEY = keyPath
    const cfg = await config({ command: 'serve', mode: 'test', isPreview: true })
    expect(cfg.server?.https).toMatchObject({ cert: expect.anything(), key: expect.anything() })
    expect(cfg.server?.headers).toEqual({ 'Strict-Transport-Security': mod.HSTS_VALUE })

    const em = new EventEmitter()
    const entry = cfg.server?.proxy?.['/api'] as unknown as { configure: (p: EventEmitter, o: unknown) => void }
    entry.configure(em, {})
    const res: ProxyRes = { headers: { 'set-cookie': ['a=b'] } }
    em.emit('proxyRes', res, {}, {})
    expect(res.headers['set-cookie']).toEqual(['a=b; Secure'])
  })

  it('does not read the files for a build', async () => {
    process.env.SEDOC_WEB_TLS_CERT = join(dir, 'gone.pem')
    process.env.SEDOC_WEB_TLS_KEY = join(dir, 'gone.key')
    const cfg = await config({ command: 'build', mode: 'test' })
    expect(cfg.server?.https).toBeUndefined()
  })
})
