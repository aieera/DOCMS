// Journey 60 — the workspace files explorer (SP3): /workspaces/$workspaceId driven through its real
// flows in Chromium on a fully mocked backend (support/explorer-mocks.ts).
//
// The tree has three levels so navigation, Up and the ancestors walk have something to do:
//   Contracts (the workspace)
//     Drafts                          empty
//     NDAs
//       Signed                        Signed mutual NDA.pdf
//     [Root]  the designated root folder, hidden; holds the root files
//       Master Services Agreement.pdf, Supplier NDA.docx
// With `large: true` two more folders exist for the paging and windowing checks: Archive (130
// files: a page of 100 and a page of 30) and Scans (260 files, past the 200 where the lists window).
//
// What the journey asserts on is what the page ASKED for (the recorded requests: sort, query,
// paging, the move and its Undo, the upload's initiate) as well as what it drew. Menus, selects and
// the Sheet are left to the a11y gate (70), which scans them closed.

import { test, expect, type Locator, type Page } from '@playwright/test'

import { WS, mockApp } from './support/list-pages-mocks'
import { expectFocusWithin } from './support/ready'
import {
  FILE,
  FOLDER,
  MSA_TITLE,
  SIGNED_TITLE,
  SUPPLIER_TITLE,
  mockExplorer,
  type ExplorerMock,
  type ExplorerOptions,
} from './support/explorer-mocks'

const URL_BASE = `/workspaces/${WS.contracts}`

test.use({ viewport: { width: 1440, height: 900 } })

// ---- Helpers ---------------------------------------------------------------

async function openExplorer(
  page: Page,
  { path = URL_BASE, ...options }: ExplorerOptions & { path?: string } = {},
): Promise<ExplorerMock> {
  await mockApp(page, 'owner')
  const mock = await mockExplorer(page, options)
  await page.goto(path)
  await expect(page.getByRole('region', { name: 'File explorer' })).toBeVisible()
  return mock
}

const files = (page: Page) => page.getByRole('grid', { name: 'Files' })
/** A Details row by (part of) its name. The name of a row is every cell's text, so match loosely. */
const row = (page: Page, name: string | RegExp) => files(page).getByRole('row', { name })
const tile = (page: Page, name: string | RegExp) => page.getByRole('listbox', { name: 'Files' }).getByRole('option', { name })
/**
 * The status bar's visible live region: the folder's item count and size, then the selection. NOT the
 * whole "File explorer" region, which also holds the pane's "2 items selected" and every row, and not
 * the toast region, which is a polite live region too.
 */
const statusLive = (page: Page) =>
  page.getByRole('region', { name: 'File explorer' }).locator('[aria-live="polite"]:not(.sr-only)')
/** The status bar itself: the live region and what follows it (the sort, the workspace's totals). */
const statusBar = (page: Page) => statusLive(page).locator('..')
/** The name of a tree item: what a click on the item lands on (the item's box also holds its subfolders). */
const treeName = (page: Page, name: string) => page.getByRole('tree').getByRole('treeitem', { name }).locator('[data-tree-name]').first()
// Names put into an aria-label are wrapped in bidi isolates (lib/bidi.ts).
const ISO = '[\\u2066-\\u2069]*'
const folderParam = (page: Page) => new URL(page.url()).searchParams.get('folder')

// The Name of the rows, top to bottom (the first cell of each body row).
async function rowNames(page: Page): Promise<string[]> {
  return files(page).locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => (tr.querySelector('[data-col="name"]')?.textContent ?? tr.textContent ?? '').trim()),
  )
}

// ---- The journey -----------------------------------------------------------

