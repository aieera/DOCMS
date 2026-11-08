// Journey 65: where focus and the scroll positions land on the Clauses page. jsdom has no focus
// fix-up for a disabled button and no layout, so these only show in a real browser. Nothing reaches
// a gateway: `mockApp`'s catch-all aborts every API call the test does not answer.

import { test, expect, type Locator, type Page } from '@playwright/test'

import { APPROVED, GOVERNING, LIABILITY, mockClauses, row, seed, uuid, type ClauseRow } from './support/clauses-mocks'
import { json, mockApp, type Role } from './support/list-pages-mocks'

async function openLibrary(page: Page, role: Role, clauses?: ClauseRow[], path = '/clauses') {
  await mockApp(page, role)
  const service = await mockClauses(page, clauses)
  await page.goto(path)
  return service
}

const rowButton = (page: Page, name: string) => page.locator('[data-clause-id]').filter({ hasText: name })
const detail = (page: Page) => page.getByTestId('clause-detail')
const paneScroller = (page: Page) => detail(page).locator('> div').first()
const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? -1

/** Holds a change until `release()`, so a test can look at the page while it is on its way. */
async function holdApproval(page: Page) {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/v1/clauses/*/approve', async (r) => {
    await gate
    await r.fallback()
  })
  return release
}

const longWording = 'Each party shall keep the other party informed of every step taken.\n'.repeat(60)

test.describe('Journey 65 — Approve and Revoke by keyboard keep focus', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Enter on Approve: focus stays through the call and on Revoke after it, and Esc goes back to the row', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    const approve = detail(page).getByRole('button', { name: 'Approve' })
    await expect(approve).toBeVisible()
    const release = await holdApproval(page)
    await approve.focus()
    await page.keyboard.press('Enter')

    await expect(page.getByTestId('clause-detail-footer')).toHaveAttribute('aria-busy', 'true')
    await expect(approve).toHaveAttribute('aria-disabled', 'true')
    await expect(approve).toBeFocused()

    // A second press while it runs sends nothing.
    await page.keyboard.press('Enter')
    release()
    const revoke = detail(page).getByRole('button', { name: 'Revoke approval' })
    await expect(revoke).toBeVisible()
    await expect(revoke).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(rowButton(page, 'Limitation of liability')).toBeFocused()
  })

  test('Space on Revoke approval: focus stays, on Approve after it, and Esc goes back to the row', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${GOVERNING}`)
    const revoke = detail(page).getByRole('button', { name: 'Revoke approval' })
    await expect(revoke).toBeVisible()
    const release = await holdApproval(page)
    await revoke.focus()
    await page.keyboard.press('Space')

    await expect(page.getByTestId('clause-detail-footer')).toHaveAttribute('aria-busy', 'true')
    await expect(revoke).toBeFocused()
    release()
    const approve = detail(page).getByRole('button', { name: 'Approve' })
    await expect(approve).toBeVisible()
    await expect(approve).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(rowButton(page, 'Governing law')).toBeFocused()
  })
})

test.describe('Journey 65 — the panes after a selection', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the detail starts at the top of each clause picked', async ({ page }) => {
    await openLibrary(page, 'owner', [
      row(uuid(1), 'First long clause', { body_text: longWording }),
      row(uuid(2), 'Second long clause', { body_text: longWording }),
    ], `/clauses?clause=${uuid(1)}`)
    await expect(detail(page).getByRole('heading', { level: 2, name: 'First long clause' })).toBeVisible()
    await paneScroller(page).evaluate((el) => el.scrollTo(0, 900))
    await expect.poll(() => paneScroller(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

    await rowButton(page, 'Second long clause').click()
    const heading = detail(page).getByRole('heading', { level: 2, name: 'Second long clause' })
    await expect(heading).toBeVisible()
    expect(await paneScroller(page).evaluate((el) => el.scrollTop)).toBe(0)
    await expect(heading).toBeInViewport()
  })

  test('a link to a row far down opens with that row in view in the list', async ({ page }) => {
    const many = Array.from({ length: 120 }, (_, i) => row(uuid(i + 1), `Clause ${i + 1}`))
    await openLibrary(page, 'owner', many, `/clauses?clause=${uuid(110)}`)
    const target = rowButton(page, 'Clause 110')
    await expect(target).toHaveAttribute('aria-current', 'true')
    await expect(target).toBeInViewport()
    expect(await page.getByTestId('clause-list-scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect(await page.locator('#main-content').evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('changing a filter puts the list back at its first result', async ({ page }) => {
    const many = Array.from({ length: 120 }, (_, i) => row(uuid(i + 1), `Clause ${i + 1}`, i % 2 ? APPROVED : {}))
    await openLibrary(page, 'owner', many)
    await expect(page.locator('[data-clause-id]')).toHaveCount(120)
    const list = page.getByTestId('clause-list-scroll')
    await list.evaluate((el) => el.scrollTo(0, 3000))
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

    await page.getByTestId('clause-segment-draft').click()
    await expect(page.locator('[data-clause-id]')).toHaveCount(60)
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0)

    await list.evaluate((el) => el.scrollTo(0, 1500))
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await page.getByRole('searchbox', { name: 'Search clauses' }).fill('Clause')
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('More → Copy wording says so where the reader is, with the pane scrolled', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL })
    await openLibrary(page, 'owner', [row(uuid(1), 'Long clause', { body_text: longWording })], `/clauses?clause=${uuid(1)}`)
    await expect(detail(page).getByRole('heading', { level: 2, name: 'Long clause' })).toBeVisible()
    await paneScroller(page).evaluate((el) => el.scrollTo(0, 900))
    await page.getByTestId('clause-more-menu').click()
    await page.getByRole('menuitem', { name: 'Copy wording' }).click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Copied' })).toBeVisible()
  })

  test('"Show 2 more" hands focus to the first document it reveals, and Esc still goes back', async ({ page }) => {
    const documents = Array.from({ length: 7 }, (_, i) => ({ id: uuid(100 + i), title: `Contract ${i + 1}`, workspace_id: uuid(50) }))
    await mockApp(page, 'owner')
    await mockClauses(page)
    await page.route('**/api/v1/clauses/*/variations', (r) => r.fulfill(json({ variations: [], total_documents: 7, documents })))
    await page.goto(`/clauses?clause=${LIABILITY}`)
    const more = detail(page).getByRole('button', { name: 'Show 2 more' })
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(detail(page).getByRole('link', { name: 'Contract 6' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(detail(page).getByRole('link', { name: 'Contract 7' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(rowButton(page, 'Limitation of liability')).toBeFocused()
  })
})

test.describe('Journey 65 — a finished change does not pull you back', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('leaving while the new clause\'s list is on its way stays left', async ({ page }) => {
    const service = await openLibrary(page, 'owner')
    await expect(page.locator('[data-clause-id]')).toHaveCount(4)
    await page.route('**/api/v1/clauses', async (r) => {
      if (r.request().method() === 'POST') return r.fulfill(json({ id: uuid(77) }, 201))
      await new Promise((resolve) => setTimeout(resolve, 600))
      return r.fallback()
    })
    await page.getByRole('button', { name: 'New clause' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Brand new')
    await dialog.getByLabel('Body').fill('New wording.')
    await dialog.getByRole('button', { name: 'Create clause' }).click()
    await expect(dialog).toHaveCount(0)

    await page.evaluate(() => { history.pushState({}, '', '/workspaces'); dispatchEvent(new PopStateEvent('popstate')) })
    await expect(page).toHaveURL(/\/workspaces$/)
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(/\/workspaces$/)
    expect(service.deleted).toEqual([])
  })
})

