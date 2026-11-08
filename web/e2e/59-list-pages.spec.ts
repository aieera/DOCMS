// Journey 59 — the four rebuilt list pages (SP2): Workspaces, Tasks, Trash and
// Shared with me, driven through their real flows on a fully mocked backend.
//
// Each page runs at 1440 and 390 (the design's two canvases), at 1180 (the
// width where the shell narrows and the Shared "Shared by" select replaces the
// People card) and in Arabic (RTL) at 1440. Labels come from the catalogues,
// so the Arabic run replays the English steps with Arabic words; names the
// fixtures hold (workspaces, tasks, documents, people) are data and stay as
// they are in both languages.
//
// Every run ends on an axe WCAG 2.1 AA scan of the page at rest (the same
// `scan()` journey 70 uses), and each page has a 1440 dark-palette scan of its
// own. Menus, selects and dialogs are scanned closed: an open Radix Select
// hides the rest of the page with aria-hidden but leaves it focusable (SP1
// hand-back), a trait of the primitive and not of these pages.

import { readFileSync } from 'node:fs'

import { test, expect, type Page } from '@playwright/test'

import { forceDark, scan } from './support/axe'
import {
  ADA,
  ME,
  SHARED_DOC_A,
  SHARED_DOC_B,
  SHARED_DOC_C,
  WS,
  dropAdminTrash,
  mockApp,
  mockApprovals,
  mockShared,
  mockTasks,
  mockTrash,
  mockWorkspaces,
} from './support/list-pages-mocks'

type Lng = 'en' | 'ar'

// The shipped catalogues. Read from disk: Playwright's loader refuses a bare JSON import
// (it needs an import attribute), and this keeps the specs independent of that.
const loadCatalogue = (lng: Lng): unknown =>
  JSON.parse(readFileSync(new URL(`../public/locales/${lng}/common.json`, import.meta.url), 'utf8'))
const CATALOGUES: Record<Lng, unknown> = { en: loadCatalogue('en'), ar: loadCatalogue('ar') }

type Variant = { w: number; h: number; lng: Lng }

const VARIANTS: Variant[] = [
  { w: 1440, h: 900, lng: 'en' },
  { w: 390, h: 844, lng: 'en' },
  { w: 1440, h: 900, lng: 'ar' },
  { w: 1180, h: 900, lng: 'en' },
]

const titleOf = (v: Variant) => `${v.w}×${v.h} ${v.lng}`

// ---- Catalogue helpers -----------------------------------------------------

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Names put into an aria-label are wrapped in U+2068 .. U+2069 (lib/bidi.ts).
const ISOLATES = '[\\u2066-\\u2069]*'

type Vars = Record<string, string | number | RegExp>

/**
 * `tr(key, vars)`: the catalogue string for `key` with `{{x}}` / `{{x, number}}`
 * filled in; a numeric `count` picks the plural form the language uses
 * (`Intl.PluralRules`, as i18next does). `re(key, vars)`: the same string as a
 * RegExp for an accessible name, with the isolates the app puts around a user
 * value allowed on both sides of it; a RegExp var is used as it is.
 */
function strings(lng: Lng) {
  const catalogue = CATALOGUES[lng]
  const rules = new Intl.PluralRules(lng)
  const dig = (key: string): unknown =>
    key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalogue)

  const template = (key: string, vars: Vars): string => {
    let raw = dig(key)
    if (typeof raw !== 'string' && typeof vars.count === 'number') {
      raw = dig(`${key}_${rules.select(vars.count)}`) ?? dig(`${key}_other`)
    }
    if (typeof raw !== 'string') throw new Error(`no catalogue string "${key}" in ${lng}`)
    return raw
  }
  const PLACEHOLDER = /\{\{\s*(\w+)(?:\s*,\s*\w+)?\s*\}\}/g

  return {
    tr: (key: string, vars: Vars = {}): string =>
      template(key, vars).replace(PLACEHOLDER, (_, name: string) => String(vars[name] ?? '')),
    re: (key: string, vars: Vars = {}): RegExp => {
      const raw = template(key, vars)
      let source = ''
      let last = 0
      for (const m of raw.matchAll(PLACEHOLDER)) {
        source += esc(raw.slice(last, m.index))
        const value = vars[m[1]]
        source += ISOLATES + (value instanceof RegExp ? value.source : esc(String(value ?? ''))) + ISOLATES
        last = (m.index ?? 0) + m[0].length
      }
      return new RegExp(source + esc(raw.slice(last)))
    },
  }
}

