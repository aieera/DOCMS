import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'

import { BrandMark } from '../brand-mark'

function tile(ui = <BrandMark />) {
  const { container } = render(ui)
  return container.firstElementChild as HTMLElement
}

describe('BrandMark', () => {
  it('is the 32px primary tile by default, hidden from readers', () => {
    const el = tile()
    expect(el).toHaveClass('h-8', 'w-8', 'rounded-md', 'bg-primary', 'text-primary-foreground')
    expect(el).toHaveAttribute('aria-hidden', 'true')
    expect(el.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it('is 36px with a 9px radius and an 18px glyph at size 36', () => {
    const el = tile(<BrandMark size={36} />)
    expect(el).toHaveClass('h-9', 'w-9', 'rounded-[9px]')
    expect(el).not.toHaveClass('h-8')
    expect(el.querySelector('svg')).toHaveClass('h-[18px]', 'w-[18px]')
  })

  it('draws the inverse tone as foreground on background, for the dark panel', () => {
    const el = tile(<BrandMark tone="inverse" />)
    expect(el).toHaveClass('bg-foreground', 'text-background')
    expect(el).not.toHaveClass('bg-primary')
  })

  it('combines a size and a tone', () => {
    const el = tile(<BrandMark size={36} tone="inverse" />)
    expect(el).toHaveClass('h-9', 'w-9', 'bg-foreground', 'text-background')
  })
})
