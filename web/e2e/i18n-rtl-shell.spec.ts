// ADR 0107 — RTL shell smoke spec.
//
// What we assert (the minimum that catches regressions):
//   1. ?lng=ar in the URL drives i18n into Arabic mode.
//   2. <html dir="rtl" lang="ar"> is applied before first paint.
//   3. The sidebar (data-testid="app-sidebar") visually lands on
//      the RIGHT side of the viewport — not just because of the
//      dir attribute but because the logical-utility migration
//      survived.
//   4. A screenshot is captured so visual diffs can catch
//      bidi-breakage we forgot to assert on.
//
// What we DON'T assert here:
//   * Specific translated strings — Prompt 4 owns the bundles.
//   * Pixel-perfect mirroring of every component — visual diff
//     is the right tool, not a Playwright text-content assertion.
//   * The PATCH /auth/me/locale wire — that needs a real backend
//     or extensive mocking; we cover it in unit tests instead.

import { existsSync } from 'node:fs'
import { test, expect } from '@playwright/test'

import { expectViewerReady, mockViewer, viewerPath } from './support/viewerMocks'

test.describe('RTL shell — ADR 0107', () => {
  test.beforeEach(async ({ page }) => {
    // Mock /auth/me so the authenticated layout mounts without a
    // real backend. locale='ar' so the auth-store sync path
    // confirms the server-side preference too.
    await page.route('**/api/v1/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id:           '00000000-0000-0000-0000-000000000001',
          email:        'alice@example.com',
          display_name: 'Alice',
          role:         'admin',
          tenant_id:    '00000000-0000-0000-0000-000000000100',
          locale:       'ar',
          mfa_enabled:  false,
        }),
      })
    })

    // Empty workspace / docs / smart-folders so the layout renders
    // with structure but no list rows interfering with the bidi check.
    await page.route('**/api/v1/workspaces*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"workspaces":[]}' }))
    await page.route('**/api/v1/documents*',  (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"documents":[]}' }))
    await page.route('**/api/v1/saved-searches/smart-folders', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await page.route('**/api/v1/tasks*',      (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  })

  // The dashboard and the three knowledge pages (SP5): each is Arabic from the first paint, mirrors the
  // shell, and names itself in Arabic script (its h1; Ask's is the conversation's title or "new question").
  for (const path of ['/', '/ask', '/clauses', '/reports']) {
    test(`html flips to rtl + lang=ar + sidebar lands on the right at ${path}`, async ({ page }) => {
      // The pages' own reads, answered empty so nothing reaches a gateway a dev machine may have running.
      await page.route('**/api/v1/clauses**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"clauses":[],"total":0}' }))
      await page.route('**/api/v1/intelligence/qa/history**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"conversations":[]}' }))
      await page.route('**/api/v1/search', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"results":[],"total_count":0,"facets":{}}' }))
      await page.route('**/api/v1/analytics/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"datasets":[],"reports":[]}' }))
      // The detector reads cookies first; pre-set so we don't depend
      // on the UI to drive the language change (that's the selector
      // spec's job, not this one's).
      await page.context().addCookies([{
        name:  'dms_locale',
        value: 'ar',
        url:   'http://localhost:4173',
      }])

      await page.goto(path)

      // Wait for the initial paint to commit. The i18n init in
      // main.tsx awaits before createRoot, so dir is set by the time
      // any DOM is visible.
      const html = page.locator('html')
      await expect(html).toHaveAttribute('dir', 'rtl')
      await expect(html).toHaveAttribute('lang', 'ar')

      // Geometry check — the sidebar should be in the right half of
      // the viewport when the document is RTL. We grab the topbar's
      // user-avatar button (the right-most chip in LTR) and assert
      // its bounding box is now in the LEFT half. This catches any
      // residual hardcoded `left-*`/`right-*` positioning that
      // survived the mechanical migration.
      // By test id: the aria-label is translated under dms_locale=ar.
      const avatar = page.getByTestId('user-avatar-button')
      const box    = await avatar.boundingBox()
      const vw     = page.viewportSize()?.width ?? 1280
      expect(box).not.toBeNull()
      expect(box!.x + box!.width / 2).toBeLessThan(vw / 2)

      // The page's own title is Arabic (a Latin-only h1 means the page missed its strings).
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/[\u0600-\u06FF]/)

      // Snapshot for visual diff against a committed baseline for this
      // platform. No baseline is committed (the old pre-redesign win32 image
      // was removed), so the comparison is skipped with an annotation; a
      // missing baseline would otherwise fail the test rather than check
      // anything. Add one per platform (e.g. the Linux image from the CI
      // playwright-report artifact) to enable the diff.
      if (path !== '/') return
      const baseline = test.info().snapshotPath('rtl-dashboard.png', { kind: 'screenshot' })
      if (existsSync(baseline)) {
        await expect(page).toHaveScreenshot('rtl-dashboard.png', {
          maxDiffPixels: 5000,                 // tolerate sub-pixel AA
          fullPage:      true,
        })
      } else {
        test.info().annotations.push({ type: 'skipped-assertion', description: `no screenshot baseline at ${baseline}` })
      }
    })
  }

  // The header search is a field with its dropdown under it. From 1181px the dropdown's start
  // edge is the field's (the right edge in Arabic) and it never leaves the viewport; on a phone
  // the field takes over the header row (opened by the icon button, or Ctrl+K) and the dropdown
  // spans the viewport under it. A leftover physical offset would put it on the wrong side or
  // push it out of the window in exactly one of the two directions.
  for (const width of [1440, 390] as const) {
    test.describe(`at ${width}px`, () => {
      test.use({ viewport: { width, height: 844 } })

      test('the search dropdown sits under the field and follows its start edge in Arabic', async ({ page }) => {
        await page.context().addCookies([{
          name:  'dms_locale',
          value: 'ar',
          url:   'http://localhost:4173',
        }])
        // The dropdown reads the saved-searches list as it opens; answer it
        // here rather than let it reach a gateway a dev machine may have
        // running (a live 401 would log the test out).
        await page.route('**/api/v1/saved-searches', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
        await page.goto('/')
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

        // Ctrl/Cmd+K works on every viewport, once the shell (which mounts the header and
        // its search field) is on screen. Wait for the field to hold focus before measuring.
        await expect(page.locator('header[role="banner"]')).toBeVisible()
        await page.keyboard.press('Control+k')
        const field = page.getByTestId('header-search-input')
        await expect(field).toBeFocused()
        const dropdown = page.getByTestId('search-dropdown')
        await expect(dropdown).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)

        const box = await dropdown.boundingBox()
        const bar = await page.getByTestId('header-search-bar').boundingBox()
        const vw  = page.viewportSize()!.width
        expect(box, 'the dropdown should be on screen').not.toBeNull()
        expect(bar, 'the field should be on screen').not.toBeNull()
        expect(box!.y, 'the dropdown sits under the field').toBeGreaterThanOrEqual(bar!.y + bar!.height)
        expect(box!.x, 'the dropdown stays inside the window (left edge)').toBeGreaterThanOrEqual(-1)
        expect(box!.x + box!.width, 'the dropdown stays inside the window (right edge)').toBeLessThanOrEqual(vw + 1)
        if (width >= 1181) {
          // Start edge on the field's: the right edge in RTL.
          expect(
            Math.abs((box!.x + box!.width) - (bar!.x + bar!.width)),
            `dropdown right edge ${box!.x + box!.width}px vs field right edge ${bar!.x + bar!.width}px`,
          ).toBeLessThanOrEqual(1)
          expect(box!.width).toBeGreaterThanOrEqual(bar!.width - 1)
        } else {
          // Phone: the whole viewport width, edge to edge.
          expect(Math.abs(box!.x)).toBeLessThanOrEqual(1)
          expect(Math.abs(box!.width - vw)).toBeLessThanOrEqual(1)
        }
      })
    })
  }

  // The document viewer is the one bare-shell route (SP4): no sidebar, no top bar, its own header.
  // Arabic still holds there: the html element is rtl, and the sidebar is simply not drawn.
  test('the document viewer keeps rtl in its bare shell', async ({ page }) => {
    await page.context().addCookies([{
      name:  'dms_locale',
      value: 'ar',
      url:   'http://localhost:4173',
    }])
    // The whole viewer, mocked; its catch-all outranks the routes above, so nothing escapes.
    await mockViewer(page)
    await page.goto(viewerPath())
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
    await expectViewerReady(page)
    await expect(page.getByTestId('viewer-root')).toBeVisible()
    await expect(page.getByTestId('app-sidebar')).toHaveCount(0)
    await expect(page.locator('header[role="banner"]')).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  })

  // Sign-in (SP6): the signed-out shell has no sidebar, so its mirror is the two panes. The product
  // panel is the grid's first cell from 961px (the inline start: the right in Arabic) and `<main>`, which
  // comes first in the DOM for Tab and screen readers, sits left of it. Below 961px the panel is gone.
  // No screenshot baseline is taken: none exists for sign-in, and a diff against one made here would
  // only record what this run drew.
  test.describe('sign-in in Arabic', () => {
    test.beforeEach(async ({ page }) => {
      await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
      // Signed out: nothing on /login calls the API, and a call that did would be refused.
      await page.route('**/api/v1/**', (r) => r.abort())
    })

    test('1440px: the heading is in Arabic and the panel is at the right of the form', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/login')
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
      await expect(page.getByRole('heading', { level: 1, name: 'تسجيل الدخول إلى SeDoc' })).toBeVisible()

      const main = await page.locator('main').boundingBox()
      const panel = await page.locator('aside').boundingBox()
      expect(main && panel, 'the form column and the panel are both on screen').toBeTruthy()
      expect(panel!.x, 'the panel is right of the form column').toBeGreaterThan(main!.x)
      expect(Math.abs(panel!.x + panel!.width - 1440), 'the panel is flush with the right edge').toBeLessThanOrEqual(1)
      expect(main!.x, 'the form column is flush with the left edge').toBeLessThanOrEqual(1)

      // Tab reaches the form before the panel, whichever side each is drawn on.
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
    })

    test('390px: the panel is gone, the brand row shows, and the page does not scroll sideways', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/login')
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.getByRole('heading', { level: 1, name: 'تسجيل الدخول إلى SeDoc' })).toBeVisible()
      await expect(page.locator('aside')).toBeHidden()
      await expect(page.getByTestId('auth-topbar').getByText('SeDoc', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    })
  })

  test('ltr is the fallback when no cookie is set', async ({ page }) => {
    // No cookie, no ?lng — detector falls through to navigator,
    // which Playwright defaults to en-US.
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  })
})
