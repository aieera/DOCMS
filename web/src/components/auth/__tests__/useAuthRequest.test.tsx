// The request lifecycle of the invite and password-reset pages. The bodies are the server's own
// (src/test/authFixtures.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { useAuthRequest } from '../useAuthRequest'
import { authBody, axiosFailure, CORRELATION_ID } from '@/test/authFixtures'

const limited = (seconds: string) => axiosFailure(429, authBody.ipLimited, { 'retry-after': seconds })
const failWith = (err: unknown) => () => Promise.reject(err)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useAuthRequest', () => {
  it('answers ok, and a failure with its kind, count and reference', async () => {
    const { result } = renderHook(() => useAuthRequest('reset'))
    await act(async () => {
      expect(await result.current.send(() => Promise.resolve())).toBe('ok')
    })
    await act(async () => {
      expect(await result.current.send(failWith(axiosFailure(500, authBody.internal)))).toBe('server')
    })
    expect(result.current.failure).toEqual({ kind: 'server', count: 60, reference: CORRELATION_ID })
  })

  it('takes the change step\'s flow: a 401 is an expired sign-in, a 400 on password a refused one', async () => {
    const { result } = renderHook(() => useAuthRequest('change'))
    await act(async () => {
      expect(await result.current.send(failWith(axiosFailure(401, authBody.unauthorized)))).toBe('change_expired')
    })
    await act(async () => {
      expect(await result.current.send(failWith(axiosFailure(400, authBody.passwordSameAsTemporary)))).toBe('password_policy')
    })
  })

  it('holds every send while a 429 wait runs, then lets go and drops the wait sentence', async () => {
    const { result } = renderHook(() => useAuthRequest('invite'))
    await act(async () => {
      expect(await result.current.send(failWith(limited('30')))).toBe('rate_limited')
    })
    expect(result.current.blocked).toBe(true)
    expect(result.current.failure).toMatchObject({ kind: 'rate_limited', count: 30 })

    const request = vi.fn(() => Promise.resolve())
    await act(async () => {
      expect(await result.current.send(request)).toBe('busy')
    })
    expect(request).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(29_999) })
    expect(result.current.blocked).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current.blocked).toBe(false)
    expect(result.current.failure).toBeNull()
  })

  it('waits 60 seconds when the 429 names no Retry-After', async () => {
    const { result } = renderHook(() => useAuthRequest('reset'))
    await act(async () => { await result.current.send(failWith(axiosFailure(429, authBody.kongLimited))) })
    act(() => { vi.advanceTimersByTime(59_999) })
    expect(result.current.blocked).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current.blocked).toBe(false)
  })

  it.each([
    ['a 429, whose wait is still running', limited('30'), 'rate_limited'],
    ['a dead reset link', axiosFailure(410, authBody.resetGone), 'reset_expired'],
  ])('keeps %s through an edit', async (_name, err, kind) => {
    const { result } = renderHook(() => useAuthRequest('reset'))
    await act(async () => { await result.current.send(failWith(err)) })
    act(() => result.current.clearFailure())
    expect(result.current.failure?.kind).toBe(kind)
  })

  it('drops any other failure on an edit', async () => {
    const { result } = renderHook(() => useAuthRequest('reset'))
    await act(async () => { await result.current.send(failWith(axiosFailure(500, authBody.internal))) })
    act(() => result.current.clearFailure())
    expect(result.current.failure).toBeNull()
  })

  it('starts no timer for a 429 that lands after the page has gone', async () => {
    let refuse: (err: unknown) => void = () => {}
    const { result, unmount } = renderHook(() => useAuthRequest('invite'))
    let sent: Promise<unknown> = Promise.resolve()
    act(() => {
      sent = result.current.send(() => new Promise((_resolve, reject) => { refuse = reject }))
    })
    unmount()
    await act(async () => {
      refuse(limited('30'))
      await sent
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds for an absurd Retry-After instead of letting go at once', async () => {
    const { result } = renderHook(() => useAuthRequest('reset'))
    await act(async () => { await result.current.send(failWith(limited('99999999999'))) })
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(result.current.blocked).toBe(true)
  })

  it('leaves no timer behind when the page goes during a wait', async () => {
    const { result, unmount } = renderHook(() => useAuthRequest('invite'))
    await act(async () => { await result.current.send(failWith(limited('30'))) })
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
