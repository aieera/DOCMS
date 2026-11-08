import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { Input } from '@/components/ui/shadcn/input'
import { Textarea } from '@/components/ui/shadcn/textarea'

// These fields were neumorphic inset wells until the 2026-10 design system;
// the assertions pin the flat outline surface.
const HALO = 'focus-visible:shadow-focus-halo'

describe('flat Input', () => {
  // QA 2026-11-07: a typed "+971…" read "…971+" in Arabic. The value of these types runs left to
  // right in any language; a caller can still say otherwise.
  it.each(['tel', 'email', 'url'])('a %s field runs left to right', (type) => {
    const { getByLabelText } = render(<Input aria-label="x" type={type} />)
    expect(getByLabelText('x')).toHaveAttribute('dir', 'ltr')
  })

  it('leaves the direction of other fields to the page, and takes a caller\'s', () => {
    const { getByLabelText, rerender } = render(<Input aria-label="x" type="text" />)
    expect(getByLabelText('x')).not.toHaveAttribute('dir')
    rerender(<Input aria-label="x" type="email" dir="auto" />)
    expect(getByLabelText('x')).toHaveAttribute('dir', 'auto')
  })

  it('is a 36px outline-surface field with a real border and a focus ring + halo', () => {
    const { getByRole } = render(<Input aria-label="x" />)
    const el = getByRole('textbox')
    expect(el).toHaveClass('h-9', 'rounded-md', 'border', 'border-input', 'bg-outline-bg')
    expect(el).toHaveClass('focus-visible:ring-1', 'focus-visible:ring-ring')
    expect(el).toHaveClass(HALO)
    expect(el.className).not.toMatch(/shadow-neu/)
  })

  it('flips the border and halo to destructive when invalid', () => {
    const { getByRole } = render(<Input aria-label="x" error="Required" />)
    const el = getByRole('textbox')
    expect(el).toHaveAttribute('aria-invalid', 'true')
    expect(el).toHaveClass('aria-[invalid=true]:border-destructive')
    expect(el).toHaveClass('aria-[invalid=true]:focus-visible:shadow-focus-halo-destructive')
  })

  it('keeps the leading-icon start padding', () => {
    const { getByRole } = render(<Input aria-label="x" icon={<svg />} />)
    expect(getByRole('textbox')).toHaveClass('ps-9')
  })
})

describe('flat Textarea', () => {
  it('shares the field surface and has a 5rem minimum height', () => {
    const { getByRole } = render(<Textarea aria-label="x" />)
    const el = getByRole('textbox')
    expect(el).toHaveClass('min-h-[5rem]', 'rounded-md', 'border-input', 'bg-outline-bg')
    expect(el).toHaveClass('focus-visible:ring-1', 'focus-visible:ring-ring')
    expect(el).toHaveClass(HALO)
    expect(el.className).not.toMatch(/shadow-neu|min-h-\[60px\]/)
  })
})
