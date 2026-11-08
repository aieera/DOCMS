import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { InspectorPane, InspectorSection } from '@/components/ui/InspectorPane'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

type Props = Parameters<typeof InspectorPane>[0]

const TABS3: NonNullable<Props['tabs']> = [
  { value: 'details', label: 'Details', content: <p>Details body</p> },
  { value: 'activity', label: 'Activity', content: <p>Activity body</p> },
  { value: 'versions', label: 'Versions', content: <p>Versions body</p> },
]
const TABS4: NonNullable<Props['tabs']> = [
  ...TABS3,
  { value: 'comments', label: 'Comments', content: <p>Comments body</p> },
]

function renderPane(props: Partial<Props> = {}) {
  return render(<InspectorPane aria-label="Details" {...props} />)
}

const pane = () => screen.getByRole('complementary', { name: 'Details' })
const bodyOf = (text: string) => screen.getByText(text).closest('.overflow-y-auto') as HTMLElement

describe('<InspectorPane>', () => {
  it('is an aside landmark named by aria-label, a flex column on the background surface', () => {
    renderPane()
    const el = pane()
    expect(el.tagName).toBe('ASIDE')
    expect(el).toBe(screen.getByTestId('inspector-pane'))
    expect(el).toHaveClass('flex', 'flex-col', 'bg-background')
  })

  describe('layout', () => {
    it('sits beside the content from 901px at 340px by default: a start border, no top border', () => {
      renderPane()
      expect(pane()).toHaveClass('min-[901px]:w-[340px]', 'min-[901px]:border-s', 'min-[901px]:border-t-0')
    })

    it('stacks below 901px: full width under the content with a top border', () => {
      renderPane()
      expect(pane()).toHaveClass('w-full', 'border-t')
    })

    it.each([340, 380, 440] as const)('width %i maps to its own static class and no other', (width) => {
      renderPane({ width })
      for (const w of [340, 380, 440]) {
        if (w === width) expect(pane()).toHaveClass(`min-[901px]:w-[${w}px]`)
        else expect(pane()).not.toHaveClass(`min-[901px]:w-[${w}px]`)
      }
    })

    it('stacked forces the stacked layout at every width: no side border and no fixed width', () => {
      renderPane({ stacked: true, width: 380 })
      expect(pane()).toHaveClass('w-full', 'border-t')
      expect(pane()).not.toHaveClass('min-[901px]:border-s')
      expect(pane()).not.toHaveClass('min-[901px]:w-[380px]')
      expect(pane()).not.toHaveClass('min-[901px]:border-t-0')
    })
  })

  describe('header', () => {
    it('is padded 16 with a bottom border and renders before the body', () => {
      renderPane({ header: <h2>File name</h2>, children: <p>Body text</p> })
      const header = screen.getByRole('heading', { name: 'File name' }).parentElement as HTMLElement
      expect(header).toHaveClass('p-4', 'border-b')
      expect(header.compareDocumentPosition(bodyOf('Body text')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('padding 20 widens it to p-5', () => {
      renderPane({ header: <h2>File name</h2>, padding: 20 })
      const header = screen.getByRole('heading', { name: 'File name' }).parentElement as HTMLElement
      expect(header).toHaveClass('p-5')
      expect(header).not.toHaveClass('p-4')
    })

    it('renders nothing when there is no header', () => {
      renderPane({ children: <p>Body text</p> })
      expect(pane().firstElementChild).toBe(bodyOf('Body text'))
    })
  })

  describe('tabs', () => {
    it('shows no tablist without tabs', () => {
      renderPane({ children: <p>Body text</p> })
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    })

    it('puts a fill list in a bordered px-4 py-3 band; the first tab is selected and mounted by default', () => {
      renderPane({ tabs: TABS3 })
      const list = screen.getByRole('tablist')
      expect(list.parentElement).toHaveClass('border-b', 'px-4', 'py-3')
      expect(list).toHaveClass('flex', 'w-full')
      expect(screen.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('Details body')).toBeInTheDocument()
      expect(screen.queryByText('Activity body')).not.toBeInTheDocument()
    })

    it('three tabs share the row (flex-1) and are not dense', () => {
      renderPane({ tabs: TABS3 })
      for (const tab of screen.getAllByRole('tab')) {
        expect(tab).toHaveClass('flex-1')
        expect(tab).not.toHaveClass('text-[13px]')
      }
    })

    it('four or more tabs go dense (13px labels)', () => {
      renderPane({ tabs: TABS4 })
      expect(screen.getAllByRole('tab')).toHaveLength(4)
      for (const tab of screen.getAllByRole('tab')) {
        expect(tab).toHaveClass('text-[13px]', 'px-1')
      }
    })

    it('columns reaches the list as a grid of that many columns', () => {
      renderPane({ tabs: [...TABS4, { value: 'a', label: 'A', content: null }], columns: 4 })
      const list = screen.getByRole('tablist')
      expect(list).toHaveClass('grid', 'w-full')
      expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))')
    })

    it('without columns the list is not a grid', () => {
      renderPane({ tabs: TABS3 })
      expect(screen.getByRole('tablist')).not.toHaveClass('grid')
    })

    it('switches panels by itself when uncontrolled and mounts only the active one', async () => {
      const user = userEvent.setup()
      renderPane({ tabs: TABS3 })
      await user.click(screen.getByRole('tab', { name: 'Activity' }))
      expect(screen.getByText('Activity body')).toBeInTheDocument()
      expect(screen.queryByText('Details body')).not.toBeInTheDocument()
    })

    it('is controlled by value: it shows that tab and reports the clicked one without switching itself', async () => {
      const user = userEvent.setup()
      const onValueChange = vi.fn()
      renderPane({ tabs: TABS3, value: 'versions', onValueChange })
      expect(screen.getByRole('tab', { name: 'Versions' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('Versions body')).toBeInTheDocument()
      await user.click(screen.getByRole('tab', { name: 'Activity' }))
      // Radix reports an unselected tab on both mousedown and focus, and a
      // controlled pane that has not moved yet is still unselected on the second.
      expect(onValueChange).toHaveBeenCalled()
      expect(onValueChange.mock.calls.every(([v]) => v === 'activity')).toBe(true)
      expect(screen.getByRole('tab', { name: 'Versions' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.queryByText('Activity body')).not.toBeInTheDocument()
    })

    it('reports a click through onValueChange when uncontrolled too', async () => {
      const user = userEvent.setup()
      const onValueChange = vi.fn()
      renderPane({ tabs: TABS3, onValueChange })
      await user.click(screen.getByRole('tab', { name: 'Activity' }))
      expect(onValueChange).toHaveBeenCalledWith('activity')
    })

    it('keeps the body scrolling under the band, and the footer below it', () => {
      renderPane({ tabs: TABS3, footer: <button type="button">Save</button> })
      const body = bodyOf('Details body')
      expect(body).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
      expect(screen.getByRole('tabpanel')).toHaveClass('mt-0', 'focus-visible:ring-inset')
      expect(screen.getByRole('tabpanel')).not.toHaveClass('mt-2')
      const footer = screen.getByRole('button', { name: 'Save' }).parentElement as HTMLElement
      expect(body.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })

  // QA #3: with only the body scrolling, a short pane left ~46px for the tab content under the
  // header and the tab band. `scroll="pane"` scrolls the whole pane instead, the tab band sticky.
  describe('scroll="pane"', () => {
    it('puts the header, the tab band and the active panel in one scroller, and keeps the footer out', () => {
      renderPane({ scroll: 'pane', header: <p>Head</p>, tabs: TABS3, footer: <button type="button">Save</button> })
      const scroller = bodyOf('Details body')
      expect(scroller).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
      expect(scroller.parentElement).toBe(pane())
      expect(scroller).toContainElement(screen.getByText('Head'))
      expect(scroller).toContainElement(screen.getByRole('tablist'))
      // One scroller: nothing between the panel and the pane's scroller scrolls on its own.
      expect(screen.getByRole('tabpanel').closest('.overflow-y-auto')).toBe(scroller)
      expect(scroller).not.toContainElement(screen.getByRole('button', { name: 'Save' }))
    })

    it('keeps the tab band stuck to the top of the scroller, opaque over the content', () => {
      renderPane({ scroll: 'pane', header: <p>Head</p>, tabs: TABS3 })
      const band = screen.getByRole('tablist').parentElement as HTMLElement
      expect(band).toHaveClass('sticky', 'top-0', 'z-10', 'bg-background', 'border-b')
    })

    it('without tabs the header and the children share the one scroller', () => {
      renderPane({ scroll: 'pane', header: <p>Head</p>, children: <p>Body text</p> })
      const scroller = bodyOf('Body text')
      expect(scroller).toContainElement(screen.getByText('Head'))
    })

    it('the default still scrolls the body alone, under a fixed header', () => {
      renderPane({ header: <p>Head</p>, tabs: TABS3 })
      expect(bodyOf('Details body')).not.toContainElement(screen.getByText('Head'))
    })

    it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
      const { container } = render(
        inMode(<InspectorPane aria-label="Details" scroll="pane" header={<h2>Head</h2>} tabs={TABS3} />, mode),
      )
      await expectNoAxeViolations(container)
    })
  })

  describe('body', () => {
    it('scrolls: min-h-0 flex-1 overflow-y-auto', () => {
      renderPane({ children: <p>Body text</p> })
      expect(bodyOf('Body text')).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
    })

    it('renders children as given: a child is a direct child of the scroller, wrapped in nothing', () => {
      renderPane({ children: [<p key="a">First</p>, <p key="b">Second</p>] })
      const body = bodyOf('First')
      expect(screen.getByText('First').parentElement).toBe(body)
      expect(screen.getByText('Second').parentElement).toBe(body)
    })

    it('renders the active tab content as given: a child is a direct child of the tab panel', () => {
      renderPane({
        padding: 20,
        tabs: [{ value: 'details', label: 'Details', content: <><p>Description</p><p>Tags</p></> }],
      })
      const panel = screen.getByRole('tabpanel')
      expect(screen.getByText('Description').parentElement).toBe(panel)
      expect(screen.getByText('Tags').parentElement).toBe(panel)
      expect(panel.parentElement).toBe(bodyOf('Description'))
    })

    it('renders an empty scroller for no children', () => {
      renderPane()
      const body = pane().querySelector('.overflow-y-auto') as HTMLElement
      expect(body).not.toBeNull()
      expect(body.children).toHaveLength(0)
    })

    it('places children after the active tab panel', () => {
      renderPane({ tabs: TABS3, children: <p>Shared note</p> })
      expect(
        screen.getByText('Details body').compareDocumentPosition(screen.getByText('Shared note')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })
  })

  describe('<InspectorSection>', () => {
    it('is a section: a flex column with gap 8, p-4 and a bottom border that the last one drops', () => {
      renderPane({
        children: [
          <InspectorSection key="a"><p>First</p></InspectorSection>,
          <InspectorSection key="b"><p>Second</p></InspectorSection>,
        ],
      })
      const [first, last] = screen.getAllByTestId('inspector-section')
      expect(first.tagName).toBe('SECTION')
      for (const section of [first, last]) {
        expect(section).toHaveClass('flex', 'flex-col', 'gap-2', 'p-4', 'border-b', 'last:border-b-0')
        expect(section).not.toHaveClass('p-5')
      }
      expect(first.nextElementSibling).toBe(last)
      expect(last.nextElementSibling).toBeNull()
      expect(first).toContainElement(screen.getByText('First'))
    })

    it('follows the pane: padding 20 makes it p-5', () => {
      renderPane({ padding: 20, children: <InspectorSection><p>Only</p></InspectorSection> })
      const section = screen.getByTestId('inspector-section')
      expect(section).toHaveClass('p-5')
      expect(section).not.toHaveClass('p-4')
    })

    it('follows the pane inside a tab panel too', () => {
      renderPane({
        padding: 20,
        tabs: [{ value: 'details', label: 'Details', content: <InspectorSection><p>Only</p></InspectorSection> }],
      })
      expect(screen.getByTestId('inspector-section')).toHaveClass('p-5')
    })

    it('outside a pane it is p-4', () => {
      render(<InspectorSection><p>Alone</p></InspectorSection>)
      expect(screen.getByTestId('inspector-section')).toHaveClass('p-4')
    })

    it('merges className last, so gap-3 wins over gap-2', () => {
      render(<InspectorSection className="gap-3"><p>Alone</p></InspectorSection>)
      const section = screen.getByTestId('inspector-section')
      expect(section).toHaveClass('gap-3', 'flex', 'flex-col')
      expect(section).not.toHaveClass('gap-2')
    })

    it('takes a data-testid in place of the default', () => {
      render(<InspectorSection data-testid="clause-wording"><p>Alone</p></InspectorSection>)
      expect(screen.queryByTestId('inspector-section')).not.toBeInTheDocument()
      expect(screen.getByTestId('clause-wording')).toBeInTheDocument()
    })
  })

  describe('footer', () => {
    it('is pinned after the body, outside the scroller, with a top border and the pane padding', () => {
      renderPane({ children: <p>Body text</p>, footer: <button type="button">Approve</button> })
      const body = bodyOf('Body text')
      const footer = screen.getByRole('button', { name: 'Approve' }).parentElement as HTMLElement
      expect(footer).toHaveClass('border-t', 'p-4')
      expect(body).not.toContainElement(footer)
      expect(body.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(footer.parentElement).toBe(pane())
    })

    it('padding 20 widens it to 20px sides', () => {
      renderPane({ padding: 20, footer: <button type="button">Approve</button> })
      const footer = screen.getByRole('button', { name: 'Approve' }).parentElement as HTMLElement
      expect(footer).toHaveClass('border-t', 'px-5', 'py-4')
      expect(footer).not.toHaveClass('p-4')
    })

    it('renders nothing without a footer', () => {
      renderPane({ children: <p>Body text</p> })
      expect(pane().querySelector('.border-t')).toBeNull()
    })
  })

  it('merges className on the root and lets data-testid replace the default', () => {
    renderPane({ className: 'shadow-sm', 'data-testid': 'file-pane' })
    expect(screen.queryByTestId('inspector-pane')).not.toBeInTheDocument()
    expect(screen.getByTestId('file-pane')).toBe(pane())
    expect(pane()).toHaveClass('shadow-sm', 'flex', 'flex-col')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <InspectorPane
            aria-label="File details"
            header={<h2>Master Services Agreement.pdf</h2>}
            tabs={TABS4.map((tab) => ({
              ...tab,
              content: <InspectorSection><p>{tab.label} panel</p></InspectorSection>,
            }))}
            columns={4}
            footer={<button type="button">Save</button>}
          >
            <InspectorSection><p>Shared note</p></InspectorSection>
          </InspectorPane>
          <InspectorPane aria-label="Clause details" width={440} padding={20} stacked footer={<button type="button">Approve</button>}>
            <InspectorSection><p>Standard wording</p></InspectorSection>
            <InspectorSection className="gap-3"><p>Usage</p></InspectorSection>
          </InspectorPane>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
