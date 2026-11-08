// The axe helpers shared by the accessibility gate (70-a11y.spec.ts) and the
// list-pages journey (59-list-pages.spec.ts), so both measure with the same
// rules and force the dark palette the same way.

import { expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

// ANY violation fails: WCAG 2.0/2.1 A and AA. `context` names the scan in the
// failure message together with every offending node.
export async function scan(page: Page, context: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  const summary = results.violations
    .map((v) => `${v.id} [${v.impact}] ${v.help}\n${v.nodes
      .map((n) => `    ${JSON.stringify(n.target)} — ${n.failureSummary?.split('\n')[1] ?? ''}`)
      .join('\n')}`)
    .join('\n')
  expect(results.violations, `axe violations on ${context}:\n${summary}`).toEqual([])
}

// Force the dark palette. Dark is reachable in the app (the header's theme
// button, named "Theme: <mode>", opens a Light / Dark / System menu), but the
// gate sets `.dark` directly so every dark scan is deterministic and does not
// depend on driving that menu or on the stored preference. The class
// is added AFTER the app has mounted (the caller awaits visible content
// first): ThemeProvider re-applies its class only when the stored mode or
// (in system mode) the OS colour scheme changes, and neither does here, so
// nothing removes it again. This audits the `.dark` token block in
// globals.css, which ADR 0120 left unscanned (light-only gate).
export async function forceDark(page: Page) {
  await page.evaluate(() => {
    const root = document.documentElement
    root.classList.add('dark')
    root.style.colorScheme = 'dark'
  })
  // Let the token swap paint before axe samples computed colors.
  await page.waitForTimeout(150)
}

// axe's colour-contrast rule never evaluates Arabic-only text: a #ccc-on-white paragraph of Arabic is not a
// violation, not "incomplete" and not in `passes`, while the same colours on Latin text are flagged (axe-core
// 4.12, checked with a bare page; text that mixes in a Latin word is measured). So an RTL scan reports
// colour contrast only for the Latin strings on a page (brand, ids, masked values) and says nothing about
// the rest. Colours do not depend on the glyphs, so this swaps every Arabic letter for a Latin one of the same
// count and measures contrast again. It rewrites text nodes in place (React is not told), so a page is
// scanned with it LAST, after every other scan, and not used again.
export async function scanArabicContrast(page: Page, context: string) {
  const swapped = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
    let count = 0
    for (const node of nodes) {
      if (!/[؀-ۿ]/.test(node.data)) continue
      node.data = node.data.replace(/[؀-ۿ]+/g, (run) => 'x'.repeat(run.length))
      count += 1
    }
    return count
  })
  // A page with no Arabic on it was not the page this scan is for.
  expect(swapped, `${context}: no Arabic text to measure`).toBeGreaterThan(0)
  const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
  const summary = results.violations
    .map((v) => v.nodes.map((n) => `    ${JSON.stringify(n.target)} — ${n.failureSummary?.split('\n')[1] ?? ''}`).join('\n'))
    .join('\n')
  expect(results.violations, `axe contrast violations (Arabic text, measured as Latin) on ${context}:\n${summary}`).toEqual([])
}
