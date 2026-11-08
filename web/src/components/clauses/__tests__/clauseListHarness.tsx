// The shared rig for the ClauseList tests: three clauses, a setup that renders the list with
// jest mocks for every callback, and queries by the name a reader hears.
import { createRef } from 'react'
import { vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { ClauseList, type ClauseListHandle } from '../ClauseList'
import { clause } from './filterFixtures'

export const GOVERNING = clause({
  id: 'c-1',
  name: 'Governing law',
  body_text: 'This agreement is governed by the laws of the State of California.',
  jurisdiction: 'US-CA',
  version: 3,
  approved_at: '2026-10-02T09:00:00Z',
})
export const INDEMNITY = clause({ id: 'c-2', name: 'Indemnification — mutual', jurisdiction: '', version: 1 })
export const CONFIDENTIAL = clause({ id: 'c-3', name: 'Confidentiality', jurisdiction: 'EU', version: 2 })
export const THREE = [GOVERNING, INDEMNITY, CONFIDENTIAL]

export function setup(props: Partial<React.ComponentProps<typeof ClauseList>> = {}) {
  const handlers = { onSelect: vi.fn(), onRetry: vi.fn(), onClearFilters: vi.fn(), onCreate: vi.fn() }
  const handle = createRef<ClauseListHandle>()
  const element = (extra: Partial<React.ComponentProps<typeof ClauseList>> = {}) => (
    <ClauseList
      ref={handle}
      items={THREE}
      isLoading={false}
      isError={false}
      emptyKind="library"
      {...handlers}
      {...props}
      {...extra}
    />
  )
  return { ...handlers, handle, element, ...render(element()) }
}

// isolate() wraps values in U+2068/U+2069.
export const plain = (s: string | null) => (s ?? '').replace(/[\u2068\u2069]/g, '')
export const row = (name: string) => screen.getByRole('button', { name })
export const rows = () => within(screen.getByRole('list', { name: 'Clause list' })).getAllByRole('button')
