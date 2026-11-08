import { describe, expect, it } from 'vitest'

import { parseUA } from '../userAgent'

// Real user agents, as browsers send them today.
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const IPAD_SAFARI =
  'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0'
const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0'

describe('parseUA', () => {
  it('reads an iPhone as an iPhone, not as macOS ("like Mac OS X")', () => {
    expect(parseUA(IPHONE_SAFARI)).toEqual({ os: 'iPhone', browser: 'Safari', mobile: true })
  })

  it('reads an iPad as an iPad, and mobile', () => {
    expect(parseUA(IPAD_SAFARI)).toEqual({ os: 'iPad', browser: 'Safari', mobile: true })
  })

  it('reads Android before Linux, and Chrome on it as mobile', () => {
    expect(parseUA(ANDROID_CHROME)).toEqual({ os: 'Android', browser: 'Chrome', mobile: true })
  })

  it('reads Edge by Edg/, though its agent also says Chrome and Safari', () => {
    expect(parseUA(WINDOWS_EDGE)).toEqual({ os: 'Windows', browser: 'Edge', mobile: false })
  })

  it('reads Chrome without Edg/ as Chrome, not Safari', () => {
    expect(parseUA(WINDOWS_CHROME)).toEqual({ os: 'Windows', browser: 'Chrome', mobile: false })
  })

  it('reads Safari on a Mac', () => {
    expect(parseUA(MAC_SAFARI)).toEqual({ os: 'macOS', browser: 'Safari', mobile: false })
  })

  it('reads Firefox on Linux', () => {
    expect(parseUA(LINUX_FIREFOX)).toEqual({ os: 'Linux', browser: 'Firefox', mobile: false })
  })

  it('answers nulls for an empty agent, and for one it cannot place', () => {
    expect(parseUA('')).toEqual({ os: null, browser: null, mobile: false })
    expect(parseUA('curl/8.5.0')).toEqual({ os: null, browser: null, mobile: false })
  })

  it('counts any agent that says Mobile as mobile', () => {
    expect(parseUA('SomeBrowser/1.0 Mobile')).toEqual({ os: null, browser: null, mobile: true })
  })
})
