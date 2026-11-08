import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { PropertyList } from '@/components/ui/PropertyList'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const ITEMS = [
  { id: 'size', label: 'Size', value: '2.4 MB' },
  { id: 'hash', label: 'Checksum', value: 'ab12cd34ef56', ltr: true },
  { id: 'owner', label: 'Owner', value: 'أمل حداد' },
]

describe('<PropertyList>', () => {
  it('is a description list: one dt and one dd per item, in order', () => {
    const { container } = render(<PropertyList items={ITEMS} />)
    const dl = container.querySelector('dl')
    expect(dl).not.toBeNull()
    const terms = within(dl as HTMLElement).getAllByRole('term')
    const definitions = within(dl as HTMLElement).getAllByRole('definition')
    expect(terms.map((t) => t.textContent)).toEqual(['Size', 'Checksum', 'Owner'])
    expect(definitions.map((d) => d.textContent)).toEqual(['2.4 MB', 'ab12cd34ef56', 'أمل حداد'])
  })

  it('wraps each dt/dd pair in a row: a 96px label column, 12px gap, 7px padding, a divider except the last', () => {
    render(<PropertyList items={ITEMS} />)
    const row = screen.getByText('Size').parentElement as HTMLElement
    expect(row.tagName).toBe('DIV')
    expect(row).toHaveClass(
      'grid', 'grid-cols-[96px_minmax(0,1fr)]', 'gap-3', 'py-[7px]', 'text-sm', 'border-b', 'last:border-b-0',
    )
    expect(row).not.toHaveClass('grid-cols-[104px_minmax(0,1fr)]')
  })

  it('labelWidth 104 widens the label column', () => {
    render(<PropertyList items={ITEMS} labelWidth={104} />)
    const row = screen.getByText('Size').parentElement as HTMLElement
    expect(row).toHaveClass('grid-cols-[104px_minmax(0,1fr)]')
    expect(row).not.toHaveClass('grid-cols-[96px_minmax(0,1fr)]')
  })

  it('mutes the label and lets a long value break anywhere', () => {
    render(<PropertyList items={ITEMS} />)
    expect(screen.getByText('Size')).toHaveClass('text-muted-foreground')
    expect(screen.getByText('2.4 MB')).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('an ltr item (a hash, an e-mail) pins dir="ltr"; the others follow their text with dir="auto"', () => {
    render(<PropertyList items={ITEMS} />)
    expect(screen.getByText('ab12cd34ef56')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('2.4 MB')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('أمل حداد')).toHaveAttribute('dir', 'auto')
  })

  it('renders a node as the label or the value', () => {
    render(
      <PropertyList
        items={[{ id: 'ws', label: <em>Workspace</em>, value: <a href="/w/1">Legal</a> }]}
      />,
    )
    expect(screen.getByRole('term')).toContainElement(screen.getByText('Workspace'))
    expect(screen.getByRole('link', { name: 'Legal' }).closest('dd')).not.toBeNull()
  })

  it('shows the heading above the list when given, and none otherwise', () => {
    const { rerender } = render(<PropertyList items={ITEMS} heading="Properties" />)
    const heading = screen.getByRole('heading', { name: 'Properties' })
    expect(heading).toHaveClass('mb-1', 'text-sm', 'font-medium')
    expect(heading.compareDocumentPosition(screen.getByText('Size')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    rerender(<PropertyList items={ITEMS} />)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('defaults the root test id to property-list; className and data-testid override on the root', () => {
    const { rerender } = render(<PropertyList items={ITEMS} />)
    expect(screen.getByTestId('property-list').querySelector('dl')).not.toBeNull()
    rerender(<PropertyList items={ITEMS} className="mt-4" data-testid="file-properties" />)
    expect(screen.queryByTestId('property-list')).not.toBeInTheDocument()
    expect(screen.getByTestId('file-properties')).toHaveClass('mt-4')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <PropertyList items={ITEMS} heading="Properties" />
          <PropertyList items={ITEMS} labelWidth={104} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
