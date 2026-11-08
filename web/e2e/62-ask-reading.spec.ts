// Journey 62 — what the whole-branch review found on /ask that only a running page shows: an answer
// that holds a table, the thread at browser zoom and on a short window, the press on the open
// conversation, a session that ends, and the rows and focus around them. It sits beside
// 62-ask-chat.spec.ts, which is at its line ceiling. Nothing reaches a gateway.

import { test, expect, type Page } from '@playwright/test'

import { LONG_CONV, mockAsk, mockAskRich } from './support/ask-mocks'
import { json } from './support/list-pages-mocks'

const main = (page: Page) => page.locator('#main-content')
const thread = (page: Page) => page.getByTestId('ask-thread')

async function openFromSheet(page: Page, id: string) {
  await page.getByTestId('ask-history-open').click()
  await page.getByRole('dialog', { name: 'Past questions' }).getByTestId(id).click()
  await expect(page.getByRole('dialog', { name: 'Past questions' })).toBeHidden()
}

/** Requests that read one conversation's messages. */
function countReads(page: Page, id: string) {
  const seen = { reads: 0 }
  page.on('request', (r) => { if (r.url().includes(`conversation_id=${id}`)) seen.reads += 1 })
  return seen
}

async function ask(page: Page, question: string) {
  await page.getByTestId('ask-input').fill(question)
  await page.getByTestId('ask-input').press('Enter')
}

const refuse = (page: Page, seconds: string) => page.route('**/api/v1/intelligence/qa', (r) =>
  r.fulfill({ status: 429, headers: { 'Retry-After': seconds }, contentType: 'application/json', body: '{}' }))

// ---- Tables ---------------------------------------------------------------------------------