test.describe('Journey 60 — workspace explorer', () => {
  test('the page draws the header, the tree, the list and the pane', async ({ page }) => {
    await openExplorer(page)

    await expect(page.getByRole('heading', { level: 1, name: 'Contracts' })).toBeVisible()
    await expect(page.getByTestId('workspace-members')).toBeVisible()
    // Folders first (A to Z, the designated root folder hidden), then the root folder's files.
    await expect(row(page, /Drafts/)).toBeVisible()
    await expect(row(page, /NDAs/)).toBeVisible()
    await expect(row(page, MSA_TITLE)).toBeVisible()
    await expect(row(page, SUPPLIER_TITLE)).toBeVisible()
    await expect(row(page, /^\s*Root\b/)).toHaveCount(0)
    // The tree beside the list, with the open workspace as its current location.
    const tree = page.getByRole('tree')
    await expect(tree.getByRole('treeitem', { name: 'Contracts' })).toHaveAttribute('aria-current', 'location')
    await expect(tree.getByRole('treeitem', { name: 'NDAs' })).toBeVisible()
    // The pane describes the open folder until something is selected.
    await expect(page.getByRole('complementary', { name: 'Details' })).toBeVisible()
    await expect(statusLive(page)).toHaveText(/^4 items · /)
  })

  test('the tree and a double click navigate; the path, the ancestors and Up follow', async ({ page }) => {
    const mock = await openExplorer(page)
    const path = page.getByRole('navigation', { name: 'Folder path' })
    const tree = page.getByRole('tree')

    // Double click on a folder row opens it.
    await row(page, /NDAs/).dblclick()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}`))
    await expect(path.locator('[aria-current="location"]')).toHaveText('NDAs')
    await expect(row(page, /Signed/)).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'NDAs' })).toHaveAttribute('aria-current', 'location')

    // One level deeper: the crumbs are the workspace, NDAs, Signed. The ancestors are not on the
    // wire: the client walked parent_folder_id through GET /folders/{id}.
    await row(page, /Signed/).dblclick()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.signed}`))
    await expect(row(page, SIGNED_TITLE)).toBeVisible()
    await expect(path.getByRole('button', { name: 'Contracts' })).toBeVisible()
    await expect(path.getByRole('button', { name: 'NDAs' })).toBeVisible()
    await expect(path.locator('[aria-current="location"]')).toHaveText('Signed')
    expect(mock.calls('GET', new RegExp(`/folders/${FOLDER.nda}$`)).length).toBeGreaterThan(0)

    // A crumb goes up to its folder; the tree's workspace item goes to the root.
    await path.getByRole('button', { name: 'NDAs' }).click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}(&|$)`))
    await treeName(page, 'Contracts').click()
    await expect.poll(() => folderParam(page)).toBeNull()
    await expect(row(page, MSA_TITLE)).toBeVisible()

    // A folder of the tree opens from the tree.
    await treeName(page, 'Drafts').click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.drafts}`))
    await expect(page.getByText('This folder is empty')).toBeVisible()
  })

  test('Back, Forward and Up', async ({ page }) => {
    await openExplorer(page)
    const back = page.getByRole('button', { name: 'Back' })
    const forward = page.getByRole('button', { name: 'Forward' })
    const up = page.getByRole('button', { name: 'Up one folder' })

    // The page opened on the root: nothing to go back or forward or up to.
    await expect(back).toBeDisabled()
    await expect(forward).toBeDisabled()
    await expect(up).toBeDisabled()

    await row(page, /NDAs/).dblclick()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}`))
    await row(page, /Signed/).dblclick()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.signed}`))
    await expect(back).toBeEnabled()
    await expect(forward).toBeDisabled()

    await back.click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}(&|$)`))
    await expect(forward).toBeEnabled()
    await forward.click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.signed}`))

    // Up walks to the parent, then to the workspace root.
    await expect(up).toBeEnabled()
    await up.click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}(&|$)`))
    await up.click()
    await expect.poll(() => folderParam(page)).toBeNull()
    await expect(row(page, MSA_TITLE)).toBeVisible()
    await expect(up).toBeDisabled()
    // Unavailable, not gone: the button says so with aria-disabled and keeps the focus the click gave it.
    await expect(up).toHaveAttribute('aria-disabled', 'true')
    await expect(up).toBeFocused()
  })

  // A page that opens on a folder (a bookmark, a shared link) has no history behind it and nothing
  // cached: the crumbs, the ancestors and Up all come from what the page fetches itself.
  test('a cold deep link into a nested folder draws the path, walks the ancestors, and Up goes to the parent', async ({ page }) => {
    const mock = await openExplorer(page, { path: `${URL_BASE}?folder=${FOLDER.signed}` })
    const path = page.getByRole('navigation', { name: 'Folder path' })
    await expect(row(page, SIGNED_TITLE)).toBeVisible()

    // Contracts > NDAs > Signed, from GET /folders/f-signed and the parent chain it names.
    await expect(path.getByRole('button', { name: 'Contracts' })).toBeVisible()
    await expect(path.getByRole('button', { name: 'NDAs' })).toBeVisible()
    await expect(path.locator('[aria-current="location"]')).toHaveText('Signed')
    expect(mock.calls('GET', new RegExp(`/folders/${FOLDER.signed}$`)).length).toBeGreaterThan(0)
    expect(mock.calls('GET', new RegExp(`/folders/${FOLDER.nda}$`)).length).toBeGreaterThan(0)
    // The tree opens down to the folder, which is its current location.
    await expect(page.getByRole('tree').getByRole('treeitem', { name: 'Signed' })).toHaveAttribute('aria-current', 'location')

    // No history behind the page: Back has nowhere to go. Up goes to the parent, not the root.
    await expect(page.getByRole('button', { name: 'Back' })).toBeDisabled()
    const up = page.getByRole('button', { name: 'Up one folder' })
    await expect(up).toBeEnabled()
    await up.click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}(&|$)`))
    await expect(path.locator('[aria-current="location"]')).toHaveText('NDAs')
    await expect(row(page, /Signed/)).toBeVisible()
  })

  test('a cold ?doc= opens Quick look over the explorer, and Escape closes it back to the folder', async ({ page }) => {
    await mockApp(page, 'owner')
    await mockExplorer(page)
    await page.goto(`${URL_BASE}?doc=${FILE.msa}`)

    const modal = page.getByTestId('document-viewer-modal')
    await expect(modal).toBeVisible()
    await expect(page.getByTestId('document-viewer-modal-title')).toHaveText(MSA_TITLE)
    // The explorer is behind it, on the root folder.
    await expect(page.getByTestId('explorer-list')).toBeAttached()
    await expectFocusWithin(page, '[role="dialog"]')

    await page.keyboard.press('Escape')
    await expect(modal).toBeHidden()
    await expect(page).not.toHaveURL(/doc=/)
    await expect(row(page, MSA_TITLE)).toBeVisible()
    // The page was opened on the document: there is no entry of ours to pop, so it replaced the URL
    // and Back does not reopen it (it leaves the page; the explorer's own Back stays off).
    await expect(page.getByRole('button', { name: 'Back' })).toBeDisabled()
  })

  test('the Name header sorts: ascending by default, then descending, as the list request says', async ({ page }) => {
    const mock = await openExplorer(page)
    await expect(row(page, MSA_TITLE)).toBeVisible()

    // The first request: the root folder, by title ascending, a page of 100.
    const first = mock.lists()[0]
    expect(first.query).toMatchObject({
      folder_id: FOLDER.root,
      sort_by: 'title',
      sort_order: 'SORT_ORDER_ASC',
      'pagination.page_size': '100',
    })
    expect(await rowNames(page)).toEqual(['Drafts', 'NDAs', MSA_TITLE, SUPPLIER_TITLE])

    await files(page).getByRole('columnheader', { name: /Name/ }).getByRole('button').click()
    await expect.poll(() => mock.lists().at(-1)?.query.sort_order).toBe('SORT_ORDER_DESC')
    expect(mock.lists().at(-1)?.query.sort_by).toBe('title')
    // The server sorts the files; the folders (first, sorted by the client) reverse as well.
    await expect.poll(() => rowNames(page)).toEqual(['NDAs', 'Drafts', SUPPLIER_TITLE, MSA_TITLE])
    await expect(page).toHaveURL(/sort=name/)
    await expect(page).toHaveURL(/dir=desc/)

    // Size starts in its natural direction: biggest first.
    await files(page).getByRole('columnheader', { name: /Size/ }).getByRole('button').click()
    await expect.poll(() => mock.lists().at(-1)?.query.sort_by).toBe('size_bytes')
    expect(mock.lists().at(-1)?.query.sort_order).toBe('SORT_ORDER_DESC')
    await expect(statusBar(page).getByText('Sorted by size')).toBeVisible()
  })

  test('typing in the search asks the server for it, and clearing it brings the folder back', async ({ page }) => {
    const mock = await openExplorer(page)
    await expect(row(page, MSA_TITLE)).toBeVisible()
    const search = page.getByRole('searchbox', { name: new RegExp(`Search ${ISO}Contracts`) })

    await search.fill('supplier')
    await expect.poll(() => mock.lists().at(-1)?.query.query).toBe('supplier')
    await expect(row(page, SUPPLIER_TITLE)).toBeVisible()
    await expect(row(page, MSA_TITLE)).toHaveCount(0)
    // Folders are filtered by name in the client: none matches.
    await expect(row(page, /NDAs/)).toHaveCount(0)
    await expect(page).toHaveURL(/q=supplier/)

    await search.fill('')
    await expect(row(page, MSA_TITLE)).toBeVisible()
    await expect(page).not.toHaveURL(/q=/)

    // A query with no match says so and names the query.
    await search.fill('zzz')
    const none = page.getByTestId('explorer-no-match')
    await expect(none.getByRole('heading', { name: new RegExp(`No files match “${ISO}zzz${ISO}”`) })).toBeVisible()
    await expect.poll(() => mock.lists().at(-1)?.query.query).toBe('zzz')
  })

  test('Ctrl+click selects two rows: the status bar and the pane say so', async ({ page }) => {
    await openExplorer(page)
    await row(page, MSA_TITLE).click()
    await expect(page.getByRole('heading', { level: 2, name: MSA_TITLE })).toBeVisible()
    await row(page, SUPPLIER_TITLE).click({ modifiers: ['Control'] })
    await expect(statusLive(page)).toContainText('2 selected')
    await expect(page.getByRole('complementary', { name: 'Details' }).getByText('2 items selected')).toBeVisible()
    // Escape clears the selection.
    await page.keyboard.press('Escape')
    await expect(statusLive(page)).not.toContainText('selected')
  })

  test('Upload through the file chooser asks storage to initiate an upload into the root folder', async ({ page }) => {
    const mock = await openExplorer(page)
    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('open-upload').click()
    await (await chooser).setFiles({ name: 'brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 e2e') })

    await expect.poll(() => mock.calls('POST', /\/storage\/uploads\/initiate$/).length).toBe(1)
    expect(mock.calls('POST', /\/storage\/uploads\/initiate$/)[0].body).toMatchObject({
      filename: 'brief.pdf',
      mime_type: 'application/pdf',
      workspace_id: WS.contracts,
      folder_id: FOLDER.root,
    })
  })

  test('New note creates a note in the open folder and opens it', async ({ page }) => {
    const mock = await openExplorer(page)
    await page.getByTestId('new-note').click()
    await expect(page).toHaveURL(new RegExp(`/workspaces/${WS.contracts}/documents/d-note-1\\?doctype=note`))
    expect(mock.calls('POST', /\/notes$/)[0].body).toMatchObject({
      workspace_id: WS.contracts,
      folder_id: FOLDER.root,
      doc_type: 'note',
    })
  })

  test('More > Add tags… tags every selected file', async ({ page }) => {
    const mock = await openExplorer(page)
    await row(page, MSA_TITLE).click()
    await row(page, SUPPLIER_TITLE).click({ modifiers: ['Control'] })

    await page.getByRole('button', { name: 'More actions for the selection' }).click()
    await page.getByRole('menuitem', { name: 'Add tags…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByTestId('bulk-tag-input').fill('urgent')
    await page.keyboard.press('Enter')
    await dialog.getByTestId('bulk-tag-apply').click()

    await expect.poll(() => mock.calls('PATCH', /\/documents\//).length).toBe(2)
    const patched = mock.calls('PATCH', /\/documents\//)
    expect(patched.map((r) => r.path).sort()).toEqual([`/api/v1/documents/${FILE.msa}`, `/api/v1/documents/${FILE.supplier}`])
    // Additive: the tags the file already had are kept.
    const msa = patched.find((r) => r.path.endsWith(FILE.msa))
    expect((msa?.body as { tags: string[] }).tags).toEqual(['contract', 'legal', 'urgent'])
  })

  test('a mouse drag onto a folder moves the file, and the toast Undo moves it back', async ({ page }) => {
    const mock = await openExplorer(page)
    const source = row(page, SUPPLIER_TITLE)
    const target = row(page, /Drafts/)
    await expect(source).toBeVisible()
    await dragRow(page, source, target)

    await expect.poll(() => mock.calls('POST', /\/move$/).length).toBe(1)
    expect(mock.calls('POST', /\/move$/)[0]).toMatchObject({
      path: `/api/v1/documents/${FILE.supplier}/move`,
      body: { target_folder_id: FOLDER.drafts },
    })
    await expect(row(page, SUPPLIER_TITLE)).toHaveCount(0)

    // The success toast offers Undo; it moves the file back to where it came from.
    await page.locator('[data-sonner-toast]').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => mock.calls('POST', /\/move$/).length).toBe(2)
    expect(mock.calls('POST', /\/move$/)[1]).toMatchObject({
      path: `/api/v1/documents/${FILE.supplier}/move`,
      body: { target_folder_id: FOLDER.root },
    })
    await expect(row(page, SUPPLIER_TITLE)).toBeVisible()
  })

  // The right-click menu runs the explorer's own commands: on a selected row it acts on the whole
  // selection; on a row outside it, the click selects that row alone first and the menu acts on it.
  test('a right-click menu acts on the whole selection when its row is part of it, else on its row alone', async ({ page }) => {
    const mock = await openExplorer(page)
    await row(page, MSA_TITLE).click()
    await row(page, SUPPLIER_TITLE).click({ modifiers: ['Control'] })
    await expect(row(page, SUPPLIER_TITLE)).toHaveAttribute('aria-selected', 'true')

    await row(page, SUPPLIER_TITLE).click({ button: 'right' })
    await expect(page.getByTestId('document-context-menu')).toBeVisible()
    await page.getByTestId('document-context-action-move').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Move 2 items' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // A row outside the selection: the secondary click selects it alone, and the menu is for it.
    await row(page, /Drafts/).click()
    await row(page, SUPPLIER_TITLE).click({ button: 'right' })
    // (An open menu hides the page from the accessibility tree, so the rows are found by their key.)
    await expect(page.locator(`[data-explorer-key="doc:${FILE.supplier}"]`)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator(`[data-explorer-key="folder:${FOLDER.drafts}"]`)).toHaveAttribute('aria-selected', 'false')
    await page.getByTestId('document-context-action-move').click()
    await expect(dialog.getByRole('heading', { name: /^Move (1 item|document)$/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    // Nothing was moved by either dialog.
    expect(mock.calls('POST', /\/move$/)).toHaveLength(0)
  })

  test('Tiles and the Size sort survive a reload', async ({ page }) => {
    const mock = await openExplorer(page)
    await files(page).getByRole('columnheader', { name: /Size/ }).getByRole('button').click()
    await expect.poll(() => mock.lists().at(-1)?.query.sort_by).toBe('size_bytes')
    await page.getByRole('button', { name: 'Tiles' }).click()
    await expect(page.getByRole('listbox', { name: 'Files' })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('listbox', { name: 'Files' })).toBeVisible()
    await expect(files(page)).toHaveCount(0)
    expect(mock.lists().at(-1)?.query).toMatchObject({ sort_by: 'size_bytes', sort_order: 'SORT_ORDER_DESC' })

    // The preference, not the URL: the bare address opens in Tiles, sorted by size, too.
    await page.goto(URL_BASE)
    await expect(page.getByRole('listbox', { name: 'Files' })).toBeVisible()
    await expect(statusBar(page).getByText('Sorted by size')).toBeVisible()
    expect(mock.lists().at(-1)?.query).toMatchObject({ sort_by: 'size_bytes', sort_order: 'SORT_ORDER_DESC' })
    await expect(tile(page, /Master Services Agreement/)).toBeVisible()
  })

  test('Space on a row opens Quick look, and Escape closes it with focus back on the row', async ({ page }) => {
    await openExplorer(page)
    const target = row(page, MSA_TITLE)
    await target.click()
    await expect(target).toBeFocused()
    await page.keyboard.press('Space')
    await expect(page).toHaveURL(new RegExp(`doc=${FILE.msa}`))
    await expect(page.getByTestId('document-viewer-modal')).toBeVisible()
    await expectFocusWithin(page, '[role="dialog"]')

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('document-viewer-modal')).toBeHidden()
    await expect(page).not.toHaveURL(/doc=/)
    await expect(target).toBeFocused()
  })

  // SP4 final review C-I-4 (reproduced here before the fix: the link also closed Quick look, whose
  // history Back ran after the link's push and landed on the explorer) and C-M-1 (the reader's place
  // comes along). The full page replaces the Quick look entry, so Back is the folder without it.
  test('Quick look\'s "Open as full page" lands on the document\'s page, on the same tab, and Back is the folder', async ({ page }) => {
    await openExplorer(page)
    const target = row(page, MSA_TITLE)
    await target.click()
    await page.keyboard.press('Space')
    const modal = page.getByTestId('document-viewer-modal')
    await expect(modal).toBeVisible()
    await expect(page.getByTestId('document-viewer-modal-title')).toHaveText(MSA_TITLE)
    await modal.getByRole('tab', { name: 'Activity' }).click()
    await expect(modal.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')

    await page.getByTestId('document-viewer-modal-expand').click()
    await expect(page).toHaveURL(new RegExp(`/workspaces/${WS.contracts}/documents/${FILE.msa}\\?tab=activity$`))
    await expect(page.getByRole('heading', { level: 1, name: MSA_TITLE })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('document-viewer-modal')).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${URL_BASE}$`))
    await expect(row(page, MSA_TITLE)).toBeVisible()
    await expect(page.getByTestId('document-viewer-modal')).toHaveCount(0)
  })

  test('at 1180px the tree is hidden and "Show folders" opens it in a dialog', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 900 })
    await openExplorer(page)
    await expect(page.getByRole('tree')).toBeHidden()

    const trigger = page.getByRole('button', { name: 'Show folders' })
    await trigger.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('tree')).toBeVisible()
    await sheet.getByRole('treeitem', { name: 'NDAs' }).click()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}`))
    await expect(sheet).toBeHidden()
  })
})

// What jsdom cannot show: layout, scrolling, focus rings and real pointer paths in Chromium.
test.describe('Journey 60 — workspace explorer in a real browser', () => {
  test('Details scrolls inside its frame, and the last row pages in the next 30 files', async ({ page }) => {
    const mock = await openExplorer(page, { large: true, path: `${URL_BASE}?folder=${FOLDER.archive}` })
    await expect(row(page, 'Archive 001.pdf')).toBeVisible()
    await expect(files(page).locator('tbody tr')).toHaveCount(100)

    // The page itself does not scroll: the list scrolls inside the card, and the status bar stays on screen.
    const frame = await page.evaluate(() => {
      const tr = document.querySelector('tbody tr')
      let box: Element | null = tr?.parentElement ?? null
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement
      // The scroller must be the list's OWN, inside the explorer card: not `main`, not the route's frame.
      const card = document.querySelector('section[aria-label="File explorer"]')
      const bar = document.querySelector('[aria-live="polite"]:not(.sr-only)')
      return {
        insideCard: !!box && box.closest('section') === card && card !== null,
        isMain: box?.tagName === 'MAIN',
        scrolls: !!box && box.scrollHeight > box.clientHeight + 100,
        shorterThanCard: !!box && !!card && box.clientHeight < card.clientHeight,
        pageScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
        barBottom: bar?.getBoundingClientRect().bottom ?? -1,
        viewport: window.innerHeight,
      }
    })
    expect(frame.insideCard, 'the scroller found is inside the explorer card').toBe(true)
    expect(frame.isMain, 'the scroller found is not the shell\'s main').toBe(false)
    expect(frame.scrolls, 'the rows scroll inside the list frame').toBe(true)
    expect(frame.shorterThanCard, 'the list frame is shorter than the card it scrolls in').toBe(true)
    expect(frame.pageScrolls, 'the page does not scroll').toBe(false)
    expect(frame.barBottom, 'the status bar is on screen').toBeGreaterThan(0)
    expect(frame.barBottom).toBeLessThanOrEqual(frame.viewport)

    // Scrolling the list to its end brings the last row near the viewport: the observer on it asks for page two.
    await files(page).locator('tbody tr').last().scrollIntoViewIfNeeded()
    await expect.poll(() => mock.lists().at(-1)?.query['pagination.page_token']).toBe('100')
    await expect(files(page).locator('tbody tr')).toHaveCount(130)
    await expect(row(page, 'Archive 130.pdf')).toBeVisible()
  })

  test('a keyboard-focused row draws its focus ring', async ({ page }) => {
    await openExplorer(page)
    await row(page, MSA_TITLE).click()
    await page.keyboard.press('ArrowUp')
    await expect(row(page, /NDAs/)).toBeFocused()
    // The ring is an inset shadow on the row's cells (DataTable rowFocus).
    const shadow = await row(page, /NDAs/).locator('td').nth(1).evaluate((td) => getComputedStyle(td).boxShadow)
    expect(shadow).not.toBe('none')
  })

  test('a folder row’s "N items" fits its Size cell', async ({ page }) => {
    await openExplorer(page, { large: true })
    await expect(row(page, /Scans/)).toBeVisible()
    const found = await files(page).locator('tbody tr').evaluateAll((trs) => {
      // The Size cell is the last one; a folder's reads "N items" (a file's is a size in bytes).
      const inspected: string[] = []
      const clipped: string[] = []
      for (const tr of trs) {
        const cell = tr.querySelector('td:last-child')
        const span = cell?.querySelector('span')
        if (!cell || !span || !/items?/.test(span.textContent ?? '')) continue
        inspected.push(span.textContent ?? '')
        const c = cell.getBoundingClientRect()
        const s = span.getBoundingClientRect()
        // The text is an inline span, so it is its box against the cell's that says whether it sticks out.
        if (s.left < c.left - 1 || s.right > c.right + 1) clipped.push(`${tr.textContent}: ${span.textContent}`)
      }
      return { inspected, clipped }
    })
    // Archive (130), Drafts, NDAs and Scans (260): the four folders of the root view, and no file.
    expect(found.inspected, 'the folder rows inspected').toHaveLength(4)
    expect(found.inspected).toContain('260 items')
    expect(found.clipped, 'a Size cell is clipped').toEqual([])
  })

  test('Shift+F10 and the menu key open exactly one context menu, and Escape returns focus to the row', async ({ page }) => {
    await openExplorer(page)
    const target = row(page, MSA_TITLE)
    await target.click()
    await expect(target).toBeFocused()

    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expect(page.getByTestId('document-context-menu')).toBeVisible()
    await expectFocusWithin(page, '[role="menu"]')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(target).toBeFocused()

    await page.keyboard.press('ContextMenu')
    await expect(page.getByRole('menu')).toHaveCount(1)
    await expectFocusWithin(page, '[role="menu"]')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(target).toBeFocused()
  })

  test('Tiles with 260 files: the window follows Home, End and PageDown, and focus lands on the tile', async ({ page }) => {
    const mock = await openExplorer(page, { large: true, path: `${URL_BASE}?folder=${FOLDER.scans}` })
    await page.getByRole('button', { name: 'Tiles' }).click()
    const options = page.getByRole('listbox', { name: 'Files' }).getByRole('option')
    await expect(tile(page, 'Scan 001.pdf')).toBeVisible()

    // Three pages of 100, 100 and 60: Tiles only windows past 200 loaded.
    const scroller = page.getByTestId('file-tiles')
    await expect
      .poll(async () => {
        await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
        return mock.lists().length
      })
      .toBe(3)
    await expect.poll(async () => (await options.count()) > 0 && (await options.first().getAttribute('aria-setsize'))).toBe('260')
    expect(await options.count(), 'only the rows near the view are in the DOM').toBeLessThan(260)

    // The window is laid out by padding and translateY: it follows the scroll and puts the tile in view.
    await scroller.evaluate((el) => el.scrollTo(0, 0))
    await tile(page, 'Scan 001.pdf').click()
    await expect(tile(page, 'Scan 001.pdf')).toBeFocused()
    const inView = (name: string) =>
      page.evaluate((n) => {
        const box = document.querySelector('[data-testid="file-tiles"]')!.getBoundingClientRect()
        const el = Array.from(document.querySelectorAll('[role="option"]')).find((o) => o.textContent?.includes(n))
        const r = el?.getBoundingClientRect()
        return !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && el === document.activeElement
      }, name)

    await page.keyboard.press('End')
    await expect.poll(() => inView('Scan 260.pdf')).toBe(true)
    await page.keyboard.press('Home')
    await expect.poll(() => inView('Scan 001.pdf')).toBe(true)

    // PageDown moves three rows of tiles.
    const columns = await page.evaluate(() => {
      const tops = Array.from(document.querySelectorAll('[role="option"]')).map((o) => Math.round(o.getBoundingClientRect().top))
      return tops.filter((t) => t === tops[0]).length
    })
    await page.keyboard.press('PageDown')
    const expected = `Scan ${String(3 * columns + 1).padStart(3, '0')}.pdf`
    await expect.poll(() => inView(expected)).toBe(true)
  })

  test('a folder tile that has keyboard focus still shows the drop outline while a drag hovers it', async ({ page }) => {
    await openExplorer(page)
    await page.getByRole('button', { name: 'Tiles' }).click()
    const source = tile(page, MSA_TITLE)
    const target = tile(page, /NDAs/)
    await expect(source).toBeVisible()
    const from = (await source.boundingBox())!
    const to = (await target.boundingBox())!

    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 })
    // Keyboard focus moves to the folder tile while the drag is on (the selection follows the active tile).
    await page.keyboard.press('ArrowLeft')
    await expect(target).toBeFocused()
    expect(await target.evaluate((el) => el.matches(':focus-visible')), 'the folder tile has a keyboard focus ring').toBe(true)
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })

    await expect
      .poll(() => target.evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}`))
      .toBe('solid 2px')
    await page.mouse.up()
  })

  test('the folders sheet closes on Enter and gives focus back to its button', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 900 })
    await openExplorer(page)
    const trigger = page.getByRole('button', { name: 'Show folders' })
    await trigger.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('tree')).toBeVisible()
    await sheet.getByRole('treeitem', { name: 'NDAs' }).focus()
    await page.keyboard.press('Enter')

    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(new RegExp(`folder=${FOLDER.nda}`))
    await expect(trigger).toBeFocused()
  })

  test('at 390px the command bar’s More menus and the pane toggle keep a target of at least 24px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openExplorer(page)
    const size = async (l: Locator) => {
      const box = await l.boundingBox()
      return box ? { w: Math.round(box.width), h: Math.round(box.height) } : null
    }
    const atLeast24 = (box: { w: number; h: number } | null, what: string) => {
      expect(box, `${what} is on the page`).not.toBeNull()
      expect(box!.w, `${what} width`).toBeGreaterThanOrEqual(24)
      expect(box!.h, `${what} height`).toBeGreaterThanOrEqual(24)
    }

    atLeast24(await size(page.getByRole('button', { name: 'Details pane' })), 'the pane toggle')
    atLeast24(await size(page.getByRole('button', { name: 'Tiles' })), 'the Tiles toggle')
    // One file selected: the document menu in the bar.
    await row(page, MSA_TITLE).click()
    atLeast24(await size(page.getByTestId(`document-actions-trigger-${FILE.msa}`)), 'the document More menu')
    // Two selected: the selection's More menu.
    await row(page, SUPPLIER_TITLE).click({ modifiers: ['Control'] })
    atLeast24(await size(page.getByRole('button', { name: 'More actions for the selection' })), 'the selection More menu')
    // One folder selected: the folder menu in the bar (Manage access and visibility; the bar has the rest).
    await row(page, /Drafts/).click()
    atLeast24(await size(page.getByRole('button', { name: 'Folder actions' })), 'the folder More menu')
  })
})

// Below 901px the card is as tall as its contents and the page's own frame scrolls (spec 3.2): the
// rows, the pane stacked under them and the status bar must all be reachable by scrolling it.
test.describe('Journey 60 — the page frame scrolls below 901px', () => {
  for (const [width, height] of [
    [860, 900],
    [390, 844],
  ] as const) {
    test(`at ${width}px the frame scrolls to the last row and the status bar, and the document does not`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openExplorer(page, { large: true, path: `${URL_BASE}?folder=${FOLDER.archive}` })
      await expect(row(page, 'Archive 001.pdf')).toBeVisible()
      await expect(files(page).locator('tbody tr')).toHaveCount(100)

      // The route's frame: the one box that scrolls the page, a direct child of the shell's main.
      const frameInfo = () =>
        page.evaluate(() => {
          const frame = document.querySelector('main#main-content > div')!
          const cs = getComputedStyle(frame)
          return {
            overflowY: cs.overflowY,
            scrollable: frame.scrollHeight > frame.clientHeight + 100,
            scrollTop: Math.round(frame.scrollTop),
            documentScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
            mainScrolls: document.querySelector('main#main-content')!.scrollHeight > document.querySelector('main#main-content')!.clientHeight + 1,
            sidewaysScroll: document.documentElement.scrollWidth > window.innerWidth,
          }
        })
      const before = await frameInfo()
      expect(before.overflowY, 'the frame is the scroll container').toBe('auto')
      expect(before.scrollable, 'the frame has more to scroll than it shows').toBe(true)
      expect(before.documentScrolls, 'the document does not scroll').toBe(false)
      expect(before.mainScrolls, 'main does not scroll: the frame does').toBe(false)
      expect(before.sidewaysScroll, 'the page does not scroll sideways').toBe(false)
      expect(before.scrollTop).toBe(0)

      // The last row, then the status bar, are reachable by scrolling (the frame, and the list inside the card if it scrolls).
      const inView = (locator: Locator) =>
        locator.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return r.top >= 0 && r.bottom <= window.innerHeight + 1 && r.height > 0
        })
      const last = files(page).locator('tbody tr').last()
      await last.scrollIntoViewIfNeeded()
      expect(await inView(last), 'the last loaded row is on screen after scrolling').toBe(true)
      await statusBar(page).scrollIntoViewIfNeeded()
      expect(await inView(statusBar(page)), 'the status bar is on screen after scrolling').toBe(true)
      expect((await frameInfo()).scrollTop, 'the frame itself scrolled to get there').toBeGreaterThan(0)
      expect((await frameInfo()).documentScrolls, 'and the document still does not').toBe(false)
    })
  }
})

test.describe('Journey 60 — a workspace that cannot be opened', () => {
  for (const [status, id, heading] of [
    [404, 'workspace-not-found', 'Workspace not found'],
    [403, 'workspace-forbidden', "You don't have access to this workspace"],
  ] as const) {
    test(`a ${status} replaces the page with one centred message and no upload`, async ({ page }) => {
      await mockApp(page, 'owner')
      await mockExplorer(page)
      // Registered after the explorer's routes, so it outranks their workspace answer.
      await page.route(`**/api/v1/workspaces/${WS.contracts}`, (r) =>
        r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: 'no' }) }),
      )
      await page.goto(URL_BASE)

      const card = page.getByTestId(id)
      await expect(card).toBeVisible()
      await expect(card.getByText(heading)).toBeVisible()
      await expect(page.getByTestId('open-upload')).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'File explorer' })).toHaveCount(0)

      // At 1440x900 the message sits in the content area, centred, and the page does not scroll.
      const layout = await page.evaluate((testId) => {
        const el = document.querySelector(`[data-testid="${testId}"]`)!.getBoundingClientRect()
        const main = document.querySelector('main')!.getBoundingClientRect()
        return {
          dx: Math.abs(el.left + el.width / 2 - (main.left + main.width / 2)),
          top: el.top,
          bottom: el.bottom,
          main: { top: main.top, bottom: main.bottom },
          pageScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
        }
      }, id)
      expect(layout.dx, 'centred in the content area').toBeLessThanOrEqual(2)
      expect(layout.top).toBeGreaterThanOrEqual(layout.main.top)
      expect(layout.bottom).toBeLessThanOrEqual(layout.main.bottom + 1)
      expect(layout.pageScrolls).toBe(false)
    })
  }
})

// A mouse drag with real pointer events: dnd-kit's pointer sensor starts after 6px of travel, so
// the pointer goes to the source, presses, moves in steps and releases over the target.
async function dragRow(page: Page, source: Locator, target: Locator) {
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('drag: source or target is not on screen')
  await page.mouse.move(from.x + 60, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 70, from.y + from.height / 2 + 8, { steps: 4 })
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
}
