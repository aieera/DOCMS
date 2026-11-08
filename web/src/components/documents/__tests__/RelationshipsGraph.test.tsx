// The relationships graph's box: 480px high unless the caller sizes it (the viewer's Relationships
// tab asks for 420). Cytoscape draws on a canvas jsdom does not have, so it is a stub here; the
// graph's own drawing is not what these tests read.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import cytoscape from 'cytoscape'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getContractGraph, type ContractGraph } from '@/api/contractGraph'
import { renderInViewer } from '@/components/viewer/document/__tests__/viewerTestUtils'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { fixtures } from '@/test/mocks/handlers'
import { server } from '@/test/mocks/server'
import { http, HttpResponse } from 'msw'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

import { RelationshipsGraph } from '../RelationshipsGraph'

vi.mock('cytoscape', () => ({
  default: Object.assign(
    vi.fn(() => ({ on: vi.fn(), destroy: vi.fn() })),
    { use: vi.fn() },
  ),
}))
vi.mock('cytoscape-dagre', () => ({ default: {} }))
vi.mock('@/api/contractGraph', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/contractGraph')>()),
  getContractGraph: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(getContractGraph).mockResolvedValue({
    root_id: 'd1',
    nodes: [
      { id: 'd1', title: 'MSA.pdf', mime_type: 'application/pdf', created_at: '2026-01-05T09:00:00Z', is_root: true },
      { id: 'd2', title: 'Amendment 1.pdf', mime_type: 'application/pdf', created_at: '2026-01-06T09:00:00Z' },
    ],
    edges: [
      { id: 'e1', src: 'd2', dst: 'd1', type: 'amends', confidence: 0.9, metadata: {}, created_at: '2026-01-06T09:00:00Z' },
    ],
  })
})

describe('<RelationshipsGraph> box', () => {
  it('is 480px high by default', async () => {
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    const box = await screen.findByTestId('contract-graph')
    expect(box).toHaveClass('h-[480px]', 'w-full', 'rounded-md', 'border')
  })

  it('takes the height the caller asks for in place of the default', async () => {
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" graphClassName="h-[420px]" />)
    const box = await screen.findByTestId('contract-graph')
    expect(box).toHaveClass('h-[420px]', 'w-full', 'rounded-md', 'border')
    expect(box).not.toHaveClass('h-[480px]')
  })
})

// QA 2026-11-04 finding 15: the empty state spoke of "edges" and a "future contract-reference
// extractor". It now says what a person can do, and every string of the panel is in the catalogue.
const EMPTY: ContractGraph = { root_id: 'd1', nodes: [{ id: 'd1', title: 'MSA.pdf', mime_type: 'application/pdf', created_at: '2026-01-05T09:00:00Z', is_root: true }], edges: [] }
const asRole = (role: string) => useAuthStore.setState({ user: { ...fixtures.user, role } as typeof fixtures.user, tenantId: fixtures.tenantId })

afterEach(async () => {
  useAuthStore.setState({ user: null, tenantId: null })
  await i18n.changeLanguage('en')
})

describe('<RelationshipsGraph> with nothing linked', () => {
  beforeEach(() => {
    vi.mocked(getContractGraph).mockResolvedValue(EMPTY)
  })

  // QA review X Important 2: a member was told to "Link related contracts…" with no button to do
  // it. Linking is for admins, so a member reads a statement, not an instruction.
  it('tells a member what will appear here, with no instruction and no internal words', async () => {
    asRole('member')
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByText('No linked documents yet.')).toBeInTheDocument()
    expect(screen.getByText('Linked contracts, amendments and invoices will appear here.')).toBeInTheDocument()
    expect(screen.queryByText(/^Link related/)).toBeNull()
    expect(screen.queryByText(/edge|extractor/i)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Link document' })).toBeNull()
  })

  it('tells an admin what to link, beside the button that does it', async () => {
    asRole('admin')
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByText('Link related contracts, amendments or invoices.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link document' })).toBeInTheDocument()
    expect(screen.queryByText('Linked contracts, amendments and invoices will appear here.')).toBeNull()
  })

  it('tells a member in Arabic what will appear here', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    asRole('member')
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />, { dir: 'rtl' })
    expect(await screen.findByText(arDocuments.viewer.relationships.empty_hint_member)).toBeInTheDocument()
    expect(screen.queryByText(arDocuments.viewer.relationships.empty_hint)).toBeNull()
  })

  it('names an untitled pick "(untitled)" in the dialog, never by its id', async () => {
    const user = userEvent.setup()
    asRole('admin')
    server.use(
      http.get('*/api/v1/search', () => HttpResponse.json({ results: [{ document_id: 'd-untitled-7f3a', workspace_name: 'Legal' }] })),
    )
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    await user.click(await screen.findByRole('button', { name: 'Link document' }))
    const dialog = await screen.findByRole('dialog', { name: 'Link document' })
    await user.type(within(dialog).getByLabelText('Document to link'), 'nda')
    await user.click(await within(dialog).findByRole('button', { name: /\(untitled\)/ }))
    const selected = within(dialog).getByText(/^Selected:/)
    expect(selected).toHaveTextContent('Selected: (untitled)')
    expect(selected).not.toHaveTextContent('d-untitled-7f3a')
  })

  it('offers "Link document" to an admin, and the dialog is the same words', async () => {
    const user = userEvent.setup()
    asRole('admin')
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    await user.click(await screen.findByRole('button', { name: 'Link document' }))
    const dialog = await screen.findByRole('dialog', { name: 'Link document' })
    expect(within(dialog).getByLabelText('Document to link')).toBeInTheDocument()
    // The three kinds read as words, not as the API's lowercase values.
    for (const kind of ['References', 'Amends', 'Supersedes']) {
      expect(within(dialog).getByRole('button', { name: kind })).toBeInTheDocument()
    }
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Link document' })).toBeDisabled()
    expect(within(dialog).queryByText(/edge/i)).toBeNull()
  })

  it('is in Arabic when the language is, and has no axe violations in light, dark and RTL', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    asRole('admin')
    for (const mode of AXE_MODES) {
      const r = renderInViewer(inMode(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />, mode))
      expect(await screen.findByText(arDocuments.viewer.relationships.empty_title)).toBeInTheDocument()
      expect(screen.getByText(arDocuments.viewer.relationships.empty_hint)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: arDocuments.viewer.relationships.link })).toBeInTheDocument()
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

