// Journey 66: nothing on the Clauses page is cut, at the widths the design matrix does not sample.
// With the rail open the detail leaves the list as little as 171px at 901, while the status control
// wants about 250. Geometry only, so jsdom cannot see any of it.

import { test, expect, type Locator, type Page } from '@playwright/test'

import { APPROVED, mockClauses, row, seed, uuid, type ClauseRow } from './support/clauses-mocks'
import { mockApp } from './support/list-pages-mocks'

async function openLibrary(page: Page, clauses?: ClauseRow[], path = '/clauses') {
  await mockApp(page, 'owner')
  await mockClauses(page, clauses)
  await page.goto(path)
}

/** A full page of clauses with three-digit figures on every segment: the widest the control gets. */
const fullPage = () =>
  Array.from({ length: 200 }, (_, i) => row(uuid(i + 1), `Clause ${i + 1}`, { jurisdiction: `J-${i % 4}`, tags: ['t'], ...(i % 2 ? APPROVED : {}) }))

/** Whether a press lands on the control, at its centre and at each corner: nothing covers or clips it. */
const pressable = (locator: Locator) =>
  locator.evaluate((el) => {
    const b = el.getBoundingClientRect()
    const inset = 3
    const points = [
      [b.left + b.width / 2, b.top + b.height / 2],
      [b.left + inset, b.top + inset],
      [b.right - inset, b.top + inset],
      [b.left + inset, b.bottom - inset],
      [b.right - inset, b.bottom - inset],
    ]
    return points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit !== null && (el === hit || el.contains(hit))
    })
  })

/** No part of the text is hidden behind an ellipsis. */
const wholeText = (locator: Locator) =>
  locator.evaluate((el) => Array.from(el.querySelectorAll('span')).every((s) => s.scrollWidth <= s.clientWidth + 1))

const WIDTHS = [901, 930, 960, 990, 1010, 1026, 1100, 1180, 1240, 1241, 1280, 1366]

async function expectFiltersClear(page: Page, width: number) {
  for (const id of ['all', 'approved', 'draft']) {
    const segment = page.getByTestId(`clause-segment-${id}`)
    await expect(segment, `${id} at ${width}`).toBeVisible()
    expect(await pressable(segment), `${id} is pressable at ${width}`).toBe(true)
    expect(await wholeText(segment), `${id} shows its whole label at ${width}`).toBe(true)
  }
  const clear = page.getByRole('button', { name: 'Clear filters' }).or(page.getByRole('button', { name: 'مسح عوامل التصفية' }))
  expect(await pressable(clear.first()), `Clear filters is pressable at ${width}`).toBe(true)
  if (width <= 1240) {
    for (const trigger of await page.getByTestId('clause-filter-selects').getByRole('combobox').all()) {
      expect(await pressable(trigger), `a select is pressable at ${width}`).toBe(true)
    }
  } else {
    await expect(page.getByTestId('clause-filter-nav')).toBeVisible()
  }
  const search = page.getByRole('searchbox').first()
  expect(await pressable(search), `search is pressable at ${width}`).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
}

for (const locale of ['en', 'ar'] as const) {
  test(`every filter control is whole and pressable from 901px up (${locale})`, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    if (locale === 'ar') await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
    await openLibrary(page, fullPage(), `/clauses?clause=${uuid(1)}&status=approved`)
    await expect(page.getByTestId('clause-detail')).toBeVisible()
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 })
      await expect(page.getByTestId('clause-detail')).toBeVisible()
      await expectFiltersClear(page, width)
      // The detail stays beside the list, its footer whole.
      const pane = await page.getByTestId('clause-detail').boundingBox()
      const list = await page.getByTestId('clause-list-scroll').boundingBox()
      if (!pane || !list) throw new Error('not on screen')
      const [first, second] = pane.x < list.x ? [pane, list] : [list, pane]
      expect(first.x + first.width, `side by side at ${width}`).toBeLessThanOrEqual(second.x + 1)
      for (const button of await page.getByTestId('clause-detail-footer').getByRole('button').all()) {
        expect(await pressable(button), `a footer button is pressable at ${width}`).toBe(true)
      }
    }
  })
}

test('with no clause picked the empty detail gives way too', async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 800 })
  await openLibrary(page, fullPage(), '/clauses?status=approved')
  await expect(page.getByTestId('clause-detail-none')).toBeVisible()
  await expectFiltersClear(page, 901)
})

test('the panes are as drawn from 1101px: the detail keeps its 440', async ({ page }) => {
  await page.setViewportSize({ width: 1101, height: 800 })
  await openLibrary(page, undefined, `/clauses?clause=${uuid(1)}`)
  await expect(page.getByTestId('clause-detail')).toBeVisible()
  expect((await page.getByTestId('clause-detail').boundingBox())?.width).toBe(440)
})

test.describe('long values', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  const LONG = 'A'.repeat(100)

  test('a long jurisdiction or tag stays in the pane, whole in its title', async ({ page }) => {
    await openLibrary(page, [row(uuid(1), 'Clause', { jurisdiction: LONG, tags: [`${LONG}-tag`] }), ...seed().slice(1)], `/clauses?clause=${uuid(1)}`)
    const pane = page.getByTestId('clause-detail')
    await expect(pane).toBeVisible()
    const scroller = pane.locator('> div').first()
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await expect(pane.locator(`[title="${LONG}"]`)).toBeVisible()
    await expect(pane.locator(`[title="${LONG}-tag"]`)).toBeVisible()
    const list = page.getByTestId('clause-list-scroll')
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  })

  test('an unbroken name stays inside the Delete and the Edit dialog', async ({ page }) => {
    const name = 'N'.repeat(130)
    await openLibrary(page, [row(uuid(1), name), ...seed().slice(1)], `/clauses?clause=${uuid(1)}`)
    await page.getByTestId('clause-more-menu').click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toBeVisible()
    expect(await confirm.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toHaveCount(0)

    await page.getByTestId('clause-detail').getByRole('button', { name: 'Edit' }).click()
    const edit = page.getByRole('dialog')
    await expect(edit).toBeVisible()
    expect(await edit.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  })
})

test.describe('a value saved with a stray space', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the nav counts it with its clean twin, and the press finds both and shows as pressed', async ({ page }) => {
    await openLibrary(page, [
      row(uuid(1), 'Padded', { jurisdiction: 'US ', tags: ['nda '] }),
      row(uuid(2), 'Clean', { jurisdiction: 'US', tags: ['nda'] }),
      row(uuid(3), 'Other', { jurisdiction: 'EU' }),
    ])
    const item = page.getByTestId('clause-nav-jurisdiction-US')
    await expect(item).toContainText('2')
    // US and EU: the padded row is not an item of its own.
    await expect(page.locator('[data-testid^="clause-nav-jurisdiction-"]')).toHaveCount(2)
    await item.click()
    await expect(page).toHaveURL(/jurisdiction=US/)
    await expect(page.locator('[data-clause-id]')).toHaveCount(2)
    await expect(page.locator('[data-testid="clause-nav-jurisdiction"] [aria-pressed="true"], [data-testid="clause-nav-jurisdiction"] [aria-current="true"]')).toHaveCount(1)
  })
})
