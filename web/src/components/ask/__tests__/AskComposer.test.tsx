import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, useRef, useState, type RefObject } from 'react'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { MAX_QUESTION_LEN } from '@/lib/askLimits'
import arCommon from '../../../../public/locales/ar/common.json'
import { AskComposer } from '../AskComposer'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

interface HarnessProps {
  onSend: (q: string) => void
  busy?: boolean
  initial?: string
  inputRef?: RefObject<HTMLTextAreaElement>
}

function Harness({ onSend, busy = false, initial = '', inputRef }: HarnessProps) {
  const [value, setValue] = useState(initial)
  const ownRef = useRef<HTMLTextAreaElement>(null)
  return (
    <AskComposer
      value={value}
      onChange={setValue}
      onSend={() => onSend(value)}
      busy={busy}
      scopeLabel="Legal"
      inputRef={inputRef ?? ownRef}
    />
  )
}

const box = () => screen.getByRole('textbox', { name: 'Your question' }) as HTMLTextAreaElement
const send = () => screen.getByRole('button', { name: 'Send question' })
const card = () => screen.getByTestId('ask-composer')
const setLength = (n: number) => fireEvent.change(box(), { target: { value: 'x'.repeat(n) } })

describe('AskComposer', () => {
  it('labels the box and describes it with the keyboard hint', () => {
    render(<Harness onSend={vi.fn()} />)
    const hint = screen.getByTestId('composer-hint')
    expect(hint).toHaveTextContent('Enter to send · Shift+Enter for a new line')
    expect(box()).toHaveAttribute('aria-describedby', hint.id)
    expect(hint.querySelectorAll('kbd')).toHaveLength(2)
  })

  it('Enter sends, as on the dashboard card (no Ctrl needed)', async () => {
    const onSend = vi.fn()
    const user = userEvent.setup()
    render(<Harness onSend={onSend} />)
    await user.type(box(), 'Which documents are PDFs?{Enter}')
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('Which documents are PDFs?')
    expect(box()).toHaveValue('Which documents are PDFs?')
  })

  it('Shift+Enter inserts a newline and does not send', async () => {
    const onSend = vi.fn()
    const user = userEvent.setup()
    render(<Harness onSend={onSend} />)
    await user.type(box(), 'first{Shift>}{Enter}{/Shift}second')
    expect(box()).toHaveValue('first\nsecond')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('ignores the Enter that commits an IME composition (isComposing, or keyCode 229 in Safari)', () => {
    const onSend = vi.fn()
    render(<Harness onSend={onSend} initial="こんにちは" />)
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 13 })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Ctrl+Enter', { ctrlKey: true }],
    ['Meta+Enter', { metaKey: true }],
  ])('%s sends too, and adds no newline', (_name, modifier) => {
    const onSend = vi.fn()
    render(<Harness onSend={onSend} initial="Which invoices are overdue?" />)
    // fireEvent returns false when the handler called preventDefault.
    expect(fireEvent.keyDown(box(), { key: 'Enter', ...modifier })).toBe(false)
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('whitespace-only text sends nothing, by key or by button', () => {
    const onSend = vi.fn()
    render(<Harness onSend={onSend} initial={'  \n '} />)
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(send()).toBeDisabled()
  })

  it('Enter on an empty box or while an answer streams neither sends nor adds a newline', async () => {
    const onSend = vi.fn()
    const user = userEvent.setup()
    const { unmount } = render(<Harness onSend={onSend} />)
    await user.type(box(), '{Enter}')
    expect(box()).toHaveValue('')
    unmount()
    render(<Harness onSend={onSend} busy initial="next question" />)
    await user.type(box(), '{Enter}')
    expect(box()).toHaveValue('next question')
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByTestId('ask-send')).toBeDisabled()
    expect(send()).toBe(screen.getByTestId('ask-send'))
  })

  it('a press anywhere on the composer frame focuses the box; its controls keep their own clicks', async () => {
    const onSend = vi.fn()
    const user = userEvent.setup()
    render(<Harness onSend={onSend} initial="Which invoices are overdue?" />)
    await user.click(card())
    expect(box()).toHaveFocus()
    box().blur()
    await user.click(screen.getByTestId('composer-hint'))
    expect(box()).toHaveFocus()
    box().blur()
    await user.click(screen.getByText('Legal'))
    expect(box()).toHaveFocus()
    // fireEvent returns true when nothing called preventDefault: the frame left the press alone.
    expect(fireEvent.mouseDown(send())).toBe(true)
    await user.click(send())
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('the box keeps the focus after a press on Send', async () => {
    const user = userEvent.setup()
    render(<Harness onSend={vi.fn()} initial="Which invoices are overdue?" />)
    await user.click(send())
    expect(box()).toHaveFocus()
  })

  it('hands the box to its owner through inputRef', () => {
    const inputRef = createRef<HTMLTextAreaElement>()
    render(<Harness onSend={vi.fn()} inputRef={inputRef} />)
    expect(inputRef.current).toBe(box())
  })

  it('is a two-row box with no border of its own, and the card shows the focus', () => {
    render(<Harness onSend={vi.fn()} />)
    expect(screen.getByTestId('ask-input')).toBe(box())
    expect(box()).toHaveAttribute('rows', '2')
    expect(box()).toHaveClass('border-0', '[field-sizing:content]', 'min-h-[52px]', 'max-h-[184px]')
    expect(card()).toHaveClass('focus-within:ring-1', 'focus-within:ring-ring', 'focus-within:shadow-focus-halo')
    expect(card()).toContainElement(box())
  })

  it('shows the scope as a secondary badge, the name isolated', () => {
    render(<Harness onSend={vi.fn()} />)
    const name = within(card()).getByText('Legal')
    expect(name.tagName).toBe('BDI')
    expect(name.closest('.bg-secondary')).toHaveClass('max-w-[220px]')
  })

  it('Send is an arrow; the hint goes below 520px; the composer sticks to the bottom of a phone', () => {
    render(<Harness onSend={vi.fn()} />)
    expect(send().querySelector('svg')).toHaveClass('lucide-arrow-up')
    expect(send()).toHaveClass('h-8', 'w-8')
    expect(card()).toContainElement(screen.getByTestId('composer-hint'))
    expect(screen.getByTestId('composer-hint')).toHaveClass('hidden', 'min-[520px]:block')
    expect(card().parentElement).toHaveClass('sticky', 'bottom-0', 'bg-background', 'px-4', 'pb-4')
    // On a short screen a stuck composer would cover the answer; journey 62 measures it.
    expect(card().parentElement).toHaveClass('[@media(max-height:480px)]:static')
  })

  it('caps the question at the limit and lets the browser pick the direction once there is text', async () => {
    const user = userEvent.setup()
    render(<Harness onSend={vi.fn()} />)
    expect(box()).not.toHaveAttribute('dir')
    await user.type(box(), 'ما المستندات؟')
    expect(box()).toHaveAttribute('dir', 'auto')
    fireEvent.change(box(), { target: { value: 'x'.repeat(MAX_QUESTION_LEN + 10) } })
    expect(box().value).toHaveLength(MAX_QUESTION_LEN)
  })

  it('a paste is cut at the limit', async () => {
    const user = userEvent.setup()
    render(<Harness onSend={vi.fn()} />)
    await user.click(box())
    await user.paste('x'.repeat(4100))
    expect(box().value).toHaveLength(4000)
  })

  it('the counter appears at 3,000 characters and turns destructive at the limit', () => {
    render(<Harness onSend={vi.fn()} initial={'x'.repeat(2999)} />)
    expect(within(card()).queryByText(/4,000/)).not.toBeInTheDocument()
    setLength(3000)
    const counter = within(card()).getByText('3,000 / 4,000')
    expect(counter).toHaveAttribute('dir', 'ltr')
    expect(counter).not.toHaveAttribute('aria-live')
    expect(counter).not.toHaveClass('text-destructive')
    setLength(3999)
    expect(within(card()).getByText('3,999 / 4,000')).not.toHaveClass('text-destructive')
    setLength(4000)
    const full = within(card()).getByText('4,000 / 4,000')
    expect(full).toHaveClass('text-destructive')
    expect(full).not.toHaveAttribute('aria-live')
  })

  it('tells a screen reader the count at 3,800 and at the limit, not on every keystroke', () => {
    render(<Harness onSend={vi.fn()} initial={'x'.repeat(3799)} />)
    const status = screen.getByRole('status')
    expect(status).toHaveClass('sr-only')
    expect(status).toBeEmptyDOMElement()
    setLength(3800)
    expect(status).toHaveTextContent('3,800 / 4,000')
    setLength(3950)
    expect(status).toHaveTextContent('3,800 / 4,000')
    setLength(4000)
    expect(status).toHaveTextContent('4,000 / 4,000')
    setLength(3999)
    expect(status).toHaveTextContent('3,999 / 4,000')
    setLength(3799)
    expect(status).toBeEmptyDOMElement()
  })

  it('a paste past 3,800 is spoken with the real count', () => {
    render(<Harness onSend={vi.fn()} />)
    setLength(3900)
    expect(screen.getByRole('status')).toHaveTextContent('3,900 / 4,000')
  })

  it('shows a footer under the card, inside the pinned composer', () => {
    const ref = createRef<HTMLTextAreaElement>()
    render(
      <AskComposer value="" onChange={vi.fn()} onSend={vi.fn()} busy={false} scopeLabel="Legal"
        inputRef={ref} footer={<p data-testid="footer-note">note</p>} />,
    )
    const note = screen.getByTestId('footer-note')
    expect(card()).not.toContainElement(note)
    expect(card().parentElement).toContainElement(note)
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(<Harness onSend={vi.fn()} />)
    const arabicBox = screen.getByRole('textbox', { name: 'سؤالك' })
    expect(screen.getByTestId('composer-hint')).toHaveTextContent('Enter للإرسال · Shift+Enter لسطر جديد')
    expect(screen.getByRole('button', { name: 'إرسال السؤال' })).toBe(screen.getByTestId('ask-send'))
    expect(arabicBox).toHaveAttribute('placeholder', 'اطرح سؤالًا عن مستنداتك…')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<Harness onSend={vi.fn()} />, mode))
    await expectNoAxeViolations(container)
  })
})
