import { afterEach, describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import i18n from 'i18next'
import { useTranslation } from 'react-i18next'

import {
  LITERAL_BY_DESIGN,
  PSEUDO_LNG,
  findLiteralText,
  installPseudoLocale,
  pseudoize,
} from '../pseudoLocale'

// A component that mixes catalogue text (through t) with a hard-coded literal, the exact defect the
// helper exists to find.
function Mixed() {
  const { t } = useTranslation()
  return (
    <>
      <p>{t('auth:error.tenant_missing')}</p>
      <p>Hard-coded</p>
    </>
  )
}

// Inside act: a rendered component subscribes to the language, and cleanup() runs after this hook.
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('pseudoize', () => {
  it('wraps each text run and leaves placeholders and tags alone', () => {
    expect(pseudoize('Hi {{name}}, <0>go</0>.')).toBe('⟦Hi ⟧{{name}}⟦, ⟧<0>⟦go⟧</0>⟦.⟧')
  })

  it('keeps a formatted placeholder whole', () => {
    expect(pseudoize('{{count, number}} files')).toBe('{{count, number}}⟦ files⟧')
  })

  it('returns an empty string for an empty string', () => {
    expect(pseudoize('')).toBe('')
  })

  it('wraps a string with no placeholder or tag in one pair', () => {
    expect(pseudoize('Sign in')).toBe('⟦Sign in⟧')
  })
})

describe('installPseudoLocale', () => {
  it('switches to the pseudo language and renders catalogue text wrapped', async () => {
    await installPseudoLocale()
    expect(i18n.language).toBe(PSEUDO_LNG)
    expect(PSEUDO_LNG).toBe('en-XA')
    const { container } = render(<Mixed />)
    expect(container.textContent).toContain('⟦Sign-in succeeded but no tenant was assigned.')
  })

  it('leaves only the hard-coded text as a literal', async () => {
    await installPseudoLocale()
    const { container } = render(<Mixed />)
    expect(findLiteralText(container)).toEqual(['Hard-coded'])
    expect(findLiteralText(container, ['Hard-coded'])).toEqual([])
  })

  it('also wraps the shared common bundle', async () => {
    await installPseudoLocale()
    expect(i18n.t('actions.cancel')).toMatch(/^⟦.+⟧$/)
  })

  it('can be installed twice', async () => {
    await installPseudoLocale()
    await installPseudoLocale()
    expect(i18n.t('auth:error.tenant_missing')).toMatch(/^⟦[^⟦⟧]+⟧$/)
  })
})

describe('findLiteralText', () => {
  const host = (html: string) => {
    const el = document.createElement('div')
    el.innerHTML = html
    return el
  }

  it('returns trimmed text nodes that carry no marker', () => {
    expect(findLiteralText(host('<p>  Plain  </p><p>⟦Wrapped⟧</p>'))).toEqual(['Plain'])
  })

  it('skips whitespace-only text and script and style content', () => {
    const el = host('<p> </p><script>var a = 1</script><style>p { color: red }</style><span>Text</span>')
    expect(findLiteralText(el)).toEqual(['Text'])
  })

  it('accepts string entries by exact match and regular expressions by test', () => {
    const el = host('<p>alice@example.com</p><p>Code 123456</p><p>Other</p>')
    expect(findLiteralText(el, ['alice@example.com', /^Code \d+$/])).toEqual(['Other'])
    expect(findLiteralText(el, ['alice'])).toEqual(['alice@example.com', 'Code 123456', 'Other'])
  })

  it('always allows the literals that stay as they are by design', () => {
    expect(LITERAL_BY_DESIGN).toEqual(['SeDoc', 'English', 'العربية'])
    const el = host('<span>SeDoc</span><button>English</button><button>العربية</button><p>Other</p>')
    expect(findLiteralText(el)).toEqual(['Other'])
  })
})
