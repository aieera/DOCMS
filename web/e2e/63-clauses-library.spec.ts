// Journey 63 (e2e/63-clauses-library.spec.ts): the Clauses page in a real browser. The unit tests
// (src/routes/__tests__/-clauses.*) cover the behaviour on a real router; this journey covers what
// jsdom cannot show: which pane scrolls, the breakpoints, the row's cover and focus ring, truncation
// and mixed-script rows. Nothing reaches a gateway: `mockApp`'s catch-all aborts every API call the
// test does not answer.

import { test, expect, type Locator, type Page } from '@playwright/test'

import {
  ARABIC_NAME, APPROVED, GOVERNING, INDEMNITY, LIABILITY, LONG_ARABIC_NAME, LONG_NAME, mockClauses, row, seed, uuid,
  type ClauseRow,
} from './support/clauses-mocks'
import { mockApp, type Role } from './support/list-pages-mocks'
import { settle } from './support/ready'

const RESET_SENTENCE = 'Changing the wording returns it to draft. An admin or owner must approve it again.'

async function openLibrary(page: Page, role: Role, clauses?: ClauseRow[], path = '/clauses') {
  await mockApp(page, role)
  const service = await mockClauses(page, clauses)
  await page.goto(path)
  return service
}

const rowButton = (page: Page, name: string) => page.locator('[data-clause-id]').filter({ hasText: name })
const listItem = (page: Page, name: string) => page.locator('li').filter({ has: rowButton(page, name) })
const detail = (page: Page) => page.getByTestId('clause-detail')
const box = async (locator: Locator) => {
  const found = await locator.boundingBox()
  if (!found) throw new Error('not on screen')
  return found
}
/** Where the text itself lies. An element's box says nothing: the title's always fills its share of the row. */
const textEdges = (locator: Locator) =>
  locator.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const { left, right } = range.getBoundingClientRect()
    return { left, right }
  })

test.describe('Journey 63 — the clause library', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('(a) a nav item and a status segment filter through the URL, and Clear filters resets both', async ({ page }) => {
    await openLibrary(page, 'owner')
    await expect(page.locator('[data-clause-id]')).toHaveCount(4)

    await page.getByTestId('clause-nav-jurisdiction-US-CA').click()
    await expect(page).toHaveURL(/jurisdiction=US-CA/)
    await expect(page.locator('[data-clause-id]')).toHaveCount(2)

    await page.getByTestId('clause-segment-approved').click()
    await expect(page).toHaveURL(/status=approved/)
    await expect(page.locator('[data-clause-id]')).toHaveCount(1)
    await expect(page.getByTestId('clause-segment-approved')).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page).not.toHaveURL(/jurisdiction|status/)
    await expect(page.locator('[data-clause-id]')).toHaveCount(4)
    await expect(page.getByRole('searchbox', { name: 'Search clauses' })).toBeFocused()
  })

  test('(b) selecting a row opens the detail, and a reload keeps it through ?clause=', async ({ page }) => {
    await openLibrary(page, 'owner')
    await rowButton(page, 'Governing law').click()
    await expect(page).toHaveURL(new RegExp(`clause=${GOVERNING}`))
    const heading = detail(page).getByRole('heading', { level: 2, name: 'Governing law' })
    await expect(heading).toBeVisible()
    await page.reload()
    await expect(heading).toBeVisible()
    await expect(rowButton(page, 'Governing law')).toHaveAttribute('aria-current', 'true')
  })

  test('a link to a clause that is gone says so and drops the param', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${uuid(99)}`)
    await expect(page.getByText('This clause is no longer available.')).toBeVisible()
    await expect(page).not.toHaveURL(/clause=/)
  })

  test('(c) an owner approves and the badge flips; a member has no Approve', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    await expect(listItem(page, 'Limitation of liability').getByText('Draft')).toBeVisible()
    await detail(page).getByRole('button', { name: 'Approve' }).click()
    await expect(listItem(page, 'Limitation of liability').getByText('Approved')).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Revoke approval' })).toBeVisible()

    await mockApp(page, 'member')
    await page.reload()
    await expect(detail(page).getByRole('heading', { level: 2, name: 'Limitation of liability' })).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Edit' })).toBeVisible()
    await expect(detail(page).getByRole('button', { name: 'Approve' })).toHaveCount(0)
    await expect(detail(page).getByRole('button', { name: 'Revoke approval' })).toHaveCount(0)
  })

  test('(d) Edit on an approved clause says the approval resets; on a draft it does not', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${INDEMNITY}`)
    await detail(page).getByRole('button', { name: 'Edit' }).click()
    await expect(page.getByRole('dialog').getByText(RESET_SENTENCE)).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await rowButton(page, 'Limitation of liability').click()
    await expect(detail(page).getByRole('heading', { level: 2, name: 'Limitation of liability' })).toBeVisible()
    await detail(page).getByRole('button', { name: 'Edit' }).click()
    await expect(page.getByRole('dialog').getByText(/Saving bumps the clause/)).toBeVisible()
    await expect(page.getByRole('dialog').getByText(RESET_SENTENCE)).toHaveCount(0)
  })

  test('(e) More → Delete asks first: Cancel keeps the row, Confirm sends the DELETE', async ({ page }) => {
    const service = await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    const askToDelete = async () => {
      await page.getByTestId('clause-more-menu').click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      return page.getByRole('alertdialog')
    }

    const first = await askToDelete()
    await expect(first.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await first.getByRole('button', { name: 'Cancel' }).click()
    await expect(first).toHaveCount(0)
    await expect(rowButton(page, 'Limitation of liability')).toBeVisible()
    expect(service.deleted).toEqual([])

    const second = await askToDelete()
    await second.getByRole('button', { name: 'Delete clause' }).click()
    await expect(second).toHaveCount(0)
    await expect(rowButton(page, 'Limitation of liability')).toHaveCount(0)
    await expect(page).not.toHaveURL(/clause=/)
    expect(service.deleted).toEqual([LIABILITY])
    await expect(page.locator('[data-clause-id]:focus')).toHaveCount(1)
  })
})

