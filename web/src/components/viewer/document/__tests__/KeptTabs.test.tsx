// The four inspector tabs that keep today's panels (Task 12): Entities, Relationships, Workflow and
// Signatures. Each is a thin wrapper that reads the document from `useViewer()` and hands it to the
// panel, so the panels are stubs here and the tests read what they are given.
import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

import { ActivityTab } from '../tabs/ActivityTab'
import { EntitiesTab, RelationshipsTab, SignaturesTab, WorkflowKeptTab } from '../tabs/KeptTabs'
import { INSPECTOR_TABS } from '../tabs/registry'
import { renderInViewer } from './viewerTestUtils'

vi.mock('@/components/intelligence/EntitiesPanel', () => ({
  EntitiesPanel: (p: { documentId: string; versionId?: string }) => (
    <p data-testid="entities-stub">{`entities ${p.documentId} ${p.versionId ?? 'no-version'}`}</p>
  ),
}))
vi.mock('@/components/documents/RelationshipsGraph', () => ({
  RelationshipsGraph: (p: { documentId: string; workspaceId: string; graphClassName?: string }) => (
    <p data-testid="relationships-stub" data-graph-class={p.graphClassName}>{`relationships ${p.documentId} ${p.workspaceId}`}</p>
  ),
}))
vi.mock('@/components/workflows/WorkflowTab', () => ({
  WorkflowTab: (p: { documentId: string; canCancel?: boolean }) => (
    <p data-testid="workflow-stub">{`workflow ${p.documentId} cancel=${String(p.canCancel)}`}</p>
  ),
}))
vi.mock('@/components/documents/SignaturesPanel', () => ({
  SignaturesPanel: (p: { documentId: string; versionId?: string; mimeType?: string }) => (
    <p data-testid="signatures-stub">{`signatures ${p.documentId} ${p.versionId} ${p.mimeType}`}</p>
  ),
}))

// The registry also lists the Analysis and Compliance tabs; Analysis reaches pdf.js through the
// translation viewer, which jsdom cannot import. Their own tests cover them.
vi.mock('../tabs/AnalysisTab', () => ({ AnalysisTab: () => <p>Analysis body</p> }))
vi.mock('../tabs/ComplianceTab', () => ({ ComplianceTab: () => <p>Compliance body</p> }))

describe('the registry', () => {
  it('shows the Activity tab and the four kept tabs with their own panels', () => {
    const panel = (value: string) => INSPECTOR_TABS.find((tab) => tab.value === value)?.Panel
    expect(panel('activity')).toBe(ActivityTab)
    expect(panel('entities')).toBe(EntitiesTab)
    expect(panel('relationships')).toBe(RelationshipsTab)
    expect(panel('workflow')).toBe(WorkflowKeptTab)
    expect(panel('signatures')).toBe(SignaturesTab)
  })
})

describe('<EntitiesTab>', () => {
  it('gives the panel the document and the version being shown', () => {
    renderInViewer(<EntitiesTab />)
    expect(screen.getByTestId('entities-stub')).toHaveTextContent('entities d1 v1')
  })

  it('gives the panel no version for a document without a file', () => {
    renderInViewer(<EntitiesTab />, { doc: { current_version_id: undefined } })
    expect(screen.getByTestId('entities-stub')).toHaveTextContent('entities d1 no-version')
  })
})

describe('<RelationshipsTab>', () => {
  it('gives the graph the document and its workspace, so a node opens that document', () => {
    renderInViewer(<RelationshipsTab />)
    expect(screen.getByTestId('relationships-stub')).toHaveTextContent('relationships d1 ws-1')
  })

  it('asks the graph for a 420px box', () => {
    renderInViewer(<RelationshipsTab />)
    expect(screen.getByTestId('relationships-stub')).toHaveAttribute('data-graph-class', 'h-[420px]')
  })
})

describe('<WorkflowKeptTab>', () => {
  it('lets a member see the workflow but not cancel it', () => {
    renderInViewer(<WorkflowKeptTab />, { role: 'member' })
    expect(screen.getByTestId('workflow-stub')).toHaveTextContent('workflow d1 cancel=false')
  })

  it.each(['owner', 'admin', 'compliance_officer'])('lets a %s cancel it', (role) => {
    renderInViewer(<WorkflowKeptTab />, { role })
    expect(screen.getByTestId('workflow-stub')).toHaveTextContent('workflow d1 cancel=true')
  })
})

describe('<SignaturesTab>', () => {
  it('gives the panel the document', () => {
    renderInViewer(<SignaturesTab />)
    expect(screen.getByTestId('signatures-stub')).toHaveTextContent('signatures d1 v1 application/pdf')
  })
})

describe('the kept tabs: accessibility (axe x3)', () => {
  it('have no violations in light, dark and RTL', async () => {
    const tabs = [EntitiesTab, RelationshipsTab, WorkflowKeptTab, SignaturesTab]
    for (const Tab of tabs) {
      for (const mode of AXE_MODES) {
        const r = renderInViewer(inMode(<Tab />, mode), { dir: mode === 'rtl' ? 'rtl' : 'ltr' })
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})
