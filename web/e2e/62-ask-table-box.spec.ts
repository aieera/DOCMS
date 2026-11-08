// Journey 62 — a table's scroll box while the page around it changes, and a press on a touch screen.
// The re-review's N1 and N3, beside 62-ask-reading.spec.ts, which is at its line ceiling. The page
// re-renders the answer on every keystroke in the composer and every chunk of a stream, so these
// change something between the reader's place and the assertion. Nothing reaches a gateway.

import { test, expect, type Page } from '@playwright/test'

import { mockAsk, mockAskRich } from './support/ask-mocks'
import { json } from './support/list-pages-mocks'

type Sse = { sse?: ReadableStreamDefaultController<Uint8Array> }

/** Answers /intelligence/qa with a stream the test feeds: `route.fulfill` hands over a whole body at once. */
function feedStream(page: Page) {
  return page.addInitScript(() => {
    const real = window.fetch
    window.fetch = (input, init) => {
      if (!String(input).endsWith('/intelligence/qa')) return real(input, init)
      const body = new ReadableStream<Uint8Array>({ start(c) { (window as Sse & Window).sse = c } })
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })
}

const emit = (page: Page, frame: Record<string, unknown>) => page.evaluate((f) => {
  (window as Sse & Window).sse!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(f)}\n\n`))
}, frame)

const tableBox = (page: Page) => page.getByRole('group', { name: 'Table in the answer' })

async function openTheConversation(page: Page) {
  await page.goto('/ask')
  await page.getByTestId('ask-conv-c-rich').click()
  await expect(tableBox(page)).toBeVisible()
}

test.describe('Journey 62 — a table in an earlier answer, while the page changes', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a keystroke in the composer keeps the box and where it was scrolled', async ({ page }) => {
    await mockAskRich(page)
    await openTheConversation(page)
    const scrolled = await tableBox(page).evaluate((el) => {
      el.scrollLeft = el.scrollWidth
      el.setAttribute('data-same-element', '')
      return el.scrollLeft
    })
    expect(scrolled).toBeGreaterThan(0)

    await page.getByTestId('ask-input').click()
    await page.keyboard.type('Which of these renews first?')
    await expect(page.getByTestId('ask-input')).toHaveValue('Which of these renews first?')
    await expect(tableBox(page)).toHaveAttribute('data-same-element', '')
    expect(await tableBox(page).evaluate((el) => el.scrollLeft)).toBe(scrolled)
  })

  test('focus on the box survives the next chunk of a later stream', async ({ page }) => {
    await feedStream(page)
    await mockAskRich(page)
    await openTheConversation(page)
    await page.getByTestId('ask-input').fill('A follow-up?')
    await page.getByTestId('ask-input').press('Enter')
    await expect(page.getByTestId('ask-msg-user').last()).toContainText('A follow-up?')

    const answer = page.getByTestId('ask-msg-assistant').last()
    await emit(page, { type: 'chunk', text: 'The first part. ' })
    await expect(answer).toContainText('The first part.')
    await tableBox(page).focus()
    await expect(tableBox(page)).toBeFocused()

    await emit(page, { type: 'chunk', text: 'The second part.' })
    await expect(answer).toContainText('The second part.')
    await expect(tableBox(page)).toBeFocused()
  })
})

test.describe('Journey 62 — /ask on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  const expectFinger = async (page: Page) =>
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true)

  test('a tapped suggestion does not focus the composer, so no keyboard rises over the answer', async ({ page }) => {
    await mockAsk(page)
    await page.goto('/ask')
    await expectFinger(page)
    await page.getByRole('button', { name: 'Summarize the key terms of the latest contract.' }).tap()
    await expect(page.getByTestId('ask-msg-assistant')).toContainText('The newest answer')
    await expect(page.getByTestId('ask-input')).not.toBeFocused()
  })

  test('nor does a tapped Try again', async ({ page }) => {
    await mockAsk(page)
    let refused = false
    await page.route('**/api/v1/intelligence/qa', (r) => {
      if (refused) return r.fallback()
      refused = true
      return r.fulfill(json({}, 503))
    })
    await page.goto('/ask')
    await expectFinger(page)
    await page.getByRole('button', { name: 'Summarize the key terms of the latest contract.' }).tap()
    await page.getByRole('button', { name: 'Try again' }).tap()
    await expect(page.getByTestId('ask-msg-assistant').last()).toContainText('The newest answer')
    await expect(page.getByTestId('ask-input')).not.toBeFocused()
  })
})
