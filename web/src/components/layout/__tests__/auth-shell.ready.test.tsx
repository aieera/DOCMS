// Before the `auth` catalogue has loaded, the shell draws its frame and nothing that would read as
// a key: an empty card marked busy, no step content, no footer. (The catalogue is loaded at init,
// so this is the half second before the first paint on a cold start, not a state users sit in.)
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: (ns?: string | string[], options?: object) => {
      const result = actual.useTranslation(ns as string, options)
      return ns === 'auth' ? { ...result, ready: false } : result
    },
  }
})

import { AuthShell } from '../auth-shell'
import { ThemeProvider } from '../theme-provider'

describe('AuthShell before the auth catalogue is ready', () => {
  it('marks the card busy and renders no step content or footer', () => {
    render(
      <ThemeProvider>
        <AuthShell stepKey="start">
          <p>fields</p>
        </AuthShell>
      </ThemeProvider>,
    )
    const card = screen.getByTestId('auth-card')
    expect(card).toHaveAttribute('aria-busy', 'true')
    expect(card).toBeEmptyDOMElement()
    expect(screen.queryByText('fields')).toBeNull()
    expect(screen.queryByText(/Need access/)).toBeNull()
    // The frame is still there: the top bar's controls, and no panel text that would show a key.
    expect(screen.getByTestId('auth-topbar')).toBeInTheDocument()
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})
