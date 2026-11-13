/**
 * The automatic note save's call to the document service
 * (POST /internal/v1/notes/{doc}/versions): who it says it is, what it
 * sends, and how each answer is read.
 */

import { describe, expect, test, onTestFinished, vi } from 'vitest'

import { saveNoteVersion } from '../src/note-versions.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const DOC = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const VERSION = '44444444-4444-4444-8444-444444444444'

function answer(status, body) {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubFetch(impl) {
  const fn = vi.fn(impl)
  vi.stubGlobal('fetch', fn)
  onTestFinished(() => vi.unstubAllGlobals())
  return fn
}

function withKey(key = 'internal-key') {
  const prev = process.env.SEDOC_INTERNAL_API_KEY
  if (key === null) delete process.env.SEDOC_INTERNAL_API_KEY
  else process.env.SEDOC_INTERNAL_API_KEY = key
  onTestFinished(() => {
    if (prev === undefined) delete process.env.SEDOC_INTERNAL_API_KEY
    else process.env.SEDOC_INTERNAL_API_KEY = prev
  })
}

const SAVE = { tenantId: TENANT, docId: DOC, userId: USER, content: '# Notes\n', baseVersionId: undefined }

describe('saveNoteVersion', () => {
  test('acts as the editing user with the internal key and the gateway signature', async () => {
    withKey('internal-key')
    const fetchFn = stubFetch(async () => answer(201, {
      version_id: VERSION, version_number: 3, created: true, created_at: '2026-11-08T10:42:00Z',
    }))

    const res = await saveNoteVersion({ ...SAVE, baseVersionId: VERSION })

    expect(res).toEqual({ kind: 'saved', versionId: VERSION, created: true, createdAt: '2026-11-08T10:42:00Z' })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchFn.mock.calls[0]
    expect(String(url)).toBe(`http://document:8080/internal/v1/notes/${DOC}/versions`)
    expect(opts.method).toBe('POST')
    expect(opts.headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-Internal-Service-Key': 'internal-key',
      'X-Auth-Tenant-ID': TENANT,
      'X-User-ID': USER,
      'X-Gateway-Signature': 'test-gateway-secret',
    })
    // No cookie, no role: the document service reads the user's current role itself.
    expect(opts.headers.Cookie).toBeUndefined()
    expect(opts.headers['X-User-Role']).toBeUndefined()
    expect(JSON.parse(opts.body)).toEqual({ content: '# Notes\n', base_version_id: VERSION })
  })

  test('unchanged text is a save that made no version', async () => {
    withKey()
    stubFetch(async () => answer(200, { version_id: VERSION, version_number: 2, created: false, created_at: '2026-11-08T09:00:00Z' }))
    expect(await saveNoteVersion(SAVE)).toMatchObject({ kind: 'saved', versionId: VERSION, created: false })
  })

  test('a document that is not a note turns the automatic save off', async () => {
    withKey()
    stubFetch(async () => answer(409, { type: 'NOT_A_NOTE', message: 'only a note…' }))
    expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'not_note' })
  })

  test('a held, recorded or WORM-locked note is refused as locked', async () => {
    withKey()
    for (const type of ['LEGAL_HOLD', 'RECORD_DECLARED', 'WORM_LOCKED']) {
      stubFetch(async () => answer(423, { type, message: 'locked' }))
      expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'refused', reason: 'locked', status: 423 })
    }
  })

  test('other refusals are not retried', async () => {
    withKey()
    for (const status of [400, 401, 403, 404, 409, 413]) {
      stubFetch(async () => answer(status, { type: 'X', message: 'no' }))
      expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'refused', reason: 'refused', status })
    }
  })

  test('an outage is transient', async () => {
    withKey()
    stubFetch(async () => answer(503, { message: 'down' }))
    expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'transient', status: 503 })
    stubFetch(async () => { throw new Error('ECONNREFUSED') })
    expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'transient' })
  })

  test('without the internal key nothing is sent', async () => {
    withKey(null)
    const fetchFn = stubFetch(async () => answer(201, {}))
    expect(await saveNoteVersion(SAVE)).toEqual({ kind: 'unconfigured' })
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
