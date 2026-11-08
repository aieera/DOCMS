// Journey 64 — the Reports page (SP5 §7): the Overview and the Custom report as two tabs of one
// page. What only a real browser shows: the range and the tab in a URL that survives a reload, a
// hidden panel that keeps its result and redraws its chart, the CSV as the bytes that reach the
// disk, and the layout at the widths where it changes.

import { readFileSync } from 'node:fs'

import { expect, test, type Page } from '@playwright/test'
import { format } from 'date-fns'

import { json } from './support/list-pages-mocks'
import { CLASSES, mockReports } from './support/reports-mocks'

const region = (page: Page, name: string) => page.getByRole('region', { name })
const tab = (page: Page, name: string) => page.getByRole('tab', { name })

test.describe('Journey 64 — Reports', () => {
  test('(a) a range changes the lead and the chart, and stays in the URL', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.goto('/reports')
    await expect(page.getByText('How documents move through your workspaces, over the last 12 months.')).toBeVisible()
    const rows = region(page, 'Documents added').getByRole('table').getByRole('row')
    await expect(rows).toHaveCount(13)

    await page.getByRole('combobox', { name: 'Date range' }).click()
    await page.getByRole('option', { name: 'Last 6 months' }).click()
    await expect(page.getByText('How documents move through your workspaces, over the last 6 months.')).toBeVisible()
    await expect(rows).toHaveCount(7)
    await expect(page).toHaveURL(/[?&]range=6m\b/)

    await page.reload()
    await expect(page.getByRole('combobox', { name: 'Date range' })).toHaveText('Last 6 months')
    await expect(rows).toHaveCount(7)
  })

  test('(b) a result survives a trip to the Overview, is not drawn there, and is not run again', async ({ page }) => {
    await mockReports(page, 'owner')
    let runs = 0
    page.on('request', (r) => { if (r.url().endsWith('/analytics/query')) runs += 1 })
    await page.goto('/reports')
    await tab(page, 'Custom report').click()
    await expect(page).toHaveURL(/[?&]tab=custom\b/)
    await page.getByRole('button', { name: 'Documents by class' }).click()
    const table = page.getByTestId('result-table')
    await expect(table).toBeVisible()

    await tab(page, 'Overview').click()
    await expect(region(page, 'Highlights')).toBeVisible()
    await expect(table).toBeHidden()
    await expect(page.getByTestId('run-query')).toBeHidden()

    await tab(page, 'Custom report').click()
    await expect(table).toBeVisible()
    await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible()
    expect(runs).toBe(1)
  })

  test('(b) a run that lands behind the Overview draws its chart when Custom comes back', async ({ page }) => {
    await mockReports(page, 'owner')
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/api/v1/analytics/query', async (r) => {
      await held
      await r.fulfill(json(CLASSES))
    })
    await page.goto('/reports?tab=custom')
    await page.getByRole('button', { name: 'Documents by class' }).click()
    await tab(page, 'Overview').click()
    await expect(region(page, 'Highlights')).toBeVisible()
    release()
    // Landed while hidden: clicking first would let the response arrive with Custom already back.
    await expect(page.getByTestId('result-table')).toBeAttached()

    await tab(page, 'Custom report').click()
    await expect(page.getByTestId('result-table')).toBeVisible()
    await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible()
    const chart = await page.locator('.recharts-responsive-container svg').first().boundingBox()
    expect(chart?.width, 'the chart measured its panel, not the hidden box').toBeGreaterThan(300)
  })

  test('(c) Export CSV saves the Overview, BOM first', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.goto('/reports')
    const button = page.getByRole('button', { name: 'Export CSV' })
    await expect(button).toBeEnabled()
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    expect(download.suggestedFilename()).toBe(`sedoc-overview-12m-${format(new Date(), 'yyyy-MM-dd')}.csv`)
    const bytes = readFileSync(await download.path())
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = bytes.subarray(3).toString('utf8')
    expect(text.startsWith('section,label,value')).toBe(true)
    expect(text.split('\r\n')).toContain('workspace,Contracts,12')
  })

  test('(f) a failed workspaces read raises no toast, on either tab', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.route('**/api/v1/workspaces', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    let reads = 0
    page.on('response', (r) => { if (r.url().endsWith('/api/v1/workspaces')) reads += 1 })
    // Counted at a moment, not with a retrying assertion, which a toast passes by timing out.
    const noToast = async () => {
      await page.waitForTimeout(300)
      expect(await page.locator('[data-sonner-toast]').count()).toBe(0)
    }
    await page.goto('/reports?tab=custom')
    await expect.poll(() => reads, 'the read and its one retry').toBeGreaterThanOrEqual(2)
    await noToast()

    await tab(page, 'Overview').click()
    await expect(region(page, 'Workspace summary').getByRole('button', { name: 'Retry' })).toBeVisible()
    await noToast()
  })

  test('(g) a run that fails behind the Overview says so, and is still there on the way back', async ({ page }) => {
    await mockReports(page, 'owner')
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/api/v1/analytics/query', async (r) => {
      await held
      await r.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    })
    await page.goto('/reports?tab=custom')
    await page.getByRole('button', { name: 'Documents by class' }).click()
    await tab(page, 'Overview').click()
    await expect(region(page, 'Highlights')).toBeVisible()
    release()

    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Query failed' })).toBeVisible()
    await tab(page, 'Custom report').click()
    await expect(page.getByRole('alert').filter({ hasText: 'Query failed' })).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1)
  })

  test('(c) the CSV says what it left out when the facets are down', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.route('**/api/v1/search', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.goto('/reports')
    const button = page.getByRole('button', { name: 'Export CSV' })
    await expect(button).toBeEnabled()
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    const lines = readFileSync(await download.path()).subarray(3).toString('utf8').split('\r\n')
    expect(lines.slice(0, 2)).toEqual(['section,label,value', 'note,drafts,unavailable'])
    expect(lines).toContain('note,documents_added,unavailable')
    expect(lines).toContain('workspace,Contracts,12')
  })

  test('(e) a member gets the Overview, and no call reaches the analytics API', async ({ page }) => {
    const analytics: string[] = []
    page.on('request', (r) => { if (r.url().includes('/api/v1/analytics/')) analytics.push(r.url()) })
    await mockReports(page, 'member')
    await page.goto('/reports?tab=custom')
    await expect(region(page, 'Highlights')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    await expect(page.getByTestId('page-layout').getByRole('tablist')).toHaveCount(0)
    await expect(page.getByTestId('run-query')).toHaveCount(0)
    await expect(page.getByTestId('result-table')).toHaveCount(0)
    expect(analytics).toEqual([])
  })
})

