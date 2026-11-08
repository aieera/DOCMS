import { createElement, type ReactElement } from 'react'
import { DirectionProvider } from '@radix-ui/react-direction'
import axe from 'axe-core'
import { expect } from 'vitest'

// axe-core finds WCAG 2.2 AA violations in a rendered DOM subtree. Shared by
// every component test: a new component runs it once per AXE_MODES entry.
export async function expectNoAxeViolations(el: Element): Promise<void> {
  const results = await axe.run(el, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
  })
  // Surface every violation so the failure message points the dev at the
  // exact rule + node instead of a generic "didn't pass" line.
  if (results.violations.length > 0) {
    const summary = results.violations
      .map((v) => `[${v.id}] ${v.help} — ${v.nodes.length} node(s)`)
      .join('\n')
    throw new Error(`axe violations:\n${summary}`)
  }
  expect(results.violations).toEqual([])
}

export type AxeMode = 'light' | 'dark' | 'rtl'
export const AXE_MODES: readonly AxeMode[] = ['light', 'dark', 'rtl']

// Wraps `ui` for one axe run. light: as is. dark: under the `dark` class with
// the page surface, so the dark tokens apply wherever a stylesheet is loaded.
// rtl: under a Radix DirectionProvider and dir="rtl", so Radix primitives and
// the plain DOM both resolve as RTL. (This is a .ts file, hence createElement
// rather than JSX.)
//
// What these runs can and cannot show (PF-9):
// - jsdom computes no colour contrast and vitest loads no stylesheet, so the
//   `dark` run sees the same DOM as the `light` run and adds no contrast signal.
//   Contrast is enforced by src/styles/__tests__/theme-contrast.test.ts (the
//   token pairs) and by Playwright journey 70 (the rendered pages, light and dark).
//   Do not rely on a green jsdom dark run for contrast.
// - The wrappers reach only what renders inside the returned element. A dialog,
//   menu, popover, tooltip or toast renders in a portal on document.body, outside
//   the `dark` class and the `dir` attribute (the DirectionProvider context does
//   cross a portal; those two DOM-level markers do not). That is acceptable
//   because, with no CSS loaded, nothing in jsdom depends on them: the
//   structural rules axe checks (names, roles, labels, focus order) read the same
//   in every mode. Real dark and RTL coverage of portalled content is journey 70
//   plus theme-contrast.
export function inMode(ui: ReactElement, mode: AxeMode): ReactElement {
  if (mode === 'dark') {
    return createElement('div', { className: 'dark bg-background text-foreground' }, ui)
  }
  if (mode === 'rtl') {
    return createElement(DirectionProvider, { dir: 'rtl' }, createElement('div', { dir: 'rtl' }, ui))
  }
  return ui
}
