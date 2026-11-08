import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/api/annotations', () => ({ annotationsApi: { list: vi.fn(async () => []), create: vi.fn() } }))
// The picture arrives through an authenticated blob fetch; here it is already there.
vi.mock('@/lib/useAuthBlob', () => ({ useAuthBlob: () => 'blob:picture' }))

import { ImageAnnotationLayer } from '../ImageAnnotationLayer'

function layer(fill?: boolean) {
  const { container } = render(
    <ImageAnnotationLayer documentId="d1" versionId="v1" imageUrl="/api/v1/documents/d1/versions/v1/download" canCreate fill={fill} />,
  )
  return { surface: screen.getByTestId('image-annotation-surface'), img: container.querySelector('img')! }
}

describe('ImageAnnotationLayer fill', () => {
  it('sizes the surface to the picture by default, so a small picture keeps its own width', () => {
    const { surface, img } = layer()
    expect(surface).toHaveClass('inline-block')
    expect(surface).not.toHaveClass('w-full')
    expect(img).not.toHaveClass('w-full')
  })

  it('stretches the surface and the picture to the box with fill', () => {
    const { surface, img } = layer(true)
    expect(surface).toHaveClass('block', 'w-full')
    expect(surface).not.toHaveClass('inline-block')
    expect(img).toHaveClass('w-full')
  })

  it('keeps the annotation overlay on the same surface either way', () => {
    layer(true)
    expect(screen.getByTestId('image-annotation-overlay')).toBeInTheDocument()
  })
})
