// The whole Ask page through axe: a conversation holding a pending answer and an error row, and
// the history sheet open. jsdom computes no contrast; journey 62 scans the rendered page for that.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { createElement } from 'react'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({
        getParentRoute: () => actual.createRootRoute(), path: p.replace('/_authenticated', ''), ...opts,
      } as never),
  }
})

vi.mock('@/api/doc-qa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/doc-qa')>()),
  streamQA: vi.fn(() => Promise.resolve()),
  getAskHistory: vi.fn(),
}))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn(() => Promise.resolve([])) }))
vi.mock('@/api/search', () => ({ search: vi.fn(() => Promise.reject(new Error('off'))) }))

import { getAskHistory, streamQA } from '@/api/doc-qa'
import { AXE_MODES, expectNoAxeViolations, inMode, type AxeMode } from '@/test/axe'
import arCommon from '../../../public/locales/ar/common.json'
import { answerWith, conv, message, openStream, renderAsk } from './-askPage'

const CONV = conv('c1', 'Renewal dates', { updated_at: '2026-10-27T09:00:00' })

const renderIn = (mode: AxeMode) => renderAsk('/ask', (Page) => inMode(createElement(Page), mode))

beforeEach(() => {
  vi.mocked(streamQA).mockReset().mockResolvedValue(undefined)
  vi.mocked(getAskHistory).mockReset().mockImplementation(async (p) => (
    p?.conversationId
      // Not m1, m2: the page numbers its own turns that way, and an id here would collide with them.
      ? { conversations: [CONV], messages: [message('srv-1', 'user', 'When?'), message('srv-2', 'assistant', 'In March.')] }
      : { conversations: [CONV] }
  ))
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

// The name of the box is Arabic in the RTL run.
const box = () => screen.getByTestId('ask-input')

async function arabicFor(mode: AxeMode) {
  if (mode !== 'rtl') return
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
}

describe('/ask axe', () => {
  it.each(AXE_MODES)('a conversation with an error row and a pending answer has no violations in %s', async (mode) => {
    await arabicFor(mode)
    const user = userEvent.setup()
    await renderIn(mode)
    await user.click(await screen.findByTestId('ask-conv-c1'))
    await screen.findByText('In March.')
    answerWith([{ type: 'chunk', text: 'Partial' }, { type: 'error', message: 'boom' }])
    await user.type(box(), 'Fails?{Enter}')
    await screen.findByRole('alert')
    openStream()
    await user.type(box(), 'Pending?{Enter}')
    expect(screen.getAllByTestId('ask-msg-assistant')).toHaveLength(3)
    await expectNoAxeViolations(screen.getByTestId('ask-page'))
  })

  it.each(AXE_MODES)('the page and the open history sheet have no violations in %s', async (mode) => {
    await arabicFor(mode)
    const user = userEvent.setup()
    await renderIn(mode)
    await screen.findByTestId('ask-conv-c1')
    await expectNoAxeViolations(screen.getByTestId('ask-page'))
    await user.click(screen.getByTestId('ask-history-open'))
    await expectNoAxeViolations(await screen.findByRole('dialog', { name: i18n.t('common:ask.history_label') }))
  })
})