test.describe('Journey 63 — what scrolls (PF-7)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  const hundreds = () => Array.from({ length: 200 }, (_, i) =>
    row(uuid(i + 1), `Clause ${i + 1}`, { jurisdiction: `J-${i % 30}`, tags: [`tag-${i % 30}`], body_text: 'A clause.\n'.repeat(60) }))

  test('with 200 clauses `main` does not scroll and the list, the nav and the detail each do', async ({ page }) => {
    await openLibrary(page, 'owner', hundreds(), `/clauses?clause=${uuid(1)}`)
    await expect(page.locator('[data-clause-id]')).toHaveCount(200)
    await expect(detail(page).getByRole('heading', { level: 2 })).toBeVisible()

    const overflow = (locator: Locator) => locator.evaluate((el) => el.scrollHeight - el.clientHeight)
    const main = page.locator('#main-content')
    expect(await overflow(main)).toBe(0)
    expect(await overflow(page.getByTestId('page-layout').locator('xpath=..'))).toBe(0)
    expect(await overflow(page.getByTestId('clause-list-scroll'))).toBeGreaterThan(0)
    expect(await overflow(page.getByTestId('clause-filter-nav'))).toBeGreaterThan(0)
    expect(await overflow(detail(page).locator('> div').first())).toBeGreaterThan(0)

    await page.getByTestId('clause-list-scroll').evaluate((el) => el.scrollTo(0, 2000))
    await expect.poll(() => page.getByTestId('clause-list-scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect(await main.evaluate((el) => el.scrollTop)).toBe(0)
    await expect(detail(page).getByRole('heading', { level: 2 })).toBeInViewport()
  })
})

