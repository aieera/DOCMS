import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { AskErrorKind } from '@/lib/askErrors'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { AskErrorRow } from '../AskErrorRow'

afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { await i18n.changeLanguage('en') })
})

const MESSAGES: [AskErrorKind, number | undefined, string][] = [
  ['rate_limited', 7, "You're asking faster than we can answer. Try again in 7 seconds."],
  ['rate_limited', 1, "You're asking faster than we can answer. Try again in 1 second."],
  ['rate_limited', 1200, "You're asking faster than we can answer. Try again in 1,200 seconds."],
  ['rate_limited', undefined, "You're asking faster than we can answer. Wait a moment and try again."],
  ['session', undefined, 'Your session has ended. Sign in again to keep asking.'],
  ['license', undefined, "Ask isn't included in your license."],
  ['forbidden', undefined, "You don't have access to that workspace."],
  ['server', undefined, 'Ask is unavailable right now. Try again in a moment.'],
  ['network', undefined, "Can't reach the server. Check your connection and try again."],
  ['stalled', undefined, 'The answer stopped arriving and was closed. Try again.'],
  ['generation', undefined, "The answer couldn't be generated. Try again."],
  ['generic', undefined, 'Something went wrong. Try again.'],
]

describe('AskErrorRow — the message', () => {
  it.each(MESSAGES)('%s (%s seconds)', (kind, waitSeconds, text) => {
    render(<AskErrorRow kind={kind} waitSeconds={waitSeconds} onRetry={vi.fn()} />)
    expect(screen.getByRole('alert').textContent).toBe(text)
  })

  it('ignores seconds on a kind that does not wait', () => {
    render(<AskErrorRow kind="server" waitSeconds={7} />)
    expect(screen.getByRole('alert').textContent).toBe('Ask is unavailable right now. Try again in a moment.')
  })
})

describe('AskErrorRow — Try again', () => {
  const retryable: AskErrorKind[] = ['rate_limited', 'server', 'network', 'stalled', 'generation', 'generic']

  it.each(retryable)('%s offers it, and it calls onRetry', async (kind) => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    render(<AskErrorRow kind={kind} onRetry={onRetry} />)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it.each(['forbidden', 'license'] as const)('%s does not: trying again cannot help', (kind) => {
    render(<AskErrorRow kind={kind} onRetry={vi.fn()} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('stays disabled until the seconds the server asked for have passed', () => {
    vi.useFakeTimers()
    render(<AskErrorRow kind="rate_limited" waitSeconds={7} onRetry={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Try again' })
    expect(button).toBeDisabled()
    act(() => { vi.advanceTimersByTime(6999) })
    expect(button).toBeDisabled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(button).toBeEnabled()
  })

  it('is ready at once when the server named no wait, and seconds on another kind hold nothing back', () => {
    const { rerender } = render(<AskErrorRow kind="rate_limited" onRetry={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    rerender(<AskErrorRow key="server" kind="server" waitSeconds={7} onRetry={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('is absent without onRetry', () => {
    render(<AskErrorRow kind="server" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('stays out of the alert, so it is not read as part of the message', () => {
    render(<AskErrorRow kind="server" onRetry={vi.fn()} />)
    expect(screen.getByRole('alert')).not.toContainElement(screen.getByRole('button', { name: 'Try again' }))
  })
})

describe('AskErrorRow — a session that has ended', () => {
  it('offers Sign in, back to /ask, in place of Try again, which cannot work', () => {
    render(<AskErrorRow kind="session" onRetry={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Sign in' })
    expect(link).toHaveAttribute('href', '/login?redirect=%2Fask')
    expect(screen.getByRole('alert')).not.toContainElement(link)
  })

  it('offers it on a row with nothing to ask again, too', () => {
    render(<AskErrorRow kind="session" />)
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
  })
})

describe('AskErrorRow — Arabic', () => {
  it.each([
    [1, 'بعد ثانية واحدة'],
    [2, 'بعد ثانيتين'],
    [3, 'بعد 3 ثوانٍ'],
    [11, 'بعد 11 ثانية'],
    [100, 'بعد 100 ثانية'],
  ])('words a wait of %i with its plural form', async (waitSeconds, phrase) => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(<AskErrorRow kind="rate_limited" waitSeconds={waitSeconds} />)
    expect(screen.getByRole('alert')).toHaveTextContent(phrase)
  })
})

describe('AskErrorRow — axe', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<AskErrorRow kind="rate_limited" waitSeconds={7} onRetry={vi.fn()} />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('the session row has none in %s', async (mode) => {
    const { container } = render(inMode(<AskErrorRow kind="session" />, mode))
    await expectNoAxeViolations(container)
  })
})
