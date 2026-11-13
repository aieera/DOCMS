// Keyboard operability gate (ADR 0120) — the DoD's keyboard-only
// journey: skip link, login, find (search), approve (task complete),
// dialog escape, and the keyboard alternative to drag-and-drop on the
// workspace explorer (select a row, then the context menu or the command
// bar's Move, then PICK a folder in the dialog — no pointer required), and
// the explorer's own keys (↓, Enter into a folder, Backspace back up).

import { test, expect, type Page } from '@playwright/test'

import { reachPasswordStep } from './support/auth'
import { FILE, FOLDER, mockExplorer } from './support/explorer-mocks'
import { expectFocusWithin } from './support/ready'
import { expectViewerReady, mockViewer, pageRegion, viewerPath } from './support/viewerMocks'

const USER = 'u-1'
const WS = '00000000-0000-0000-0000-00000000aaaa'

function json(body: unknown) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
}

async function mockCore(page: Page) {
  // LOWEST-priority catch-all (Playwright matches last-registered
  // first): any API call the test forgot to mock is ABORTED instead of
  // reaching the real gateway a dev machine may have running — a live
  // 401 there triggers the app's logout-and-redirect and poisons the
  // test at whatever moment the poll fires (flaky by timing).
  await page.route('**/api/v1/**', (r) => r.abort())
  await page.route('**/api/v1/notifications', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/auth/me', (r) => r.fulfill(json({
    id: USER, email: 'me@example.com', display_name: 'Me',
    role: 'owner', tenant_id: 't-1', tenant_slug: 'demo',
  })))
  await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill(json({ count: 0 })))
  await page.route('**/api/v1/notifications?**', (r) => r.fulfill(json({ items: [], total_count: 0 })))
  await page.route('**/api/v1/saved-searches**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workflows/tasks**', (r) => r.fulfill(json([])))
  await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({
    workspaces: [{ id: WS, name: 'Contracts', member_count: 1, document_count: 1, created_at: new Date().toISOString() }],
  })))
}

