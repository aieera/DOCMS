// Journey 66 (My settings) — the four sections of /settings, the one draft that spans them, the old
// URLs that land on them, and two-step set-up (SP6 spec 5). What holds the page while the recovery
// codes are on screen has its own file (66-my-settings-codes-step.spec.ts). All backend traffic is
// mocked (support/sign-in-mocks.ts).
//
// The matrix switch used for a draft is "Mentions in comments by email": off on a fresh account (an
// event with no rows is on for SeDoc and push only), so one click makes a real edit.

import { test, expect, type Page } from '@playwright/test'

import { ALICE, json, mockSettings, recordCalls, TOTP_SETUP } from './support/sign-in-mocks'

const SECTIONS = ['profile', 'preferences', 'notifications', 'security'] as const
const EMAIL_SWITCH = 'prefs-cell-comment.mention-email'

const nav = (page: Page) => page.getByRole('navigation', { name: 'Settings sections' })
const bar = (page: Page) => page.getByRole('region', { name: 'Unsaved changes' })
const dialog = (page: Page) => page.getByRole('alertdialog', { name: 'Leave without saving?' })
const focusIsOnBody = (page: Page) => page.evaluate(() => document.activeElement === document.body)

/**
 * The Notifications page's own "Preferences" link: an in-app navigation straight to a section, so the
 * history is [/notifications, the section] and Back leaves the settings (a section change keeps the path).
 */
async function openNotificationSettings(page: Page) {
  await page.goto('/notifications')
  await page.getByTestId('notif-preferences-link').click()
  await expect(page).toHaveURL(/\/settings\?section=notifications$/)
}

