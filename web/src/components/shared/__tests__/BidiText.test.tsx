import { afterEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'

import { BidiText } from '@/components/shared/BidiText'

// QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence (a notification body, a comment,
// a task title). <BidiText> holds each value of a text that reads left to right in <bdi dir="ltr">.
describe('<BidiText>', () => {
  afterEach(() => document.documentElement.removeAttribute('dir'))

  it('holds a phone number in an Arabic sentence left to right, and leaves the sentence alone', () => {
    document.documentElement.setAttribute('dir', 'rtl')
    const { container } = render(<p dir="auto"><BidiText text="اتصل بالمورد على +971 55 808 6462 اليوم" /></p>)
    const held = container.querySelectorAll('bdi')
    expect(held).toHaveLength(1)
    expect(held[0]).toHaveAttribute('dir', 'ltr')
    expect(held[0].textContent).toBe('+971 55 808 6462')
    expect(container.querySelector('p')?.textContent).toBe('اتصل بالمورد على +971 55 808 6462 اليوم')
  })

  it('holds every value of a text, each on its own', () => {
    const { container } = render(<BidiText text="راسل info@acme.ae أو اتصل +971558086462 بخصوص Quote_77.pdf" />)
    expect([...container.querySelectorAll('bdi[dir="ltr"]')].map((b) => b.textContent)).toEqual([
      'info@acme.ae',
      '+971558086462',
      'Quote_77.pdf',
    ])
  })

  it('renders markup in the text as text', () => {
    const { container } = render(<BidiText text={'<img src=x onerror=alert(1)> <b>+971 4 123 4567</b>'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(container.textContent).toBe('<img src=x onerror=alert(1)> <b>+971 4 123 4567</b>')
    expect(container.querySelector('bdi')?.textContent).toBe('+971 4 123 4567')
  })

  it('a text with no such value, or no text, adds no markup', () => {
    expect(render(<BidiText text="مرحبا بك" />).container.innerHTML).toBe('مرحبا بك')
    expect(render(<BidiText text="" />).container.innerHTML).toBe('')
    expect(render(<BidiText text={undefined} />).container.innerHTML).toBe('')
  })
})
