import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { inMode } from '@/test/axe'
import { axeInModes, makeDoc } from '../../__tests__/harness'
import { FilePreview } from '../FilePreview'

const pdf = (over = {}) => makeDoc({ id: 'd1', title: 'contract.pdf', ...over })
const withThumb = (url = '/thumbs/a.png', over = {}) => pdf({ has_thumbnail: true, thumbnail_url: url, ...over })

describe('FilePreview', () => {
  it('shows the thumbnail when the document has one', () => {
    const { container } = render(<FilePreview doc={withThumb()} />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/thumbs/a.png')
  })

  it('draws the stand-in page when the thumbnail cannot be loaded', () => {
    const { container } = render(<FilePreview doc={withThumb()} />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    // The page of grey lines, and the extension chip beside it, as for a document with no thumbnail.
    expect(container.querySelector('.h-\\[150px\\].w-\\[116px\\]')).not.toBeNull()
    expect(container).toHaveTextContent('PDF')
  })

  it('draws the image frame for an image whose thumbnail cannot be loaded', () => {
    const { container } = render(<FilePreview doc={withThumb('/thumbs/p.png', { title: 'photo.png', mime_type: 'image/png' })} />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('.h-\\[124px\\].w-\\[168px\\]')).not.toBeNull()
  })

  it('does not try the same address again when it re-renders', () => {
    const { container, rerender } = render(<FilePreview doc={withThumb()} />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    rerender(<FilePreview doc={withThumb()} />)
    expect(container.querySelector('img')).toBeNull()
  })

  it('tries a new address: the fallback ends with the address that failed', () => {
    const { container, rerender } = render(<FilePreview doc={withThumb('/thumbs/a.png')} />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    rerender(<FilePreview doc={withThumb('/thumbs/b.png', { id: 'd2' })} />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/thumbs/b.png')
  })

  // jsdom measures no contrast (journey 70 does, in Chromium): this pins what makes it hold. The
  // chart tokens are 3.6:1 (a PDF's orange on white) and 2.9:1 (its blue on dark) as 11px text.
  it('writes the extension chip in the foreground colour; the kind\'s colour is only the border', () => {
    const { getByText } = render(<FilePreview doc={pdf()} />)
    const chip = getByText('PDF')
    expect(chip).toHaveClass('text-foreground')
    expect(chip.style.color).toBe('')
    expect(chip.style.borderColor).not.toBe('')
  })

  // In an Arabic pane the chip used to stretch across the whole preview (SP3 visual check 1): the element
  // that was positioned (`absolute`, `start-2.5`) also carried `dir="ltr"`, a direction opposite to its
  // containing block's, and Chromium resolved both `left` and `right` to 10px. jsdom does no layout, so
  // this pins the structure that holds: the positioned wrapper is direction-neutral (it takes the pane's
  // direction, so "start" is the pane's start edge), and the letters are an LTR isolate inside it.
  describe('the extension chip in an Arabic pane', () => {
    const inRtlPane = () => render(<div dir="rtl"><FilePreview doc={pdf()} /></div>)

    it('positions a wrapper that has no direction of its own, so it follows the pane', () => {
      const { getByText } = inRtlPane()
      const wrapper = getByText('PDF').parentElement as HTMLElement
      expect(wrapper).toHaveClass('absolute', 'bottom-2.5', 'start-2.5')
      expect(wrapper).not.toHaveAttribute('dir')
      expect(wrapper.closest('[dir]')).toHaveAttribute('dir', 'rtl')
    })

    it('keeps the letters LTR in an inner span that is not itself positioned', () => {
      const { getByText } = inRtlPane()
      const letters = getByText('PDF')
      expect(letters).toHaveAttribute('dir', 'ltr')
      expect(letters.parentElement).not.toBe(letters.closest('[aria-hidden="true"]'))
      expect(letters.className.split(/\s+/).filter((c) => /^(absolute|relative|fixed|sticky|(start|end|left|right|top|bottom)-)/.test(c))).toEqual([])
    })

    it('is the same chip, positioned the same way, in an English pane', () => {
      const { getByText } = render(<FilePreview doc={pdf()} />)
      const letters = getByText('PDF')
      expect(letters).toHaveAttribute('dir', 'ltr')
      expect(letters.parentElement).toHaveClass('absolute', 'bottom-2.5', 'start-2.5')
      expect(letters.parentElement).not.toHaveAttribute('dir')
    })
  })

  // QA #3: on a short screen (1366x768, 1280x720) the 176px preview took most of the pane. Below
  // 840px of height it is a 64px strip, its picture scaled down inside it (jsdom does no layout:
  // journey 62 measures it in Chromium, the picture's drawn box inside the strip's). The frame
  // centres its grid row (`content-center`, review I2): the row keeps the picture's 150px layout
  // box, taller than the strip, and would otherwise start at the strip's top.
  it('collapses to a 64px strip on a short screen, the picture scaled to fit and clipped to it', () => {
    const { container } = render(<FilePreview doc={withThumb()} />)
    const frame = container.firstElementChild as HTMLElement
    expect(frame).toHaveClass('h-[176px]', '[@media(max-height:840px)]:h-16', 'overflow-hidden', 'place-items-center', 'content-center')
    const picture = container.querySelector('img') as HTMLElement
    expect(picture).toHaveClass('[@media(max-height:840px)]:scale-[.38]')
  })

  it('scales the stand-in page the same way', () => {
    const { container } = render(<FilePreview doc={pdf()} />)
    expect(container.querySelector('.h-\\[150px\\].w-\\[116px\\]')).toHaveClass('[@media(max-height:840px)]:scale-[.38]')
  })

  it('draws no image for a document without a thumbnail', () => {
    const { container } = render(<FilePreview doc={pdf()} />)
    expect(container.querySelector('img')).toBeNull()
  })

  it('has no axe violations as the fallback, in light, dark and RTL', async () => {
    await axeInModes(async (mode) => {
      const view = render(inMode(<FilePreview doc={withThumb()} />, mode))
      fireEvent.error(view.container.querySelector('img') as HTMLImageElement)
      return view
    })
  })
})
