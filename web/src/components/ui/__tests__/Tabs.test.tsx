import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

function renderTabs(
  listProps: Partial<React.ComponentProps<typeof TabsList>> = {},
  rootProps: Partial<React.ComponentProps<typeof Tabs>> = {},
) {
  return render(
    <Tabs defaultValue="one" {...rootProps}>
      <TabsList aria-label="Sections" {...listProps}>
        <TabsTrigger value="one">One</TabsTrigger>
        <TabsTrigger value="two">Two</TabsTrigger>
        <TabsTrigger value="three" disabled>Three</TabsTrigger>
      </TabsList>
      <TabsContent value="one">First panel</TabsContent>
      <TabsContent value="two">Second panel</TabsContent>
    </Tabs>,
  )
}

describe('Tabs', () => {
  it('the list is a 36px segmented track that still scrolls sideways', () => {
    renderTabs()
    const list = screen.getByRole('tablist', { name: 'Sections' })
    expect(list).toHaveClass(
      'inline-flex', 'h-9', 'items-center', 'gap-0.5', 'rounded-[10px]', 'bg-muted', 'p-[3px]',
      'max-w-full', 'overflow-x-auto',
    )
  })

  it('a trigger is a 30px segment; the active one wears the pill and not the primary colour', () => {
    renderTabs()
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one).toHaveAttribute('data-state', 'active')
    expect(one).toHaveClass(
      'h-[30px]', 'rounded-[7px]', 'px-2.5', 'text-sm', 'font-medium', 'text-muted-foreground',
      'hover:text-foreground',
      'data-[state=active]:bg-tab-active', 'data-[state=active]:text-foreground', 'data-[state=active]:shadow-xs',
    )
    expect(one.className).not.toMatch(/text-primary/)
    expect(one.className).not.toMatch(/data-\[state=active\]:bg-background/)
  })

  it('a trigger takes the common focus and disabled rules', () => {
    renderTabs()
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveClass(
      'focus-visible:outline-none', 'focus-visible:ring-1', 'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none', 'disabled:opacity-50',
      'transition-colors', 'duration-150', 'motion-reduce:transition-none',
    )
  })

  it('a panel takes the same focus halo as a trigger, not the ring-offset form', () => {
    renderTabs()
    const panel = screen.getByRole('tabpanel')
    expect(panel).toHaveClass(
      'focus-visible:outline-none', 'focus-visible:ring-1', 'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
    )
    expect(panel.className).not.toMatch(/ring-2|ring-offset/)
  })

  it('still switches panels on click and keeps a caller className and test id', async () => {
    const user = userEvent.setup()
    render(
      <Tabs defaultValue="one">
        <TabsList className="self-start">
          <TabsTrigger value="one" className="gap-1.5" data-testid="tab-one">One</TabsTrigger>
          <TabsTrigger value="two" data-testid="tab-two">Two</TabsTrigger>
        </TabsList>
        <TabsContent value="one">First panel</TabsContent>
        <TabsContent value="two">Second panel</TabsContent>
      </Tabs>,
    )
    expect(screen.getByRole('tablist')).toHaveClass('self-start')
    expect(screen.getByTestId('tab-one')).toHaveClass('gap-1.5')
    await user.click(screen.getByTestId('tab-two'))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Second panel')
  })

  it('fill makes an equal-width flex row whose triggers are flex-1 min-w-0 and truncate', () => {
    renderTabs({ fill: true })
    const list = screen.getByRole('tablist', { name: 'Sections' })
    expect(list).toHaveClass('flex', 'w-full')
    expect(list).not.toHaveClass('inline-flex')
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one).toHaveClass('flex-1', 'min-w-0')
    expect(screen.getByText('One')).toHaveClass('truncate')
    expect(one).toHaveAttribute('title', 'One')
  })

  it('without fill a trigger does not flex, truncate or carry a title', () => {
    renderTabs()
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one).not.toHaveClass('flex-1')
    expect(one).not.toHaveAttribute('title')
    expect(screen.getByText('One')).not.toHaveClass('truncate')
  })

  it('dense gives the triggers px-1 and 13px labels', () => {
    renderTabs({ dense: true })
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one).toHaveClass('px-1', 'text-[13px]')
    expect(one).not.toHaveClass('px-2.5')
    expect(one).not.toHaveClass('text-sm')
  })

  it('columns={4} is a wrapping four-column grid, and a string trigger gets a title', () => {
    renderTabs({ columns: 4 })
    const list = screen.getByRole('tablist', { name: 'Sections' })
    expect(list).toHaveClass('grid', 'w-full', 'h-auto', 'gap-0.5')
    expect(list).not.toHaveClass('h-9')
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))')
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('title', 'One')
    expect(screen.getByText('One')).toHaveClass('truncate')
  })

  it('columns wins over fill', () => {
    renderTabs({ columns: 2, fill: true })
    const list = screen.getByRole('tablist', { name: 'Sections' })
    expect(list).toHaveClass('grid')
    expect(list).not.toHaveClass('flex')
  })

  it('keeps a caller style and an explicit title on a truncating trigger', () => {
    render(
      <Tabs defaultValue="one">
        <TabsList columns={2} style={{ rowGap: 8 }}>
          <TabsTrigger value="one" title="Custom">One</TabsTrigger>
          <TabsTrigger value="two">Two</TabsTrigger>
        </TabsList>
      </Tabs>,
    )
    const list = screen.getByRole('tablist')
    expect(list.style.rowGap).toBe('8px')
    expect(list.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('title', 'Custom')
  })

  it('leaves non-string trigger content as it is under fill', () => {
    render(
      <Tabs defaultValue="one">
        <TabsList fill aria-label="Sections">
          <TabsTrigger value="one"><span data-testid="rich">One <b>9</b></span></TabsTrigger>
        </TabsList>
      </Tabs>,
    )
    const tab = screen.getByRole('tab')
    expect(tab).not.toHaveAttribute('title')
    expect(screen.getByTestId('rich').parentElement).toBe(tab)
  })

  it('ArrowRight moves focus to the next tab in LTR', async () => {
    const user = userEvent.setup()
    renderTabs({}, { dir: 'ltr' })
    await user.tab()
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveFocus()
  })

  it('with dir="rtl" ArrowLeft moves focus to the next tab', async () => {
    const user = userEvent.setup()
    renderTabs({}, { dir: 'rtl' })
    await user.tab()
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveFocus()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <Tabs defaultValue="one">
            <TabsList aria-label="Sections">
              <TabsTrigger value="one">One</TabsTrigger>
              <TabsTrigger value="two">Two</TabsTrigger>
            </TabsList>
            <TabsContent value="one">First panel</TabsContent>
            <TabsContent value="two">Second panel</TabsContent>
          </Tabs>
          <Tabs defaultValue="a">
            <TabsList aria-label="Grid sections" columns={2} dense>
              <TabsTrigger value="a">Alpha</TabsTrigger>
              <TabsTrigger value="b">Beta</TabsTrigger>
              <TabsTrigger value="c">Gamma</TabsTrigger>
            </TabsList>
            <TabsContent value="a">A</TabsContent>
            <TabsContent value="b">B</TabsContent>
            <TabsContent value="c">C</TabsContent>
          </Tabs>
          <Tabs defaultValue="x">
            <TabsList aria-label="Filled sections" fill>
              <TabsTrigger value="x">Xray</TabsTrigger>
              <TabsTrigger value="y">Yankee</TabsTrigger>
            </TabsList>
            <TabsContent value="x">X</TabsContent>
            <TabsContent value="y">Y</TabsContent>
          </Tabs>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
