import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { UserMessage } from '../UserMessage'

describe('UserMessage', () => {
  it('is the user turn, and shows the question as the reader typed it', () => {
    render(<UserMessage text={'First line\n**not bold**'} />)
    expect(screen.getByTestId('ask-msg-user')).toHaveTextContent('First line **not bold**')
    expect(document.querySelector('strong')).toBeNull()
  })

  // Moved from AskMessage.test.tsx ("user turn and pending answer").
  it('lets the browser pick the direction of the question', () => {
    render(<UserMessage text="ما المستندات؟" />)
    expect(screen.getByText('ما المستندات؟')).toHaveAttribute('dir', 'auto')
  })

  // Line breaks and wrapping cannot be seen in jsdom (PF-32): these classes are the behaviour.
  it('keeps line breaks and breaks a long unbroken string', () => {
    const text = 'x'.repeat(500)
    render(<UserMessage text={text} />)
    expect(screen.getByText(text)).toHaveClass('whitespace-pre-wrap', '[overflow-wrap:anywhere]')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<UserMessage text="ما المستندات؟" />, mode))
    await expectNoAxeViolations(container)
  })
})
