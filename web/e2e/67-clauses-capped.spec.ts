// Journey 67: a library bigger than the service's page. The first read holds the 200 most recently
// updated clauses; a jurisdiction or a tag goes to the service, which answers it exactly. The mock is
// `clauses_handler.go` as measured on a real Postgres (see `listAnswer`).

import { test, expect, type Page } from '@playwright/test'

import { APPROVED, mockClauses, row, uuid, type ClauseRow } from './support/clauses-mocks'
import { mockApp } from './support/list-pages-mocks'

/**
 * 250 clauses, newest first. Inside the loaded 200: `US` and a tag `recent`. Beyond them: ten in
 * `DE` (three approved), one of them on Frankfurt; five more `US`; thirty-five with no jurisdiction.
 */
function library(): ClauseRow[] {
  const recent = Array.from({ length: 200 }, (_, i) =>
    row(uuid(i + 1), `Recent ${i + 1}`, { jurisdiction: 'US', tags: ['recent'] }))
  const de = Array.from({ length: 10 }, (_, i) =>
    row(uuid(300 + i), `German ${i + 1}`, {
      jurisdiction: 'DE', tags: ['venue'], ...(i < 3 ? APPROVED : {}),
      body_text: i === 4 ? 'Courts of Frankfurt apply.' : 'Courts apply.',
    }))
  const olderUs = Array.from({ length: 5 }, (_, i) => row(uuid(400 + i), `Older American ${i + 1}`, { jurisdiction: 'US', tags: ['recent'] }))
  const none = Array.from({ length: 35 }, (_, i) => row(uuid(500 + i), `Unplaced ${i + 1}`, { jurisdiction: '' }))
  return [...recent, ...de, ...olderUs, ...none]
}

async function open(page: Page, path = '/clauses') {
  await mockApp(page, 'owner')
  const service = await mockClauses(page, library())
  await page.goto(path)
  return service
}

const rows = (page: Page) => page.locator('[data-clause-id]')
/** The result line, without the U+2068/U+2069 `isolate()` puts round its figures. */
const summaryOf = async (page: Page) =>
  ((await page.getByTestId('result-summary').textContent()) ?? '').replace(/[\u2068\u2069]/g, '')
const NOTE = /Filter lists, status and their counts cover up to 200 clauses/
const CAPPED_EMPTY = 'No match in the clauses checked'

test.describe('Journey 67 — a capped library', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a link to a jurisdiction beyond the loaded rows finds them, and the counts agree', async ({ page }) => {
    const service = await open(page, '/clauses?jurisdiction=DE')
    await expect(rows(page)).toHaveCount(10)
    expect(service.reads).toContain('?jurisdiction=DE&limit=200')
    await expect(page.getByTestId('result-summary')).toContainText('10 clauses')
    await expect(page.getByTestId('clause-segment-all')).toContainText('10')
    await expect(page.getByTestId('clause-segment-approved')).toContainText('3')
    await expect(page.getByTestId('clause-segment-draft')).toContainText('7')
    await expect(page.getByText(NOTE)).toBeVisible()

    // Status stays on the client, over those rows.
    await page.getByTestId('clause-segment-approved').click()
    await expect(rows(page)).toHaveCount(3)
    expect(service.reads.some((read) => read.includes('status'))).toBe(false)
  })

  test('a value with recent and older rows shows them all; the nav still counts the loaded rows, and says so', async ({ page }) => {
    await open(page)
    await expect(rows(page)).toHaveCount(200)
    await expect(page.getByTestId('clause-nav-jurisdiction-US')).toContainText('200')
    await page.getByTestId('clause-nav-jurisdiction-US').click()
    await expect.poll(() => summaryOf(page)).toContain('200 of 205 clauses')
    await expect(page.getByTestId('clause-segment-all')).toContainText('200')
    await expect(page.getByTestId('clause-nav-jurisdiction-US')).toContainText('200')
    await expect(page.getByText(NOTE)).toBeVisible()
  })

  test('a tag goes to the service, with a jurisdiction beside it', async ({ page }) => {
    const service = await open(page, '/clauses?jurisdiction=DE&tag=venue')
    await expect(rows(page)).toHaveCount(10)
    expect(service.reads).toContain('?jurisdiction=DE&tag=venue&limit=200')
  })

  test('a filter that holds nothing is plainly "No clauses match"', async ({ page }) => {
    await open(page, '/clauses?jurisdiction=XX')
    await expect(page.getByRole('heading', { name: 'No clauses match' })).toBeVisible()
    await expect(page.getByText(CAPPED_EMPTY)).toHaveCount(0)
  })

  test('a partial word in a filter is found among the filter\'s rows', async ({ page }) => {
    await open(page, '/clauses?jurisdiction=DE')
    await expect(rows(page)).toHaveCount(10)
    await page.getByRole('searchbox', { name: 'Search clauses' }).fill('frankf')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toHaveText('German 5')
  })

  test('with no filter a partial word cannot reach older clauses and the empty state says so; the whole word can', async ({ page }) => {
    await open(page)
    await expect(rows(page)).toHaveCount(200)
    const search = page.getByRole('searchbox', { name: 'Search clauses' })
    await search.fill('frankf')
    await expect(page.getByRole('heading', { name: CAPPED_EMPTY })).toBeVisible()
    await expect(page.getByText(/an older clause may still match/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'No clauses match' })).toHaveCount(0)

    await search.fill('frankfurt')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toHaveText('German 5')
  })

  test('"No jurisdiction" stays on the client: nothing goes to the service, and the empty state says what it covered', async ({ page }) => {
    const service = await open(page, '/clauses?jurisdiction=__none__')
    await expect(page.getByRole('heading', { name: CAPPED_EMPTY })).toBeVisible()
    expect(service.reads.some((read) => read.includes('__none__'))).toBe(false)
  })

  test('the service filters a value as stored, so a clause beyond the 200 opens from the filter\'s list', async ({ page }) => {
    await open(page, '/clauses?jurisdiction=DE')
    await rows(page).filter({ hasText: 'German 2' }).click()
    await expect(page.getByTestId('clause-detail').getByRole('heading', { level: 2, name: 'German 2' })).toBeVisible()
    await page.getByTestId('clause-detail').getByRole('button', { name: 'Revoke approval' }).click()
    await expect(page.getByTestId('clause-segment-approved')).toContainText('2')
  })
})