// ---- Page helpers ----------------------------------------------------------

async function setup(page: Page, v: Variant) {
  await page.setViewportSize({ width: v.w, height: v.h })
  // The locale under test is the dms_locale cookie, which the i18n detector reads first.
  if (v.lng === 'ar') {
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: 'http://localhost:4173' }])
  }
}

async function expectLocale(page: Page, v: Variant) {
  const dir = v.lng === 'ar' ? 'rtl' : 'ltr'
  await expect(page.locator('html')).toHaveAttribute('dir', dir)
  // English reports the browser's region ("en-US"); Arabic is plain "ar".
  await expect(page.locator('html')).toHaveAttribute('lang', v.lng === 'ar' ? 'ar' : /^en/)
}

// The page itself never scrolls sideways: wide tables scroll inside their card.
async function expectNoPageOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth, 'the page scrolls horizontally').toBeLessThanOrEqual(innerWidth)
}

// The page at rest: no toast on screen (axe would sample it mid-animation), the web
// fonts loaded (Arabic text is measured in IBM Plex Sans Arabic), and no sideways page
// scroll at any of the four widths (spec §9) before the axe scan.
async function restScan(page: Page, v: Variant, what: string) {
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready)
  await expectNoPageOverflow(page)
  await scan(page, `${what} at ${v.w}px (${v.lng})`)
}

const toasts = (page: Page) => page.locator('[data-sonner-toast]')

test.describe.configure({ timeout: 90_000 })

// ---- 1. Workspaces ---------------------------------------------------------