test.describe('Journey 63 — the row and the panes as drawn', () => {
  test('at 1440 the panes are 220, the rest and 440, and the selects are gone', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    await expect(detail(page)).toBeVisible()
    expect((await box(page.getByTestId('clause-filter-nav'))).width).toBe(220)
    expect((await box(detail(page))).width).toBe(440)
    await expect(page.getByTestId('clause-filter-selects')).toBeHidden()
  })

  test('at 1180 the nav gives way to the selects, and the detail stays beside the list', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 800 })
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    await expect(detail(page)).toBeVisible()
    await expect(page.getByTestId('clause-filter-nav')).toBeHidden()
    await expect(page.getByTestId('clause-filter-selects')).toBeVisible()
    expect((await box(detail(page))).width).toBe(440)
    expect((await box(detail(page))).y).toBeLessThan((await box(page.getByTestId('clause-list-scroll'))).y)
  })

  test('the row button covers the whole row, and its focus ring is the row\'s inset edge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openLibrary(page, 'owner')
    const item = listItem(page, 'Governing law')
    const { x, y, width, height } = await box(item)
    await page.mouse.click(x + width - 3, y + height - 3)
    await expect(page).toHaveURL(new RegExp(`clause=${GOVERNING}`))

    await page.getByTestId('clause-segment-draft').focus()
    await page.keyboard.press('Tab')
    const focused = page.locator('[data-clause-id]:focus')
    await expect(focused).toHaveCount(1)
    const ring = await focused.evaluate((el) => getComputedStyle(el, '::after').boxShadow)
    expect(ring).toContain('inset')
    expect(ring).toMatch(/\b2px\b/)
  })

  test('a long name truncates beside its badge, with no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openLibrary(page, 'owner', [row(uuid(1), LONG_NAME, APPROVED), ...seed().slice(1)])
    const button = rowButton(page, 'Mutual indemnification')
    await expect(button).toBeVisible()
    expect(await button.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    expect(await button.getAttribute('title')).toBe(LONG_NAME)

    const item = await box(listItem(page, 'Mutual indemnification'))
    const badge = await box(listItem(page, 'Mutual indemnification').getByText('Approved'))
    const title = await box(button)
    expect(title.x + title.width).toBeLessThanOrEqual(badge.x)
    expect(badge.x + badge.width).toBeLessThanOrEqual(item.x + item.width)
    expect(await page.getByTestId('clause-list-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  })

  test('an Arabic row in the English UI keeps the title at the row\'s start and the badge at its end', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openLibrary(page, 'owner', [
      row(uuid(1), ARABIC_NAME, APPROVED),
      row(uuid(2), LONG_ARABIC_NAME),
      ...seed().slice(2),
    ])
    const button = rowButton(page, ARABIC_NAME).first()
    await expect(button).toBeVisible()
    await settle(page)
    expect(await button.getAttribute('dir')).toBe('auto')
    const item = await box(listItem(page, ARABIC_NAME).first())
    const badge = await box(listItem(page, ARABIC_NAME).first().getByText('Approved'))
    expect((await textEdges(button)).left).toBeLessThan(item.x + 20)
    expect(badge.x + badge.width).toBeGreaterThan(item.x + item.width - 20)

    // A long Arabic name is cut at its own end: the words it starts with stay, on the right.
    const long = rowButton(page, LONG_ARABIC_NAME)
    expect(await long.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl')
    const title = await box(long)
    expect(Math.abs((await textEdges(long)).right - (title.x + title.width))).toBeLessThanOrEqual(1)
  })

  test('an English row in the Arabic UI: title at the start, badge at the end, meta on the start side', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
    await openLibrary(page, 'owner')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByRole('heading', { level: 1, name: 'البنود' })).toBeVisible()
    const button = rowButton(page, 'Governing law')
    await expect(button).toBeVisible()
    await settle(page)
    const item = await box(listItem(page, 'Governing law'))
    const badge = await box(listItem(page, 'Governing law').getByText('موافق عليه'))
    const startEdge = item.x + item.width - 20
    expect((await textEdges(button)).right).toBeGreaterThan(startEdge)
    expect(badge.x).toBeLessThan(item.x + 20)
    // `unicode-bidi: plaintext` on every <p> in RTL: a line that opened on Latin would sit on the far side.
    expect((await textEdges(listItem(page, 'Governing law').getByTestId('clause-row-meta'))).right).toBeGreaterThan(startEdge)

    const nav = await box(page.getByTestId('clause-filter-nav'))
    const list = await box(page.getByTestId('clause-list-scroll'))
    expect(nav.x).toBeGreaterThan(list.x)
  })
})

test.describe('Journey 63 — (f) at 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the nav is gone, the two selects filter, the detail stacks under the list and nothing scrolls sideways', async ({ page }) => {
    await openLibrary(page, 'owner')
    await expect(page.locator('[data-clause-id]')).toHaveCount(4)
    await expect(page.getByTestId('clause-filter-nav')).toBeHidden()
    await expect(page.getByRole('complementary', { name: 'Clause details' })).toBeHidden()

    await page.getByRole('combobox', { name: 'Jurisdiction' }).click()
    await page.getByRole('option', { name: 'US-CA' }).click()
    await expect(page).toHaveURL(/jurisdiction=US-CA/)
    await expect(page.locator('[data-clause-id]')).toHaveCount(2)
    await page.getByRole('combobox', { name: 'Tag' }).click()
    await page.getByRole('option', { name: 'liability' }).click()
    await expect(page).toHaveURL(/tag=liability/)

    await rowButton(page, 'Limitation of liability').click()
    const heading = detail(page).getByRole('heading', { level: 2, name: 'Limitation of liability' })
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport()
    const list = await box(page.getByTestId('clause-list-scroll'))
    const pane = await box(detail(page))
    expect(pane.y).toBeGreaterThanOrEqual(list.y + list.height - 1)
    expect(pane.width).toBeGreaterThan(300)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })

  test('the list keeps its own scroll, at most 520px tall', async ({ page }) => {
    const many = Array.from({ length: 40 }, (_, i) => row(uuid(i + 1), `Clause ${i + 1}`))
    await openLibrary(page, 'owner', many)
    await expect(page.locator('[data-clause-id]')).toHaveCount(40)
    const scroller = page.getByTestId('clause-list-scroll')
    expect((await box(scroller)).height).toBeLessThanOrEqual(520)
    expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  })
})
