// Each caller that goes around the `api` axios instance sends X-CSRF-Token
// when the browser holds a session, and nothing when it does not (the public
// share and ZT pages also serve anonymous visitors).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'

import { streamImport } from '@/api/bulk'
import { streamQA } from '@/api/doc-qa'
import { listMCPTools } from '@/api/mcp'
import { accessShareLink } from '@/api/shareLinks'
import { postZTTelemetry } from '@/api/ztShare'
import { graphqlClient, runPersistedQuery } from '@/lib/graphql'

const HEADER = 'X-CSRF-Token'

function stubFetch() {
  const fetchMock = vi.fn(async () => new Response('{"data":{}}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// A Headers view because urql lower-cases the names it sends.
const sentHeaders = (fetchMock: ReturnType<typeof stubFetch>) =>
  new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers)

const CALLERS: Array<[string, () => Promise<unknown>]> = [
  ['streamQA', () => streamQA({ question: 'q', scope: 'global', onEvent: () => {} }).catch(() => {})],
  ['listMCPTools', () => listMCPTools()],
  ['streamImport', () => streamImport('{}\n').catch(() => {})],
  ['postZTTelemetry', () => postZTTelemetry('tok', { event_type: 'view' })],
  ['runPersistedQuery', () => runPersistedQuery({ name: 'Q', hash: 'h' } as never, {}).catch(() => {})],
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.cookie = 'dms_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
})

describe('with a session', () => {
  beforeEach(() => {
    document.cookie = 'dms_csrf=csrf-abc'
  })

  it.each(CALLERS)('%s echoes dms_csrf', async (_name, call) => {
    const fetchMock = stubFetch()
    await call()
    expect(sentHeaders(fetchMock).get(HEADER)).toBe('csrf-abc')
  })

  it('the urql client echoes dms_csrf', async () => {
    const fetchMock = stubFetch()
    await graphqlClient.query('query Q { a }', {}).toPromise()
    expect(sentHeaders(fetchMock).get(HEADER)).toBe('csrf-abc')
  })

  it('accessShareLink echoes dms_csrf', async () => {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })
    await accessShareLink('tok')
    expect(post.mock.calls[0][2]?.headers).toMatchObject({ [HEADER]: 'csrf-abc' })
  })
})

describe('without a session', () => {
  it.each(CALLERS)('%s sends no CSRF header', async (_name, call) => {
    const fetchMock = stubFetch()
    await call()
    expect(sentHeaders(fetchMock).has(HEADER)).toBe(false)
  })

  it('accessShareLink sends no CSRF header', async () => {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })
    await accessShareLink('tok')
    expect(post.mock.calls[0][2]?.headers ?? {}).not.toHaveProperty(HEADER)
  })
})
