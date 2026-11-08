// The Ask page on a real router, for the `-ask.*.test.tsx` files. Not a test file (the `-` prefix
// keeps it out of the route tree and the name keeps it out of the test glob). Each test file keeps
// its own `vi.mock`s of the router, `@/api/doc-qa`, `@/api/workspaces` and so on: they are hoisted
// per file, and they run before this module loads the route.
import { screen } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'
import type { ComponentType, ReactNode } from 'react'

import { streamQA, type QAConversation, type QAStreamEvent } from '@/api/doc-qa'
import { Route } from '../_authenticated/ask'
import { renderRouteAt } from './-renderRoute'

export const routeOptions = (Route as unknown as {
  options: {
    validateSearch: (s: Record<string, unknown>) => Record<string, unknown>
    component: () => ReactNode
    staticData?: Record<string, unknown>
  }
}).options

/** Mounts /ask at `path`, the page itself wrapped by `wrap` when given (the axe modes). */
export function renderAsk(path = '/ask', wrap?: (Page: ComponentType) => ReactNode) {
  const Page = routeOptions.component as ComponentType
  return renderRouteAt({
    routePath: '/ask',
    routeOptions: wrap ? { ...routeOptions, component: () => wrap(Page) } : routeOptions,
    path,
  })
}

/** streamQA answers with these events, in order, then the stream ends. */
export function answerWith(events: QAStreamEvent[]) {
  vi.mocked(streamQA).mockImplementation(async ({ onEvent }) => {
    for (const e of events) onEvent(e)
  })
}

export const done = (o: Partial<Extract<QAStreamEvent, { type: 'done' }>>): QAStreamEvent => ({
  type: 'done', full_text: '', citations: [], model: 'm', input_tokens: 1, output_tokens: 1,
  cost_usd: 0, elapsed_ms: 1, ...o,
})

/** A stream the test drives: it stays open until `finish`, and `emit` feeds it events. */
export function openStream() {
  const stream = { emit: (_e: QAStreamEvent) => {}, finish: () => {} }
  vi.mocked(streamQA).mockImplementationOnce(({ onEvent }) => new Promise<void>((resolve) => {
    stream.emit = onEvent
    stream.finish = resolve
  }))
  return stream
}

export const conv = (id: string, title: string, o: Partial<QAConversation> = {}): QAConversation => ({
  id, title, scope: 'global', workspace_id: null, created_at: '', updated_at: '', ...o,
})

export const message = (id: string, role: 'user' | 'assistant', content: string) => ({
  id, role, content, citations: [], model_used: 'm', tokens_used: 1, created_at: '',
})

/** For the rest of this test the pointer is a finger, as `(pointer: coarse)` reports it on a phone. */
export function onTouchScreen() {
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(pointer: coarse)', media: query,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }) as unknown as MediaQueryList)
  onTestFinished(() => media.mockRestore())
}

export const box = () => screen.getByRole('textbox', { name: 'Your question' })
export const scope = () => screen.getByTestId('ask-scope')
/** The page's own announcements: the composer and a pending answer each hold a `status` too. */
export const announced = () => screen.getByTestId('ask-announcer')
/** Text that went through `isolate()`, without its two bidi marks. */
export const plain = (text: string | null) => (text ?? '').replace(/[⁨⁩]/g, '')
