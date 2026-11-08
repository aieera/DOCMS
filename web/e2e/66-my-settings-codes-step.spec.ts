// Journey 66 (My settings), the recovery-codes step of two-step set-up: while the codes are on screen
// they exist nowhere else (the server turned two-step on at "Turn on", and shows them once), so
// nothing but Finish may take the dialog away. Escape, an outside press, Back, a link and a reload
// are refused; saving the codes (Download) must not trip the browser's own "leave page?" prompt.
//
// The dialog's guard is a router blocker with no prompt (useCodesStepGuard); a draft elsewhere on the
// page must not put its "Leave without saving?" dialog over the codes (SettingsLeaveGuard stands aside).

import { test, expect, type Dialog, type Page } from '@playwright/test'

import { ALICE, json, mockSettings, TOTP_SETUP } from './support/sign-in-mocks'

const EMAIL_SWITCH = 'prefs-cell-comment.mention-email'

const nav = (page: Page) => page.getByRole('navigation', { name: 'Settings sections' })
const codesDialog = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Save your recovery codes' })

/** Signed in without two-step; the page is on Security and the set-up has just shown the codes. */
async function reachCodesStep(page: Page) {
  await mockSettings(page, { user: { ...ALICE, mfa_enabled: false }, methods: [] })
  await page.route('**/api/v1/auth/mfa/setup', (r) => r.fulfill(json(TOTP_SETUP)))
  await page.route('**/api/v1/auth/mfa/confirm', (r) => r.fulfill(json({ mfa_enabled: true })))
  // From the Notifications page's own link, so the history has an in-app entry behind the settings.
  await page.goto('/notifications')
  await page.getByTestId('notif-preferences-link').click()
  await expect(page).toHaveURL(/\/settings\?section=notifications$/)
}

async function openCodes(page: Page) {
  await nav(page).getByRole('link', { name: 'Security' }).click()
  await page.getByRole('switch', { name: 'Two-step verification' }).click()
  await page.getByLabel('Authenticator code').fill('123456')
  await page.getByRole('button', { name: 'Turn on' }).click()
  await expect(codesDialog(page)).toBeVisible()
}

test.describe('Journey 66 — My settings, the recovery-codes step', () => {
  test('Escape, an outside press and Back leave the codes on screen', async ({ page }) => {
    await reachCodesStep(page)
    await openCodes(page)
    const url = page.url()
    const dialog = codesDialog(page)

    // No X, and Escape and a press on the overlay do nothing.
    await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.mouse.click(4, 4)
    await expect(dialog).toBeVisible()

    // Back is refused outright: no prompt, the same URL, the same codes.
    await page.goBack()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page).toHaveURL(url)
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('recovery-codes-list').getByRole('listitem')).toHaveCount(TOTP_SETUP.recovery_codes.length)

    // A link is refused the same way. The dialog is modal, so the click goes through the DOM.
    await page.getByTestId('app-sidebar').locator('a[href="/notifications"]').dispatchEvent('click')
    await expect(page).toHaveURL(url)
    await expect(dialog).toBeVisible()

    // Finish releases the page: Back leaves for the section before it.
    await dialog.getByRole('checkbox', { name: "I've saved these codes" }).check()
    await dialog.getByRole('button', { name: 'Finish' }).click()
    await expect(dialog).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/section=notifications$/)
  })

  test('Download saves the codes and does not trip the page-leave prompt', async ({ page }) => {
    const prompts: Dialog[] = []
    // Registered before anything is armed: a browser prompt must be answered or the page hangs.
    page.on('dialog', (d) => {
      prompts.push(d)
      void d.dismiss()
    })
    await reachCodesStep(page)
    await openCodes(page)
    const url = page.url()

    const download = page.waitForEvent('download')
    await codesDialog(page).getByRole('button', { name: 'Download .txt' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('sedoc-recovery-codes.txt')
    const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8')
    expect(text).toBe(`${TOTP_SETUP.recovery_codes.join('\n')}\n`)
    expect(prompts, 'saving the codes asked whether to leave').toHaveLength(0)
    await expect(page).toHaveURL(url)
    await expect(codesDialog(page)).toBeVisible()

    // The control: the prompt is armed all along, so a reload does ask. Without this the check above
    // would pass on a page that was never guarding anything.
    const asked = page.waitForEvent('dialog')
    await page.evaluate(() => setTimeout(() => location.reload(), 0))
    expect((await asked).type()).toBe('beforeunload')
    await expect(page).toHaveURL(url)
    await expect(codesDialog(page)).toBeVisible()
  })

  test('a draft on another section does not put its prompt over the codes', async ({ page }) => {
    await reachCodesStep(page)
    // The draft: a matrix switch, left unsaved while the codes are made.
    await page.getByTestId(EMAIL_SWITCH).click()
    await openCodes(page)
    const url = page.url()

    // A link that leaves the page (a different path: a section change, which Back is here, never asks).
    // The codes guard refuses it without a prompt; the draft's prompt must not open over the codes.
    // The dialog is modal, so the click goes through the DOM.
    await page.getByTestId('app-sidebar').locator('a[href="/notifications"]').dispatchEvent('click')
    await expect(page.getByRole('alertdialog', { name: 'Leave without saving?' })).toHaveCount(0)
    await expect(page).toHaveURL(url)
    await expect(codesDialog(page)).toBeVisible()

    // After Finish the draft is still there, and leaving the page asks again.
    await codesDialog(page).getByRole('checkbox', { name: "I've saved these codes" }).check()
    await codesDialog(page).getByRole('button', { name: 'Finish' }).click()
    await page.getByTestId('app-sidebar').locator('a[href="/notifications"]').click()
    await expect(page.getByRole('alertdialog', { name: 'Leave without saving?' })).toBeVisible()
  })
})