test.describe('Journey 59 — Workspaces', () => {
  for (const v of VARIANTS) {
    test(titleOf(v), async ({ page }) => {
      const { tr } = strings(v.lng)
      await setup(page, v)
      await mockApp(page, 'owner')
      await mockWorkspaces(page)
      await page.goto('/workspaces')
      await expectLocale(page, v)

      const cards = page.getByTestId(/^workspace-card-/)
      const search = page.locator('#workspaces-search')
      const summary = page.getByTestId('result-summary')

      // Four workspaces, newest first, the create tile last; 47 documents between them.
      await expect(cards).toHaveCount(4)
      await expect(cards.first()).toHaveAttribute('data-testid', 'workspace-card-ws-3')
      await expect(page.getByTestId('workspaces-create-tile')).toBeVisible()
      await expect(summary).toHaveText(
        tr('workspaces.result_all', {
          workspaces: tr('workspaces.n_workspaces', { count: 4 }),
          documents: tr('workspaces.doc_count', { count: 47 }),
        }),
      )

      // Carry (Task 4): on a phone the search takes the whole toolbar row.
      if (v.w === 390) {
        const field = page.getByTestId('search-input')
        const [fieldWidth, rowWidth] = await Promise.all([
          field.evaluate((el) => el.getBoundingClientRect().width),
          field.locator('xpath=..').evaluate((el) => {
            const cs = getComputedStyle(el)
            return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
          }),
        ])
        expect(Math.abs(fieldWidth - rowWidth), 'search width vs the toolbar row').toBeLessThanOrEqual(2)
      }

      // Carry (Task 4): the usage bar is not a dead strip, the whole card is the link.
      const bar = page.getByTestId('workspace-card-ws-1').locator('[role="progressbar"]')
      await bar.scrollIntoViewIfNeeded()
      const box = await bar.boundingBox()
      expect(box, 'the usage bar is laid out').not.toBeNull()
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
      await expect(page).toHaveURL(/\/workspaces\/ws-1$/)
      await page.goBack()
      await expect(cards).toHaveCount(4)

      // The Shared segment: two cards, and no create tile while filtered.
      await page.getByTestId('workspaces-tab-shared').click()
      await expect(cards).toHaveCount(2)
      await expect(page.getByTestId('workspaces-create-tile')).toHaveCount(0)

      // A query narrows it further and the summary says how much of the whole is shown.
      await search.fill('contr')
      await expect(cards).toHaveCount(1)
      await expect(summary).toContainText(
        tr('filters.showing', { shown: 1, total: tr('workspaces.n_workspaces', { count: 4 }) }),
      )

      // Clear filters: every workspace again, and the keyboard is back in the field.
      await summary.getByRole('button', { name: tr('filters.clear') }).click()
      await expect(cards).toHaveCount(4)
      await expect(search).toHaveValue('')
      await expect(search).toBeFocused()
      await expect(page.getByTestId('workspaces-tab-all')).toHaveAttribute('aria-pressed', 'true')

      // Sort by documents: Finance (30) first.
      await page.getByRole('combobox', { name: tr('workspaces.sort_label') }).click()
      await page.getByRole('option', { name: tr('workspaces.sort_docs') }).click()
      await expect(cards.first()).toHaveAttribute('data-testid', 'workspace-card-ws-2')
      await restScan(page, v, '/workspaces (grid)')

      // The list view, and both choices outlive a reload (the persisted UI store).
      await page.getByTestId('view-mode-toggle').getByRole('button', { name: tr('actions.view_list') }).click()
      const rows = page.locator('[data-testid^="workspace-row-"]')
      await expect(rows).toHaveCount(4)
      await expect(rows.first()).toHaveAttribute('data-testid', 'workspace-row-ws-2')
      await page.reload()
      await expect(rows).toHaveCount(4)
      await expect(rows.first()).toHaveAttribute('data-testid', 'workspace-row-ws-2')

      // Rename from a row's kebab: the PATCH carries the new name.
      const row = page.getByTestId('workspace-row-ws-1')
      await row.getByTestId('kebab-menu').click()
      await page.getByTestId('kebab-item-rename').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const name = dialog.getByRole('textbox', { name: tr('workspaces.name_label') })
      await expect(name).toBeFocused()
      await name.fill('Contracts 2026')
      const patched = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith('/workspaces/ws-1'))
      await dialog.getByRole('button', { name: tr('actions.save') }).click()
      expect((await patched).postDataJSON()).toMatchObject({ name: 'Contracts 2026' })
      await expect(dialog).toBeHidden()
      await expect(row).toContainText('Contracts 2026')

      await restScan(page, v, '/workspaces (list, after a rename)')
    })
  }

  // The list view's actions column hides its header with `headerSrOnly`: DataTable paints an
  // absolutely positioned `sr-only` span, which has to be contained by the table's scroller or at
  // 390 it lands past the page edge and the whole page scrolls sideways.
  test('390×844 en: the list view does not scroll the page sideways', async ({ page }) => {
    await setup(page, { w: 390, h: 844, lng: 'en' })
    await mockApp(page, 'owner')
    await mockWorkspaces(page)
    await page.goto('/workspaces')
    await expect(page.getByTestId(/^workspace-card-/)).toHaveCount(4)
    await page.getByTestId('view-mode-toggle').getByRole('button', { name: strings('en').tr('actions.view_list') }).click()
    await expect(page.locator('[data-testid^="workspace-row-"]')).toHaveCount(4)
    await expectNoPageOverflow(page)
  })

  test('dark: 1440×900 en', async ({ page }) => {
    await setup(page, { w: 1440, h: 900, lng: 'en' })
    await mockApp(page, 'owner')
    await mockWorkspaces(page)
    await page.goto('/workspaces')
    await expect(page.getByTestId(/^workspace-card-/)).toHaveCount(4)
    await forceDark(page)
    await scan(page, 'dark /workspaces (grid)')
  })
})

// ---- 2. Tasks --------------------------------------------------------------

