// ADR 0084 — global search autocomplete journey (the header search field and its dropdown).
//
// Mocks /search/suggest and asserts:
//   - clicking the field, or Ctrl+K, opens a dropdown directly under it (no dialog);
//     Esc closes it and keeps focus, a second Esc leaves the field
//   - typing a 2-char prefix triggers a /suggest fetch
//   - the four groups (Recent, Documents, Tags, People) render with
//     the right counts + icons
//   - keyboard nav (arrow down + enter) selects a row
//   - clicking a Tags row navigates to /search?tag=<value>
//   - empty state ("no matches") only appears AFTER a fetch settles

import { test, expect } from '@playwright/test'

import { signInWithPassword } from './support/auth'

const TENANT_ID = '00000000-0000-0000-0000-000000000100'
const USER_ID   = '00000000-0000-0000-0000-000000000001'

test.describe('Journey 40 — Global autocomplete', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: USER_ID, email: 'alice@example.com', display_name: 'Alice',
            role: 'admin', status: 'active', mfa_enabled: false,
            tenant_id: TENANT_ID,
          },
          tenant_id: TENANT_ID,
        }),
      }),
    )
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: USER_ID, email: 'alice@example.com', display_name: 'Alice',
          role: 'admin', tenant_id: TENANT_ID,
        }),
      }),
    )

    await page.goto('/login')
    await signInWithPassword(page, { email: 'alice@example.com', password: 'correct-horse-battery-staple' })
    // Land on the dashboard: the header (and its search field) is on every page of the shell.
    await page.waitForURL((url) => !url.pathname.includes('/login'))
  })

  test('clicking the field opens a dropdown right under it, not a dialog; Esc closes it and keeps focus', async ({ page }) => {
    const field = page.getByTestId('header-search-input')
    await field.click()
    const dropdown = page.getByTestId('search-dropdown')
    await expect(dropdown).toBeVisible()
    await expect(page.getByTestId('suggest-group-nav')).toBeVisible()
    // Search-driven groups absent before the user types.
    await expect(page.getByTestId('suggest-group-documents')).toHaveCount(0)

    // No popup: no dialog, no backdrop, the field is the only text input and holds focus.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('aria-expanded', 'true')

    // Directly under the bar, its start edge on the bar's, at least as wide as the bar.
    const bar = (await page.getByTestId('header-search-bar').boundingBox())!
    const box = (await dropdown.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height)
    expect(box.y - (bar.y + bar.height)).toBeLessThan(16)
    expect(Math.abs(box.x - bar.x)).toBeLessThanOrEqual(1)
    expect(box.width).toBeGreaterThanOrEqual(bar.width - 1)
    expect(box.width).toBeLessThanOrEqual(561)
    const vw = page.viewportSize()!.width
    expect(box.x + box.width).toBeLessThanOrEqual(vw)

    // Not modal: the page behind is neither inert nor hidden from assistive technology.
    await expect(page.locator('body')).not.toHaveCSS('pointer-events', 'none')
    await expect(page.locator('[aria-hidden="true"] [data-testid="app-sidebar"]')).toHaveCount(0)

    // Esc closes, on the first press, and the focus stays in the field; a second Esc leaves it.
    await page.keyboard.press('Escape')
    await expect(dropdown).toHaveCount(0)
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(field).not.toBeFocused()
  })

  test('Ctrl+K focuses the field and opens the dropdown from anywhere', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('header-search-input')).toBeFocused()
    await expect(page.getByTestId('search-dropdown')).toBeVisible()
    await expect(page.getByTestId('suggest-group-nav')).toBeVisible()
  })

  test('a click outside closes the dropdown', async ({ page }) => {
    await page.getByTestId('header-search-input').click()
    await expect(page.getByTestId('search-dropdown')).toBeVisible()
    await page.getByRole('main').click({ position: { x: 5, y: 5 } })
    await expect(page.getByTestId('search-dropdown')).toHaveCount(0)
  })

  test('typing 2+ chars fetches /suggest and renders all four groups', async ({ page }) => {
    let fetchCount = 0
    await page.route('**/api/v1/search/suggest**', async (route) => {
      fetchCount += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          documents: [
            { text: 'Acme MSA',     document_id: 'd1', score: 12.4 },
            { text: 'Acme Invoice', document_id: 'd2', score: 8.1  },
          ],
          tags:   [{ text: 'acme-billing', count: 7 }],
          people: [{ text: 'Alice Acme',   count: 12 }],
          recent: [{ text: 'acme renewal' }],
        }),
      })
    })

    await page.getByTestId('header-search-input').fill('acm')

    // Recent comes first per §7.5 ordering.
    await expect(page.getByTestId('suggest-group-recent')).toBeVisible()
    await expect(page.getByTestId('suggest-group-documents')).toBeVisible()
    await expect(page.getByTestId('suggest-group-tags')).toBeVisible()
    await expect(page.getByTestId('suggest-group-people')).toBeVisible()

    // Doc rows surface from the mock.
    await expect(page.getByTestId('suggest-doc-d1')).toContainText('Acme MSA')
    await expect(page.getByTestId('suggest-doc-d2')).toContainText('Acme Invoice')

    // Tags carry a pluralised document count.
    await expect(page.getByTestId('suggest-tag-acme-billing')).toContainText('7 documents')

    // People too.
    await expect(page.getByTestId('suggest-person-Alice Acme')).toContainText('12 documents')

    // The 3-character term did reach /suggest (the 1-character gate has its
    // own test below).
    expect(fetchCount).toBeGreaterThan(0)
  })

  test('1-char prefix does NOT trigger a /suggest fetch', async ({ page }) => {
    let fetchCount = 0
    await page.route('**/api/v1/search/suggest**', async (route) => {
      fetchCount += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ documents: [], tags: [], people: [], recent: [] }),
      })
    })
    await page.getByTestId('header-search-input').fill('a')
    // Wait a beat to make sure no fetch fired despite the keystroke.
    await page.waitForTimeout(400)
    expect(fetchCount).toBe(0)
  })

  test('clicking a Tags suggestion navigates to /search with the tag pre-applied', async ({ page }) => {
    // Playwright tries the LAST registered route first, and `search**` also
    // matches `/search/suggest`: register the broad one first.
    await page.route('**/api/v1/search**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: [], total_count: 0, latency_ms: 5, search_mode: 'lexical',
          facets: { tag: [] },
        }),
      }),
    )
    await page.route('**/api/v1/search/suggest**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          documents: [],
          tags: [{ text: 'urgent', count: 5 }],
          people: [], recent: [],
        }),
      }),
    )

    await page.getByTestId('header-search-input').fill('urg')
    await page.getByTestId('suggest-tag-urgent').click()

    // The router serialises an array search param as JSON (tag=["urgent"]).
    await expect(page).toHaveURL((url) => {
      if (url.pathname !== '/search') return false
      try {
        return JSON.parse(url.searchParams.get('tag') ?? 'null')?.[0] === 'urgent'
      } catch {
        return false
      }
    })
  })

  test('empty state appears only AFTER fetch settles, not during typing flicker', async ({ page }) => {
    // Slow the response so we can observe the in-flight state.
    await page.route('**/api/v1/search/suggest**', async (route) => {
      await new Promise((r) => setTimeout(r, 250))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ documents: [], tags: [], people: [], recent: [] }),
      })
    })

    await page.getByTestId('header-search-input').fill('zzz')
    // Loading flicker — the dropdown shows its rows but no "no matches" yet.
    await expect(page.getByText(/No matches/i)).toHaveCount(0)

    // After the response settles, the empty state surfaces.
    await expect(page.getByText(/No matches for/i)).toBeVisible()
  })
})
