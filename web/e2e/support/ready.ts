// "Is the page ready for the next step?" helpers shared by the explorer journeys (60, 70, 71).
// Each waits on a fact about the page, never on a fixed delay.

import { expect, type Page } from '@playwright/test'

/**
 * Radix moves focus into a menu or dialog, and attaches its Escape handler, in an effect after the
 * element is drawn. A key sent the moment the element is "visible" can be lost on a loaded machine;
 * focus inside it is the sign it is ready for keys. `selector` is the container focus must be in
 * (`[role="menu"]`, `[role="dialog"]`).
 */
export async function expectFocusWithin(page: Page, selector: string): Promise<void> {
  await expect.poll(() => page.evaluate((s) => !!document.activeElement?.closest(s), selector)).toBe(true)
}

/**
 * The page at rest: web fonts loaded (Arabic text is measured in IBM Plex Sans Arabic) and every
 * running animation or transition finished (a pane, a selection's checkboxes and a dialog fade in;
 * axe reads COMPUTED colours, so a scan taken mid-fade measures against a half-transparent layer
 * and reports contrast failures that do not exist). It waits on the animations themselves rather
 * than a fixed delay. An animation that never ends (a skeleton's pulse, a spinner) is not waited
 * for: its `finished` promise would never settle; one pass, a frame, a second pass catches the
 * transitions the first pass started.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  for (let pass = 0; pass < 2; pass++) {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    )
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  }
}
