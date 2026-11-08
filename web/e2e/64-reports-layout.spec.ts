// Journey 64, the Overview's geometry: what only real text and a real table can show. The Workspace
// summary needs 640px, so it shares its row only from 1401; a value label is skipped when it would
// print over the next month's; the Arabic axis runs outward from the bars; long names stay in their
// cards. Each sample was chosen from what the whole-branch review measured.

import { expect, test, type Page } from '@playwright/test'

import { mockReports, mockWorkspaceList } from './support/reports-mocks'

const region = (page: Page, name: string) => page.getByRole('region', { name })

async function locale(page: Page, baseURL: string | undefined, value: 'en' | 'ar') {
  await page.context().addCookies([{ name: 'dms_locale', value, url: baseURL! }])
}

/** Which side-by-side elements of the chart are drawn, once its bars have landed. */
async function chart(page: Page) {
  const svg = page.locator('main .recharts-surface').first()
  await expect(svg.locator('.recharts-bar-rectangle').first()).toBeVisible()
  const boxes = (selector: string) => svg.locator(selector).evaluateAll((nodes) =>
    nodes.map((n) => {
      const r = n.getBoundingClientRect()
      return { left: r.left, right: r.right, text: n.textContent ?? '' }
    }))
  return {
    box: (await svg.boundingBox())!,
    labels: (await boxes('.recharts-label-list text')).sort((a, b) => a.left - b.left),
    ticks: await boxes('.recharts-yAxis .recharts-cartesian-axis-tick-value'),
    bars: await boxes('.recharts-bar-rectangle path'),
  }
}

test.describe('Journey 64 — the Workspace summary fits its card on a laptop', () => {
  for (const [width, sideBySide] of [[1181, false], [1280, false], [1366, false], [1400, false], [1401, true], [1440, true], [1920, true]] as const) {
    test(`at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await mockReports(page, 'owner')
      await page.goto('/reports')
      const table = region(page, 'Workspace summary').getByRole('table')
      await expect(table).toBeVisible()

      const hidden = await table.evaluate((el) => {
        let box: HTMLElement | null = el.parentElement
        while (box && getComputedStyle(box).overflowX !== 'auto') box = box.parentElement
        return box ? box.scrollWidth - box.clientWidth : -1
      })
      expect(hidden, 'none of the table is out of view').toBe(0)
      await expect(table.getByRole('columnheader', { name: /Created/ })).toBeVisible()

      const breakdown = (await region(page, 'Breakdown').boundingBox())!
      const summary = (await region(page, 'Workspace summary').boundingBox())!
      if (sideBySide) expect(summary.y).toBeCloseTo(breakdown.y, 0)
      else expect(summary.y).toBeGreaterThanOrEqual(breakdown.y + breakdown.height)
    })
  }
})

test.describe('Journey 64 — a busy library in Arabic', () => {
  for (const width of [390, 1280, 1440]) {
    test(`keeps labels off each other and ticks off the bars at ${width}`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 900 })
      await locale(page, baseURL, 'ar')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await mockReports(page, 'owner', 'dense')
      await page.goto('/reports')
      const { box, labels, ticks, bars } = await chart(page)

      for (let i = 1; i < labels.length; i += 1) {
        expect(labels[i].left, `«${labels[i - 1].text}» and «${labels[i].text}»`).toBeGreaterThanOrEqual(labels[i - 1].right)
      }
      expect(ticks.length).toBeGreaterThan(0)
      const plotEnd = Math.max(...bars.map((b) => b.right))
      for (const tick of ticks) {
        expect(tick.left, `tick «${tick.text}» off the bars`).toBeGreaterThanOrEqual(plotEnd)
        expect(tick.right, `tick «${tick.text}» inside the chart`).toBeLessThanOrEqual(box.x + box.width)
      }
      // Wide enough for every label from a tablet up; on a phone they give way to the axis and tooltip.
      expect(labels).toHaveLength(width === 390 ? 0 : 12)
    })
  }

  test('draws them on a phone again over six months, where the bands are twice as wide', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await locale(page, baseURL, 'ar')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockReports(page, 'owner', 'dense')
    await page.goto('/reports?range=6m')
    expect((await chart(page)).labels).toHaveLength(6)
  })
})

test.describe('Journey 64 — the dashboard chart in English', () => {
  test('keeps every compact label on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockReports(page, 'owner', 'dense')
    await page.goto('/')
    const { labels, ticks } = await chart(page)
    expect(labels).toHaveLength(12)
    expect(labels.map((l) => l.text)).toContain('1.1K')
    // The axis stays on the left of the bars.
    expect(Math.max(...ticks.map((t) => t.right))).toBeLessThan(labels[0].right)
  })
})

test.describe('Journey 64 — names and numbers that strain a card', () => {
  test('a long unbroken workspace name stays inside Highlights', async ({ page }) => {
    await page.setViewportSize({ width: 1181, height: 900 })
    await mockReports(page, 'owner')
    await mockWorkspaceList(page, [
      { name: `Contracts${'x'.repeat(70)}`, document_count: '40' },
      { name: `Legal${'y'.repeat(70)}`, document_count: '0' },
    ])
    await page.goto('/reports')
    const card = region(page, 'Highlights')
    const lines = card.getByRole('listitem').last().locator('p')
    await expect(lines).toHaveCount(2)
    const edge = (await card.boundingBox())!
    for (const line of await lines.all()) {
      const box = (await line.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width)
      expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing runs past the line').toBe(true)
    }
  })

  test('sixty workspaces leave the Breakdown card its own height', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockReports(page, 'owner')
    await mockWorkspaceList(page, Array.from({ length: 60 }, (_, i) => ({ name: `Workspace ${i}`, document_count: String(60 - i) })))
    await page.goto('/reports')
    await expect(region(page, 'Workspace summary').getByRole('row')).toHaveCount(61)
    const breakdown = (await region(page, 'Breakdown').boundingBox())!
    const summary = (await region(page, 'Workspace summary').boundingBox())!
    expect(summary.height).toBeGreaterThan(2000)
    expect(breakdown.height).toBeLessThan(600)
  })
})
