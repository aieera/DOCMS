import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { NO_JURISDICTION } from '../clauseFilters'
import { ClauseFilterSelects } from '../ClauseFilterSelects'
import { clause, LIBRARY } from './filterFixtures'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

function setup(props: Partial<React.ComponentProps<typeof ClauseFilterSelects>> = {}) {
  const onChange = vi.fn()
  const ui = <ClauseFilterSelects clauses={LIBRARY} onChange={onChange} {...props} />
  return { onChange, ui, ...render(ui) }
}

// The filters are named for what they filter (QA #18); the trigger shows their value.
const jurisdiction = () => screen.getByRole('combobox', { name: 'Jurisdiction' })
const tag = () => screen.getByRole('combobox', { name: 'Tag' })
const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('<ClauseFilterSelects>', () => {
  it('names two selects Jurisdiction and Tag, each showing "All …" while unfiltered', () => {
    setup()
    expect(jurisdiction()).toHaveTextContent('All jurisdictions')
    expect(tag()).toHaveTextContent('All tags')
  })

  it('shows the filtered value', () => {
    setup({ jurisdiction: 'US-CA', tag: 'nda' })
    expect(jurisdiction()).toHaveTextContent('US-CA')
    expect(tag()).toHaveTextContent('nda')
  })

  it('offers "All jurisdictions", each jurisdiction, and "No jurisdiction" when a clause lacks one', async () => {
    setup()
    await userEvent.click(jurisdiction())
    expect(optionNames()).toEqual(['All jurisdictions', 'EU', 'US-CA', 'No jurisdiction'])
  })

  it('leaves "No jurisdiction" out when every clause has one', async () => {
    setup({ clauses: LIBRARY.filter((c) => c.jurisdiction !== '') })
    await userEvent.click(jurisdiction())
    expect(optionNames()).toEqual(['All jurisdictions', 'EU', 'US-CA'])
  })

  it('offers "All tags" then the tags by count', async () => {
    setup()
    await userEvent.click(tag())
    expect(optionNames()).toEqual(['All tags', 'nda', 'mutual', 'audit', 'vendor'])
  })

  it('choosing a jurisdiction calls onChange with the tag kept', async () => {
    const { onChange } = setup({ tag: 'nda' })
    await userEvent.click(jurisdiction())
    await userEvent.click(screen.getByRole('option', { name: 'EU' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: 'EU', tag: 'nda' })
  })

  it('choosing a tag calls onChange with the jurisdiction kept', async () => {
    const { onChange } = setup({ jurisdiction: 'US-CA' })
    await userEvent.click(tag())
    await userEvent.click(screen.getByRole('option', { name: 'mutual' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: 'US-CA', tag: 'mutual' })
  })

  it('"No jurisdiction" filters by the none sentinel', async () => {
    const { onChange } = setup()
    await userEvent.click(jurisdiction())
    await userEvent.click(screen.getByRole('option', { name: 'No jurisdiction' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ jurisdiction: NO_JURISDICTION })
  })

  it('"All …" clears just that filter: the sentinel is never passed on', async () => {
    const { onChange } = setup({ jurisdiction: 'US-CA', tag: 'nda' })
    await userEvent.click(jurisdiction())
    await userEvent.click(screen.getByRole('option', { name: 'All jurisdictions' }))
    expect(onChange).toHaveBeenLastCalledWith({ tag: 'nda' })
    await userEvent.click(tag())
    await userEvent.click(screen.getByRole('option', { name: 'All tags' }))
    expect(onChange).toHaveBeenLastCalledWith({ jurisdiction: 'US-CA' })
    expect(JSON.stringify(onChange.mock.calls)).not.toContain('__all__')
  })

  it('still shows a filtered value that no clause has (a stale link), instead of an empty trigger', () => {
    setup({ jurisdiction: 'JP', tag: 'gone' })
    expect(jurisdiction()).toHaveTextContent('JP')
    expect(tag()).toHaveTextContent('gone')
  })

  it('sets dir="auto" on the values a person typed', async () => {
    setup({ clauses: [clause({ jurisdiction: 'السعودية', tags: ['سرية'] })] })
    await userEvent.click(tag())
    expect(within(screen.getByRole('option', { name: 'سرية' })).getByText('سرية')).toHaveAttribute('dir', 'auto')
  })

  it('takes a class for its wrapper, so the page can hide it beside the nav', () => {
    setup({ className: 'min-[1241px]:hidden' })
    expect(screen.getByTestId('clause-filter-selects')).toHaveClass('min-[1241px]:hidden')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    setup()
    expect(screen.getByRole('combobox', { name: 'الاختصاص القضائي' })).toHaveTextContent('كل الاختصاصات القضائية')
    expect(screen.getByRole('combobox', { name: 'الوسم' })).toHaveTextContent('كل الوسوم')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<ClauseFilterSelects clauses={LIBRARY} jurisdiction="EU" onChange={vi.fn()} />, mode))
    await expectNoAxeViolations(container)
  })
})