describe('<RelationshipsGraph> with links', () => {
  it('offers an admin "Link document" beside the graph, not "Add edge"', async () => {
    const user = userEvent.setup()
    asRole('admin')
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByTestId('contract-graph')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edge/i })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Link document' }))
    expect(await screen.findByRole('dialog', { name: 'Link document' })).toBeInTheDocument()
  })

  it('draws each link with its kind as a word, and keeps the API value for the line colour', async () => {
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('contract-graph')
    const calls = vi.mocked(cytoscape).mock.calls
    const config = calls[calls.length - 1][0] as unknown as { elements: { group: string; data: Record<string, unknown> }[] }
    const edge = config.elements.find((e) => e.group === 'edges')!
    expect(edge.data).toMatchObject({ label: 'Amends', type: 'amends' })
  })

  it('shows a tapped link in words and lets an admin remove it, asking in words first', async () => {
    const user = userEvent.setup()
    asRole('admin')
    vi.mocked(getContractGraph).mockResolvedValue({
      ...EMPTY,
      edges: [{ id: 'e1', src: 'd1', dst: 'd2', type: 'amends', confidence: 0.9, metadata: { source: 'manual', note: 'Section 5' }, created_at: '2026-01-06T09:00:00Z' }],
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('contract-graph')
    const results = vi.mocked(cytoscape).mock.results
    const cy = results[results.length - 1].value as { on: ReturnType<typeof vi.fn> }
    const tapEdge = cy.on.mock.calls.find(([event, selector]) => event === 'tap' && selector === 'edge')![2] as (e: unknown) => void
    act(() => tapEdge({ target: { data: () => ({ id: 'e1', src: 'd1', dst: 'd2', type: 'amends', confidence: 0.9, metadata: { source: 'manual', note: 'Section 5' }, created_at: '2026-01-06T09:00:00Z' }) } }))
    const panel = screen.getByRole('complementary')
    expect(within(panel).getByText('Amends')).toBeInTheDocument()
    expect(within(panel).getByText('Confidence:')).toBeInTheDocument()
    expect(within(panel).getByText('90%')).toBeInTheDocument()
    expect(within(panel).getByText('Created:')).toBeInTheDocument()
    expect(within(panel).getByText('Source:')).toBeInTheDocument()
    expect(within(panel).getByText('Note:')).toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Remove link' }))
    expect(confirm).toHaveBeenCalledWith('Remove this “Amends” link?')
    await user.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('complementary')).toBeNull()
    confirm.mockRestore()
  })

  it('says the graph could not be loaded, without the transport error, and retries', async () => {
    const user = userEvent.setup()
    vi.mocked(getContractGraph).mockRejectedValueOnce(new Error('Request failed with status code 500'))
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    const error = await screen.findByTestId('relationships-error')
    expect(error).toHaveTextContent("Couldn't load the linked documents.")
    expect(error).not.toHaveTextContent('status code')
    await user.click(within(error).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByTestId('relationships-error')).toBeNull())
    expect(await screen.findByTestId('contract-graph')).toBeInTheDocument()
  })

  // A kind the client does not know yet (the backend adds one) is named neutrally, not "References".
  it('names a link of a kind it does not know "Linked", on the graph and in the tapped panel', async () => {
    asRole('admin')
    const odd = { id: 'e9', src: 'd1', dst: 'd2', type: 'cites' as never, confidence: 0.5, metadata: {}, created_at: '2026-01-06T09:00:00Z' }
    vi.mocked(getContractGraph).mockResolvedValue({ ...EMPTY, edges: [odd] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('contract-graph')
    const calls = vi.mocked(cytoscape).mock.calls
    const config = calls[calls.length - 1][0] as unknown as { elements: { group: string; data: Record<string, unknown> }[] }
    expect(config.elements.find((e) => e.group === 'edges')!.data).toMatchObject({ label: 'Linked', type: 'cites' })
    const results = vi.mocked(cytoscape).mock.results
    const cy = results[results.length - 1].value as { on: ReturnType<typeof vi.fn> }
    const tapEdge = cy.on.mock.calls.find(([event, selector]) => event === 'tap' && selector === 'edge')![2] as (e: unknown) => void
    act(() => tapEdge({ target: { data: () => odd } }))
    const panel = screen.getByRole('complementary')
    expect(within(panel).getByText('Linked')).toBeInTheDocument()
    expect(within(panel).queryByText('References')).toBeNull()
    await userEvent.setup().click(within(panel).getByRole('button', { name: 'Remove link' }))
    expect(confirm).toHaveBeenCalledWith('Remove this “Linked” link?')
    confirm.mockRestore()
  })

  it('says when only the first documents are shown', async () => {
    vi.mocked(getContractGraph).mockResolvedValue({ ...EMPTY, edges: [{ id: 'e1', src: 'd2', dst: 'd1', type: 'amends', confidence: 0.9, metadata: {}, created_at: '2026-01-06T09:00:00Z' }], truncated: true })
    renderInViewer(<RelationshipsGraph documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByText('Only the first 500 linked documents are shown.')).toBeInTheDocument()
  })
})