test.describe('Journey 59 — Tasks', () => {
  for (const v of VARIANTS) {
    test(titleOf(v), async ({ page }) => {
      const { tr, re } = strings(v.lng)
      await setup(page, v)
      await mockApp(page, 'owner')
      await mockTasks(page)
      await mockApprovals(page)
      await page.goto('/tasks')
      await expectLocale(page, v)

      // Two open rows (the finished task is listed only on request) under four stat cards.
      await expect(page.getByTestId('task-table')).toBeVisible()
      await expect(page.getByTestId('task-row-t-1')).toBeVisible()
      await expect(page.getByTestId('task-row-t-2')).toBeVisible()
      await expect(page.getByTestId('task-row-t-3')).toHaveCount(0)
      await expect(page.getByTestId('task-stats')).toBeVisible()

      // Quick add: Enter creates the task for me, the field empties and keeps the keyboard.
      const quickAdd = page.getByRole('textbox', { name: tr('tasks.add_label') })
      await quickAdd.fill('Call Ada')
      const created = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/v1\/tasks$/.test(r.url()))
      await quickAdd.press('Enter')
      expect((await created).postDataJSON()).toMatchObject({ title: 'Call Ada', assignee_ids: [ME] })
      await expect(page.locator('[data-task-title]', { hasText: 'Call Ada' })).toBeVisible()
      await expect(quickAdd).toHaveValue('')
      await expect(quickAdd).toBeFocused()

      // The row checkbox completes the task...
      const markDone = page.getByRole('checkbox', { name: re('tasks.mark_done', { title: 'Review the NDA' }) })
      const completed = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/tasks/t-1/complete'))
      await markDone.click()
      await completed
      await expect(page.getByTestId('task-row-t-1')).toHaveCount(0)

      // ...and, with finished tasks shown, unchecking it reopens it.
      await page.getByRole('switch', { name: tr('tasks.show_completed') }).click()
      const markUndone = page.getByRole('checkbox', { name: re('tasks.mark_undone', { title: 'Review the NDA' }) })
      await expect(markUndone).toBeVisible()
      await expect(markUndone).toBeChecked()
      const reopened = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/tasks/t-1/reopen'))
      await markUndone.click()
      await reopened
      await expect(
        page.getByRole('checkbox', { name: re('tasks.mark_done', { title: 'Review the NDA' }) }),
      ).not.toBeChecked()
      await expect(page.getByTestId('task-row-t-3')).toBeVisible()
      await restScan(page, v, '/tasks (list)')

      // The board: three lanes.
      await page.getByTestId('view-kanban').click()
      await expect(page.getByTestId('task-kanban')).toBeVisible()
      await expect(page.getByTestId('col-open')).toBeVisible()
      await expect(page.getByTestId('col-in-progress')).toBeVisible()
      await expect(page.getByTestId('col-done')).toBeVisible()
      await restScan(page, v, '/tasks (board)')

      // Approvals replaces the task controls with its own panel.
      await page.getByTestId('tab-approvals').click()
      await expect(page.getByTestId('approve-wt-1')).toBeVisible()
      await expect(page.getByTestId('approve-wt-2')).toBeVisible()
      await expect(page.getByTestId('task-quick-add')).toHaveCount(0)
      await expect(page.getByTestId('task-stats')).toHaveCount(0)
      await restScan(page, v, '/tasks (approvals)')
    })
  }

  test('dark: 1440×900 en', async ({ page }) => {
    await setup(page, { w: 1440, h: 900, lng: 'en' })
    await mockApp(page, 'owner')
    await mockTasks(page)
    await mockApprovals(page)
    await page.goto('/tasks')
    await expect(page.getByTestId('task-row-t-1')).toBeVisible()
    await expect(page.getByTestId('task-row-t-2')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /tasks (list)')
  })
})

// ---- 3. Trash --------------------------------------------------------------

