// Journey 62 (e2e/62-ask-chat.spec.ts, the name SP1 §10 fixed; the QA wave of 2026-11-04 added it
// as 62-ask-chat-layout.spec.ts, and SP5 renamed it so the Ask journey is one file). The SP5 cases
// for the page's history, composer, errors and mobile layout are added here, on `mockAsk`.
// It also holds the Reports and Clauses frame measurements at the end.
//
// The Ask page's chat frame (QA 2026-11-04 #7). At the reporter's viewport
// (1307×744) the page overflowed: `main` scrolled and the composer's hint was cut off. The route is
// now flush: `main` never scrolls, the thread is the one scroll box, the composer stays in view and
// the thread follows the newest message. Measured on the rendered page; nothing reaches a gateway
// (the catch-all aborts every API call the test does not answer).

import { test, expect, type Page } from '@playwright/test'

import { LONG_CONV, mockAsk, mockThreeConversations } from './support/ask-mocks'
import { forceDark, scan } from './support/axe'
import { json, mockApp } from './support/list-pages-mocks'
import { settle } from './support/ready'

const VIEWPORTS = [
  { width: 1307, height: 744 },
  { width: 1280, height: 720 },
]

/** Scroll geometry of an element: how far it can scroll, and where it is. */
const scrollOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => ({
    overflow: el.scrollHeight - el.clientHeight,
    fromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
  }))

async function expectFrameFits(page: Page, height: number, controls = ['ask-input', 'ask-send', 'composer-hint']) {
  // Neither the shell's main nor the page frame nor the document scrolls.
  expect((await scrollOf(page, '#main-content')).overflow).toBeLessThanOrEqual(1)
  expect((await scrollOf(page, '[data-testid="ask-page"]')).overflow).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1)
  // The composer and its hint are whole and inside the viewport.
  for (const id of controls) {
    const box = await page.getByTestId(id).boundingBox()
    expect(box, id).not.toBeNull()
    expect(box!.y + box!.height, id).toBeLessThanOrEqual(height)
  }
}