for (const [width, height] of [[390, 844], [1440, 900]] as const) {
  test.describe(`Journey 62 — a table in an answer at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('keeps every word and date on one line, and scrolls in a box the keyboard can reach', async ({ page }) => {
      await mockAskRich(page)
      await page.goto('/ask')
      if (width === 390) await openFromSheet(page, 'ask-conv-c-rich')
      else await page.getByTestId('ask-conv-c-rich').click()
      const box = page.getByRole('group', { name: 'Table in the answer' })
      await expect(box).toBeVisible()

      // Every cell of the fixture is one word or one date: more than one line box means it was torn.
      const torn = await box.locator('th, td').evaluateAll((cells) => cells
        .filter((cell) => {
          const range = document.createRange()
          range.selectNodeContents(cell)
          return range.getClientRects().length > 1
        })
        .map((cell) => cell.textContent))
      expect(torn).toEqual([])

      // The table scrolls in its box; nothing else scrolls sideways.
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
      expect(await thread(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

      await box.focus()
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
    })
  })
}

// ---- Browser zoom and short windows (1280×720 at 200% and 300%) ------------------------------

for (const [width, height] of [[640, 360], [427, 240]] as const) {
  test.describe(`Journey 62 — /ask at ${width}×${height}`, () => {
    test.use({ viewport: { width, height } })

    test('the thread keeps a reading height; main scrolls, and the composer stays out of the answer', async ({ page }) => {
      await mockAsk(page)
      await page.goto('/ask')
      await openFromSheet(page, 'ask-conv-c-long')
      await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)

      const box = (await thread(page).boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(176)
      expect(await main(page).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
      await expect(page.getByTestId('ask-composer').locator('..')).toHaveCSS('position', 'static')

      // Only main scrolls. The status lines are absolutely positioned: outside `main`'s reach they
      // would make the document scroll too, and the wheel would then slide the shell off the screen.
      await page.mouse.move(width / 2, height - 10)
      for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 120)
      await expect.poll(() => main(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // At the end of main the whole composer is in view, under the thread and not over it.
      const composer = (await page.getByTestId('ask-composer').boundingBox())!
      expect(composer.y + composer.height).toBeLessThanOrEqual(height)
      const scrolled = (await thread(page).boundingBox())!
      expect(scrolled.y + scrolled.height).toBeLessThanOrEqual(composer.y + 1)

      // One scroll back, the thread fills main's top, and nothing lies over its last line.
      await main(page).evaluate((el, by) => el.scrollBy(0, by), scrolled.y - 56)
      const reading = (await thread(page).boundingBox())!
      expect(reading.y).toBeGreaterThanOrEqual(55)
      expect(reading.y + reading.height).toBeLessThanOrEqual(height)
      const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'),
        [reading.x + reading.width / 2, reading.y + reading.height - 2])
      expect(top).toBe('ask-thread')

      await page.getByTestId('ask-input').focus()
      await ask(page, 'When does it renew?')
      await expect(page.getByTestId('ask-msg-assistant').last()).toContainText('The newest answer')
    })
  })
}

test.describe('Journey 62 — /ask at 1280×720 is unchanged', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('a tall window keeps the thread as the only scroll box', async ({ page }) => {
    await mockAsk(page)
    await page.goto('/ask')
    await page.getByTestId('ask-conv-c-long').click()
    await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)
    expect(await main(page).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  })
})

// ---- The open conversation, and the sheet ------------------------------------------------------

test.describe('Journey 62 — /ask on a tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 } })

  test('a tap on the highlighted row reloads the conversation and closes the sheet', async ({ page }) => {
    await mockAsk(page)
    const seen = countReads(page, 'c-long')
    await page.goto('/ask')
    await openFromSheet(page, 'ask-conv-c-long')
    await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)
    await page.getByTestId('ask-history-open').click()
    const sheet = page.getByRole('dialog', { name: 'Past questions' })
    await expect(sheet.getByTestId('ask-conv-c-long')).toHaveAttribute('aria-pressed', 'true')
    await sheet.getByTestId('ask-conv-c-long').click()
    await expect(sheet).toBeHidden()
    await expect.poll(() => seen.reads).toBe(2)
    await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)
  })

  test('rotating with the sheet open leaves focus in the composer when it closes, and the rail comes back', async ({ page }) => {
    await mockAsk(page)
    await page.goto('/ask')
    await page.getByTestId('ask-history-open').click()
    await expect(page.getByRole('dialog', { name: 'Past questions' })).toBeVisible()
    await page.setViewportSize({ width: 1180, height: 820 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Past questions' })).toBeHidden()
    await expect(page.getByTestId('ask-input')).toBeFocused()
    await expect(page.getByTestId('ask-history')).toBeVisible()
  })
})

// ---- A session that ends, with the real client ---------------------------------------------------

test.describe('Journey 62 — /ask when the session has ended', () => {
  test.use({ viewport: { width: 1307, height: 744 } })

  test('the row and the question stay on screen, and Sign in goes to the login page and back', async ({ page }) => {
    await mockAsk(page)
    let dead = false
    await page.route('**/api/v1/intelligence/qa/history**', (r) =>
      (dead ? r.fulfill(json({ error: 'unauthorized' }, 401)) : r.fulfill(json({ conversations: [LONG_CONV] }))))
    await page.route('**/api/v1/intelligence/qa', (r) => {
      dead = true
      return r.fulfill(json({ error: 'unauthorized' }, 401))
    })
    await page.goto('/ask')
    await ask(page, 'A long question worth keeping')
    await expect(page.getByRole('alert').filter({ hasText: 'Your session has ended' })).toBeVisible()

    // The login page came 393ms after Enter (review I4): well past that, the row is still here.
    await page.waitForTimeout(1500)
    await expect(page).toHaveURL(/\/ask$/)
    const bubble = page.getByTestId('ask-msg-user').locator('p')
    await expect(bubble).toHaveText('A long question worth keeping')
    await expect(bubble).toHaveCSS('user-select', 'auto')
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)

    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/login\?redirect=%2Fask$/)
  })
})

// ---- The rows and focus around an answer ------------------------------------------------------

test.describe('Journey 62 — /ask errors and focus', () => {
  test.use({ viewport: { width: 1307, height: 744 } })

  test('after a 429 Try again waits out the seconds; an answered question leaves the old row without one', async ({ page }) => {
    await mockAsk(page)
    await refuse(page, '1')
    await page.goto('/ask')
    await ask(page, 'Too fast?')
    const tryAgain = page.getByRole('button', { name: 'Try again' })
    await expect(tryAgain).toBeDisabled()
    await expect(tryAgain).toBeEnabled({ timeout: 3000 })
    await expect(page.getByTestId('ask-scope')).toBeDisabled()

    await page.unroute('**/api/v1/intelligence/qa')
    await mockAsk(page)
    await tryAgain.click()
    await expect(page.getByTestId('ask-msg-assistant').last()).toContainText('The newest answer')
    await expect(tryAgain).toHaveCount(0)
    await expect(page.getByTestId('ask-input')).toBeFocused()
  })

  test('two presses during a stream leave one notice', async ({ page }) => {
    await mockAsk(page)
    await page.route('**/api/v1/intelligence/qa', () => { /* the stream stays open */ })
    await page.goto('/ask')
    await ask(page, 'A slow one?')
    await page.getByTestId('ask-new-chat').click()
    await page.getByTestId('ask-new-chat').click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Wait for the current answer' })).toHaveCount(1)
  })

  test('a suggestion pressed from the keyboard leaves focus in the composer', async ({ page }) => {
    await mockAsk(page)
    await page.goto('/ask')
    const suggestion = page.getByRole('button', { name: 'Summarize the key terms of the latest contract.' })
    await suggestion.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('ask-msg-assistant')).toContainText('The newest answer')
    await expect(page.getByTestId('ask-input')).toBeFocused()
  })

  test('under reduced motion [n] jumps to its source', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => {
      const calls: unknown[] = []
      Object.assign(window, { scrollCalls: calls })
      const original = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function record(this: Element, arg?: boolean | ScrollIntoViewOptions) {
        calls.push(arg)
        original.call(this, arg)
      }
    })
    await mockAsk(page)
    await page.goto('/ask')
    await ask(page, 'When does it renew?')
    await page.getByTestId('ask-msg-assistant').getByRole('button', { name: /^Source 1:/ }).click()
    const calls = await page.evaluate(() => (window as unknown as { scrollCalls: ScrollIntoViewOptions[] }).scrollCalls)
    expect(calls.at(-1)).toEqual({ block: 'nearest', behavior: 'auto' })
  })

  test('an Arabic UI shows the start of a long Latin workspace name in the scope select', async ({ page, baseURL }) => {
    const name = 'Regional Procurement and Vendor Management Europe Middle East Africa'
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL! }])
    await mockAsk(page)
    await page.route('**/api/v1/workspaces', (r) => r.fulfill(json({ workspaces: [{ id: 'ws-1', name }] })))
    await page.goto('/ask?workspace=ws-1')
    const label = page.getByTestId('ask-scope').locator('bdi')
    await expect(label).toHaveText(name)
    const startInView = await label.evaluate((el) => {
      const range = document.createRange()
      range.setStart(el.firstChild!, 0)
      range.setEnd(el.firstChild!, 1)
      const first = range.getBoundingClientRect()
      const clip = el.closest('span')!.getBoundingClientRect()
      return first.left >= clip.left - 1 && first.right <= clip.right + 1
    })
    expect(startInView).toBe(true)
  })
})

// ---- A small phone --------------------------------------------------------------------------

test.describe('Journey 62 — /ask at 360×640', () => {
  test.use({ viewport: { width: 360, height: 640 } })

  test('the empty page starts at the top of the hero, on arrival and after New question', async ({ page }) => {
    await mockAsk(page)
    await page.goto('/ask')
    await expect(page.getByRole('list', { name: 'Suggested questions' }).getByRole('button')).toHaveCount(4)
    const atStart = async () => {
      expect(await thread(page).evaluate((el) => el.scrollTop)).toBe(0)
      await expect(page.getByRole('heading', { level: 2, name: 'Ask about your documents' })).toBeInViewport()
    }
    await atStart()
    await openFromSheet(page, 'ask-conv-c-long')
    await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)
    await page.getByTestId('ask-history-open').click()
    await page.getByRole('dialog', { name: 'Past questions' }).getByTestId('ask-new-chat').click()
    await expect(page.getByRole('list', { name: 'Suggested questions' }).getByRole('button')).toHaveCount(4)
    await atStart()
  })
})
