import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import i18n from 'i18next'

import { CharCountTextarea } from '@/components/ui/CharCountTextarea'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

type Props = Partial<Parameters<typeof CharCountTextarea>[0]>

function renderField(value: string, props: Props = {}) {
  const onChange = vi.fn()
  const utils = render(
    <CharCountTextarea id="desc" label="Description" value={value} onChange={onChange} max={500} {...props} />,
  )
  return { onChange, ...utils }
}

const liveLine = (container: HTMLElement) => container.querySelector('[aria-live="polite"]') as HTMLElement

describe('<CharCountTextarea>', () => {
  it('is a textbox named by its label', () => {
    renderField('')
    const box = screen.getByRole('textbox', { name: 'Description' })
    expect(box.tagName).toBe('TEXTAREA')
    expect(box).toHaveAttribute('id', 'desc')
  })

  it('follows the direction of its text once it has any (dir="auto")', () => {
    renderField('مرحبا')
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveAttribute('dir', 'auto')
  })

  it('has no dir while empty, so the placeholder follows the page direction', () => {
    renderField('', { placeholder: 'أضف وصفًا' })
    expect(screen.getByRole('textbox', { name: 'Description' })).not.toHaveAttribute('dir')
  })

  it('takes dir="auto" as soon as the first character is typed and drops it when cleared', async () => {
    const user = userEvent.setup()
    function Controlled() {
      const [v, setV] = useState('')
      return <CharCountTextarea id="desc" label="Description" value={v} onChange={setV} max={500} />
    }
    render(<Controlled />)
    const box = screen.getByRole('textbox', { name: 'Description' })
    expect(box).not.toHaveAttribute('dir')
    await user.type(box, 'x')
    expect(box).toHaveAttribute('dir', 'auto')
    await user.clear(box)
    expect(box).not.toHaveAttribute('dir')
  })

  it('lays out a label row with the label at the start and the counter at the end, 8px above the field', () => {
    renderField('abc')
    const label = screen.getByText('Description')
    expect(label.tagName).toBe('LABEL')
    expect(label).toHaveClass('text-sm', 'leading-none', 'font-medium')
    const row = label.parentElement as HTMLElement
    expect(row).toHaveClass('flex', 'items-center', 'justify-between', 'gap-2')
    expect(row.nextElementSibling).toBe(screen.getByRole('textbox'))
    expect(screen.getByTestId('char-count-textarea')).toHaveClass('gap-2')
  })

  it('shows "{n} / {max}" in an aria-hidden, tabular counter', () => {
    renderField('abc')
    const counter = screen.getByText('3 / 500')
    expect(counter).toHaveAttribute('aria-hidden', 'true')
    expect(counter).toHaveClass('text-xs', 'tabular-nums', 'text-muted-foreground')
    expect(counter).not.toHaveClass('text-destructive')
  })

  it('formats both numbers: a 4096 limit reads 4,096', () => {
    renderField('a'.repeat(1234), { max: 4096 })
    expect(screen.getByText('1,234 / 4,096')).toBeInTheDocument()
  })

  it('counts code points, not UTF-16 units: a skin-toned thumbs-up and an e-acute are 3', () => {
    renderField('👍🏽é')
    expect(screen.getByText('3 / 500')).toBeInTheDocument()
  })

  it('carries the count and the limit in the accessible description although the counter is aria-hidden', () => {
    renderField('abc')
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('3 / 500')
  })

  it('stays valid at the limit; over it the counter turns destructive and the field is aria-invalid, nothing is cut', () => {
    const { rerender } = renderField('a'.repeat(500))
    const box = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(box).not.toHaveAttribute('aria-invalid')
    expect(screen.getByText('500 / 500')).not.toHaveClass('text-destructive')

    rerender(
      <CharCountTextarea id="desc" label="Description" value={'a'.repeat(501)} onChange={() => {}} max={500} />,
    )
    const counter = screen.getByText('501 / 500')
    expect(counter).toHaveClass('text-destructive')
    expect(counter).not.toHaveClass('text-muted-foreground')
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(box.value).toHaveLength(501)
    expect(box).not.toHaveAttribute('maxlength')
  })

  it('does not truncate typed text past the limit', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [v, setV] = useState('a'.repeat(499))
      return <CharCountTextarea id="desc" label="Description" value={v} onChange={setV} max={500} />
    }
    render(<Harness />)
    const box = screen.getByRole('textbox') as HTMLTextAreaElement
    await user.click(box)
    await user.type(box, 'bcd')
    expect(box.value).toHaveLength(502)
    expect(screen.getByText('502 / 500')).toHaveClass('text-destructive')
    expect(box).toHaveAttribute('aria-invalid', 'true')
  })

  it('reports the new text through onChange and the blur through onBlur', async () => {
    const user = userEvent.setup()
    const onBlur = vi.fn()
    const { onChange } = renderField('', { onBlur })
    const box = screen.getByRole('textbox')
    await user.type(box, 'h')
    expect(onChange).toHaveBeenCalledWith('h')
    await user.tab()
    expect(onBlur).toHaveBeenCalledTimes(1)
  })

  it('takes rows (default 4), a placeholder and disabled', () => {
    const { rerender } = renderField('')
    const box = screen.getByRole('textbox')
    expect(box).toHaveAttribute('rows', '4')
    expect(box).not.toBeDisabled()
    rerender(
      <CharCountTextarea
        id="desc"
        label="Description"
        value=""
        onChange={() => {}}
        max={500}
        rows={6}
        placeholder="Add a description"
        disabled
      />,
    )
    expect(box).toHaveAttribute('rows', '6')
    expect(box).toHaveAttribute('placeholder', 'Add a description')
    expect(box).toBeDisabled()
  })

  it('wears the input surface: radius, border, outline-bg fill, xs shadow, vertical resize', () => {
    renderField('')
    expect(screen.getByRole('textbox')).toHaveClass(
      'rounded-md', 'border', 'border-input', 'bg-outline-bg', 'px-3', 'py-2', 'text-sm', 'shadow-xs', 'resize-y',
      'focus-visible:shadow-focus-halo',
    )
  })

  describe('the polite live line', () => {
    const textAt = (n: number, max = 500) => {
      const { container, unmount } = renderField('a'.repeat(n), { max })
      const text = liveLine(container).textContent
      unmount()
      return text
    }

    it('is an sr-only polite region that is always in the DOM', () => {
      const { container } = renderField('')
      const line = liveLine(container)
      expect(line).toHaveClass('sr-only')
      expect(line).toHaveTextContent('')
    })

    it('is empty below max - 20', () => {
      expect(textAt(0)).toBe('')
      expect(textAt(479)).toBe('')
    })

    it('says the same "approaching" text from max - 20 to max - 1', () => {
      expect(textAt(480)).toBe('Approaching the 500-character limit')
      expect(textAt(499)).toBe('Approaching the 500-character limit')
    })

    it('says "limit reached" at max and "over" above it', () => {
      expect(textAt(500)).toBe('Character limit reached')
      expect(textAt(501)).toBe('Over the 500-character limit')
      expect(textAt(900)).toBe('Over the 500-character limit')
    })

    it('does not change its text while the count moves inside a band (so it speaks once per band)', () => {
      const { container, rerender } = renderField('a'.repeat(482))
      const seen = new Set<string | null>()
      for (const n of [482, 485, 490, 499, 495]) {
        rerender(
          <CharCountTextarea id="desc" label="Description" value={'a'.repeat(n)} onChange={() => {}} max={500} />,
        )
        seen.add(liveLine(container).textContent)
      }
      expect([...seen]).toEqual(['Approaching the 500-character limit'])
    })

    it('formats the limit it announces', () => {
      expect(textAt(4090, 4096)).toBe('Approaching the 4,096-character limit')
    })

    it('is not what describes the field (the counter is), so describing it does not re-announce the line', () => {
      const { container } = renderField('a'.repeat(490))
      const box = screen.getByRole('textbox')
      expect(box.getAttribute('aria-describedby')).not.toBe(liveLine(container).id)
      expect(liveLine(container)).not.toHaveAttribute('id')
    })
  })

  it('reads the live line in Arabic under ar', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const { container, rerender } = renderField('a'.repeat(480), { label: 'الوصف' })
      expect(liveLine(container)).toHaveTextContent('اقتربت من الحد الأقصى لعدد الأحرف (500)')
      rerender(<CharCountTextarea id="desc" label="الوصف" value={'a'.repeat(500)} onChange={() => {}} max={500} />)
      expect(liveLine(container)).toHaveTextContent('بلغت الحد الأقصى لعدد الأحرف')
      rerender(<CharCountTextarea id="desc" label="الوصف" value={'a'.repeat(501)} onChange={() => {}} max={500} />)
      expect(liveLine(container)).toHaveTextContent('تجاوزت الحد الأقصى لعدد الأحرف (500)')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  // The numbers are in the DOM in reading order ("54 / 500") whatever the page's direction, but with no
  // direction of its own the counter takes the page's: on an Arabic page the bidi algorithm lays the two
  // numbers out right to left and the eye reads "500 / 54" (SP3 visual check 2). jsdom does no bidi, so
  // this pins what prevents it: the counter is its own LTR isolate, in Arabic and in English alike.
  it('isolates the counter as LTR so an Arabic page reads "54 / 500", not "500 / 54"', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const { container } = renderField('a'.repeat(54), { label: 'الوصف' })
      const counter = screen.getByText('54 / 500')
      expect(counter).toHaveAttribute('dir', 'ltr')
      // It is still the counter the field is described by, and it still sits in the label row, at the end.
      expect(counter.parentElement).toBe(screen.getByText('الوصف').parentElement)
      expect(screen.getByRole('textbox')).toHaveAttribute('aria-describedby', counter.id)
      // The page's own direction is not touched: the label keeps following it.
      expect(container.querySelector('label')).not.toHaveAttribute('dir')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('isolates the counter as LTR in English too, over and under the limit', () => {
    const { rerender } = renderField('abc')
    expect(screen.getByText('3 / 500')).toHaveAttribute('dir', 'ltr')
    rerender(<CharCountTextarea id="desc" label="Description" value={'a'.repeat(501)} onChange={() => {}} max={500} />)
    expect(screen.getByText('501 / 500')).toHaveAttribute('dir', 'ltr')
  })

  it('defaults the root test id to char-count-textarea; className and data-testid override on the root', () => {
    const { rerender } = renderField('')
    expect(screen.getByTestId('char-count-textarea')).toContainElement(screen.getByRole('textbox'))
    rerender(
      <CharCountTextarea
        id="desc"
        label="Description"
        value=""
        onChange={() => {}}
        max={500}
        className="mt-3"
        data-testid="file-desc-field"
      />,
    )
    expect(screen.queryByTestId('char-count-textarea')).not.toBeInTheDocument()
    expect(screen.getByTestId('file-desc-field')).toHaveClass('mt-3', 'flex', 'flex-col')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const noop = () => {}
    const { container } = render(
      inMode(
        <div>
          <CharCountTextarea id="a" label="Description" value="abc" onChange={noop} max={500} placeholder="Add one" />
          <CharCountTextarea id="b" label="Near the limit" value={'a'.repeat(485)} onChange={noop} max={500} />
          <CharCountTextarea id="c" label="Over the limit" value={'a'.repeat(501)} onChange={noop} max={500} />
          <CharCountTextarea id="d" label="Locked" value="abc" onChange={noop} max={500} disabled />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
