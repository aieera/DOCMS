// Annotation creation on the viewer's canvas (Task 14 fix round 1, I1). The image and video layers
// always offer their tools, as the document route did before the switch: the server allows a new
// annotation with `edit` OR the separate `annotation.create` grant (document service,
// annotations.go), and the client cannot tell the second from `permissions.can_edit`. So a
// document that is read-only for this user still shows the tools; the server answers for both.
import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/api/annotations', () => ({ annotationsApi: { list: vi.fn(async () => []), create: vi.fn() } }))
// The picture arrives through an authenticated blob fetch; here it is already there. The video
// streams from the signed URL (A-I4), answered here at once.
vi.mock('@/lib/useAuthBlob', () => ({ useAuthBlob: () => 'blob:media' }))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn(async () => ({ url: 'https://s/signed', expires_at: '' })) }))

import { TypeCanvas } from '../TypeCanvas'
import { typeCapsOf } from '../typeCaps'
import { renderInViewer } from './viewerTestUtils'

function canvasOf(mime: string, canEdit: boolean) {
  return renderInViewer(<TypeCanvas />, {
    caps: typeCapsOf(mime),
    doc: { mime_type: mime, permissions: { can_edit: canEdit } },
  })
}

describe('annotation tools on a document the user cannot edit', () => {
  it.each([true, false])('offers the picture tools (can_edit: %s)', (canEdit) => {
    canvasOf('image/png', canEdit)
    const region = screen.getByRole('region', { name: 'Document content' })
    expect(region).toContainElement(screen.getByTestId('annotation-toolbar'))
    expect(screen.getByTestId('tool-image-rect')).toBeInTheDocument()
    expect(screen.getByTestId('tool-image-note')).toBeInTheDocument()
  })

  it.each([true, false])('offers the video pin (can_edit: %s)', async (canEdit) => {
    canvasOf('video/mp4', canEdit)
    expect(await screen.findByTestId('tool-video-pin')).toBeInTheDocument()
  })
})
