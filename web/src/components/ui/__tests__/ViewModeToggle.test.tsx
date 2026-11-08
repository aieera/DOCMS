import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { ViewModeToggle } from '@/components/ui/ViewModeToggle'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

describe('<ViewModeToggle>', () => {
  it('is a group named View with two buttons, Grid view and List view', () => {
    render(<ViewModeToggle value="grid" onChange={() => {}} />)
    const group = screen.getByRole('group', { name: 'View' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Grid view', 'List view'])
    expect(screen.getByRole('button', { name: 'Grid view' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'List view' })).toBeInTheDocument()
  })

  it('shows the current mode as pressed', () => {
    const { rerender } = render(<ViewModeToggle value="grid" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'false')
    rerender(<ViewModeToggle value="list" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('clicking List view calls onChange("list"); clicking Grid view calls onChange("grid")', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(<ViewModeToggle value="grid" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'List view' }))
    expect(onChange).toHaveBeenLastCalledWith('list')
    rerender(<ViewModeToggle value="list" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(onChange).toHaveBeenLastCalledWith('grid')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('clicking the current mode does nothing', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ViewModeToggle value="grid" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('draws grid first by default', () => {
    render(<ViewModeToggle value="grid" onChange={() => {}} />)
    const [first, second] = screen.getAllByRole('button')
    expect(first).toHaveAccessibleName('Grid view')
    expect(second).toHaveAccessibleName('List view')
  })

  it('labels rename the buttons and order="list-first" puts Details before Tiles', () => {
    render(
      <ViewModeToggle
        value="list"
        onChange={() => {}}
        labels={{ grid: 'Tiles', list: 'Details' }}
        order="list-first"
      />,
    )
    const [first, second] = screen.getAllByRole('button')
    expect(first).toHaveAccessibleName('Details')
    expect(second).toHaveAccessibleName('Tiles')
    expect(screen.queryByRole('button', { name: 'Grid view' })).not.toBeInTheDocument()
    expect(first).toHaveAttribute('aria-pressed', 'true')
  })

  it('md is a 36px track of 30px square buttons; sm is a 32px track of 28px buttons', () => {
    const { rerender } = render(<ViewModeToggle value="grid" onChange={() => {}} />)
    expect(screen.getByRole('group', { name: 'View' })).toHaveClass('h-9', 'p-[3px]')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveClass('h-[30px]', 'w-[30px]')
    rerender(<ViewModeToggle value="grid" onChange={() => {}} size="sm" />)
    expect(screen.getByRole('group', { name: 'View' })).toHaveClass('h-8', 'p-0.5')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveClass('h-7', 'w-7')
  })

  it('puts view-mode-toggle on the group, takes className, and lets a caller override the id', () => {
    const { rerender } = render(<ViewModeToggle value="grid" onChange={() => {}} className="shrink-0" />)
    const group = screen.getByTestId('view-mode-toggle')
    expect(group).toBe(screen.getByRole('group', { name: 'View' }))
    expect(group).toHaveClass('shrink-0')
    rerender(<ViewModeToggle value="grid" onChange={() => {}} data-testid="files-view" />)
    expect(screen.getByTestId('files-view')).toBeInTheDocument()
    expect(screen.queryByTestId('view-mode-toggle')).not.toBeInTheDocument()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<ViewModeToggle value="grid" onChange={() => {}} />)
      expect(screen.getByRole('group', { name: arCommon.actions.view_mode })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: arCommon.actions.view_grid })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: arCommon.actions.view_list })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <ViewModeToggle value="grid" onChange={() => {}} />
          <ViewModeToggle value="list" onChange={() => {}} size="sm" order="list-first" labels={{ grid: 'Tiles', list: 'Details' }} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
