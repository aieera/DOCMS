// Journey 62 — the layout findings of the 2026-11-04 QA report that only a real browser can show
// (part Q2: dashboard, workspaces, explorer, phone widths). jsdom does no layout, so these measure
// in Chromium what the unit tests pin as markup:
//   #3  the explorer's details pane scrolls as a whole on a short screen (1366x768, 1280x720), the
//       tab band sticky and the preview a strip: the Versions tab's content is reachable. The
//       strip's scaled picture is drawn inside it (review I2).
//   #10 at 360, 390 and 768px no element sticks out past the right edge of the screen (the
//       explorer's command bar folds into "More commands"; the view toggle stays on screen), the
//       dashboard's KPI cards are two across, and the pane is a bottom sheet on a phone.
//   #14 the dashboard chart's value axis is on the right in Arabic.
//
// The rail is left at the stored default, expanded (240px), on every page: since QA #19 the
// workspace page no longer collapses it on arrival, so these widths are measured with the
// narrowest explorer a user gets by default.

import { test, expect, type Page } from '@playwright/test'

import { WS, json, mockApp } from './support/list-pages-mocks'
import { MSA_TITLE, mockExplorer } from './support/explorer-mocks'

const EXPLORER = `/workspaces/${WS.contracts}`

async function openExplorer(page: Page) {
  await mockApp(page, 'owner')
  await mockExplorer(page)
  await page.goto(EXPLORER)
  await expect(page.getByRole('region', { name: 'File explorer' })).toBeVisible()
  await expect(page.getByRole('grid', { name: 'Files' }).getByRole('row', { name: MSA_TITLE })).toBeVisible()
}

/** The search facets behind the dashboard's charts: documents in the last months, states, types, authors. */
async function mockFacets(page: Page) {
  const now = new Date()
  const month = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString()
  await page.route('**/api/v1/search', (r) =>
    r.fulfill(
      json({
        results: [],
        total_count: '42',
        facets: {
          created_at: [
            { value: month(5), count: 4 },
            { value: month(2), count: 30 },
            { value: month(0), count: 8 },
          ],
          lifecycle_state: [
            { value: 'active', count: 30 },
            { value: 'draft', count: 12 },
          ],
          doc_type: [
            { value: 'application/pdf', count: 30 },
            { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', count: 12 },
          ],
          author: [
            { value: 'Alice Mason', count: 25 },
            { value: 'bob@example.com', count: 17 },
          ],
        },
      }),
    ),
  )
}

/**
 * Every rendered element whose right edge is past the screen's, by a short description. An element
 * inside a box that clips it (overflow hidden, or a scroller that is itself on screen) still counts:
 * the finding is that something runs off the page, sideways scroll or not.
 */
function pastTheRightEdge(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const out: string[] = []
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none') continue
      // The visually-hidden pattern (sr-only): a 1px box clipped to nothing.
      if (r.width <= 1 && r.height <= 1) continue
      if (r.right > width + 1) {
        const name = el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? (el.textContent ?? '').trim().slice(0, 40)
        out.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${name}" right=${Math.round(r.right)} > ${width}`)
      }
    }
    return out
  })
}

test.describe('Journey 62 — the details pane on a short screen (QA #3)', () => {
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
  ] as const) {
    test(`at ${width}x${height} the Versions tab's content is reachable by scrolling the pane`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openExplorer(page)
      await page.getByRole('grid', { name: 'Files' }).getByRole('row', { name: MSA_TITLE }).click()
      const pane = page.getByRole('complementary', { name: 'Details' })
      await expect(pane.getByRole('heading', { level: 2, name: MSA_TITLE })).toBeVisible()

      // The preview is a strip on a screen this short.
      const frame = pane.locator('[aria-hidden="true"].bg-muted').first()
      const preview = await frame.boundingBox()
      expect(preview?.height ?? 0, 'the preview is a 64px strip').toBeLessThanOrEqual(65)

      // The scaled-down picture is drawn inside the strip (review I2), not centred on its old
      // 150px row and clipped to its top. The drawn box (transform included) lies in the frame's.
      const { outer, inner } = await frame.evaluate((el) => {
        const box = (r: DOMRect) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })
        return { outer: box(el.getBoundingClientRect()), inner: box(el.firstElementChild!.getBoundingClientRect()) }
      })
      expect(inner.top, 'the picture starts below the strip top').toBeGreaterThanOrEqual(outer.top - 0.5)
      expect(inner.bottom, 'the picture ends above the strip bottom').toBeLessThanOrEqual(outer.bottom + 0.5)
      expect(inner.left, 'the picture starts inside the strip').toBeGreaterThanOrEqual(outer.left - 0.5)
      expect(inner.right, 'the picture ends inside the strip').toBeLessThanOrEqual(outer.right + 0.5)

      await pane.getByRole('tab', { name: 'Versions' }).click()
      const upload = pane.getByRole('button', { name: 'Upload new version' })
      await expect(upload).toBeAttached()

      // The wheel over the preview (not only over the tab body) scrolls the pane.
      const paneBox = (await pane.boundingBox())!
      await page.mouse.move(paneBox.x + paneBox.width / 2, paneBox.y + 40)
      for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 200)

      // The last version row and the upload button are inside the pane and on screen.
      const versions = pane.getByText(/^Version 1\b|^v1\b|Version 1$/).last()
      for (const target of [upload, versions]) {
        await expect(target).toBeVisible()
        const box = (await target.boundingBox())!
        expect(box.y, 'below the pane top').toBeGreaterThanOrEqual(paneBox.y - 1)
        expect(box.y + box.height, 'above the pane bottom').toBeLessThanOrEqual(paneBox.y + paneBox.height + 1)
      }

      // The tab band is still on screen inside the pane after the scroll (it is sticky: with a tab
      // longer than the pane it stays at the pane's top).
      const tabs = (await pane.getByRole('tablist').boundingBox())!
      expect(tabs.y, 'the tab band is inside the pane').toBeGreaterThanOrEqual(paneBox.y - 1)
      expect(tabs.y + tabs.height).toBeLessThanOrEqual(paneBox.y + paneBox.height + 1)
      expect(await pane.getByRole('tablist').evaluate((el) => getComputedStyle(el.parentElement!).position)).toBe('sticky')

      // The page itself did not scroll to get there: the pane did.
      const scrolled = await page.evaluate(() => {
        const heading = document.querySelector('aside[aria-label="Details"] .overflow-y-auto')
        return heading ? heading.scrollTop : -1
      })
      expect(scrolled, 'the pane scrolled').toBeGreaterThan(0)
    })
  }
})

