// Pseudo-locale for tests: the check that no English literal hides in auth or settings code.
//
// `installPseudoLocale()` switches i18n to `en-XA`, whose `common` and `auth` bundles are the English
// ones with every text run wrapped in ⟦ ⟧. Anything on screen that came from `t()` therefore carries
// a marker; a text node without one was typed into the component, and `findLiteralText` returns it.
//
// Placeholders (`{{name}}`, `{{count, number}}`) and tags (`<0>`, `</0>`) stay untouched so
// interpolation and <Trans> still work. A hard-coded string cannot be translated, so this is the
// guard behind "no English literal in auth or settings code".
import i18n from 'i18next'

import enAuth from '../../public/locales/en/auth.json'
import enCommon from '../../public/locales/en/common.json'

export const PSEUDO_LNG = 'en-XA'

const OPEN = '⟦'
const CLOSE = '⟧'

// Interpolation (`{{count, number}}`) and markup (`<0>`, `</0>`, `<bdi dir="ltr">`) are not text.
const NON_TEXT = /(\{\{[^}]*\}\}|<[^>]*>)/

// pseudoize wraps every text run of a catalogue string, leaving placeholders and tags in place:
// 'Hi {{name}}, <0>go</0>.' becomes '⟦Hi ⟧{{name}}⟦, ⟧<0>⟦go⟧</0>⟦.⟧'.
export function pseudoize(s: string): string {
  return s
    .split(NON_TEXT)
    .map((part, i) => (i % 2 === 1 || part === '' ? part : `${OPEN}${part}${CLOSE}`))
    .join('')
}

function pseudoizeTree(node: unknown): unknown {
  if (typeof node === 'string') return pseudoize(node)
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, pseudoizeTree(v)]))
}

// installPseudoLocale registers the wrapped copies of the English `common` and `auth` bundles and
// switches to them. Tests restore English afterwards, inside `act` (a bare change re-renders mounted
// components outside it and React warns): `afterEach(async () => { await act(async () => {
// await i18n.changeLanguage('en') }) })`.
// A namespace not copied here (documents, admin, ...) falls back to plain English, so its text
// shows up as a literal: load it into the pseudo bundle before asserting on a page that reads it.
export async function installPseudoLocale(): Promise<void> {
  i18n.addResourceBundle(PSEUDO_LNG, 'common', pseudoizeTree(enCommon), true, true)
  i18n.addResourceBundle(PSEUDO_LNG, 'auth', pseudoizeTree(enAuth), true, true)
  await i18n.changeLanguage(PSEUDO_LNG)
}

// Text that stays as it is under every locale, by design: the wordmark, and each language named in
// its own script in the language picker. Always allowed, so a caller's `allow` holds fixture data only.
export const LITERAL_BY_DESIGN: readonly string[] = ['SeDoc', 'English', 'العربية']

// findLiteralText returns the trimmed text nodes under `root` that carry no ⟦ marker and match no
// `allow` entry (a string matches the whole trimmed text, a RegExp is tested against it). Text inside
// <script> and <style> is skipped. `allow` is for fixture data: emails, slugs, codes, IPs, dates.
export function findLiteralText(root: HTMLElement, allow: (string | RegExp)[] = []): string[] {
  const allowed = [...LITERAL_BY_DESIGN, ...allow]
  const matchesAllow = (text: string) =>
    allowed.some((a) => {
      if (typeof a === 'string') return a === text
      a.lastIndex = 0 // a /g or /y pattern keeps state between test() calls
      return a.test(text)
    })

  const found: string[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('script, style')) continue
    const text = (node.textContent ?? '').trim()
    if (text === '' || text.includes(OPEN) || matchesAllow(text)) continue
    found.push(text)
  }
  return found
}
