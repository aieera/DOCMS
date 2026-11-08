import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/shadcn/button'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const ICON = <svg data-testid="icon" aria-hidden="true" />

describe('<EmptyState>', () => {
  it('defaults to an h3 title inside the dashed card frame', () => {
    render(<EmptyState icon={ICON} title="No documents" description="Upload one to begin." />)
    expect(screen.getByRole('heading', { level: 3, name: 'No documents' })).toHaveClass(
      'text-base', 'font-semibold',
    )
    const root = screen.getByTestId('empty-state')
    expect(root).toHaveClass(
      'flex', 'flex-col', 'items-center', 'text-center', 'px-6', 'py-14', 'gap-3',
      'rounded-[14px]', 'border', 'border-dashed', 'border-border', 'bg-card',
    )
    expect(screen.getByText('Upload one to begin.')).toHaveClass(
      'mt-1', 'max-w-[420px]', 'text-sm', 'text-muted-foreground',
    )
  })

  it('groups the title and text in one block under the root gap, the text 4px below the title', () => {
    render(<EmptyState icon={ICON} title="No documents" description="Upload one to begin." />)
    const root = screen.getByTestId('empty-state')
    const heading = screen.getByRole('heading', { name: 'No documents' })
    const text = screen.getByText('Upload one to begin.')
    // Not a direct child of the root: the root's gap-3 would add 12px to the 4px.
    expect(heading.parentElement).not.toBe(root)
    expect(heading.parentElement).toBe(text.parentElement)
    expect(heading.parentElement?.parentElement).toBe(root)
    expect(text).toHaveClass('mt-1')
  })

  it('md draws a 40px tile with a 20px icon', () => {
    render(<EmptyState icon={ICON} title="Nothing here" />)
    const tile = screen.getByTestId('icon').parentElement
    expect(tile).toHaveClass(
      'h-10', 'w-10', 'rounded-[10px]', 'bg-muted', 'text-foreground',
      '[&_svg]:h-5', '[&_svg]:w-5',
    )
  })

  it('lg is roomier: py-16, gap-3.5, a 48px tile with a 12px radius', () => {
    render(<EmptyState size="lg" icon={ICON} title="Nothing here" />)
    expect(screen.getByTestId('empty-state')).toHaveClass('py-16', 'gap-3.5')
    const tile = screen.getByTestId('icon').parentElement
    // rounded-xl is 14px in this project (--radius-xl); the spec wants 12px.
    expect(tile).toHaveClass('h-12', 'w-12', 'rounded-[12px]', 'bg-muted')
  })

  it('sm is compact and draws no tile even when an icon is passed', () => {
    render(<EmptyState size="sm" icon={ICON} title="Nothing here" />)
    expect(screen.getByTestId('empty-state')).toHaveClass('py-12')
    expect(screen.queryByTestId('icon')).not.toBeInTheDocument()
  })

  it('headingLevel picks the heading element', () => {
    const { rerender } = render(<EmptyState headingLevel={2} title="Two" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Two' })).toBeInTheDocument()
    rerender(<EmptyState headingLevel={4} title="Four" />)
    expect(screen.getByRole('heading', { level: 4, name: 'Four' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
  })

  it('plain drops the frame but keeps the size padding', () => {
    render(<EmptyState variant="plain" title="Nothing here" />)
    const root = screen.getByTestId('empty-state')
    expect(root).not.toHaveClass('border-dashed')
    expect(root).not.toHaveClass('border')
    expect(root).not.toHaveClass('bg-card')
    expect(root).not.toHaveClass('rounded-[14px]')
    expect(root).toHaveClass('py-14', 'px-6')
  })

  it('legacy actionLabel + onAction still render a Button that fires', async () => {
    const onAction = vi.fn()
    render(<EmptyState title="Nothing here" actionLabel="Create one" onAction={onAction} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create one' }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it('the action slot takes precedence over actionLabel + onAction', () => {
    render(
      <EmptyState
        title="Nothing here"
        actionLabel="Legacy"
        onAction={() => {}}
        action={<Button>Slot</Button>}
      />,
    )
    expect(screen.getByRole('button', { name: 'Slot' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Legacy' })).not.toBeInTheDocument()
  })

  it('the action wrapper adds no margin of its own: the root gap is the only spacing', () => {
    const { rerender } = render(<EmptyState title="Nothing here" actionLabel="Create one" onAction={() => {}} />)
    const legacyWrapper = screen.getByRole('button', { name: 'Create one' }).parentElement
    expect(legacyWrapper).not.toBe(screen.getByTestId('empty-state'))
    expect(legacyWrapper).not.toHaveClass('mt-1')
    rerender(<EmptyState title="Nothing here" action={<Button>Slot</Button>} />)
    expect(screen.getByRole('button', { name: 'Slot' }).parentElement).not.toHaveClass('mt-1')
  })

  it('takes a className merged onto the root', () => {
    render(<EmptyState title="Nothing here" className="mt-4 py-20" />)
    const root = screen.getByTestId('empty-state')
    expect(root).toHaveClass('mt-4', 'py-20', 'border-dashed', 'px-6')
    expect(root).not.toHaveClass('py-14')
  })

  it('a caller data-testid replaces the default', () => {
    render(<EmptyState title="Nothing here" data-testid="docs-empty" />)
    expect(screen.getByTestId('docs-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument()
  })

  it('renders without an icon, description or action', () => {
    render(<EmptyState title="Bare" />)
    expect(screen.getByRole('heading', { name: 'Bare' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <EmptyState
            icon={ICON}
            title="No documents"
            description="Upload one to begin."
            actionLabel="Upload"
            onAction={() => {}}
          />
          <EmptyState size="lg" headingLevel={2} icon={ICON} title="Large" />
          <EmptyState size="sm" variant="plain" headingLevel={4} title="Small" />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