test.describe('Journey 66 — My settings', () => {
  test.beforeEach(async ({ page }) => {
    await mockSettings(page)
  })

  test('four sections, one URL each', async ({ page }) => {
    await page.goto('/settings')
    // No ?section= is the Profile section.
    await expect(nav(page).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('settings-section-profile')).toBeVisible()

    for (const id of SECTIONS) {
      const label = id[0].toUpperCase() + id.slice(1)
      await nav(page).getByRole('link', { name: label }).click()
      await expect(page).toHaveURL(`/settings?section=${id}`)
      // Exactly one link is the current one, and exactly one section is on screen.
      await expect(nav(page).locator('[aria-current="page"]')).toHaveText(label)
      for (const other of SECTIONS) {
        const panel = page.getByTestId(`settings-section-${other}`)
        if (other === id) await expect(panel).toBeVisible()
        else await expect(panel).toBeHidden()
      }
    }

    // A link straight to a section opens it, and a section the page doesn't know is Profile.
    await page.goto('/settings?section=security')
    await expect(page.getByTestId('settings-section-security')).toBeVisible()
    await page.goto('/settings?section=nope')
    await expect(nav(page).getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
  })

  test('a draft survives switching sections', async ({ page }) => {
    await page.goto('/settings?section=notifications')
    const email = page.getByTestId(EMAIL_SWITCH)
    await expect(email).toHaveAttribute('aria-checked', 'false')
    await email.click()
    await expect(email).toHaveAttribute('aria-checked', 'true')
    await expect(bar(page)).toContainText('You have unsaved changes')

    // The bar follows the draft to every section, and the switch is as it was left.
    for (const id of ['Profile', 'Security'] as const) {
      await nav(page).getByRole('link', { name: id }).click()
      await expect(bar(page)).toBeVisible()
    }
    await nav(page).getByRole('link', { name: 'Notifications' }).click()
    await expect(email).toHaveAttribute('aria-checked', 'true')

    // Discard puts the switch back and takes the bar away.
    await bar(page).getByRole('button', { name: 'Discard' }).click()
    await expect(email).toHaveAttribute('aria-checked', 'false')
    await expect(bar(page)).toHaveCount(0)
  })

  test('save, then a partial failure names the section', async ({ page }) => {
    // The real Preferences and Notifications sections, mounted together under one bar. Three parts of
    // the draft: the date format (saved on this device, so it cannot fail), the quiet-hours window
    // (PUT /dnd, succeeds) and a matrix switch (PUT /matrix, fails first). Preferences has no server call
    // a default build can reach: its language choice needs Arabic in the picker (the incomplete-locale gate).
    let failMatrix = true
    const sent: string[] = []
    await page.route('**/api/v1/notifications/preferences/matrix', (r) => {
      if (r.request().method() === 'GET') return r.fulfill(json({ cells: [] }))
      sent.push('matrix')
      return failMatrix
        ? r.fulfill(json({ type: 'INTERNAL', message: 'internal error', correlation_id: 'c-1' }, 500))
        : r.fulfill(json({ cells: [] }))
    })
    // What the server holds: the window once a PUT has stored it, so a re-read agrees with the save.
    let window: { dnd_start: string; dnd_end: string; timezone: string } | null = null
    await page.route('**/api/v1/notifications/dnd', (r) => {
      if (r.request().method() === 'PUT') {
        sent.push('dnd')
        const body = JSON.parse(r.request().postData() ?? '{}')
        window = { dnd_start: body.start, dnd_end: body.end, timezone: body.timezone }
        return r.fulfill(json(window))
      }
      return r.fulfill(json({ dnd: window }))
    })

    await page.goto('/settings?section=preferences')
    await page.getByRole('combobox', { name: 'Date format' }).click()
    await page.getByRole('option').filter({ hasText: /\d{4}-\d{2}-\d{2}/ }).click()
    await nav(page).getByRole('link', { name: 'Notifications' }).click()
    await page.getByTestId(EMAIL_SWITCH).click()
    await page.getByTestId('dnd-start').fill('22:00')
    await page.getByTestId('dnd-end').fill('07:00')

    await page.getByTestId('unsaved-save').click()

    // One inline sentence names the section that failed, and only it: Preferences saved.
    await expect(bar(page).getByRole('alert')).toHaveText("Couldn't save Notifications. Try again.")
    expect([...sent].sort(), 'each server part was sent once').toEqual(['dnd', 'matrix'])
    expect(await page.evaluate(() => localStorage.getItem('sedoc.dateFormat'))).toBe('iso')
    await expect(page.getByTestId(EMAIL_SWITCH)).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('dnd-start')).toHaveValue('22:00')

    // Try again: the failed part alone goes (the quiet hours and the format are saved, not sent twice),
    // the draft is kept, and the bar says saved.
    failMatrix = false
    await page.getByTestId('unsaved-save').click()
    await expect(bar(page).getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: 'Your settings are saved.' })).toBeVisible()
    expect([...sent].sort(), 'the retry sent the matrix again, and only it').toEqual(['dnd', 'matrix', 'matrix'])
  })

  test('leaving with a draft asks first', async ({ page }) => {
    await openNotificationSettings(page)
    await page.getByTestId(EMAIL_SWITCH).click()

    // An in-app link: Stay keeps the page and the draft.
    const link = page.getByTestId('app-sidebar').locator('a[href="/notifications"]')
    await link.click()
    await expect(dialog(page)).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Stay' }).click()
    await expect(page).toHaveURL(/\/settings\?section=notifications$/)
    await expect(page.getByTestId(EMAIL_SWITCH)).toHaveAttribute('aria-checked', 'true')
    expect(await focusIsOnBody(page), 'focus is back on a control').toBe(false)

    // Leave goes where the link pointed, and the draft is gone with the page.
    await link.click()
    await dialog(page).getByRole('button', { name: 'Leave' }).click()
    await expect(page).toHaveURL('/notifications')
    await expect(dialog(page)).toHaveCount(0)
  })

  test('leaving with a draft asks first, also on Back', async ({ page }) => {
    await openNotificationSettings(page)
    await page.getByTestId(EMAIL_SWITCH).click()

    await page.goBack()
    await expect(dialog(page)).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Stay' }).click()
    // Stay undoes the Back: same page, same draft, and focus somewhere a person can work from.
    await expect(page).toHaveURL(/\/settings\?section=notifications$/)
    await expect(page.getByTestId(EMAIL_SWITCH)).toHaveAttribute('aria-checked', 'true')
    await expect(bar(page)).toBeVisible()
    await expect.poll(() => focusIsOnBody(page), { message: 'focus is back on a control' }).toBe(false)

    // Back again, and this time Leave: the page before the settings is /notifications.
    await page.goBack()
    await dialog(page).getByRole('button', { name: 'Leave' }).click()
    await expect(page).toHaveURL('/notifications')
  })

  // Seat B I-1: visited sections stay mounted under `hidden`, so a dialog left open across a change of
  // section would sit over the wrong card. While an overlay is open, the browser's Back between sections
  // is refused, silently, as the codes step refuses one: the URL and the dialog stay, and Cancel hands
  // focus back to its opener. With nothing open, Back moves between sections again.
  test('Back with the sign-out-others dialog open is refused: the dialog and its section stay (seat B I-1)', async ({ page }) => {
    await openNotificationSettings(page)
    await nav(page).getByRole('link', { name: 'Security' }).click()
    await expect(page).toHaveURL(/section=security$/)
    await page.getByTestId('revoke-all-sessions').click()
    const confirm = page.getByRole('alertdialog', { name: 'Sign out of all other sessions?' })
    await expect(confirm).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL(/section=security$/)
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toHaveCount(0)
    await expect(page.getByTestId('revoke-all-sessions')).toBeFocused()

    await page.goBack()
    await expect(page).toHaveURL(/section=notifications$/)
  })

  test('old URLs land on their section', async ({ page }) => {
    const cases = [
      ['/settings/security', /\/settings\?section=security$/],
      ['/settings/security/mfa', /\/settings\?section=security#two-step$/],
      ['/settings/security/mfa/recovery', /\/settings\?section=security#recovery-codes$/],
      ['/settings/notifications', /\/settings\?section=notifications$/],
    ] as const
    for (const [from, to] of cases) {
      await page.goto(from)
      await expect(page).toHaveURL(to)
    }

    // The two-step row is scrolled to the top of the page's own scroller, not left far below it.
    await page.goto('/settings/security/mfa')
    const row = page.locator('#two-step')
    await expect(row).toBeInViewport()
    await expect.poll(async () => (await row.boundingBox())!.y, { message: 'the row is at the top of the view' }).toBeLessThan(160)
  })

  test('two-step set-up shows the QR and the recovery codes', async ({ page }) => {
    await mockSettings(page, { user: { ...ALICE, mfa_enabled: false }, methods: [] })
    await page.route('**/api/v1/auth/mfa/setup', (r) => r.fulfill(json(TOTP_SETUP)))
    const confirmed = await recordCalls(page, '**/api/v1/auth/mfa/confirm', (r) => r.fulfill(json({ mfa_enabled: true })))

    await page.goto('/settings?section=security')
    const toggle = page.getByRole('switch', { name: 'Two-step verification' })
    await expect(toggle).not.toBeChecked()
    await toggle.click()

    // Step one: the QR drawn here (a data URL, so the secret never leaves the page), the key by hand.
    // The dialog is named by its title, which changes with the step: find it by role alone.
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible()
    const qr = dialog.getByRole('img', { name: 'QR code to add SeDoc to your authenticator app' })
    await expect.poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    expect(await qr.getAttribute('src')).toMatch(/^data:image\//)
    await expect(dialog.getByText('JBSW Y3DP EHPK 3PXP')).toBeVisible()

    // Turn on stays off until six digits are in; the confirm call carries them and nothing else.
    const turnOn = dialog.getByRole('button', { name: 'Turn on' })
    await expect(turnOn).toBeDisabled()
    await dialog.getByLabel('Authenticator code').fill('123456')
    await turnOn.click()
    expect(confirmed).toEqual([{ totp_code: '123456' }])

    // Step two: the codes the server made, shown once. Finish waits for the box.
    await expect(dialog.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible()
    await expect(page.getByTestId('recovery-codes-list').getByRole('listitem')).toHaveText(TOTP_SETUP.recovery_codes)
    const finish = dialog.getByRole('button', { name: 'Finish' })
    await expect(finish).toBeDisabled()
    await dialog.getByRole('checkbox', { name: "I've saved these codes" }).check()
    await expect(finish).toBeEnabled()
    await finish.click()

    // Two-step is on, and focus is on the page, not lost with the dialog.
    await expect(dialog).toHaveCount(0)
    await expect(toggle).toBeChecked()
    expect(await focusIsOnBody(page), 'focus is back on a control').toBe(false)
  })
})
