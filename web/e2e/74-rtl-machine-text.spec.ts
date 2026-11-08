// QA 2026-11-07: in Arabic "+971558086462" read "971558086462+". A leading "+" is a neutral
// character, so in an RTL paragraph it takes the paragraph's direction and lands after the digits.
// The rule is one line of CSS (globals.css) that jsdom does not apply, so it is measured here:
// the "+" of every kind of machine text has to sit to the left of its digits.

import { test, expect, type Page } from '@playwright/test'

const PHONE = '+971558086462'

/** The x of the "+" and of the first digit, in an element of `markup` added to an RTL page. */
async function glyphs(page: Page, markup: string) {
  return page.evaluate(
    ([html, text]) => {
      const host = document.createElement('div')
      host.innerHTML = html.replace('$', text)
      document.body.appendChild(host)
      const node = document.createTreeWalker(host, NodeFilter.SHOW_TEXT).nextNode() as Text
      const at = (i: number) => {
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        return range.getBoundingClientRect().left
      }
      const out = { plus: at(0), digit: at(1) }
      host.remove()
      return out
    },
    [markup, PHONE],
  )
}

test.describe('Machine text in an RTL page', () => {
  test.beforeEach(async ({ page, context }) => {
    await context.addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
    await page.goto('/login')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  })

  for (const markup of [
    '<pre>$</pre>',
    '<code>$</code>',
    '<p><span class="font-mono">$</span></p>',
    // How the Entities panel draws a value: a flex item.
    '<div style="display:flex"><span class="font-mono">$</span></div>',
    // A value inside a sentence is `isolateLtr`'s job (lib/bidi.ts).
  ]) {
    test(`keeps the sign before the digits in ${markup}`, async ({ page }) => {
      const { plus, digit } = await glyphs(page, markup)
      expect(plus).toBeLessThan(digit)
    })
  }
})
