// The web server's two routes to object storage. Both end at MinIO; they differ
// in which Host MinIO sees, and SigV4 signs the Host, so each has to keep the
// one its URLs were signed for.
import { describe, it, expect, beforeAll } from 'vitest'

const BUCKET_ROUTE = '^/dms-[a-z0-9-]+/'

interface ProxyRoute {
  target: string
  changeOrigin: boolean
  rewrite: (path: string) => string
}

describe('s3ProxyRoutes', () => {
  let s3ProxyRoutes: (target: string) => Record<string, ProxyRoute>

  // Loaded by absolute path: devProxy.ts belongs to the tsconfig.node project.
  beforeAll(async () => {
    const modPath = new URL('../../devProxy.ts', import.meta.url).pathname
    ;({ s3ProxyRoutes } = await import(/* @vite-ignore */ modPath))
  })

  it('lets the frontend reach a loopback-signed URL through /s3, restoring the signed Host', () => {
    const route = s3ProxyRoutes('http://localhost:9000')['/s3']
    expect(route.target).toBe('http://localhost:9000')
    expect(route.changeOrigin).toBe(true)
    expect(route.rewrite('/s3/dms-us-east-1-hot/t/a.pdf?X-Amz-Signature=x'))
      .toBe('/dms-us-east-1-hot/t/a.pdf?X-Amz-Signature=x')
  })

  it('serves a URL signed for this web server by keeping the client Host', () => {
    const route = s3ProxyRoutes('http://localhost:9000')[BUCKET_ROUTE]
    expect(route.target).toBe('http://localhost:9000')
    expect(route.changeOrigin).toBe(false)
  })

  it('claims bucket paths and nothing the app serves', () => {
    const match = new RegExp(BUCKET_ROUTE)
    expect(match.test('/dms-us-east-1-hot/762ff59c/2026/11/u/erp_pricing.xlsx?X-Amz-Signature=x')).toBe(true)
    expect(match.test('/dms-quarantine/infected/a.pdf')).toBe(true)
    for (const path of ['/', '/documents/1', '/api/v1/documents', '/s3/dms-us-east-1-hot/a', '/assets/index.js', '/dms-info']) {
      expect(match.test(path)).toBe(false)
    }
  })
})
