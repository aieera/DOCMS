// Journey 61 — the document viewer (SP4): `/workspaces/$ws/documents/$doc` on a real three-page PDF
// (e2e/support/pdfFixture.ts) drawn by pdf.js, with every API call mocked (e2e/support/viewerMocks.ts).
// It walks the header's actions, the pages (thumbnails, keys, deep links), zoom, the two copies,
// find, Submit for approval and the panel toggles. The screenshots of the SP4 hand-back are taken
// here too, behind SP4_SCREENSHOTS, so the pictures show what the journey exercised.

import { test, expect, type Page } from '@playwright/test'

import { forceDark, scan } from './support/axe'
import { settle } from './support/ready'
import { expectViewerReady, mockViewer, pageRegion, VIEWER, viewerPath, type ViewerMockOptions } from './support/viewerMocks'

async function openViewer(page: Page, opts: ViewerMockOptions = {}, search = '') {
  const mock = await mockViewer(page, opts)
  await page.goto(viewerPath(search))
  await expectViewerReady(page, opts.wm === 'ready' && !search.includes('copy=original') ? 'watermarked' : 'original')
  return mock
}

test.describe('Journey 61 — document viewer', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('header actions', async ({ page }) => {
    const mock = await openViewer(page)
    const header = page.getByTestId('viewer-header')

    // Share opens the share dialog; Escape closes it.
    await header.getByRole('button', { name: 'Share' }).click()
    const share = page.getByRole('dialog')
    await expect(share).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(share).toBeHidden()

    // Download is a button, not a link to the /versions/{vid}/download alias (DEF-12): the click
    // mints a fresh signed URL (/storage/downloads) and the browser downloads what that URL names
    // (the decrypt-stream route here), under the document's title. A browser download bypasses
    // Playwright's routing, so its bytes come from the preview server, not the fixture: the URL it
    // followed is the proof, not the file.
    const download = header.getByTestId('action-download')
    await expect(download).toHaveJSProperty('tagName', 'BUTTON')
    await expect(download).not.toHaveAttribute('href', /.*/)
    const minted = mock.signedUrlRequests.length
    const saved = page.waitForEvent('download')
    await download.click()
    const file = await saved
    expect(mock.signedUrlRequests.length).toBe(minted + 1)
    expect(new URL(file.url()).pathname).toBe(`/api/v1/documents/${VIEWER.document}/versions/${VIEWER.version}/decrypt-stream`)
    expect(file.suggestedFilename().startsWith(VIEWER.title)).toBe(true)
    await file.cancel()

    // More lists Compare with… (the viewer's own addition to the document actions).
    await header.getByRole('button', { name: 'More actions' }).click()
    await expect(page.getByRole('menuitem', { name: 'Compare with…' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
  })

  test('pages by thumbnails and keys', async ({ page }) => {
    await openViewer(page)
    const pages = page.getByRole('navigation', { name: 'Pages' })
    await expect(pages.getByRole('button', { name: 'Page 1', exact: true })).toHaveAttribute('aria-current', 'page')

    await pages.getByRole('button', { name: 'Page 3', exact: true }).click()
    await expect(pageRegion(page)).toHaveAccessibleName('Page 3 of 3')
    await expect(pages.getByRole('button', { name: 'Page 3', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page).toHaveURL(/[?&]page=3\b/)

    // The canvas holds the focus; PageUp at the top of a page goes to the previous page.
    const region = pageRegion(page)
    await region.focus()
    await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBe(0)
    await page.keyboard.press('PageUp')
    await expect(pageRegion(page)).toHaveAccessibleName('Page 2 of 3')
    await expect(pageRegion(page)).toBeFocused()
  })

  test('deep link', async ({ page }) => {
    await openViewer(page, {}, '?page=2')
    await expect(pageRegion(page)).toHaveAccessibleName('Page 2 of 3')

    // Past the end: the last page, and the link says so (in place, so Back still leaves the viewer).
    await page.goto(viewerPath('?page=9'))
    await expectViewerReady(page)
    await expect(pageRegion(page)).toHaveAccessibleName('Page 3 of 3')
    await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('3')

    await page.goto(viewerPath('?tab=analysis'))
    await expect(page.getByRole('tab', { name: 'Analysis' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('complementary', { name: 'Document information' })).toBeVisible()
  })

  test('zoom bounds', async ({ page }) => {
    await openViewer(page)
    const zoomIn = page.getByRole('button', { name: 'Zoom in' })
    // 100 → 125 → 150 → 200; the fourth click lands on a control that can no longer act. It is
    // unavailable, not disabled (PF-13), so Playwright counts it as not enabled: `force` clicks it
    // anyway, to show the click does nothing.
    for (let i = 0; i < 3; i++) await zoomIn.click()
    await expect(zoomIn).toHaveAttribute('aria-disabled', 'true')
    await zoomIn.click({ force: true })
    await expect(page.getByRole('button', { name: 'Reset zoom, 200%' })).toBeVisible()
    // It keeps the focus the click gave it.
    await expect(zoomIn).toBeFocused()
    await expectViewerReady(page)

    // And the other end: 50% (200 → 150 → 125 → 100 → 75 → 50).
    const zoomOut = page.getByRole('button', { name: 'Zoom out' })
    for (let i = 0; i < 5; i++) await zoomOut.click()
    await expect(page.getByRole('button', { name: 'Reset zoom, 50%' })).toBeVisible()
    await expect(zoomOut).toHaveAttribute('aria-disabled', 'true')
    await expect(zoomOut).toBeFocused()
  })

  test('copies', async ({ page }) => {
    await openViewer(page, { wm: 'ready' })
    // A ready watermarked copy is the default; its page is the server's raster.
    await expect(page.getByTestId('pdf-mode-watermarked')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('wm-page').locator('img')).toBeVisible()

    await page.getByTestId('pdf-mode-original').click()
    await expect(page.getByTestId('pdf-mode-original')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('pdf-mode-watermarked')).toHaveAttribute('aria-pressed', 'false')
    await expectViewerReady(page)
    await expect(page).toHaveURL(/[?&]copy=original\b/)
  })

  test('find', async ({ page }) => {
    await openViewer(page)
    await page.getByRole('button', { name: 'Find in document' }).click()
    const bar = page.getByTestId('find-bar')
    await expect(bar).toBeVisible()
    await bar.locator('input').fill('Bravo')
    await expect(bar.getByTestId('find-status')).toHaveText('1 of 1')
    // The match is on page 2: the viewer turns to it and marks it on the text layer.
    await expect(pageRegion(page)).toHaveAccessibleName('Page 2 of 3')
    await expect(pageRegion(page).locator('mark[data-current="true"]')).toHaveText('Bravo')
  })

  test('submit', async ({ page }) => {
    const mock = await openViewer(page, { lifecycle: 'draft' })
    const header = page.getByTestId('viewer-header')
    await expect(header.getByTestId('lifecycle-badge')).toHaveText('Draft')

    await header.getByRole('button', { name: 'Submit for approval' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Submit for approval?' })
    await expect(dialog).toBeVisible()
    // A workflow is required: nobody would be asked to approve without one.
    await expect(dialog.getByRole('button', { name: 'Submit for approval' })).toBeDisabled()
    await dialog.getByRole('combobox', { name: 'Approval workflow' }).click()
    await page.getByRole('option', { name: 'Contract review' }).click()
    await dialog.getByRole('button', { name: 'Submit for approval' }).click()
    await expect(dialog).toBeHidden()

    expect(mock.lifecycleBodies).toEqual([{ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' }])
    // The refetched document is In review: the same button now says so and cannot act.
    const submitted = header.getByRole('button', { name: 'Submitted for approval' })
    await expect(submitted).toHaveAttribute('aria-disabled', 'true')
    await expect(header.getByTestId('lifecycle-badge')).toHaveText('In review')
    // A click on it (forced: it is unavailable, so not "enabled") opens nothing and sends nothing.
    await submitted.click({ force: true })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(mock.lifecycleBodies).toHaveLength(1)
  })

  test('panel toggles', async ({ page }) => {
    await openViewer(page)
    await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Document information' })).toBeVisible()

    const thumbs = page.getByRole('button', { name: 'Page thumbnails' })
    await thumbs.click()
    await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0)
    await expect(thumbs).toHaveAttribute('aria-pressed', 'false')

    const info = page.getByRole('button', { name: 'Document information panel' })
    await info.click()
    await expect(page.getByRole('complementary', { name: 'Document information' })).toHaveCount(0)
    await expect(info).toHaveAttribute('aria-pressed', 'false')

    // Both come back.
    await thumbs.click()
    await info.click()
    await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Document information' })).toBeVisible()
  })
})

// ---- Screenshots for the SP4 hand-back --------------------------------------
//
// SP4_SCREENSHOTS=1 … npx playwright test e2e/61-document-viewer.spec.ts -g screenshots
//
// The first screen (a draft with a ready watermarked copy, the original shown so pdf.js draws real
// text) at 1440 (thumbnails, viewer, inspector), 1180 (presence hidden, labels collapse) and 390
// (stacked, the page scrolls as one; a second picture scrolled to the inspector), in light, dark
// (`.dark`) and Arabic RTL; then a few states at
// 1440: Text mode with find marks, PDF find with the current match ringed, Redaction mode with the
// review queue, and the watermarked copy in dark.

const ASSETS = '../docs/superpowers/plans/assets/2026-10-27-redesign-sp4'
const SHOT_WIDTHS = [1440, 1180, 390] as const
const SHOT_MODES = ['light', 'dark', 'rtl'] as const

async function prepare(page: Page, width: number, mode: (typeof SHOT_MODES)[number]) {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
  if (mode === 'rtl') {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
  }
}

// Each picture is also an axe scan of the state it shows (WCAG 2.0/2.1 A and AA, any violation fails).
async function shoot(page: Page, name: string, dark: boolean) {
  if (dark) await forceDark(page)
  await settle(page)
  await scan(page, `screenshot ${name}`)
  await page.screenshot({ path: `${ASSETS}/${name}.png` })
}

test.describe('Journey 61 — screenshots', () => {
  test.skip(!process.env.SP4_SCREENSHOTS, 'SP4_SCREENSHOTS is not set')

  for (const width of SHOT_WIDTHS) {
    for (const mode of SHOT_MODES) {
      test(`screenshots: viewer ${width} ${mode}`, async ({ page }) => {
        await prepare(page, width, mode)
        await mockViewer(page, { lifecycle: 'draft', wm: 'ready' })
        await page.goto(viewerPath('?copy=original'))
        if (mode === 'rtl') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        await expect(page.getByRole('heading', { level: 1, name: VIEWER.title })).toBeVisible()
        const frame = page.getByTestId('page-frame')
        await expect(frame.locator('canvas')).toBeVisible()
        await expect(frame).not.toHaveAttribute('aria-busy', 'true')
        if (width > 1100) await expect(page.getByRole('navigation').locator('img, canvas')).toHaveCount(3)
        await shoot(page, `viewer-${width}-${mode}`, mode === 'dark')
        if (width < 600) {
          // Stacked: the inspector follows the page, and the shell's <main> scrolls them as one.
          await page.getByRole('complementary').evaluate((el) => el.scrollIntoView({ block: 'start' }))
          await shoot(page, `viewer-${width}-${mode}-inspector`, false)
        }
      })
    }
  }

  test('screenshots: states at 1440', async ({ page }) => {
    await prepare(page, 1440, 'light')
    await mockViewer(page, { wm: 'ready' })

    // Text mode, find open on a word that appears on two pages.
    await page.goto(viewerPath('?mode=text'))
    await expect(page.getByText('Charlie: termination')).toBeVisible()
    await page.getByRole('button', { name: 'Find in document' }).click()
    await page.getByTestId('find-bar').locator('input').fill('agreement')
    await expect(page.getByTestId('find-status')).toHaveText(/ of /)
    await shoot(page, 'viewer-1440-text-find-light', false)

    // PDF find with the current match ringed, on the original copy.
    await page.goto(viewerPath('?copy=original'))
    await expectViewerReady(page)
    await page.getByRole('button', { name: 'Find in document' }).click()
    await page.getByTestId('find-bar').locator('input').fill('fees')
    await expect(pageRegion(page).locator('mark[data-current="true"]')).toBeVisible()
    await shoot(page, 'viewer-1440-find-light', false)

    // Redaction mode: the band (drawn redaction off, BB-410) and the Compliance tab's queue.
    await page.goto(viewerPath('?mode=redact'))
    await expectViewerReady(page)
    await expect(page.getByText('Redaction mode.')).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
    await shoot(page, 'viewer-1440-redact-light', false)

    // The watermarked copy (the server's raster stand-in) and the dark theme.
    await page.goto(viewerPath())
    await expectViewerReady(page, 'watermarked')
    await shoot(page, 'viewer-1440-watermarked-dark', true)
  })
})
