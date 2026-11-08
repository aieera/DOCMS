import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { SelectionBar } from '@/components/ui/SelectionBar'
import { Button } from '@/components/ui/shadcn/button'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

function renderBar(props: Partial<Parameters<typeof SelectionBar>[0]> = {}) {
  const onClear = vi.fn()
  const utils = render(
    <SelectionBar count={3} onClear={onClear} {...props}>
      <Button variant="outline" size="sm">Move</Button>
      <Button variant="destructive" size="sm">Delete</Button>
    </SelectionBar>,
  )
  return { onClear, ...utils }
}

describe('<SelectionBar>', () => {
  it('is a region named by its "N selected" label', () => {
    renderBar()
    const region = screen.getByRole('region', { name: '3 selected' })
    expect(region).toBe(screen.getByTestId('selection-bar'))
  })

  it('pluralises the default label from the count', () => {
    renderBar({ count: 1 })
    expect(screen.getByRole('region', { name: '1 selected' })).toBeInTheDocument()
  })

  it('puts the label inside a polite live region', () => {
    renderBar()
    const label = screen.getByText('3 selected')
    expect(label.closest('[aria-live="polite"]')).not.toBeNull()
    expect(label).toHaveClass('flex-1', 'text-sm', 'font-medium', 'tabular-nums')
  })

  it('wears the card surface: a wrapping row with a 10px radius, border, xs shadow and asymmetric padding', () => {
    renderBar()
    expect(screen.getByRole('region')).toHaveClass(
      'flex', 'flex-wrap', 'items-center', 'gap-2', 'rounded-[10px]', 'border', 'bg-card',
      'py-1.5', 'pe-1.5', 'ps-4', 'shadow-xs',
    )
  })

  it('"Clear" is a ghost sm button that calls onClear', async () => {
    const user = userEvent.setup()
    const { onClear } = renderBar()
    const clear = screen.getByRole('button', { name: 'Clear' })
    expect(clear).toHaveAttribute('type', 'button')
    expect(clear).toHaveClass('h-8', 'text-xs', 'hover:bg-accent')
    expect(clear).not.toHaveClass('bg-primary')
    await user.click(clear)
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('renders the children after Clear', () => {
    renderBar()
    const clear = screen.getByRole('button', { name: 'Clear' })
    const move = screen.getByRole('button', { name: 'Move' })
    const del = screen.getByRole('button', { name: 'Delete' })
    expect(clear.compareDocumentPosition(move) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(move.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region')).toContainElement(del)
  })

  it('a label prop overrides the default text, and still names the region', () => {
    renderBar({ label: '2 files' })
    expect(screen.getByRole('region', { name: '2 files' })).toBeInTheDocument()
    expect(screen.queryByText('3 selected')).toBeNull()
  })

  it('merges a className and lets the caller override the test id', () => {
    renderBar({ className: 'mb-4', 'data-testid': 'trash-selection' })
    const region = screen.getByTestId('trash-selection')
    expect(region).toHaveClass('mb-4', 'flex', 'bg-card')
    expect(screen.queryByTestId('selection-bar')).toBeNull()
  })

  it('reads every Arabic plural form of the label, and Clear, under ar', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const expected: Array<[number, string]> = [
        [0, 'لم يُحدَّد أي عنصر'],
        [1, 'عنصر واحد محدَّد'],
        [2, 'عنصران محدَّدان'],
        [3, '3 عناصر محدَّدة'],
        [11, '11 عنصرًا محدَّدًا'],
        [100, '100 عنصر محدَّد'],
      ]
      for (const [count, name] of expected) {
        const { unmount } = render(<SelectionBar count={count} onClear={() => {}}>{null}</SelectionBar>)
        expect(screen.getByRole('region', { name })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'مسح' })).toBeInTheDocument()
        unmount()
      }
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <SelectionBar count={3} onClear={() => {}}>
            <Button variant="outline" size="sm">Move</Button>
            <Button variant="destructive" size="sm">Delete</Button>
          </SelectionBar>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