test.describe('Journey 64 — Reports on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('(d) the KPIs stack, the actions wrap, and only the table scrolls sideways', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.goto('/reports')
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()

    const hints = page.getByTestId('kpi-hint')
    await expect(hints).toHaveCount(4)
    const boxes = await Promise.all((await hints.all()).map(async (h) => (await h.boundingBox())!))
    for (const [i, box] of boxes.entries()) {
      expect(box.x, `KPI ${i}`).toBeCloseTo(boxes[0].x, 0)
      if (i > 0) expect(box.y, `KPI ${i}`).toBeGreaterThan(boxes[i - 1].y)
    }

    // The range select fills its row, and Export CSV takes the next.
    const layout = (await page.getByTestId('page-layout').boundingBox())!
    const select = (await page.getByRole('combobox', { name: 'Date range' }).boundingBox())!
    const button = (await page.getByRole('button', { name: 'Export CSV' }).boundingBox())!
    expect(select.width).toBeCloseTo(layout.width, 0)
    expect(button.y).toBeGreaterThan(select.y)

    const table = region(page, 'Workspace summary').getByRole('table')
    await expect(table).toBeVisible()
    const scrollsInside = await table.evaluate((el) => {
      let box: HTMLElement | null = el.parentElement
      while (box && getComputedStyle(box).overflowX !== 'auto') box = box.parentElement
      return !!box && box.scrollWidth > box.clientWidth
    })
    expect(scrollsInside).toBe(true)
    const pageScrolls = await page.evaluate(() => {
      const main = document.querySelector('main')
      return document.documentElement.scrollWidth > window.innerWidth || (!!main && main.scrollWidth > main.clientWidth)
    })
    expect(pageScrolls).toBe(false)
  })
})

test.describe('Journey 64 — the range select on a wide screen', () => {
  test('is 180px wide', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.goto('/reports')
    const select = (await page.getByRole('combobox', { name: 'Date range' }).boundingBox())!
    expect(select.width).toBeCloseTo(180, 0)
  })
})

// The card is narrowest at 1401, where it first shares a row with the Workspace summary and the
// three-segment control takes most of it (T14 review, Minor 1).
test.describe('Journey 64 — the Breakdown header keeps its title whole', () => {
  for (const [width, locale] of [[1181, 'en'], [1194, 'en'], [1280, 'en'], [1401, 'en'], [1440, 'en'], [1194, 'ar'], [1280, 'ar'], [1401, 'ar']] as const) {
    test(`at ${width} in ${locale}`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.context().addCookies([{ name: 'dms_locale', value: locale, url: baseURL! }])
      await mockReports(page, 'owner')
      await page.goto('/reports')
      const heading = page.getByRole('heading', { level: 2, name: locale === 'en' ? 'Breakdown' : 'التوزيع' })
      await expect(heading).toBeVisible()
      const card = heading.locator('xpath=ancestor::section[1]')
      const control = card.getByRole('group').first()
      await expect(control).toBeVisible()

      expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth), 'title not cut off').toBe(true)
      const cardBox = (await card.boundingBox())!
      const controlBox = (await control.boundingBox())!
      expect(controlBox.x, 'control inside the card').toBeGreaterThanOrEqual(cardBox.x)
      expect(controlBox.x + controlBox.width, 'control inside the card').toBeLessThanOrEqual(cardBox.x + cardBox.width)
    })
  }
})
