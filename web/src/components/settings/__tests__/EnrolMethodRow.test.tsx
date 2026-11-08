// The address an email or SMS factor is enrolled with. The server checks only "not empty" and "+ and 8
// characters" (service/mfa_methods.go:222, :280) and hands the string to the sender as it is, after it
// has already written the row (C-3): so the screen sends only an address the factor can use.
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mockSecurityCards } from './securityCardsFixtures'
import { openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const card = () => screen.getByTestId('other-methods-card')
const phone = () => within(card()).getByTestId('mfa-sms-phone')
const sendPhone = () => within(card()).getByTestId('mfa-enroll-sms')
const email = () => within(card()).getByRole('textbox', { name: 'Email address' })
const sendEmail = () => within(card()).getByTestId('mfa-enroll-email')

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

// Send waits for the first read of the list: until then it can't tell an enrolment from a replacement.
async function open() {
  await openSecurity()
  await within(card()).findByText('No methods enrolled yet. Add one below.')
}

async function typePhone(value: string) {
  const user = userEvent.setup()
  await user.clear(phone())
  if (value) await user.type(phone(), value)
  return user
}

describe('a phone number', () => {
  it.each(['+1 (415) 555-2671', '+1.415.555.2671', '+44 20 7946 0958', '+٤٤٢٠٧٩٤٦٠٩٥٨'])('takes %s', async (typed) => {
    mockSecurityCards()
    await open()
    await within(card()).findByTestId('mfa-sms-phone')
    await typePhone(typed)
    expect(sendPhone()).toBeEnabled()
  })

  it.each(['+', '4155552671', '+0415552671', '+1415', '+1 415 555 2671 0000 99', '+1415555abcd'])(
    'refuses %s',
    async (typed) => {
      mockSecurityCards()
      await open()
      await within(card()).findByTestId('mfa-sms-phone')
      await typePhone(typed)
      expect(sendPhone()).toBeDisabled()
    },
  )

  it('sends the number in E.164, without the spaces and punctuation it was typed with', async () => {
    const calls = mockSecurityCards()
    await open()
    await within(card()).findByTestId('mfa-sms-phone')
    const user = await typePhone('+1 (415) 555-2671')
    await user.click(sendPhone())
    await screen.findByTestId('mfa-verify-code-sms')
    expect(calls.enrolled).toEqual([{ path: 'sms/enroll', body: { phone: '+14155552671' } }])
  })
})

describe('an email address', () => {
  it.each(['ada', 'ada@', '@x.test', 'ada@x', 'ada @x.test'])('refuses %s', async (typed) => {
    mockSecurityCards()
    await open()
    const user = userEvent.setup()
    await user.clear(await within(card()).findByRole('textbox', { name: 'Email address' }))
    await user.type(email(), typed)
    expect(sendEmail()).toBeDisabled()
  })

  it('takes a full address, trimmed', async () => {
    const calls = mockSecurityCards()
    await open()
    const user = userEvent.setup()
    await user.clear(await within(card()).findByRole('textbox', { name: 'Email address' }))
    await user.type(email(), ' ada@example.com ')
    await user.click(sendEmail())
    await screen.findByTestId('mfa-verify-code-email')
    expect(calls.enrolled).toEqual([{ path: 'email/enroll', body: { email: 'ada@example.com' } }])
  })
})

describe('focus when the code step closes', () => {
  it('lands on the address field when the button it came from can no longer be pressed', async () => {
    mockSecurityCards()
    await open()
    const user = userEvent.setup()
    await user.click(await within(card()).findByTestId('mfa-enroll-email'))
    await screen.findByTestId('mfa-verify-code-email')
    await user.clear(email())
    expect(sendEmail()).toBeDisabled()
    await user.click(within(card()).getByRole('button', { name: 'Cancel' }))
    expect(email()).toHaveFocus()
  })
})