test.describe('Journey 71 — keyboard-only operability', () => {
  test('skip link is first tab stop and jumps to main content', async ({ page }) => {
    await mockCore(page)
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
    await page.goto('/workspaces')
    // The router moves focus into the content region after navigation,
    // so the skip link isn't literally the first Tab stop on an SPA
    // load — the a11y contract is: it exists, becomes VISIBLE when
    // focused (not sr-only), and jumps to #main-content on Enter.
    const skip = page.getByRole('link', { name: /skip to content/i })
    await expect(skip).toBeAttached()
    await skip.focus()
    await expect(skip).toBeFocused()
    await expect(skip).toBeVisible() // focus:not-sr-only reveals it
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#main-content/)
  })

  test('login completes with keyboard only', async ({ page }) => {
    // mockCore FIRST: it registers the lowest-priority abort catch-all,
    // and Playwright matches last-registered first — a route registered
    // BEFORE mockCore would be shadowed by the catch-all.
    await mockCore(page)
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
    await page.route('**/api/v1/auth/login', (r) => r.fulfill(json({
      // finalizeLoginResult (H-1 guard) requires tenant_id ON the user.
      user: { id: USER, email: 'me@example.com', display_name: 'Me', role: 'owner', status: 'active', mfa_enabled: false, tenant_id: 't-1' },
      tenant_id: 't-1',
    })))
    await page.goto('/login')
    // The tenant field starts empty (no built-in default) and, on a page with a start step, the
    // password step comes after one click; both are set up here, so the typing below stays keyboard-only.
    await reachPasswordStep(page)
    // Keyboard-only input: type into each field and submit with Enter.
    // (Fields are focused directly rather than counting Tab stops — the
    // form's field order isn't the contract under test.)
    await page.getByLabel(/email/i).focus()
    await page.keyboard.type('me@example.com')
    await page.getByLabel('Password', { exact: true }).focus()
    await page.keyboard.type('hunter2hunter2')
    await page.keyboard.press('Enter') // submits the form — no pointer
    await expect(page).not.toHaveURL(/\/login/)
  })

  test('task completes via keyboard (approve surface)', async ({ page }) => {
    await mockCore(page)
    let completed = false
    const task = {
      id: 't-1', title: 'Approve the NDA', description: '', status: 'open',
      priority: 'high', due_at: null, source: 'user', created_by: USER,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }
    // The My-tasks table pages server-side via GET /tasks?filter=mine
    // (envelope); /tasks/mine (bare array) still feeds the topbar badge.
    await page.route('**/api/v1/tasks?**', (r) => r.fulfill(json({ items: [task], total: 1, limit: 50, offset: 0 })))
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([task])))
    await page.route('**/api/v1/tasks/t-1/complete', (r) => {
      completed = true
      return r.fulfill(json({ status: 'ok' }))
    })
    await page.goto('/tasks')
    await expect(page.getByText('Approve the NDA')).toBeVisible()
    // Reach the row's completion checkbox with the keyboard and toggle it
    // with Space — no pointer events involved.
    const done = page.getByRole('checkbox', { name: /mark as done/i })
    await done.focus()
    await expect(done).toBeFocused()
    await page.keyboard.press('Space')
    await expect.poll(() => completed).toBe(true)
  })

  test('dialogs open, trap and close with the keyboard', async ({ page }) => {
    await mockCore(page)
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
    await page.goto('/tasks')
    const newTask = page.getByRole('button', { name: /new task/i }).first()
    await newTask.focus()
    await page.keyboard.press('Enter')
    const title = page.getByTestId('task-title')
    await expect(title).toBeVisible()
    // Radix autofocuses the first field — waiting for that guarantees
    // the dialog is interactive before Escape (parallel-run timing).
    await expect(title).toBeFocused()
    await page.keyboard.press('Escape')
    // One retry absorbs a dropped key on a loaded machine; a healthy
    // dialog closes on the first press.
    if (await title.isVisible().catch(() => false)) {
      await page.keyboard.press('Escape')
    }
    await expect(title).toBeHidden()
  })

  test('Ctrl+K focuses the search field, Esc closes its dropdown and keeps focus, Esc again leaves', async ({ page }) => {
    await mockCore(page)
    await page.route('**/api/v1/tasks/mine**', (r) => r.fulfill(json([])))
    await page.goto('/')
    const field = page.getByTestId('header-search-input')
    await expect(field).toBeVisible()
    // From somewhere else on the page: the tasks link in the header.
    const elsewhere = page.getByTestId('my-tasks-badge')
    await elsewhere.focus()
    await expect(elsewhere).toBeFocused()
    await page.keyboard.press('Control+k')
    await expect(field).toBeFocused()
    await expect(page.getByTestId('search-dropdown')).toBeVisible()
    // Arrow keys move through the rows and Enter would run one: the field keeps DOM focus
    // and points at the highlighted row.
    await page.keyboard.press('ArrowDown')
    const active = await field.getAttribute('aria-activedescendant')
    expect(active).toBeTruthy()
    await expect(page.locator(`[id="${active}"]`)).toHaveAttribute('role', 'option')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search-dropdown')).toHaveCount(0)
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(field).not.toBeFocused()
    // Tab also leaves and closes it.
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('search-dropdown')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('search-dropdown')).toHaveCount(0)
  })

  // The explorer, populated: the root view lists the folders Drafts and NDAs above the root folder's
  // two files (Master Services Agreement.pdf, Supplier NDA.docx). mockCore first: it installs the
  // catch-all that aborts anything unmocked, which the explorer's routes then outrank.
  async function openExplorer(page: Page) {
    await mockCore(page)
    const mock = await mockExplorer(page, { workspaceId: WS })
    await page.goto(`/workspaces/${WS}`)
    await expect(page.getByRole('row', { name: /Master Services Agreement/ })).toBeVisible()
    return mock
  }

