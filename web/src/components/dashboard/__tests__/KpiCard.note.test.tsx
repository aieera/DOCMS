import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FileText } from 'lucide-react'

import { KpiCard } from '../KpiCard'

// PF-20 (QA #11): the Reports KPI cards are the icon-less default density. A long note wraps to a
// second line instead of being cut off with an ellipsis (Arabic runs longer); its full text stays
// in a tooltip. The icon and compact cards are unchanged.
describe('KpiCard note', () => {
  it('wraps to two lines on the icon-less card, and keeps the tooltip', () => {
    render(<KpiCard label="Workspaces" value={3} hint="12 shared and 4 private workspaces" />)
    const hint = screen.getByTestId('kpi-hint')
    expect(hint).toHaveClass('line-clamp-2')
    expect(hint).not.toHaveClass('truncate')
    expect(hint).toHaveAttribute('title', '12 shared and 4 private workspaces')
  })

  it('still reserves one caption line when the note is absent', () => {
    render(<KpiCard label="Workspaces" value={3} hint="x" />)
    expect(screen.getByTestId('kpi-hint')).toHaveClass('min-h-4')
  })

  it('leaves the icon card on a single truncated line (the dashboard)', () => {
    render(<KpiCard icon={FileText} label="Documents" value={4} hint="across 1 workspace" />)
    const hint = screen.getByTestId('kpi-hint')
    expect(hint).toHaveClass('truncate')
    expect(hint).not.toHaveClass('line-clamp-2')
  })

  it('leaves the compact card on a single truncated line', () => {
    render(<KpiCard density="compact" label="Documents" value={4} hint="across 1 workspace" />)
    const hint = screen.getByTestId('kpi-hint')
    expect(hint).toHaveClass('truncate')
    expect(hint).not.toHaveClass('line-clamp-2')
  })
})
