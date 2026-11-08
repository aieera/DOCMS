import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { DataTable } from '@/components/ui/DataTable'
import type { KebabItem } from '@/components/ui/KebabMenu'
import { useWorkspaceColumns } from '@/components/workspaces/workspaceColumns'
import { isolate } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Workspace } from '@/types/api'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
      {children}
    </a>
  ),
}))

const WS = [
  { id: 'w1', name: 'Contracts', description: 'Signed', document_count: '3', member_count: '2', shared_with_count: '1', created_at: '2026-03-01T00:00:00Z' },
  { id: 'w2', name: 'Q4 合同 עברית <b>x</b>', document_count: '0', member_count: '1', shared_with_count: '0', created_at: '2026-02-01T00:00:00Z' },
] as unknown as Workspace[]

const OPEN: KebabItem[] = [{ id: 'open', label: 'Open workspace', to: '/workspaces/$workspaceId', params: { workspaceId: 'w1' } }]
const PCT = new Map([['w1', 100], ['w2', 0]])
const menuFor = (ws: Workspace): KebabItem[] => (ws.id === 'w1' ? OPEN : [])

function Table({ menu = menuFor }: { menu?: (ws: Workspace) => KebabItem[] }) {
  const columns = useWorkspaceColumns({ pct: PCT, menuFor: menu })
  return (
    <DataTable
      columns={columns}
      data={WS}
      getRowId={(w) => w.id}
      getRowTestId={(w) => `workspace-row-${w.id}`}
      aria-label="Workspaces"
    />
  )
}

describe('useWorkspaceColumns', () => {
  it('the name is a link whose cover is square (rows have no card radius)', () => {
    render(<Table />)
    const link = within(screen.getByTestId('workspace-row-w1')).getByRole('link', { name: 'Contracts' })
    expect(link).toHaveAttribute('href', '/workspaces/w1')
    expect(link).toHaveClass('after:absolute', 'after:inset-0', '[--card-radius:0px]')
  })

  it('the name link has no title attribute, and the usage bar ignores the pointer so it cannot cover the link', () => {
    const { container } = render(<Table />)
    expect(
      within(screen.getByTestId('workspace-row-w1')).getByRole('link', { name: 'Contracts' }),
    ).not.toHaveAttribute('title')
    const bars = container.querySelectorAll('[role="progressbar"]')
    expect(bars).toHaveLength(2)
    bars.forEach((bar) => expect(bar).toHaveClass('pointer-events-none'))
  })

  it('a row with no menu items draws no kebab, a row with items draws one named for the workspace', () => {
    render(<Table />)
    expect(
      within(screen.getByTestId('workspace-row-w1')).getByRole('button', { name: 'More actions for ' + isolate('Contracts') }),
    ).toBeInTheDocument()
    expect(within(screen.getByTestId('workspace-row-w2')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the share of the library and renders a markup-like name as text under dir="auto"', () => {
    const { container } = render(<Table />)
    expect(within(screen.getByTestId('workspace-row-w1')).getByText('100%').tagName).toBe('BDI')
    const link = screen.getByRole('link', { name: 'Q4 合同 עברית <b>x</b>' })
    expect(link.closest('[dir="auto"]')).not.toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  it('no column is sortable (the toolbar Sort owns the order)', () => {
    render(<Table />)
    expect(within(screen.getByRole('table')).queryAllByRole('columnheader').every((h) => !h.querySelector('button'))).toBe(true)
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<Table />, mode))
    await expectNoAxeViolations(container)
  })
})
