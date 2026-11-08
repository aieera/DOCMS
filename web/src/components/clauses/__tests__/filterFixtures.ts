// Clause fixtures shared by the Task 8 component tests (nav, selects, list).
import type { Clause } from '@/api/clauses'

export const clause = (o: Partial<Clause> = {}): Clause => ({
  id: 'c-1',
  name: 'Indemnification — mutual',
  body_text: 'Each party shall indemnify and hold harmless the other.',
  jurisdiction: 'US-CA',
  tags: [],
  version: 1,
  created_by: 'u-1',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  ...o,
})

/** US-CA x2, EU x1, none x1; tags nda x3, mutual x2, vendor x1, audit x1 (no tag is on all). */
export const LIBRARY: Clause[] = [
  clause({ id: 'c-1', jurisdiction: 'US-CA', tags: ['nda', 'mutual'] }),
  clause({ id: 'c-2', jurisdiction: 'US-CA', tags: ['nda', 'vendor'] }),
  clause({ id: 'c-3', jurisdiction: 'EU', tags: ['nda', 'mutual'] }),
  clause({ id: 'c-4', jurisdiction: '', tags: ['audit'] }),
]