for (const vp of VIEWPORTS) {
  test.describe(`Journey 62 — /ask chat frame at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp })

    test('the empty page fits the viewport: main does not scroll, the composer and its hint are in view', async ({ page }) => {
      await mockAsk(page)
      await page.goto('/ask')
      await expect(page.getByRole('list', { name: 'Suggested questions' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Summarize the key terms of the latest contract.' })).toBeVisible()
      await expectFrameFits(page, vp.height)
    })

    test('a long conversation scrolls in the thread only, opens on its newest message and follows a new answer', async ({ page }) => {
      await mockAsk(page)
      await page.goto('/ask')
      await page.getByTestId('ask-conv-c-long').click()
      await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)

      const thread = await scrollOf(page, '[data-testid="ask-thread"]')
      expect(thread.overflow).toBeGreaterThan(100)
      expect(thread.fromBottom).toBeLessThanOrEqual(2)
      await expectFrameFits(page, vp.height)

      // Scrolled up, the reader stays where they are; sending pins the thread to the new turn.
      await page.getByTestId('ask-thread').evaluate((el) => { el.scrollTop = 0 })
      await page.getByTestId('ask-input').fill('When does it renew?')
      await page.getByTestId('ask-input').press('Enter')
      const newest = page.getByTestId('ask-msg-assistant').last()
      await expect(newest).toContainText('The newest answer')
      await expect(newest.getByRole('note')).toHaveText("1 document wasn't searched (no searchable text yet).")
      await expect.poll(async () => (await scrollOf(page, '[data-testid="ask-thread"]')).fromBottom).toBeLessThanOrEqual(2)
      await expect(newest).toBeInViewport()
      await expectFrameFits(page, vp.height)

      // The [1] in the answer takes focus to its source chip.
      await newest.getByRole('button', { name: /^Source 1:/ }).click()
      await expect(newest.getByRole('link', { name: /Vendor Agreement\.pdf/ })).toBeFocused()
    })
  })
}

test.describe('Journey 62 — /ask history, composer and errors', () => {
  test.use({ viewport: { width: 1307, height: 744 } })

  test('the history groups by day, filters by title and opens a conversation', async ({ page }) => {
    await mockAsk(page)
    await mockThreeConversations(page)
    await page.goto('/ask')
    await expect(page.getByRole('group', { name: 'Today' }).getByRole('button')).toHaveCount(1)
    const earlier = page.getByRole('group', { name: 'Earlier' })
    await expect(earlier.getByRole('button')).toHaveCount(2)
    await expect(page.getByTestId('ask-conv-c-day')).toContainText('Yesterday')

    const filter = page.getByRole('searchbox', { name: 'Search past questions' })
    await filter.fill('gifts')
    await expect(page.getByTestId('ask-conv-c-now')).toBeVisible()
    await expect(page.getByTestId('ask-conv-c-long')).toHaveCount(0)
    await filter.fill('')

    await page.getByTestId('ask-conv-c-long').click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contract renewals')
    await expect(page.getByTestId('ask-msg-user')).toContainText('what does the renewal clause say?')
    await expect(page.getByTestId('ask-conv-c-long')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('ask-scope')).toBeDisabled()
  })

  test('a full history scrolls in its own pane and leaves the frame fitted', async ({ page }) => {
    await mockAsk(page)
    const list = Array.from({ length: 30 }, (_, i) => ({ ...LONG_CONV, id: `c-${i}`, title: `Question ${i}` }))
    await page.route('**/api/v1/intelligence/qa/history**', (r) => r.fulfill(json({ conversations: list })))
    await page.goto('/ask')
    await expect(page.getByTestId('ask-conv-c-29')).toBeAttached()
    await expect(page.getByText('Showing your 30 most recent questions.')).toBeVisible()
    expect((await scrollOf(page, '[data-testid="ask-history"]')).overflow).toBeGreaterThan(100)
    await expectFrameFits(page, 744)
  })

  test('Shift+Enter then Enter posts one question with a newline, and the answer shows its source', async ({ page }) => {
    await mockAsk(page)
    const posted: Array<{ question?: string }> = []
    await page.route('**/api/v1/intelligence/qa', (r) => {
      posted.push(r.request().postDataJSON())
      return r.fallback()
    })
    await page.goto('/ask')
    const input = page.getByTestId('ask-input')
    await input.fill('First line')
    await input.press('Shift+Enter')
    await input.pressSequentially('second line')
    await input.press('Enter')
    const answer = page.getByTestId('ask-msg-assistant')
    await expect(answer).toContainText('The newest answer')
    await expect(answer.getByRole('link', { name: /Vendor Agreement\.pdf/ })).toBeVisible()
    expect(posted.map((p) => p.question)).toEqual(['First line\nsecond line'])
    await expect(input).toHaveValue('')
    await expect(input).toBeFocused()
  })

  test('a 429 says how long to wait, inline, with no toast', async ({ page }) => {
    await mockAsk(page)
    await page.route('**/api/v1/intelligence/qa', (r) =>
      r.fulfill({ status: 429, headers: { 'Retry-After': '7' }, contentType: 'application/json', body: '{}' }))
    await page.goto('/ask')
    await page.getByTestId('ask-input').fill('Too fast?')
    await page.getByTestId('ask-input').press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: 'Try again in 7 seconds' })).toBeVisible()
    await expect(page.getByTestId('ask-msg-user')).toContainText('Too fast?')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  })

  /** Where an asked question's bubble sits in the thread, and the direction it reads in. */
  async function askArabic(page: Page) {
    await page.goto('/ask')
    await page.getByTestId('ask-input').fill('متى يتجدد العقد؟')
    await page.getByTestId('ask-input').press('Enter')
    const bubble = page.getByTestId('ask-msg-user').locator('p')
    await expect(bubble).toBeVisible()
    const box = (await bubble.boundingBox())!
    const thread = (await page.getByTestId('ask-thread').boundingBox())!
    return {
      leftHalf: box.x + box.width / 2 < thread.x + thread.width / 2,
      direction: await bubble.evaluate((el) => getComputedStyle(el).direction),
    }
  }

  test('an Arabic question sits at the inline end and reads right to left, in either UI', async ({ page, baseURL }) => {
    await mockAsk(page)
    expect(await askArabic(page)).toEqual({ leftHalf: false, direction: 'rtl' })
    await page.context().addCookies([{ name: 'dms_locale', value: 'ar', url: baseURL! }])
    expect(await askArabic(page)).toEqual({ leftHalf: true, direction: 'rtl' })
  })
})

test.describe('Journey 62 — /ask at 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the composer is in view, and the history lives in a sheet', async ({ page }) => {
    const expectComposerInView = async () => {
      const composer = (await page.getByTestId('ask-composer').boundingBox())!
      expect(composer.y + composer.height).toBeLessThanOrEqual(844)
      expect(composer.x).toBeGreaterThanOrEqual(0)
      expect(composer.x + composer.width).toBeLessThanOrEqual(390)
    }
    await mockAsk(page)
    await page.goto('/ask')
    await expectComposerInView()
    await expect(page.getByTestId('composer-hint')).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    await expect(page.getByTestId('ask-history')).toBeHidden()
    await page.getByRole('button', { name: 'Past questions' }).click()
    const sheet = page.getByRole('dialog', { name: 'Past questions' })
    await sheet.getByTestId('ask-conv-c-long').click()
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contract renewals')
    await expect(page.getByTestId('ask-msg-assistant')).toHaveCount(10)
    // The hint is hidden at this width, so it is left out of the frame check.
    await expectFrameFits(page, 844, ['ask-input', 'ask-send'])
    await expectComposerInView()
  })
})

// The suggestions stack below 520px and sit in two columns from it.
test.describe('Journey 62 — /ask hero breakpoint', () => {
  for (const [width, columns] of [[519, 1], [520, 2]] as const) {
    test.describe(`at ${width}px`, () => {
      test.use({ viewport: { width, height: 844 } })

      test(`the suggestions take ${columns} column${columns === 2 ? 's' : ''}`, async ({ page }) => {
        await mockAsk(page)
        await page.goto('/ask')
        const suggestions = page.getByRole('list', { name: 'Suggested questions' }).getByRole('button')
        await expect(suggestions).toHaveCount(4)
        const lefts = await suggestions.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x))
        expect(new Set(lefts).size).toBe(columns)
      })
    })
  }
})

// Where the list changes place: beside the chat from 1101px up, in the sheet below it.
test.describe('Journey 62 — /ask history breakpoint', () => {
  for (const [width, beside] of [[1100, false], [1101, true]] as const) {
    test.describe(`at ${width}px`, () => {
      test.use({ viewport: { width, height: 744 } })

      test(`the list ${beside ? 'sits beside the chat' : 'is behind Past questions'}`, async ({ page }) => {
        await mockAsk(page)
        await page.goto('/ask')
        await expect(page.getByRole('button', { name: 'Past questions' })).toBeVisible({ visible: !beside })
        await expect(page.getByTestId('ask-history')).toBeVisible({ visible: beside })
      })
    })
  }
})

// The answer's [n] markers, its sources and its note, the suggestions and the composer's keyboard
// hint, scanned with the real stylesheet (jsdom computes no contrast), light and dark.
test.describe('Journey 62 — /ask axe', () => {
  test.use({ viewport: { width: 1307, height: 744 } })

  for (const dark of [false, true]) {
    test(`an answer with sources and the not-searched note${dark ? ' (dark)' : ''}`, async ({ page }) => {
      await mockAsk(page)
      await page.goto('/ask')
      await expect(page.getByRole('list', { name: 'Suggested questions' }).getByRole('button')).toHaveCount(4)
      if (dark) await forceDark(page)
      await settle(page)
      await scan(page, `/ask empty${dark ? ' dark' : ''}`)
      await page.getByTestId('ask-input').fill('When does it renew?')
      await page.getByTestId('ask-input').press('Enter')
      await expect(page.getByTestId('ask-not-searched')).toBeVisible()
      await settle(page)
      await scan(page, `/ask answered${dark ? ' dark' : ''}`)
    })
  }
})

// QA #17.1 and #11: Reports and Clauses sit in the same frame as the rebuilt pages (they were
// padded twice), and the Reports date inputs have room for their calendar button.
test.describe('Journey 62 — Reports and Clauses frame at 1307×744', () => {
  test.use({ viewport: { width: 1307, height: 744 } })

  async function mockFramePages(page: Page) {
    await mockApp(page, 'owner')
    await page.route('**/api/v1/clauses**', (r) => r.fulfill(json({ clauses: [], total: 0 })))
    await page.route('**/api/v1/analytics/datasets', (r) => r.fulfill(json({ datasets: [
      { name: 'documents', dimensions: ['document_class', 'doc_type', 'created_month'], measures: ['count'] },
    ] })))
    await page.route('**/api/v1/analytics/reports', (r) => r.fulfill(json({ reports: [] })))
  }

  const headingX = async (page: Page) => (await page.getByRole('heading', { level: 1 }).boundingBox())!.x

  test('Reports and Clauses put their title where Workspaces does', async ({ page }) => {
    await mockFramePages(page)
    await page.goto('/workspaces')
    await expect(page.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeVisible()
    const x = await headingX(page)
    await page.goto('/reports')
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()
    expect(Math.abs((await headingX(page)) - x)).toBeLessThanOrEqual(1)
    await page.goto('/clauses')
    await expect(page.getByRole('heading', { level: 1, name: 'Clauses' })).toBeVisible()
    expect(Math.abs((await headingX(page)) - x)).toBeLessThanOrEqual(1)
  })

  test('the Reports date inputs are wide enough for a date and the calendar button', async ({ page }) => {
    await mockFramePages(page)
    await page.goto('/reports?tab=custom')
    for (const name of ['From', 'To']) {
      const box = (await page.getByLabel(name, { exact: true }).boundingBox())!
      expect(box.width, name).toBeGreaterThanOrEqual(200)
    }
  })
})
