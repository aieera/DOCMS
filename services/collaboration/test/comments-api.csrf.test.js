/*
 * Cookie-mode /ws sockets persist comments through the document service with
 * the browser's own cookies, so the document service asks them for the same
 * CSRF double-submit pair it asks any cookie session. The upgrade already
 * passed the Origin allow-list (CB-6), and the dms_csrf cookie it carried is
 * the value a same-origin page would echo.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'

import { createComment, deleteComment, listComments, updateComment } from '../src/comments-api.js'

function stubFetch() {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

const COOKIE = { Cookie: 'theme=dark; dms_session=sess; dms_csrf=csrf-abc' }

describe('comment mutations in cookie mode', () => {
  test.each([
    ['create', () => createComment(COOKIE, 'doc', 'hi')],
    ['reply', () => createComment(COOKIE, 'doc', 'hi', 'parent')],
    ['update', () => updateComment(COOKIE, 'c1', 'hi')],
    ['delete', () => deleteComment(COOKIE, 'c1')],
  ])('%s echoes dms_csrf as X-CSRF-Token', async (_name, run) => {
    const fetchMock = stubFetch()
    await run()
    const { headers } = fetchMock.mock.calls[0][1]
    expect(headers['X-CSRF-Token']).toBe('csrf-abc')
    expect(headers.Cookie).toBe(COOKIE.Cookie)
  })

  test('reads send no CSRF header', async () => {
    const fetchMock = stubFetch()
    await listComments(COOKIE, 'doc')
    expect(fetchMock.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined()
  })

  test('an upgrade without dms_csrf sends no header rather than an empty one', async () => {
    const fetchMock = stubFetch()
    await createComment({ Cookie: 'dms_session=s' }, 'doc', 'hi')
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-Token')
  })

  test('a similarly named cookie is not mistaken for the token', async () => {
    const fetchMock = stubFetch()
    await createComment({ Cookie: 'xdms_csrf=evil; dms_session=s' }, 'doc', 'hi')
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-Token')
  })
})

describe('comment mutations in Bearer mode', () => {
  test('send the token and no CSRF header', async () => {
    const fetchMock = stubFetch()
    await createComment('tok', 'doc', 'hi')
    const { headers } = fetchMock.mock.calls[0][1]
    expect(headers.Authorization).toBe('Bearer tok')
    expect(headers).not.toHaveProperty('X-CSRF-Token')
  })
})
