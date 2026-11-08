import { render, screen } from '@testing-library/react'
import i18n from 'i18next'
import { beforeAll, describe, expect, it } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { DropOverlay } from '../DropOverlay'

// The name sits inside a sentence, so it is wrapped in a bidi isolate; the text is read without it.
const textOf = (el: Element) => (el.textContent ?? '').replace(/[⁦-⁩]/g, '')

describe('DropOverlay', () => {
  it('says what a drop does, inside an aria-hidden root', () => {
    const { container } = render(<DropOverlay folderName="NDAs" />)
    const root = container.firstElementChild as HTMLElement
    expect(root).toHaveAttribute('aria-hidden', 'true')
    const title = screen.getByText('Drop to upload')
    expect(root).toContainElement(title)
    const text = screen.getByText((_, el) => el?.tagName === 'P' && textOf(el) === 'Files will be added to NDAs.')
    expect(root).toContainElement(text)
  })

  it('isolates the folder name from the sentence around it', () => {
    render(<DropOverlay folderName="عقود" />)
    const text = screen.getByText((_, el) => el?.tagName === 'P' && textOf(el) === 'Files will be added to عقود.')
    expect(text.textContent).toContain('⁨عقود⁩')
  })

  it('covers the card without getting in the way of the drop: pointer-events-none, absolute, above the content', () => {
    const { container } = render(<DropOverlay folderName="NDAs" />)
    expect(container.firstElementChild).toHaveClass(
      'pointer-events-none', 'absolute', 'inset-0', 'z-40', 'grid', 'place-items-center', 'bg-background/80', 'backdrop-blur-sm',
    )
  })

  it('draws the dashed box, the round Upload tile and the two lines of the design', () => {
    const { container } = render(<DropOverlay folderName="NDAs" />)
    const box = container.querySelector('.border-dashed') as HTMLElement
    expect(box).toHaveClass('rounded-[14px]', 'border-2', 'border-primary', 'bg-card', 'px-10', 'py-8')
    const tile = box.querySelector('.bg-primary') as HTMLElement
    expect(tile).toHaveClass('size-12', 'rounded-full', 'text-primary-foreground')
    expect(tile.querySelector('svg')).toBeInTheDocument()
    expect(screen.getByText('Drop to upload')).toHaveClass('text-base', 'font-semibold')
    expect(screen.getByText((_, el) => el?.tagName === 'P' && textOf(el).startsWith('Files will be added'))).toHaveClass('text-sm', 'text-muted-foreground')
  })

  it('has nothing for a keyboard or a screen reader to reach: Upload is the way in for them', () => {
    const { container } = render(<DropOverlay folderName="NDAs" />)
    expect(container.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0)
  })

  describe('in Arabic', () => {
    beforeAll(() => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    })

    it('reads its two lines from the Arabic catalogue', async () => {
      await i18n.changeLanguage('ar')
      try {
        render(<DropOverlay folderName="NDAs" />)
        expect(screen.getByText('أسقط للرفع')).toBeInTheDocument()
        expect(screen.getByText((_, el) => el?.tagName === 'P' && textOf(el) === 'ستُضاف الملفات إلى NDAs.')).toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('en')
      }
    })
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<DropOverlay folderName="NDAs" />, mode))
    await expectNoAxeViolations(container)
  })
})