/** 250 clauses in `DE`, half approved, behind 200 newer ones in `US`. */
function bigGerman(): ClauseRow[] {
  const recent = Array.from({ length: 200 }, (_, i) => row(uuid(i + 1), `Recent ${i + 1}`, { jurisdiction: 'US' }))
  const de = Array.from({ length: 250 }, (_, i) => row(uuid(1000 + i), `German ${i + 1}`, { jurisdiction: 'DE', ...(i % 2 ? APPROVED : {}) }))
  return [...recent, ...de]
}

test.describe('Journey 67 — a filter that holds more than one read', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  async function openBig(page: Page, path: string) {
    await mockApp(page, 'owner')
    await mockClauses(page, bigGerman())
    await page.goto(path)
  }

  test('says how many it holds and how many are listed, and the segments stay with the listed rows', async ({ page }) => {
    await openBig(page, '/clauses?jurisdiction=DE')
    await expect(rows(page)).toHaveCount(200)
    await expect.poll(() => summaryOf(page)).toContain('200 of 250 clauses')
    await expect(page.getByTestId('clause-segment-all')).toContainText('200')
    await expect(page.getByTestId('clause-segment-approved')).toContainText('100')
    await expect(page.getByTestId('clause-segment-draft')).toContainText('100')
    await expect(page.getByText(NOTE)).toBeVisible()
  })

  test('with a status pressed it counts within the listed rows, and never sets them against the 250', async ({ page }) => {
    await openBig(page, '/clauses?jurisdiction=DE')
    await expect(rows(page)).toHaveCount(200)
    await page.getByTestId('clause-segment-approved').click()
    await expect(rows(page)).toHaveCount(100)
    await expect.poll(() => summaryOf(page)).toContain('100 of the 200 listed')
    await expect(page.getByTestId('result-summary')).not.toContainText('250')
  })

  test('the bare library says the same', async ({ page }) => {
    await openBig(page, '/clauses')
    await expect(rows(page)).toHaveCount(200)
    await expect.poll(() => summaryOf(page)).toContain('200 of 450 clauses')
  })

  for (const locale of ['en', 'ar'] as const) {
    test(`the longer figure and Clear filters stay in the pane at 901 (${locale})`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 901, height: 800 })
      if (locale === 'ar') await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
      await openBig(page, '/clauses?jurisdiction=DE&status=approved')
      await expect(rows(page)).toHaveCount(100)
      await expect.poll(() => summaryOf(page)).toContain(locale === 'ar' ? '100 من 200 معروضة' : '100 of the 200 listed')
      const summary = await page.getByTestId('result-summary').boundingBox()
      const list = await page.getByTestId('clause-list-scroll').boundingBox()
      if (!summary || !list) throw new Error('not on screen')
      expect(summary.x).toBeGreaterThanOrEqual(list.x)
      expect(summary.x + summary.width).toBeLessThanOrEqual(list.x + list.width)
    })
  }

  test('reads in Arabic, with the noun agreeing with the total', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
    await openBig(page, '/clauses?jurisdiction=DE')
    await expect(rows(page)).toHaveCount(200)
    await expect.poll(() => summaryOf(page)).toContain('200 من أصل 250 بندًا')
  })
})

test('the note reads in Arabic too', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
  await open(page)
  await expect(page.getByRole('note')).toContainText('الأحدث تحديثًا')
  await expect(page.getByRole('note')).toContainText('بكلمة كاملة')
})
