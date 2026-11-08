import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Read from disk: under vitest a `*.css?raw` import is stubbed to ''.
const print = readFileSync(resolve(__dirname, '../reports-print.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const globals = readFileSync(resolve(__dirname, '../globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Each `selector { … }` inside the file's one @media block. */
function rules(): Array<{ selector: string; body: string }> {
  const inner = print.slice(print.indexOf('{') + 1, print.lastIndexOf('}'))
  return [...inner.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }))
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const decl of body.split(';')) {
    const i = decl.indexOf(':')
    if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim()
  }
  return out
}

/**
 * The file stays loaded after the reader leaves Reports, so each rule has to name the Reports
 * page's layout, or it would change what another page prints. Journey `64-reports-print` prints one.
 */
describe('reports-print.css', () => {
  it('is print-only, and has no @page rule, which could not be scoped', () => {
    expect(print.trim().startsWith('@media print')).toBe(true)
    expect(print).not.toContain('@page')
  })

  it('scopes every selector to the Reports layout', () => {
    expect(rules().length).toBeGreaterThan(5)
    for (const { selector } of rules()) {
      for (const part of selector.split(/,(?![^(]*\))/)) expect(part).toContain('.print-report')
    }
  })

  it('takes the dark theme back to the light values on paper', () => {
    const dark = rules().find((r) => r.selector.startsWith('.dark'))
    if (!dark) throw new Error('no dark rule')
    const root = globals.match(/:root\s*\{([^}]*)\}/)?.[1] ?? ''
    const light = declarations(root)
    for (const [token, value] of Object.entries(declarations(dark.body))) {
      expect(token, 'a token').toMatch(/^--/)
      expect(value, token).toBe(light[token])
    }
  })
})
