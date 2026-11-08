// The inspector shell (Task 10): eight tabs from the registry, the active one mounted, each inside
// its own error boundary. The Overview's own behaviour is in OverviewTab.test.tsx, so it is a stub
// here and this file reads the shell alone.
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

import { INSPECTOR_TABS } from '../tabs/registry'
import { useViewer, ViewerProvider } from '../ViewerContext'
import { VIEWER_TABS } from '../viewerSearch'
import { ViewerInspector } from '../ViewerInspector'
import { renderInViewer } from './viewerTestUtils'

const overview = vi.hoisted(() => ({ throws: false }))
vi.mock('../tabs/OverviewTab', () => ({
  OverviewTab: () => {
    if (overview.throws) throw new Error('boom')
    // State of the panel's own (an unsent draft, say): an uncontrolled field keeps what was typed.
    return (
      <>
        <p>Overview body</p>
        <input aria-label="Draft" />
      </>
    )
  },
}))

// Stubs, like the Overview: the Analysis and Compliance tabs fire their own queries (language,
// translations, clause matches, versions, record, compliance scan) when they mount, and their
// behaviour is in AnalysisTab.test.tsx and ComplianceTab.test.tsx. (Analysis also reaches pdf.js
// through the translation viewer, which jsdom cannot import.)
vi.mock('../tabs/AnalysisTab', () => ({ AnalysisTab: () => <p>Analysis body</p> }))
vi.mock('../tabs/ComplianceTab', () => ({ ComplianceTab: () => <p>Compliance body</p> }))
// The Activity tab has its own tests too (ActivityTab.test.tsx): a stub here keeps it off the network
// when a test selects it.
vi.mock('../tabs/ActivityTab', () => ({ ActivityTab: () => <p>Activity body</p> }))

const LABELS = ['Overview', 'Analysis', 'Compliance', 'Activity', 'Entities', 'Relationships', 'Workflow', 'Signatures']

afterEach(() => {
  overview.throws = false
})

describe('INSPECTOR_TABS', () => {
  it('lists every viewer tab once, in VIEWER_TABS order', () => {
    expect(INSPECTOR_TABS.map((tab) => tab.value)).toEqual([...VIEWER_TABS])
  })
})

describe('<ViewerInspector>', () => {
  it('is the "Document information" landmark with the eight tabs in order', () => {
    renderInViewer(<ViewerInspector />)
    expect(screen.getByRole('complementary', { name: 'Document information' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(LABELS)
  })

  it('selects the tab the state names and mounts only that panel', () => {
    renderInViewer(<ViewerInspector />, { state: { tab: 'activity' } })
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
    expect(screen.getByText('Activity body')).toBeInTheDocument()
    expect(screen.queryByText('Overview body')).not.toBeInTheDocument()
  })

  it('shows the Overview first, as the only panel', () => {
    renderInViewer(<ViewerInspector />)
    expect(screen.getByText('Overview body')).toBeInTheDocument()
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
  })

  it('asks the state for the tab that was picked', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(<ViewerInspector />)
    await user.click(screen.getByRole('tab', { name: 'Analysis' }))
    expect(set).toHaveBeenCalledWith({ tab: 'analysis' })
  })

  it('is 380 wide beside the page and stacks under it at 900px and below', () => {
    const wide = renderInViewer(<ViewerInspector />, { rootWidth: 1440 })
    expect(screen.getByTestId('inspector-pane')).toHaveClass('min-[901px]:w-[380px]')
    wide.unmount()
    renderInViewer(<ViewerInspector />, { rootWidth: 900 })
    expect(screen.getByTestId('inspector-pane')).not.toHaveClass('min-[901px]:w-[380px]')
  })

  it('lays the tabs out as two rows of four', () => {
    renderInViewer(<ViewerInspector />)
    expect(screen.getByRole('tablist')).toHaveStyle({ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' })
  })

  it('keeps a panel that throws inside its own boundary, named after the tab', () => {
    overview.throws = true
    // React logs the error the boundary catches, and jsdom reports it as an uncaught window error.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const swallow = (event: ErrorEvent) => event.preventDefault()
    window.addEventListener('error', swallow)
    renderInViewer(<ViewerInspector />)
    expect(screen.getByTestId('error-boundary-fallback')).toHaveTextContent('“Overview” couldn’t be displayed')
    // The tab list is still there to leave by.
    expect(screen.getAllByRole('tab')).toHaveLength(8)
    window.removeEventListener('error', swallow)
    quiet.mockRestore()
  })
})

// The viewer moving to another document in place (the route keeps its subtree mounted).
function OnDocument({ id }: { id: string }) {
  const outer = useViewer()
  return (
    <ViewerProvider value={{ ...outer, documentId: id }}>
      <ViewerInspector />
    </ViewerProvider>
  )
}

describe('<ViewerInspector> across documents', () => {
  it("starts the panels afresh on another document: a draft typed for one is not the other's (C-M-2)", async () => {
    const user = userEvent.setup()
    const r = renderInViewer(<OnDocument id="d1" />)
    await user.type(screen.getByRole('textbox', { name: 'Draft' }), 'For the first document')
    r.rerender(<OnDocument id="d1" />)
    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('For the first document')
    r.rerender(<OnDocument id="d2" />)
    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('')
  })

  it('hands its landmark to the viewer, so a tab shown on request can be scrolled into view', () => {
    const { attachInspector } = renderInViewer(<ViewerInspector />)
    expect(attachInspector).toHaveBeenLastCalledWith(screen.getByRole('complementary', { name: 'Document information' }))
  })
})

describe('<ViewerInspector> accessibility (axe x3)', () => {
  it('has no violations in light, dark and RTL', async () => {
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<ViewerInspector />, mode), { dir: mode === 'rtl' ? 'rtl' : 'ltr' })
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