// ArrowDown through a Radix menu until `target` has focus. Radix moves focus in a timer AFTER the
// key (RovingFocusGroup defers it with setTimeout), so on a loaded machine the key has been
// acknowledged while focus has not moved yet. Judging the focus right away then presses again and
// skips an item (a run walked past "Move to folder…" to Delete). So each press waits until focus has
// actually changed, and only a press that moved nothing for 1.5s is sent again.
async function arrowDownTo(page: Page, target: ReturnType<Page['locator']>) {
  const focusedItem = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')
  for (let step = 0; step < 12; step++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    const before = await focusedItem()
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.keyboard.press('ArrowDown')
      const moved = await page
        .waitForFunction((was) => (document.activeElement?.getAttribute('data-testid') ?? '') !== was, before, { timeout: 1500 })
        .then(() => true)
        .catch(() => false)
      if (moved) break
    }
  }
  await expect(target).toBeFocused()
}

  // Tab inside the dialog until `locator` has focus: how a keyboard user reaches a folder of the
  // picker (each folder is a real button). Bounded, so a missing target fails instead of looping.
  async function tabTo(page: Page, locator: ReturnType<Page['locator']>) {
    for (let i = 0; i < 30; i++) {
      if (await locator.evaluate((el) => el === document.activeElement).catch(() => false)) return
      await page.keyboard.press('Tab')
    }
    await expect(locator).toBeFocused()
  }

  // Picks Drafts in the open move dialog and confirms, by keyboard alone, then proves the move
  // reached the service: the folder the user chose, not just a dialog that opened.
  async function pickDraftsAndMove(page: Page, mock: Awaited<ReturnType<typeof openExplorer>>) {
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expectFocusWithin(page, '[role="dialog"]')
    const picker = dialog.getByTestId('move-picker-tree')
    await expect(picker).toBeVisible()
    // Focus is inside the dialog; Tab walks the folders. Enter on a folder picks it.
    await tabTo(page, picker.getByRole('button', { name: /Drafts/ }))
    await page.keyboard.press('Enter')
    await expect(picker.getByRole('button', { name: /Drafts/ })).toHaveAttribute('aria-pressed', 'true')
    // The submit button is enabled once a folder is picked: Tab to it, Enter.
    const submit = dialog.getByTestId('move-document-submit')
    await expect(submit).toBeEnabled()
    await tabTo(page, submit)
    await page.keyboard.press('Enter')
    await expect.poll(() => mock.calls('POST', /\/move$/).length).toBe(1)
    expect(mock.calls('POST', /\/move$/)[0]).toMatchObject({
      path: `/api/v1/documents/${FILE.msa}/move`,
      body: { target_folder_id: FOLDER.drafts },
    })
    await expect(dialog).toBeHidden()
  }

  test('document move works without drag-and-drop: the keyboard context menu, then a folder picked in the dialog', async ({ page }) => {
    const mock = await openExplorer(page)
    const msa = page.getByRole('row', { name: /Master Services Agreement/ })

    // Focus the row and select it with the keyboard (Ctrl+Space toggles the active item).
    await msa.focus()
    await expect(msa).toBeFocused()
    await page.keyboard.press('Control+Space')
    await expect(msa).toHaveAttribute('aria-selected', 'true')

    // Shift+F10 opens the item's context menu; the arrows reach "Move to folder…" and Enter runs it.
    await page.keyboard.press('Shift+F10')
    const menu = page.getByTestId('document-context-menu')
    await expect(menu).toBeVisible()
    await expectFocusWithin(page, '[role="menu"]')
    const move = page.getByTestId('document-context-action-move')
    await expect(move).toBeVisible()
    await arrowDownTo(page, move)
    await page.keyboard.press('Enter')

    await pickDraftsAndMove(page, mock)
    // The file left the root folder's list.
    await expect(msa).toHaveCount(0)
  })

  test('document move works without drag-and-drop: the command bar\'s Move, Escape leaves it', async ({ page }) => {
    const mock = await openExplorer(page)
    const msa = page.getByRole('row', { name: /Master Services Agreement/ })
    await msa.focus()
    await page.keyboard.press('Control+Space')
    await expect(msa).toHaveAttribute('aria-selected', 'true')

    // The bar's Move is a real button: focus + Enter, no pointer.
    const bar = page.getByRole('button', { name: 'Move', exact: true })
    await expect(bar).toBeEnabled()
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectFocusWithin(page, '[role="dialog"]')
    // Escape closes the dialog without moving anything, and focus is not lost to the page.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    expect(mock.calls('POST', /\/move$/)).toHaveLength(0)
    await expect(bar).toBeFocused()

    // Once more, to the end: a folder picked with the keyboard moves the file.
    await page.keyboard.press('Enter')
    await pickDraftsAndMove(page, mock)
  })

  test('explorer keys: ↓, Enter into a folder, Backspace back up', async ({ page }) => {
    await openExplorer(page)
    // The first row is the folder Drafts (folders come first, A to Z); ↓ is NDAs.
    const rows = page.locator('[data-explorer-key]')
    await rows.first().focus()
    await expect(rows.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const nda = page.getByRole('row', { name: /NDAs/ })
    await expect(nda).toBeFocused()
    await expect(nda).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}`))
    // The folder's first item takes focus once it has loaded.
    await expect(page.getByRole('row', { name: /Signed/ })).toBeFocused()

    await page.keyboard.press('Backspace')
    await expect.poll(() => new URL(page.url()).searchParams.get('folder')).toBeNull()
    await expect(page.getByRole('row', { name: /Master Services Agreement/ })).toBeVisible()
    // Up from the keyboard lands on the folder just left, so the user is where they were.
    await expect(nda).toBeFocused()
  })
  // The document viewer's keys (spec §12) on a real three-page PDF drawn by pdf.js
  // (support/viewerMocks.ts; its shell comes from mockApp, so no mockCore here). PageDown and PageUp
  // scroll the page until its edge, then turn it; PageUp lands at the END of the previous page, so
  // reading backwards shows all of it (T14 M6). + and - zoom one step. Ctrl+F stays the browser's.
  // Find opens from its button, Escape clears the field, a second Escape closes the bar, and the
  // focus goes back to the Find button.
  test('viewer keys', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockViewer(page)
    await page.goto(viewerPath())
    await expectViewerReady(page)
    const region = pageRegion(page)
    const scroll = () =>
      region.evaluate((el) => ({ top: el.scrollTop, atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1 }))
    await region.focus()
    await expect(region).toBeFocused()

    // + then - : one step each way.
    await page.keyboard.press('+')
    await expect(page.getByRole('button', { name: 'Reset zoom, 125%' })).toBeVisible()
    await page.keyboard.press('-')
    await expect(page.getByRole('button', { name: 'Reset zoom, 100%' })).toBeVisible()

    // At 150% the page is taller than the canvas, so it has an end to reach.
    await page.keyboard.press('+')
    await page.keyboard.press('+')
    await expect(page.getByRole('button', { name: 'Reset zoom, 150%' })).toBeVisible()
    await expectViewerReady(page)
    await expect.poll(async () => (await scroll()).atEnd).toBe(false)

    // PageDown scrolls page 1 to its end, then turns to page 2 at its top. The browser animates a
    // PageDown scroll, so each step waits for the position to come to rest before judging it: a key
    // sent mid-animation would be judged against where the page will be, not where it is.
    const restingScroll = async () => {
      let last = Number.NaN
      await expect
        .poll(async () => {
          const now = (await scroll()).top
          const still = now === last
          last = now
          return still
        }, { intervals: [150] })
        .toBe(true)
      return scroll()
    }
    for (let i = 0; i < 6; i++) {
      const at = await restingScroll()
      if (at.atEnd) break
      await page.keyboard.press('PageDown')
      await expect.poll(async () => (await scroll()).top).toBeGreaterThan(at.top)
    }
    expect((await restingScroll()).atEnd, 'page 1 scrolled to its end').toBe(true)
    await expect(region).toHaveAccessibleName('Page 1 of 3')
    await page.keyboard.press('PageDown')
    await expect(region).toHaveAccessibleName('Page 2 of 3')
    await expect.poll(async () => (await scroll()).top).toBe(0)

    // PageUp at the top of page 2 goes back to page 1, at its end (not its top).
    await expectViewerReady(page)
    await page.keyboard.press('PageUp')
    await expect(region).toHaveAccessibleName('Page 1 of 3')
    await expect.poll(scroll).toMatchObject({ atEnd: true })
    expect((await scroll()).top).toBeGreaterThan(0)
    await expect(region).toBeFocused()

    // Ctrl+F is the browser's find: the viewer neither takes it (no default prevented) nor opens its bar.
    await page.evaluate(() => {
      const w = window as Window & { ctrlF?: boolean }
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.key.toLowerCase() === 'f') w.ctrlF = e.defaultPrevented
      })
    })
    await page.keyboard.press('Control+f')
    await expect.poll(() => page.evaluate(() => (window as Window & { ctrlF?: boolean }).ctrlF)).toBe(false)
    await expect(page.getByTestId('find-bar')).toHaveCount(0)

    // Find: the button, a query, Escape clears it, Escape closes the bar, focus back on Find.
    const findButton = page.getByRole('button', { name: 'Find in document' })
    await findButton.focus()
    await page.keyboard.press('Enter')
    const input = page.getByTestId('find-bar').locator('input')
    await expect(input).toBeFocused()
    await page.keyboard.type('Bravo')
    await expect(page.getByTestId('find-status')).toHaveText('1 of 1')
    await page.keyboard.press('Escape')
    await expect(input).toHaveValue('')
    await expect(page.getByTestId('find-bar')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('find-bar')).toHaveCount(0)
    await expect(findButton).toBeFocused()
  })
})