test.describe('Journey 62 — phone and tablet widths (QA #10)', () => {
  for (const width of [360, 390, 768]) {
    test(`at ${width}px nothing on the explorer runs past the right edge, and the view toggle is on screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openExplorer(page)
      await page.evaluate(() => document.fonts.ready)
      expect(await pastTheRightEdge(page)).toEqual([])
      for (const name of ['Details', 'Tiles', 'Details pane']) {
        const box = (await page.getByRole('region', { name: 'File explorer' }).getByRole('button', { name, exact: true }).boundingBox())!
        expect(box.x + box.width, `${name} is on screen`).toBeLessThanOrEqual(width)
      }
      // With a file selected (its More menu joins the bar) the bar still fits.
      await page.getByRole('grid', { name: 'Files' }).getByRole('row', { name: MSA_TITLE }).click()
      expect(await pastTheRightEdge(page)).toEqual([])
    })
  }

  test('at 390px the command bar folds its commands into More commands', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openExplorer(page)
    const bar = page.getByRole('region', { name: 'File explorer' })
    await expect(bar.getByRole('button', { name: 'New folder' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Upload' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Rename' })).toHaveCount(0)
    await bar.getByRole('button', { name: 'More commands' }).click()
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('at 390px the details pane opens as a sheet from the bottom edge', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openExplorer(page)
    await expect(page.getByRole('complementary', { name: 'Details' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Details pane' }).click()
    const sheet = page.getByRole('dialog', { name: 'Details' })
    await expect(sheet).toBeVisible()
    // Once it has slid in, it sits on the bottom edge, full width.
    await expect.poll(async () => {
      const box = (await sheet.boundingBox())!
      return [Math.round(box.y + box.height), Math.round(box.width)]
    }).toEqual([844, 390])
    await expect(sheet.getByRole('complementary', { name: 'Details' })).toBeVisible()
    expect(await pastTheRightEdge(page)).toEqual([])

    // A file's pane in the sheet: no taller than 85% of the screen, its Versions reachable by scrolling it.
    // (Escape until it is gone: the first may only close the tooltip of the button it focused.)
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden({ timeout: 1000 })
    }).toPass()
    await page.getByRole('grid', { name: 'Files' }).getByRole('row', { name: MSA_TITLE }).click()
    await page.getByRole('button', { name: 'Details pane' }).click()
    await expect(sheet.getByRole('heading', { level: 2, name: MSA_TITLE })).toBeVisible()
    expect((await sheet.boundingBox())!.height).toBeLessThanOrEqual(Math.ceil(844 * 0.85) + 1)
    await sheet.getByRole('tab', { name: 'Versions' }).click()
    const upload = sheet.getByRole('button', { name: 'Upload new version' })
    await upload.scrollIntoViewIfNeeded()
    await expect(upload).toBeInViewport()
  })

  for (const width of [360, 390]) {
    test(`at ${width}px the dashboard's KPI cards are two across and nothing runs past the right edge`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await mockApp(page, 'owner')
      await mockFacets(page)
      await page.goto('/')
      const documents = page.getByRole('link', { name: /^Documents: / })
      const tasks = page.getByRole('link', { name: /^Open tasks: / })
      await expect(documents).toBeVisible()
      await expect(tasks).toBeVisible()
      const a = (await documents.boundingBox())!
      const b = (await tasks.boundingBox())!
      expect(Math.round(a.y), 'Documents and Open tasks share a row').toBe(Math.round(b.y))
      expect(a.width).toBeLessThan(width / 2)
      await page.evaluate(() => document.fonts.ready)
      expect(await pastTheRightEdge(page)).toEqual([])
    })
  }

  test('at 390px nothing on the Workspaces page runs past the right edge', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockApp(page, 'owner')
    await page.goto('/workspaces')
    await expect(page.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeVisible()
    await expect(page.getByTestId(/^workspace-card-/).first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await pastTheRightEdge(page)).toEqual([])
  })
})

test.describe('Journey 62 — the dashboard chart in Arabic (QA #14)', () => {
  test('the value axis of Documents added is on the right', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL ?? 'http://localhost:4173' }])
    await mockApp(page, 'owner')
    await mockFacets(page)
    await page.goto('/')
    await page.waitForFunction(() => document.documentElement.dir === 'rtl')
    const chart = page.locator('.recharts-wrapper').first()
    await expect(chart).toBeVisible()
    const at = await page.evaluate(() => {
      const wrapper = document.querySelector('.recharts-wrapper')!.getBoundingClientRect()
      const ticks = Array.from(document.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick text')).map((t) => t.getBoundingClientRect())
      return { mid: wrapper.left + wrapper.width / 2, ticks: ticks.map((t) => t.left) }
    })
    expect(at.ticks.length).toBeGreaterThan(0)
    for (const left of at.ticks) expect(left, 'a value-axis tick sits on the right half').toBeGreaterThan(at.mid)
  })
})
