export interface ParsedUA {
  /** iPhone, iPad, Android, Windows, macOS or Linux; null when the agent names none of them. */
  os: string | null
  /** Edge, Chrome, Firefox or Safari; null when the agent names none of them. */
  browser: string | null
  mobile: boolean
}

/**
 * A best-effort reading of a User-Agent header for "Where you're signed in". The names are product
 * names and stay as they are in every language; a part that can't be read is null, for the caller
 * to name in the UI's language.
 *
 * Order matters: Edge's agent also says Chrome and Safari, and Chrome's says Safari. An iPhone's and
 * an iPad's say "like Mac OS X", and Android's says Linux, so those come before macOS and Linux.
 */
export function parseUA(ua: string): ParsedUA {
  let browser: string | null = null
  if (/Edg\//.test(ua)) browser = 'Edge'
  else if (/Chrome\//.test(ua)) browser = 'Chrome'
  else if (/Firefox\//.test(ua)) browser = 'Firefox'
  else if (/Safari\//.test(ua)) browser = 'Safari'

  let os: string | null = null
  if (/iPhone/.test(ua)) os = 'iPhone'
  else if (/iPad/.test(ua)) os = 'iPad'
  else if (/Android/.test(ua)) os = 'Android'
  else if (/Windows/.test(ua)) os = 'Windows'
  else if (/Mac OS X/.test(ua)) os = 'macOS'
  else if (/Linux/.test(ua)) os = 'Linux'

  return { os, browser, mobile: /iPhone|iPad|Android|Mobile/.test(ua) }
}
