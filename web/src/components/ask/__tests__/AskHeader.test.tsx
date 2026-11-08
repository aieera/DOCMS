import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Workspace } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'
import { AskHeader } from '../AskHeader'
import { ALL_WORKSPACES } from '../composer'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

const workspaces = [
  { id: 'ws-1', name: 'Legal' },
  { id: 'ws-2', name: 'Invoices' },
] as Workspace[]

function header(props: Partial<ComponentProps<typeof AskHeader>> = {}) {
  return (
    <AskHeader
      title="Renewal terms"
      scopeValue={ALL_WORKSPACES}
      onScopeChange={vi.fn()}
      scopeLocked={false}
      workspaces={workspaces}
      historyTrigger={<button type="button">Past questions</button>}
      {...props}
    />
  )
}

const scope = () => screen.getByTestId('ask-scope')

describe('AskHeader', () => {
  it('shows the title as the page heading, in its own direction', () => {
    render(header({ title: 'شروط التجديد' }))
    const h1 = screen.getByRole('heading', { level: 1, name: 'شروط التجديد' })
    expect(h1).toHaveAttribute('dir', 'auto')
    expect(h1).toHaveClass('truncate')
    // Cut at the edge on a phone: the whole title stays reachable.
    expect(h1).toHaveAttribute('title', 'شروط التجديد')
  })

  it('names the scope select by the visible "Search in" label (#18)', () => {
    render(header())
    expect(screen.getByRole('combobox', { name: 'Search in' })).toBe(scope())
    expect(screen.getByText('Search in').closest('label')).toContainElement(scope())
  })

  it('offers every workspace after "All workspaces", names in <bdi>, and reports the pick', async () => {
    const onScopeChange = vi.fn()
    const user = userEvent.setup()
    render(header({ onScopeChange }))
    await user.click(scope())
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['All workspaces', 'Legal', 'Invoices'])
    expect(within(options[1]).getByText('Legal').tagName).toBe('BDI')
    await user.click(options[2])
    expect(onScopeChange).toHaveBeenCalledWith('ws-2')
  })

  it('an open scope is editable and carries no description', () => {
    render(header())
    expect(scope()).not.toBeDisabled()
    expect(scope()).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText('The scope is fixed once a conversation has started.')).not.toBeInTheDocument()
  })

  it('a locked scope is disabled and says why, to a screen reader', () => {
    render(header({ scopeLocked: true, scopeValue: 'ws-1' }))
    expect(scope()).toBeDisabled()
    const why = document.getElementById(scope().getAttribute('aria-describedby') ?? '')
    expect(why).toHaveTextContent('The scope is fixed once a conversation has started.')
    expect(why).toHaveClass('sr-only')
  })

  it('a locked scope naming a workspace missing from the list still shows its label', () => {
    render(header({ scopeLocked: true, scopeValue: 'ws-gone', scopeLabel: 'Archive 2024', workspaces: [] }))
    expect(scope()).toHaveTextContent('Archive 2024')
  })

  // A plain inline <bdi> overflows an RTL box from its start; journey 62 measures it in Arabic.
  it('truncates a scope name on its own box, so a Latin name in an Arabic UI shows its start', () => {
    render(header({ scopeLabel: 'Archive 2024' }))
    expect(within(scope()).getByText('Archive 2024').closest('bdi')).toHaveClass('block', 'truncate')
  })

  it('without a label, shows the workspace name, "All workspaces", or the fallback; never a blank', () => {
    const { rerender } = render(header())
    expect(scope()).toHaveTextContent('All workspaces')
    rerender(header({ scopeValue: 'ws-2' }))
    expect(scope()).toHaveTextContent('Invoices')
    rerender(header({ scopeValue: 'ws-gone' }))
    expect(scope()).toHaveTextContent('Workspace')
  })

  it('hosts the history trigger', () => {
    render(header())
    expect(screen.getByRole('button', { name: 'Past questions' })).toBeInTheDocument()
  })

  it('on a phone the title takes its own row and the select fills the next (label kept for readers)', () => {
    render(header())
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('max-[519px]:basis-full')
    expect(screen.getByText('Search in')).toHaveClass('max-[519px]:sr-only')
    expect(screen.getByText('Search in').closest('label')).toHaveClass('max-[519px]:flex-1')
    expect(scope()).toHaveClass('w-[220px]', 'max-[519px]:w-full')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(header({ scopeLocked: true }))
    expect(screen.getByRole('combobox', { name: 'البحث في' })).toHaveTextContent('كل مساحات العمل')
    expect(document.getElementById(scope().getAttribute('aria-describedby') ?? ''))
      .toHaveTextContent('يصبح نطاق البحث ثابتًا بعد بدء المحادثة.')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    for (const scopeLocked of [false, true]) {
      const { container, unmount } = render(inMode(header({ scopeLocked }), mode))
      await expectNoAxeViolations(container)
      unmount()
    }
  })
})
