import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { WatermarkedPage } from '../WatermarkedPage'

// QA: "the page is blank for about 6 seconds while it renders". The image is drawn on the server
// (and has to be: the stamp is burned into the raster), so it takes as long as it takes. Until it
// arrives the sheet was plain white with nothing to say that anything was happening.

const page = (n = 1) => (
  <WatermarkedPage documentId="d1" versionId="v1" page={n} pageCount={3} width={560} aspect="612 / 792" />
)

describe('WatermarkedPage', () => {
  it('says it is working from the first frame, before the image has answered', () => {
    render(page())
    expect(screen.getByRole('status', { name: 'Preparing preview…' })).toBeInTheDocument()
    expect(screen.getByTestId('wm-page')).toHaveAttribute('aria-busy', 'true')
  })

  it('clears once the image has loaded', () => {
    render(page())
    fireEvent.load(screen.getByRole('img'))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByTestId('wm-page')).not.toHaveAttribute('aria-busy')
  })

  it('says so again for the next page', () => {
    const { rerender } = render(page(1))
    fireEvent.load(screen.getByRole('img'))
    rerender(page(2))
    expect(screen.getByRole('status', { name: 'Preparing preview…' })).toBeInTheDocument()
  })

  it('gives way to the error state when the image fails', () => {
    render(page())
    fireEvent.error(screen.getByRole('img'))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  // The tamper resistance of the view: what is shown is the server's raster, not a page with a
  // removable layer on top.
  it('shows the server-stamped image and draws no watermark of its own', () => {
    render(page(2))
    expect(screen.getByRole('img')).toHaveAttribute('src', '/api/v1/documents/d1/versions/v1/wm/pages/2')
  })
})
