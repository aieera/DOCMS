import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { NO_JURISDICTION } from '../clauseFilters'
import { ClauseFilterNav } from '../ClauseFilterNav'
import { clause, LIBRARY } from './filterFixtures'

// `can('clauses.category')` is off in the shipped map; a test flips it here.
const capability = vi.hoisted(() => ({ category: false }))

vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'clauses.category' ? capability.category : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

beforeEach(() => {
  capability.category = false
})
afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

function setup(props: Partial<React.ComponentProps<typeof ClauseFilterNav>> = {}) {
  const onChange = vi.fn()
  const ui = <ClauseFilterNav clauses={LIBRARY} onChange={onChange} {...props} />
  return { onChange, ui, ...render(ui) }
}

const buttonsIn = (group: HTMLElement) => within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)

describe('<ClauseFilterNav>', () => {
  it('is a navigation named "Filter clauses"', () => {
    setup()
    expect(screen.getByRole('navigation', { name: 'Filter clauses' })).toBeInTheDocument()
  })

  it('"All clauses" is pressed while no filter is set, and clears every filter when pressed', async () => {
    const { onChange, rerender } = setup()
    expect(screen.getByRole('button', { name: 'All clauses' })).toHaveAttribute('aria-pressed', 'true')

    rerender(<ClauseFilterNav clauses={LIBRARY} jurisdiction="US-CA" tag="nda" onChange={onChange} />)
    const all = screen.getByRole('button', { name: 'All clauses' })
    expect(all).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(all)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({})
  })

  it('lists each jurisdiction with its count, alphabetical, "No jurisdiction" last and only when a clause lacks one', () => {
    const { rerender, onChange } = setup()
    const group = screen.getByRole('group', { name: 'Jurisdictions' })
    expect(buttonsIn(group)).toEqual(['EU, 1', 'US-CA, 2', 'No jurisdiction, 1'])

    rerender(<ClauseFilterNav clauses={LIBRARY.filter((c) => c.jurisdiction !== '')} onChange={onChange} />)
    expect(buttonsIn(screen.getByRole('group', { name: 'Jurisdictions' }))).toEqual(['EU, 1', 'US-CA, 2'])
    expect(screen.queryByRole('button', { name: /No jurisdiction/ })).not.toBeInTheDocument()
  })

  it('lists tags by count, then alphabetically', () => {
    setup()
    expect(buttonsIn(screen.getByRole('group', { name: 'Tags' }))).toEqual(['nda, 3', 'mutual, 2', 'audit, 1', 'vendor, 1'])
  })

  it('keeps the counts when a filter is set: they count the whole library', () => {
    setup({ jurisdiction: 'EU' })
    expect(buttonsIn(screen.getByRole('group', { name: 'Tags' }))).toEqual(['nda, 3', 'mutual, 2', 'audit, 1', 'vendor, 1'])
  })

  it('leaves a group out when no clause has a value for it', () => {
    setup({ clauses: [clause({ jurisdiction: '', tags: [] })] })
    expect(screen.queryByRole('group', { name: 'Jurisdictions' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Tags' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Categories' })).not.toBeInTheDocument()
  })

  it('presses a value with the other filter kept (AND)', async () => {
    const { onChange } = setup({ tag: 'nda' })
    await userEvent.click(screen.getByRole('button', { name: 'US-CA, 2' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: 'US-CA', tag: 'nda' })
  })

  it('moves to another value of the same group, replacing the first', async () => {
    const { onChange } = setup({ jurisdiction: 'US-CA', tag: 'nda' })
    await userEvent.click(screen.getByRole('button', { name: 'EU, 1' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: 'EU', tag: 'nda' })
  })

  it('pressing the pressed value clears just that group', async () => {
    const { onChange } = setup({ jurisdiction: 'US-CA', tag: 'nda' })
    const us = screen.getByRole('button', { name: 'US-CA, 2' })
    expect(us).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(us)
    expect(onChange).toHaveBeenLastCalledWith({ tag: 'nda' })
    await userEvent.click(screen.getByRole('button', { name: 'nda, 3' }))
    expect(onChange).toHaveBeenLastCalledWith({ jurisdiction: 'US-CA' })
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('"No jurisdiction" filters by the none sentinel', async () => {
    const { onChange } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'No jurisdiction, 1' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: NO_JURISDICTION })
  })

  it('sets dir="auto" on the values a person typed, not on the words the app supplies', () => {
    setup({ clauses: [clause({ jurisdiction: 'السعودية', tags: ['سرية'] }), clause({ id: 'c-2', jurisdiction: '' })] })
    expect(screen.getByText('السعودية')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('سرية')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('No jurisdiction')).not.toHaveAttribute('dir')
    expect(screen.getByText('All clauses')).not.toHaveAttribute('dir')
  })

  describe('Categories (clauses.category)', () => {
    const categorised = [
      clause({ id: 'k-1', category: 'Commercial', jurisdiction: 'EU', tags: ['nda'] }),
      clause({ id: 'k-2', category: 'Commercial', jurisdiction: 'EU' }),
      clause({ id: 'k-3', category: 'Privacy', jurisdiction: 'EU' }),
    ]

    it('has no group while the capability is off, even for clauses that carry a category', () => {
      setup({ clauses: categorised })
      expect(screen.queryByRole('group', { name: 'Categories' })).not.toBeInTheDocument()
      expect(screen.queryByText('Commercial')).not.toBeInTheDocument()
    })

    it('is the first group when the capability is on, and filters by category with the others kept', async () => {
      capability.category = true
      const { onChange } = setup({ clauses: categorised, jurisdiction: 'EU' })
      const names = screen.getAllByRole('group').map((g) => within(g).queryByText(/^(Categories|Jurisdictions|Tags)$/)?.textContent ?? 'All')
      expect(names).toEqual(['All', 'Categories', 'Jurisdictions', 'Tags'])
      expect(buttonsIn(screen.getByRole('group', { name: 'Categories' }))).toEqual(['Commercial, 2', 'Privacy, 1'])
      await userEvent.click(screen.getByRole('button', { name: 'Privacy, 1' }))
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: 'EU', category: 'Privacy' })
    })

    it('"All clauses" clears the category too', async () => {
      capability.category = true
      const { onChange } = setup({ clauses: categorised, category: 'Privacy' })
      expect(screen.getByRole('button', { name: 'Privacy, 1' })).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(screen.getByRole('button', { name: 'All clauses' }))
      expect(onChange).toHaveBeenCalledExactlyOnceWith({})
    })
  })

  it('shows five skeleton items in place of the groups while the library loads', () => {
    setup({ clauses: [], isLoading: true })
    const nav = screen.getByRole('navigation', { name: 'Filter clauses' })
    expect(nav).toHaveAttribute('aria-busy', 'true')
    expect(within(nav).getAllByTestId('clause-nav-skeleton')).toHaveLength(5)
    expect(within(nav).queryAllByRole('button')).toEqual([])
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    setup()
    expect(screen.getByRole('navigation', { name: 'تصفية البنود' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'كل البنود' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'الاختصاصات القضائية' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'الوسوم' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'بلا اختصاص قضائي، 1' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    capability.category = true
    const { container } = render(
      inMode(<ClauseFilterNav clauses={[...LIBRARY, clause({ id: 'k', category: 'Commercial' })]} jurisdiction="EU" onChange={vi.fn()} />, mode),
    )
    await expectNoAxeViolations(container)
  })
})
