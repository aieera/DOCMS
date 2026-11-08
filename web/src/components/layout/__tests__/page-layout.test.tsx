import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { PageLayout } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<PageLayout>', () => {
  it('is a 20px-gap column holding header, toolbar, summary and content in that order', () => {
    render(
      <PageLayout
        header={<h1>Workspaces</h1>}
        toolbar={<div data-testid="the-toolbar">toolbar</div>}
        summary={<div data-testid="the-summary">summary</div>}
      >
        <div data-testid="the-content">content</div>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    expect(root).toHaveClass('flex', 'flex-col', 'gap-5')
    const order = Array.from(root.querySelectorAll('h1, [data-testid^="the-"]')).map(
      (el) => el.getAttribute('data-testid') ?? el.tagName.toLowerCase(),
    )
    expect(order).toEqual(['h1', 'the-toolbar', 'the-summary', 'the-content'])
  })

  it('wraps the toolbar in a wrapping 40px-high row and pulls the summary 8px closer', () => {
    render(
      <PageLayout
        header={<h1>Workspaces</h1>}
        toolbar={<div data-testid="the-toolbar">toolbar</div>}
        summary={<div data-testid="the-summary">summary</div>}
      >
        content
      </PageLayout>,
    )
    expect(screen.getByTestId('the-toolbar').parentElement).toHaveClass(
      'flex', 'min-h-10', 'flex-wrap', 'items-center', 'gap-3',
    )
    expect(screen.getByTestId('the-summary').parentElement).toHaveClass('-mt-2')
  })

  it('leaves out the toolbar and summary rows when none are given', () => {
    render(
      <PageLayout header={<h1>Workspaces</h1>}>
        <p>content</p>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    expect(root.querySelector('.min-h-10')).toBeNull()
    expect(root.querySelector('.-mt-2')).toBeNull()
    expect(root.children).toHaveLength(2) // header + content
  })

  it('shows a numeric 0 inside its row instead of dropping it or leaking it into the stack', () => {
    render(
      <PageLayout header={<h1>Workspaces</h1>} toolbar={0} summary={0}>
        <p>content</p>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    const [toolbar, summary] = [root.querySelector('.min-h-10'), root.querySelector('.-mt-2')]
    expect(toolbar).toHaveTextContent('0')
    expect(summary).toHaveTextContent('0')
    // No bare "0" text node directly in the stack.
    expect(Array.from(root.childNodes).some((n) => n.nodeType === Node.TEXT_NODE)).toBe(false)
  })

  it('renders no row for a slot that is null, undefined, false or empty', () => {
    render(
      <PageLayout header={<h1>Workspaces</h1>} toolbar={false} summary={null}>
        <p>content</p>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    expect(root.querySelector('.min-h-10')).toBeNull()
    expect(root.querySelector('.-mt-2')).toBeNull()
    expect(root.children).toHaveLength(2)
  })

  it('tells a PageHeader in the header slot to drop its own bottom margin', () => {
    render(
      <PageLayout header={<PageHeader title="Workspaces" />}>
        <p>content</p>
      </PageLayout>,
    )
    // h1 -> title block -> the PageHeader root.
    const header = screen.getByRole('heading', { level: 1 }).parentElement!.parentElement!
    expect(screen.getByTestId('page-layout')).toContainElement(header)
    expect(header).toHaveClass('flex', 'justify-between')
    expect(header).not.toHaveClass('mb-6')
  })

  it('does not strip the margin of a section header further down the page', () => {
    render(
      <PageLayout header={<PageHeader title="Workspaces" />}>
        <PageHeader title="Members" variant="section" />
      </PageLayout>,
    )
    const section = screen.getByRole('heading', { level: 2, name: 'Members' }).parentElement!.parentElement!
    expect(section).toHaveClass('mb-4')
  })

  it('fill takes the remaining height: root flex-1/min-h-0 with a 16px gap, content a flex column', () => {
    render(
      <PageLayout header={<h1>Files</h1>} fill>
        <div data-testid="pane">pane</div>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    expect(root).toHaveClass('flex', 'flex-col', 'min-h-0', 'flex-1', 'gap-4')
    expect(root).not.toHaveClass('gap-5')
    expect(screen.getByTestId('pane').parentElement).toHaveClass('flex', 'min-h-0', 'flex-1', 'flex-col')
  })

  it('without fill, content sits straight in the stack and the root is not stretched', () => {
    render(
      <PageLayout header={<h1>Files</h1>}>
        <div data-testid="pane">pane</div>
      </PageLayout>,
    )
    const root = screen.getByTestId('page-layout')
    expect(root).not.toHaveClass('flex-1')
    expect(root).not.toHaveClass('min-h-0')
    expect(screen.getByTestId('pane').parentElement).toBe(root)
  })

  it('takes className and a data-testid override', () => {
    render(
      <PageLayout header={<h1>Files</h1>} className="max-w-[760px]" data-testid="files-page">
        content
      </PageLayout>,
    )
    expect(screen.getByTestId('files-page')).toHaveClass('max-w-[760px]', 'flex-col')
    expect(screen.queryByTestId('page-layout')).toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <PageLayout
          header={<PageHeader title="Workspaces" description="Where your documents live." />}
          toolbar={<button type="button">Filter</button>}
          summary={<span>4 workspaces</span>}
        >
          <p>content</p>
        </PageLayout>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