test.describe('Journey 65 — a link on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  async function expectRevealed(page: Page, name: string) {
    const heading = detail(page).getByRole('heading', { level: 2, name })
    await expect(heading).toBeInViewport()
    await expect(heading).toBeFocused()
  }

  test('opens on the clause, on a reload too', async ({ page }) => {
    await openLibrary(page, 'owner', undefined, `/clauses?clause=${LIABILITY}`)
    await expectRevealed(page, 'Limitation of liability')
    await page.reload()
    await expectRevealed(page, 'Limitation of liability')
  })

  test('Back from a "Used in" document lands on the clause', async ({ page }) => {
    await mockApp(page, 'owner')
    await mockClauses(page)
    await page.route('**/api/v1/clauses/*/variations', (r) => r.fulfill(json({
      variations: [], total_documents: 1, documents: [{ id: uuid(100), title: 'Master agreement', workspace_id: uuid(50) }],
    })))
    await page.goto(`/clauses?clause=${LIABILITY}`)
    await detail(page).getByRole('link', { name: 'Master agreement' }).click()
    await expect(page).toHaveURL(new RegExp(`/documents/${uuid(100)}`))
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`clause=${LIABILITY}`))
    await expectRevealed(page, 'Limitation of liability')
  })

  test('the reveal keeps the status badge and Close in sight, below the top bar', async ({ page }) => {
    const clauses = [row(uuid(1), 'Long clause', { body_text: longWording, ...APPROVED }), ...seed().slice(1)]
    await openLibrary(page, 'owner', clauses)
    await rowButton(page, 'Long clause').click()
    await expectRevealed(page, 'Long clause')
    const bar = page.locator('header').first()
    const barBottom = ((await bar.boundingBox())?.y ?? 0) + ((await bar.boundingBox())?.height ?? 0)
    const badge = detail(page).getByText('Approved').first()
    const close = detail(page).getByRole('button', { name: 'Close' })
    await expect(badge).toBeInViewport()
    expect(await top(badge)).toBeGreaterThanOrEqual(barBottom)
    expect(await top(close)).toBeGreaterThanOrEqual(barBottom)
  })
})
