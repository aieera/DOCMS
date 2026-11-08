// Journey 64, Print and PDF: what a person pressing PDF gets, read back out of the file Chromium
// writes (the page is a viewport-high scroll box, so before the print stylesheet the file stopped at
// the fold and held the shell and the builder). The stylesheet is scoped to Reports and stays
// loaded after it, so the last journey prints another page straight after.

import { expect, test, type Page } from '@playwright/test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

import { json } from './support/list-pages-mocks'
import { mockReports, mockWorkspaceList } from './support/reports-mocks'

/** The file Chromium prints from this page: each page's text, in reading order. */
async function printed(page: Page, options: Parameters<Page['pdf']>[0] = { format: 'A4' }): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(await page.pdf(options)), useSystemFonts: true }).promise
  const pages: string[] = []
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const content = await (await pdf.getPage(n)).getTextContent()
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '))
  }
  return pages
}

/** What must not reach the paper: the shell, the tabs, the header actions and the builder. */
const SCREEN_ONLY = ['Dashboard', 'Export CSV', 'Save report', 'Run query', 'Saved reports', 'Group by', 'Custom report']

const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => [`class-${String(i + 1).padStart(3, '0')}`, n - i])

async function customResult(page: Page, rows: number) {
  await mockReports(page, 'owner')
  await page.route('**/api/v1/analytics/query', (r) => r.fulfill(json({ columns: ['document_class', 'count'], rows: rowsOf(rows) })))
  await page.goto('/reports?tab=custom')
  await page.getByRole('button', { name: 'Documents by class' }).click()
  await expect(page.getByTestId('result-table').getByRole('row')).toHaveCount(rows + 1)
  await expect(page.locator('main .recharts-bar-rectangle').first()).toBeVisible()
}

test.describe('Journey 64 — Print and PDF', () => {
  test('the Custom report prints its chart and every row, over as many pages as it takes', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await customResult(page, 120)
    const pages = await printed(page)
    expect(pages.length).toBeGreaterThan(1)
    const text = pages.join(' ')
    for (const [name] of rowsOf(120)) expect(text).toContain(name)
    expect(text).toContain('Reports')
    for (const word of SCREEN_ONLY) expect(text, word).not.toContain(word)
  })

  test('the Custom report prints whole in landscape, where the screen layout has two columns', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await customResult(page, 40)
    const text = (await printed(page, { format: 'A4', landscape: true })).join(' ')
    for (const [name] of rowsOf(40)) expect(text).toContain(name)
    for (const word of SCREEN_ONLY) expect(text, word).not.toContain(word)
  })

  test('the Overview prints every card and the whole workspace table', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockReports(page, 'owner')
    await mockWorkspaceList(page, Array.from({ length: 60 }, (_, i) => ({ name: `Workspace-${i}`, document_count: String(60 - i) })))
    await page.goto('/reports')
    await expect(page.getByRole('region', { name: 'Workspace summary' }).getByRole('row')).toHaveCount(61)
    await expect(page.locator('main .recharts-bar-rectangle').last()).toBeVisible()

    const pages = await printed(page)
    expect(pages.length).toBeGreaterThan(1)
    const text = pages.join(' ')
    for (const card of ['Documents added', 'Highlights', 'Breakdown', 'Workspace summary']) expect(text).toContain(card)
    for (let i = 0; i < 60; i += 1) expect(text).toContain(`Workspace-${i}`)
    for (const word of SCREEN_ONLY) expect(text, word).not.toContain(word)
    expect(pages.filter((p) => p.includes('Created')).length, 'the header repeats, sort controls included').toBeGreaterThan(1)
  })

  test('reads on paper in the dark theme: light text would vanish on white', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await customResult(page, 3)
    await page.emulateMedia({ media: 'print' })
    const ink = () => page.evaluate(() => [
      getComputedStyle(document.querySelector('h1')!).color,
      getComputedStyle(document.querySelector('[data-testid="result-table"] td')!).color,
    ])
    const onLight = await ink()
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    expect(await ink()).toEqual(onLight)
  })

  test('leaves other pages to print as they did, after Reports has been open', async ({ page }) => {
    await mockReports(page, 'owner')
    await page.goto('/reports')
    await expect(page.getByRole('region', { name: 'Highlights' })).toBeVisible()
    await page.getByRole('link', { name: 'Workspaces', exact: true }).first().click()
    await expect(page).toHaveURL(/\/workspaces$/)
    await expect(page.locator('.print-report')).toHaveCount(0)

    await page.emulateMedia({ media: 'print' })
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await expect(page.getByRole('banner')).toBeVisible()
    expect(await page.locator('main').evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
  })
})
