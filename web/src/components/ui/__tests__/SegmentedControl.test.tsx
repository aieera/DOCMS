import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Grid3x3, List } from 'lucide-react'
import i18n from 'i18next'

import { SegmentedControl, type SegmentOption } from '@/components/ui/SegmentedControl'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

type Scope = 'all' | 'shared' | 'mine'

const OPTIONS: SegmentOption<Scope>[] = [
  { value: 'all', label: 'All' },
  { value: 'shared', label: 'Shared' },
  { value: 'mine', label: 'Mine' },
]

function renderControl(props: Partial<Parameters<typeof SegmentedControl<Scope>>[0]> = {}) {
  const onValueChange = vi.fn()
  const utils = render(
    <SegmentedControl<Scope>
      aria-label="Filter"
      value="all"
      onValueChange={onValueChange}
      options={OPTIONS}
      {...props}
    />,
  )
  return { onValueChange, ...utils }
}

describe('<SegmentedControl>', () => {
  it('is a named group of buttons; the selected one is pressed and wears the active pill', () => {
    renderControl()
    const group = screen.getByRole('group', { name: 'Filter' })
    expect(within(group).getAllByRole('button')).toHaveLength(3)
    const all = screen.getByRole('button', { name: 'All' })
    expect(all).toHaveAttribute('type', 'button')
    expect(all).toHaveAttribute('aria-pressed', 'true')
    expect(all).toHaveClass('bg-tab-active', 'text-foreground', 'shadow-xs')
    const shared = screen.getByRole('button', { name: 'Shared' })
    expect(shared).toHaveAttribute('aria-pressed', 'false')
    expect(shared).not.toHaveClass('bg-tab-active')
    expect(shared).toHaveClass('text-muted-foreground', 'hover:text-foreground')
  })

  it('md metrics: a 36px track with 3px padding, 30px buttons', () => {
    renderControl()
    const group = screen.getByRole('group', { name: 'Filter' })
    expect(group).toHaveClass('inline-flex', 'h-9', 'gap-0.5', 'rounded-[10px]', 'bg-muted', 'p-[3px]')
    expect(screen.getByRole('button', { name: 'All' })).toHaveClass(
      'h-[30px]', 'px-2.5', 'text-sm', 'gap-1.5', 'rounded-[7px]', 'font-medium',
    )
  })

  it('sm metrics: a 32px track with 2px padding, 28px buttons', () => {
    renderControl({ size: 'sm' })
    const group = screen.getByRole('group', { name: 'Filter' })
    expect(group).toHaveClass('h-8', 'rounded-[9px]', 'p-0.5')
    expect(group).not.toHaveClass('h-9')
    expect(screen.getByRole('button', { name: 'All' })).toHaveClass('h-7', 'text-[13px]')
  })

  it('fill is an equal-width grid and the labels truncate', () => {
    renderControl({ fill: true })
    const group = screen.getByRole('group', { name: 'Filter' })
    expect(group).toHaveClass('grid', 'w-full', 'grid-flow-col', 'auto-cols-fr')
    expect(group).not.toHaveClass('inline-flex')
    expect(screen.getByText('Shared')).toHaveClass('truncate')
  })

  it('calls onValueChange with the clicked option', async () => {
    const user = userEvent.setup()
    const { onValueChange } = renderControl()
    await user.click(screen.getByRole('button', { name: 'Shared' }))
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith('shared')
  })

  it('does not report a click on the option that is already selected', async () => {
    const user = userEvent.setup()
    const { onValueChange } = renderControl()
    await user.click(screen.getByRole('button', { name: 'All' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('Tab moves between the options and Space selects the focused one', async () => {
    const user = userEvent.setup()
    const { onValueChange } = renderControl()
    await user.tab()
    expect(screen.getByRole('button', { name: 'All' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Shared' })).toHaveFocus()
    await user.keyboard(' ')
    expect(onValueChange).toHaveBeenCalledWith('shared')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Mine' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onValueChange).toHaveBeenLastCalledWith('mine')
  })

  it('names a counted option "label, count" and hides the visible count from the tree', () => {
    renderControl({ options: [{ value: 'all', label: 'All', count: 4 }, ...OPTIONS.slice(1)] })
    const all = screen.getByRole('button', { name: 'All, 4' })
    const pill = within(all).getByText('4')
    expect(pill).toHaveAttribute('aria-hidden', 'true')
    expect(pill).toHaveClass('tabular-nums')
  })

  it('formats a counted name the way the pill shows it', () => {
    renderControl({ options: [{ value: 'all', label: 'All', count: 1234 }, ...OPTIONS.slice(1)] })
    expect(screen.getByRole('button', { name: 'All, 1,234' })).toBeInTheDocument()
    expect(screen.getByText('1,234')).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows a zero count (only an undefined count is omitted)', () => {
    renderControl({ options: [{ value: 'all', label: 'All', count: 0 }, ...OPTIONS.slice(1)] })
    expect(screen.getByRole('button', { name: 'All, 0' })).toBeInTheDocument()
  })

  it('an undefined count (still loading) is named by its label alone and draws no pill', () => {
    renderControl({ options: [{ value: 'all', label: 'All', count: undefined }, ...OPTIONS.slice(1)] })
    const all = screen.getByRole('button', { name: 'All' })
    expect(all).toBeInTheDocument()
    expect(within(all).queryByText(/\d/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('count-pill')).not.toBeInTheDocument()
  })

  it('an icon-only option is a square button named by its label, with the label as a tooltip', async () => {
    const user = userEvent.setup()
    renderControl({
      options: [
        { value: 'all', label: 'Grid view', icon: Grid3x3, iconOnly: true },
        { value: 'shared', label: 'List view', icon: List, iconOnly: true },
      ],
    })
    const grid = screen.getByRole('button', { name: 'Grid view' })
    expect(grid).toHaveClass('w-[30px]', 'px-0')
    expect(grid.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(within(grid).getByText('Grid view')).toHaveClass('sr-only')
    await user.hover(grid)
    expect(await screen.findByRole('tooltip', { name: 'Grid view' })).toBeInTheDocument()
  })

  it('an icon-only option at size sm is 28px wide', () => {
    renderControl({
      size: 'sm',
      options: [{ value: 'all', label: 'Grid view', icon: Grid3x3, iconOnly: true }],
    })
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveClass('w-7', 'px-0')
  })

  it('an icon-only option keeps its count in the name and tooltip, not in the 30px button', () => {
    renderControl({
      options: [{ value: 'all', label: 'Inbox', icon: List, iconOnly: true, count: 3 }],
    })
    const btn = screen.getByRole('button', { name: 'Inbox, 3' })
    expect(within(btn).queryByText('3')).not.toBeInTheDocument()
  })

  it('collapseLabels turns every labelled option with an icon icon-only; options without an icon keep their text', () => {
    renderControl({
      collapseLabels: true,
      options: [
        { value: 'all', label: 'Table', icon: List },
        { value: 'shared', label: 'Board', icon: Grid3x3, count: 2 },
        { value: 'mine', label: 'Plain' },
      ],
    })
    const table = screen.getByRole('button', { name: 'Table' })
    expect(within(table).getByText('Table')).toHaveClass('sr-only')
    expect(table).toHaveClass('w-[30px]', 'px-0')
    const board = screen.getByRole('button', { name: 'Board, 2' })
    expect(within(board).getByText('Board')).toHaveClass('sr-only')
    const plain = screen.getByRole('button', { name: 'Plain' })
    expect(within(plain).getByText('Plain')).not.toHaveClass('sr-only')
    expect(plain).not.toHaveClass('w-[30px]')
  })

  it('without collapseLabels an option with an icon shows icon and label', () => {
    renderControl({ options: [{ value: 'all', label: 'Table', icon: List }] })
    const table = screen.getByRole('button', { name: 'Table' })
    expect(table.querySelector('svg')).not.toBeNull()
    expect(within(table).getByText('Table')).not.toHaveClass('sr-only')
  })

  describe('a disabled option with a reason', () => {
    const withDisabled = () =>
      renderControl({
        options: [
          { value: 'all', label: 'All' },
          { value: 'shared', label: 'Preview', disabled: true, disabledReason: 'Needs a PDF' },
        ],
      })

    it('stays focusable, says aria-disabled and carries the reason as its description', async () => {
      const user = userEvent.setup()
      withDisabled()
      const preview = screen.getByRole('button', { name: 'Preview' })
      expect(preview).toHaveAttribute('aria-disabled', 'true')
      expect(preview).not.toBeDisabled()
      expect(preview).toHaveAccessibleDescription('Needs a PDF')
      await user.tab()
      await user.tab()
      expect(preview).toHaveFocus()
    })

    it('ignores clicks and Space', async () => {
      const user = userEvent.setup()
      const { onValueChange } = withDisabled()
      const preview = screen.getByRole('button', { name: 'Preview' })
      await user.click(preview)
      preview.focus()
      await user.keyboard(' ')
      await user.keyboard('{Enter}')
      expect(onValueChange).not.toHaveBeenCalled()
    })

    it('shows the reason as a tooltip on focus', async () => {
      const user = userEvent.setup()
      withDisabled()
      await user.tab()
      await user.tab()
      expect(await screen.findByRole('tooltip', { name: 'Needs a PDF' })).toBeInTheDocument()
    })

    it('does not put the reason into the accessible name', () => {
      withDisabled()
      expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument()
    })
  })

  it('a disabled option without a reason is aria-disabled with no description and no tooltip', async () => {
    const user = userEvent.setup()
    const { onValueChange } = renderControl({
      options: [{ value: 'all', label: 'All' }, { value: 'shared', label: 'Shared', disabled: true }],
    })
    const shared = screen.getByRole('button', { name: 'Shared' })
    expect(shared).toHaveAttribute('aria-disabled', 'true')
    expect(shared).not.toHaveAttribute('aria-describedby')
    await user.click(shared)
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('puts an option testId on its button and the root data-testid on the group', () => {
    renderControl({
      'data-testid': 'scope-filter',
      options: [{ value: 'all', label: 'My tasks', testId: 'tab-my-tasks' }, OPTIONS[1]],
    })
    expect(screen.getByRole('button', { name: 'My tasks' })).toHaveAttribute('data-testid', 'tab-my-tasks')
    expect(screen.getByRole('group', { name: 'Filter' })).toHaveAttribute('data-testid', 'scope-filter')
  })

  it('defaults the root test id to segmented-control and merges className', () => {
    renderControl({ className: 'shrink-0' })
    const group = screen.getByTestId('segmented-control')
    expect(group).toBe(screen.getByRole('group', { name: 'Filter' }))
    expect(group).toHaveClass('shrink-0', 'inline-flex')
  })

  it('names a counted option with the Arabic comma under ar', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderControl({
        options: [{ value: 'all', label: 'الكل', count: 4 }, { value: 'shared', label: 'مشترك' }],
      })
      expect(arCommon.segment.with_count).toBe('{{label}}، {{count}}')
      expect(screen.getByRole('button', { name: 'الكل، 4' })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <SegmentedControl<Scope>
            aria-label="Filter"
            value="all"
            onValueChange={() => {}}
            options={[
              { value: 'all', label: 'All', count: 4 },
              { value: 'shared', label: 'Shared' },
              { value: 'mine', label: 'Preview', disabled: true, disabledReason: 'Needs a PDF' },
            ]}
          />
          <SegmentedControl<Scope>
            aria-label="View"
            value="all"
            size="sm"
            fill
            onValueChange={() => {}}
            options={[
              { value: 'all', label: 'Grid view', icon: Grid3x3, iconOnly: true },
              { value: 'shared', label: 'List view', icon: List, iconOnly: true },
            ]}
          />
          <SegmentedControl<Scope>
            aria-label="Layout"
            value="all"
            collapseLabels
            onValueChange={() => {}}
            options={[
              { value: 'all', label: 'Table', icon: List },
              { value: 'shared', label: 'Board', icon: Grid3x3, count: 2 },
            ]}
          />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
