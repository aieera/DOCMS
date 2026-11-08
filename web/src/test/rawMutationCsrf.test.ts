// Guard: every mutating browser request that bypasses the `api` axios
// instance must send the CSRF double-submit header itself.
//
// The services reject a cookie session's POST/PUT/PATCH/DELETE without a
// matching X-CSRF-Token (pkg/middleware/csrf.go). The `api` interceptor adds
// it; a bare fetch() or axios call does not, and the failure only shows for a
// signed-in user. Add a new bypass with `...csrfHeaders()` from '@/lib/csrf',
// or list it below if it never reaches a SeDoc service.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const SRC = resolve(__dirname, '..')

// Files allowed to mutate without the header, and why.
const EXEMPT: Record<string, string> = {
  'api/upload.ts': 'presigned PUT to the object store, not a SeDoc service',
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'test' ? [] : sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

// One `fetch(` call's text: from the opening paren to its match.
function callText(text: string, open: number): string {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    if (text[i] === ')' && --depth === 0) return text.slice(open, i + 1)
  }
  return text.slice(open)
}

// Headers are often built a few lines above the call, so a file that uses
// csrfHeaders() at all counts as handled; rawCallers.csrf.test.ts pins each
// caller's actual request.
function bareMutations(text: string): string[] {
  if (text.includes('csrfHeaders(')) return []
  const found: string[] = []
  for (const m of text.matchAll(/\bfetch\(/g)) {
    const call = callText(text, m.index + m[0].length - 1)
    if (/method:\s*['"`](POST|PUT|PATCH|DELETE)/i.test(call)) found.push(call)
  }
  for (const m of text.matchAll(/\baxios\.(post|put|patch|delete)\b[^(]*\(/g)) found.push(`${m[0]}…`)
  return found
}

describe('raw mutating requests', () => {
  it('all carry the CSRF header', () => {
    const offenders: string[] = []
    for (const path of sources(SRC)) {
      const rel = relative(SRC, path)
      if (rel in EXEMPT) continue
      if (bareMutations(readFileSync(path, 'utf8')).length > 0) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('detects a bare POST', () => {
    expect(bareMutations(`await fetch('/x', { method: 'POST', body })`)).toHaveLength(1)
    expect(bareMutations(`await fetch('/x', { method: 'POST', headers: csrfHeaders() })`)).toHaveLength(0)
    expect(bareMutations(`await fetch('/x')`)).toHaveLength(0)
    expect(bareMutations(`await axios.post<T>('/x', {})`)).toHaveLength(1)
  })
})
