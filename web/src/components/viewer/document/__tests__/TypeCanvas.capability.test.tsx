import type { ReactNode } from 'react'
import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

// BB-406 (Office page previews) is off in the catalogue; this file turns it on. `can` and `Capable`
// are replaced together (PF-32): `Capable` calls the module's own `can`, which a spy on the export
// alone would not reach.
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'viewer.officePreview' ? true : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
vi.mock('@/components/viewer/CoauthorEditor', () => ({
  CoauthorEditor: () => <button type="button" data-testid="stub-coauthor">Edit in browser</button>,
}))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))

import { getDownloadURL } from '@/api/documents'
import { TypeCanvas } from '../TypeCanvas'
import { typeCapsOf } from '../typeCaps'
import { renderInViewer } from './viewerTestUtils'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

describe('TypeCanvas with viewer.officePreview on', () => {
  // The key turns on pages, zoom and thumbnails in typeCapsOf, but the canvas has no page images to
  // draw yet. BB-406 must land them in TypeCanvas and flip the key in the same change; until then
  // this test pins what the canvas does, so a half-done flip is seen here and not by a user.
  it('still draws only the card: the page images are not there yet', () => {
    const caps = typeCapsOf(DOCX)
    expect(caps).toMatchObject({ canvas: 'office', pages: true, zoom: true, thumbs: true })

    renderInViewer(<TypeCanvas />, { doc: { mime_type: DOCX }, caps })
    const region = screen.getByRole('region', { name: 'Document content' })
    expect(region.children).toHaveLength(1)
    expect(region.firstElementChild).toBe(screen.getByTestId('preview-fallback'))
    expect(screen.getByTestId('stub-coauthor')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByTestId('image-frame')).toBeNull()
    expect(getDownloadURL).not.toHaveBeenCalled()
  })
})
