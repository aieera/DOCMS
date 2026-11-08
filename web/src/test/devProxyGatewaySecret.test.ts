// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'

type ProxyGatewaySecret = (opts: {
  command: 'serve' | 'build'
  isPreview: boolean
  isTest: boolean
  env: Record<string, string | undefined>
}) => string

// Loaded by absolute path: devProxy.ts belongs to the tsconfig.node
// project (see devProxyStripsIdentity.test.ts).
let proxyGatewaySecret: ProxyGatewaySecret
beforeAll(async () => {
  const modPath = new URL('../../devProxy.ts', import.meta.url).pathname
  const mod = (await import(/* @vite-ignore */ modPath)) as { proxyGatewaySecret: ProxyGatewaySecret }
  proxyGatewaySecret = mod.proxyGatewaySecret
})

// The proxy signs every request it forwards (X-Gateway-Signature); the Go
// services refuse unsigned ones with 401 "missing gateway signature".
// `vite preview` serves :3000 (the sedoc-web unit) through the same proxy,
// so it must sign whenever the secret is configured — but may still start
// without one (CI's preview mocks every backend in-page).
describe('proxyGatewaySecret', () => {
  const env = { SEDOC_GATEWAY_SECRET: 's3cret' }

  it('signs the dev server with the configured secret', () => {
    expect(proxyGatewaySecret({ command: 'serve', isPreview: false, isTest: false, env })).toBe('s3cret')
  })

  it('refuses to start the dev server without a secret', () => {
    expect(() => proxyGatewaySecret({ command: 'serve', isPreview: false, isTest: false, env: {} })).toThrow(
      /SEDOC_GATEWAY_SECRET is required/,
    )
    expect(() =>
      proxyGatewaySecret({ command: 'serve', isPreview: false, isTest: false, env: { SEDOC_GATEWAY_SECRET: '  ' } }),
    ).toThrow(/SEDOC_GATEWAY_SECRET is required/)
  })

  it('signs vite preview with the configured secret (the :3000 production build)', () => {
    expect(proxyGatewaySecret({ command: 'serve', isPreview: true, isTest: false, env })).toBe('s3cret')
  })

  it('starts vite preview unsigned when no secret is configured (CI)', () => {
    expect(proxyGatewaySecret({ command: 'serve', isPreview: true, isTest: false, env: {} })).toBe('')
    expect(
      proxyGatewaySecret({ command: 'serve', isPreview: true, isTest: false, env: { SEDOC_GATEWAY_SECRET: ' ' } }),
    ).toBe('')
  })

  it('never needs a secret for a build or under vitest', () => {
    expect(proxyGatewaySecret({ command: 'build', isPreview: false, isTest: false, env: {} })).toBe('')
    expect(proxyGatewaySecret({ command: 'serve', isPreview: false, isTest: true, env: {} })).toBe('')
  })
})
