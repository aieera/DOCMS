// The PreferencesSection tests' queries. Not a test file: the name keeps it out of the test glob.
import { screen } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'

// The example sits in an isolate (U+2068...U+2069) inside the sentence.
export const AUTO = /^Automatic \(\u2068Oct 27, 2026\u2069\)$/
export const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' })
export const language = () => screen.getByRole('combobox', { name: 'Language' })
export const dateFormat = () => screen.getByRole('combobox', { name: 'Date format' })

export async function choose(user: ReturnType<typeof userEvent.setup>, combobox: HTMLElement, option: string | RegExp) {
  await user.click(combobox)
  await user.click(await screen.findByRole('option', { name: option }))
}
