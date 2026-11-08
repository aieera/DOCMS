// QA 2026-11-07: "Submit for approval and Translate need two clicks after you pick from a
// dropdown." Radix Select keeps its modal layer (`disableOutsidePointerEvents`, so
// `body { pointer-events: none }`) mounted until the content has unmounted. With an exit animation
// on the content that is ~150 ms after the pick, and in a tab that draws no frames it lasts until
// something forces one. A press in that window lands on <html>: the button never hears it.
//
// jsdom runs no CSS animations, so this cannot be a vitest test: it needs a browser. The press
// comes straight after the pick, inside the window, with Playwright's mouse (no actionability wait).

import { test, expect, type Locator, type Page } from '@playwright/test'

import { json } from './support/list-pages-mocks'
import { expectViewerReady, mockViewer, viewerPath } from './support/viewerMocks'

/** Opens the listbox, picks `option` with the mouse, and presses `button` straight after. */
async function pickThenPress(page: Page, trigger: Locator, option: string, button: Locator) {
  const at = async (l: Locator) => {
    const box = await l.boundingBox()
    if (!box) throw new Error('no box')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  // Read before the listbox opens: while it is up Radix hides the rest of the page from `getByRole`.
  const press = await at(button)
  const from = await at(trigger)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.up()
  const item = page.getByRole('option', { name: option })
  await expect(item).toBeVisible()
  const pick = await at(item)
  await page.mouse.move(pick.x, pick.y)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  await page.mouse.up()
}

test.describe('A dropdown pick does not swallow the next click', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Translate', async ({ page }) => {
    await mockViewer(page)
    const asked: unknown[] = []
    await page.route('**/api/v1/intelligence/language/**', (r) => r.fulfill(json({ detected_language: 'en', confidence: 0.99 })))
    await page.route('**/api/v1/intelligence/translations/**', (r) => r.fulfill(json({ translations: [] })))
    await page.route('**/api/v1/intelligence/translate', (r) => {
      asked.push(r.request().postDataJSON())
      return r.fulfill(json({ id: 't-1', target_language: 'ar', deduplicated: false }))
    })
    await page.goto(viewerPath('?tab=analysis'))
    await expectViewerReady(page)

    const panel = page.getByTestId('translation-panel')
    await pickThenPress(page, panel.getByRole('combobox'), 'Arabic', panel.getByRole('button', { name: 'Translate', exact: true }))
    await expect.poll(() => asked.length).toBe(1)
  })

  test('Submit for approval', async ({ page }) => {
    const mock = await mockViewer(page, { lifecycle: 'draft' })
    // A template with a step and someone to ask: the dialog leaves out one the server would not start.
    await page.route('**/api/v1/workflows/definitions**', (r) =>
      r.fulfill(json([{ id: 'def-1', name: 'Two-step approval', steps: [{ id: 's1', name: 'Approval', type: 'approval', assignee_id: 'u-2' }] }])),
    )
    await page.route('**/api/v1/workflows/instances', (r) => r.fulfill(json({ id: 'wf-1' })))
    await page.goto(viewerPath())
    await expectViewerReady(page)

    await page.getByTestId('viewer-header').getByRole('button', { name: 'Submit for approval' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Submit for approval?' })
    await expect(dialog).toBeVisible()
    await pickThenPress(page, dialog.getByRole('combobox'), 'Two-step approval', dialog.getByRole('button', { name: 'Submit for approval' }))
    await expect.poll(() => mock.lifecycleBodies.length).toBe(1)
  })
})
