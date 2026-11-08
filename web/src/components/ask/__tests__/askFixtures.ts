import { createElement, type ComponentProps, type ReactNode } from 'react'
import { vi } from 'vitest'

import type { Citation } from '@/api/doc-qa'
import { AssistantMessage } from '../AssistantMessage'
import type { UIMessage } from '../types'

/** A citation of `doc`, in workspace ws-1 unless `extra` says otherwise. */
export const cite = (marker: number, doc: string, title: string, extra: Partial<Citation> = {}): Citation => ({
  chunk_index: 0, text: '', similarity_score: 0.8, document_id: doc, document_title: title,
  version_id: `v-${doc}`, marker, workspace_id: 'ws-1', ...extra,
})

/** The QA #2 answer: the model cites [1], [2] and [4]; [3] (qa-image.png) was retrieved but not cited. */
export const answer = (o: Partial<UIMessage> = {}): UIMessage => ({
  id: 'a1',
  role: 'assistant',
  content: 'The PDFs are Midnight Library [1][2] and cover.pdf [4].',
  citations: [
    cite(1, 'd1', 'Midnight Library.pdf', { page: 3 }),
    cite(2, 'd1', 'Midnight Library.pdf', { page: 9 }),
    cite(3, 'd3', 'qa-image.png'),
    cite(4, 'd4', 'cover.pdf', { workspace_id: null }),
  ],
  ...o,
})

/** An answer turn with quiet defaults: all workspaces, and a Try again that goes nowhere. */
export const turn = (message: UIMessage, o: Partial<ComponentProps<typeof AssistantMessage>> = {}) =>
  createElement(AssistantMessage, { message, scopeName: null, onRetry: vi.fn(), ...o })

export type LinkStubProps = { children: ReactNode; to: string; params: Record<string, string> } & Record<string, unknown>

/**
 * `Link` without a router: an anchor at the resolved path. This file imports what uses the router,
 * so a test's `vi.mock` factory calls it at render, never reads it while the factory runs:
 * `Link: (props: LinkStubProps) => LinkStub(props)`. Reading it there is a circular import.
 */
export const LinkStub = ({ children, to, params, ...rest }: LinkStubProps) => createElement(
  'a',
  { href: to.replace('$workspaceId', params.workspaceId).replace('$documentId', params.documentId), ...rest },
  children,
)
