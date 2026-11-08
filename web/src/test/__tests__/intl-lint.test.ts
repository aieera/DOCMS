// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ESLint } from 'eslint'
import { resolve } from 'node:path'

// SP1 §4: formatting that falls back to the browser locale ignores the UI
// language and the Latin-digit rule. The rule only warns (existing code still
// has such calls); this pins that it exists, what it flags and that it warns.
const WEB = resolve(__dirname, '../../..')

describe('Intl lint rule', () => {
  it('warns on Intl.*(undefined) and argument-less toLocaleString()', async () => {
    const eslint = new ESLint({ cwd: WEB })
    const [result] = await eslint.lintText(
      [
        'export const a = new Intl.NumberFormat(undefined)',
        'export const b = (1).toLocaleString()',
        'export const c = (1).toLocaleString("en")',
        '',
      ].join('\n'),
      { filePath: 'src/probe.ts' },
    )
    const restricted = result.messages.filter((m) => m.ruleId === 'no-restricted-syntax')
    expect(restricted.map((m) => m.line)).toEqual([1, 2])
    expect(restricted.map((m) => m.severity)).toEqual([1, 1])
    expect(restricted[0].message).toBe('Use intlLocale() / lib/formatters (spec SP1 §4)')
    expect(restricted[1].message).toBe('Use intlLocale() / lib/formatters (spec SP1 §4)')
  }, 30_000)
})