test.describe('Journey 59 — Trash', () => {
  for (const v of VARIANTS) {
    test(titleOf(v), async ({ page }) => {
      const { tr, re } = strings(v.lng)
      await setup(page, v)
      await mockApp(page, 'owner')
      await mockTrash(page, 'owner')
      await page.goto('/trash')
      await expectLocale(page, v)

      // The administrator's view: six documents (one cleared by its deleter, one under legal
      // hold) and a folder cohort. The empty-folder clean-up banner is on the Workspaces page now
      // (QA 2026-11-04 #20), so it is not up here.
      for (const id of ['tr-1', 'tr-2', 'tr-3', 'tr-4', 'tr-5', 'tr-6']) {
        await expect(page.getByTestId(`trash-row-${id}`)).toBeVisible()
      }
      await expect(page.getByTestId('trash-folder-row-tf-1')).toBeVisible()
      await expect(page.getByTestId('trash-row-tr-1').getByTestId('trash-cleared-badge')).toBeVisible()
      await expect(page.getByTestId('trash-row-tr-2').getByTestId('lifecycle-badge')).toBeVisible()
      await expect(page.getByTestId('empty-folder-cleanup')).toHaveCount(0)
      await restScan(page, v, '/trash (admin)')

      // Two rows selected: the bar replaces the toolbar and counts them. Restore puts both
      // back; the toast is a plain report, no Undo (undoing a restore would be a second delete).
      const bar = page.getByTestId('selection-bar')
      await page.getByTestId('trash-row-tr-1').getByRole('checkbox').click()
      await page.getByTestId('trash-row-tr-2').getByRole('checkbox').click()
      await expect(bar).toContainText(tr('selection.count', { count: 2 }))
      const bothRestored = Promise.all(
        ['tr-1', 'tr-2'].map((id) =>
          page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/admin/trash/${id}/restore`)),
        ),
      )
      await bar.getByRole('button', { name: tr('trash.restore'), exact: true }).click()
      await bothRestored
      const many = toasts(page).filter({ hasText: tr('trash.restored_many', { count: 2 }) })
      await expect(many).toBeVisible()
      await expect(many.getByRole('button', { name: tr('notify.undo') })).toHaveCount(0)
      await expect(many.getByRole('button', { name: tr('trash.open_restored') })).toHaveCount(0)
      await expect(page.getByTestId('trash-row-tr-1')).toHaveCount(0)
      await expect(page.getByTestId('trash-row-tr-2')).toHaveCount(0)
      await expect(bar).toHaveCount(0)

      // One row restored: its toast offers "Open" (not Undo), which goes to the document.
      await page.getByTestId('trash-restore-tr-3').click()
      const one = toasts(page).filter({ hasText: 'Signed renewal' })
      await expect(one).toBeVisible()
      await expect(one.getByRole('button', { name: tr('notify.undo') })).toHaveCount(0)
      await one.getByRole('button', { name: tr('trash.open_restored') }).click()
      await expect(page).toHaveURL(new RegExp(`/workspaces/${WS.contracts}/documents/tr-3$`))

      // Delete forever on a row asks for the document's title.
      await page.goto('/trash')
      await expect(page.getByTestId('trash-row-tr-5')).toBeVisible()
      await page.getByTestId('trash-purge-tr-5').click()
      await page.getByTestId('typed-confirm-input').fill('Archived vendor contracts')
      const purged = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/admin/trash/tr-5'))
      await page.getByTestId('trash-purge-confirm').click()
      await purged
      await expect(page.getByTestId('trash-row-tr-5')).toHaveCount(0)

      // The same trash as a member: no segments, no Empty trash, no way to delete for good,
      // only "Remove from my trash" (which erases nothing).
      // The owner's admin routes go with the owner, so a stray admin call from the member's
      // page would be aborted rather than answered.
      await dropAdminTrash(page)
      await mockApp(page, 'member')
      await page.goto('/trash')
      for (const id of ['tr-4', 'tr-6']) {
        await expect(page.getByTestId(`my-trash-row-${id}`)).toBeVisible()
      }
      await expect(page.getByTestId('trash-segments')).toHaveCount(0)
      await expect(page.getByTestId('empty-trash')).toHaveCount(0)
      await expect(page.locator('[data-testid^="trash-purge-"]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: re('trash.delete_named', { name: /.*/ }) })).toHaveCount(0)
      await expect(page.getByTestId('trash-remove-tr-4')).toHaveAttribute(
        'aria-label',
        re('trash.remove_named', { name: 'Vendor onboarding checklist' }),
      )
      await page.getByTestId('my-trash-row-tr-4').getByRole('checkbox').click()
      await expect(bar.getByRole('button', { name: tr('my_trash.clear') })).toBeVisible()
      await expect(page.getByText(tr('trash.delete_permanently'), { exact: true })).toHaveCount(0)
      await bar.getByRole('button', { name: tr('selection.clear') }).click()
      await expect(bar).toHaveCount(0)
      await restScan(page, v, '/trash (member)')
    })
  }

  test('dark: 1440×900 en', async ({ page }) => {
    await setup(page, { w: 1440, h: 900, lng: 'en' })
    await mockApp(page, 'owner')
    await mockTrash(page, 'owner')
    await page.goto('/trash')
    await expect(page.getByTestId('trash-folder-row-tf-1')).toBeVisible()
    await expect(page.getByTestId('trash-row-tr-1').getByTestId('trash-cleared-badge')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /trash (admin)')
  })
})

// ---- 4. Shared with me -----------------------------------------------------

test.describe('Journey 59 — Shared with me', () => {
  for (const v of VARIANTS) {
    test(titleOf(v), async ({ page }) => {
      const { tr } = strings(v.lng)
      await setup(page, v)
      await mockApp(page, 'member')
      await mockShared(page)
      await page.goto('/shared-with-me')
      await expectLocale(page, v)

      const doc = (id: string) => page.getByTestId(`shared-doc-${id}`)
      const folder = page.getByTestId('shared-folder-f-1')
      const search = page.locator('#shared-search')
      const summary = page.getByTestId('result-summary')

      // Three documents from two sharers and a folder, in one table.
      await expect(page.getByTestId('shared-with-me-list')).toBeVisible()
      await expect(doc(SHARED_DOC_A)).toContainText('Ada Lovelace')
      await expect(doc(SHARED_DOC_B)).toContainText('Omar Haddad')
      await expect(doc(SHARED_DOC_C)).toContainText('Ada Lovelace')
      await expect(folder).toBeVisible()
      await expect(summary).toHaveText(tr('filters.n_items', { count: 4 }))

      // A filter matches the name or the workspace: "contracts" is two documents and the folder.
      await search.fill('contracts')
      await expect(doc(SHARED_DOC_B)).toHaveCount(0)
      await expect(doc(SHARED_DOC_A)).toBeVisible()
      await expect(folder).toBeVisible()
      await expect(summary).toContainText(
        tr('filters.showing', { shown: 3, total: tr('filters.n_items', { count: 4 }) }),
      )

      // Pick a person: the People card from 1320px, the "Shared by" select below it. A folder
      // carries no sharer, so choosing anyone hides every folder.
      if (v.w >= 1320) {
        await expect(page.getByTestId('people-card')).toBeVisible()
        await page.getByTestId(`subnav-item-${ADA}`).click()
      } else {
        await expect(page.getByTestId('people-card')).toBeHidden()
        await page.getByRole('combobox', { name: tr('shared.col_by') }).click()
        await page.getByRole('option', { name: /Ada Lovelace/ }).click()
      }
      await expect(folder).toHaveCount(0)
      await expect(doc(SHARED_DOC_A)).toBeVisible()
      await expect(doc(SHARED_DOC_C)).toBeVisible()
      await expect(doc(SHARED_DOC_B)).toHaveCount(0)
      await expect(summary).toContainText(
        tr('filters.showing', { shown: 2, total: tr('filters.n_items', { count: 4 }) }),
      )

      // Clear filters restores every row and puts the keyboard back in the search field.
      await summary.getByRole('button', { name: tr('filters.clear') }).click()
      await expect(doc(SHARED_DOC_A)).toBeVisible()
      await expect(doc(SHARED_DOC_B)).toBeVisible()
      await expect(doc(SHARED_DOC_C)).toBeVisible()
      await expect(folder).toBeVisible()
      await expect(search).toHaveValue('')
      await expect(search).toBeFocused()
      await restScan(page, v, '/shared-with-me')
    })
  }

  test('dark: 1440×900 en', async ({ page }) => {
    await setup(page, { w: 1440, h: 900, lng: 'en' })
    await mockApp(page, 'member')
    await mockShared(page)
    await page.goto('/shared-with-me')
    await expect(page.getByTestId(`shared-doc-${SHARED_DOC_A}`)).toContainText('Ada Lovelace')
    await expect(page.getByTestId('shared-folder-f-1')).toBeVisible()
    await expect(page.getByTestId('people-card')).toBeVisible()
    await forceDark(page)
    await scan(page, 'dark /shared-with-me')
  })
})
