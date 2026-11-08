// PeopleCard - "Show only what one person shared": Everyone, then each sharer, as a
// group of toggle buttons (spec 8.3, 8.5).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { PeopleCard } from '@/components/shared-with-me/PeopleCard'
import { isolate } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const PEOPLE = [
  { id: 'u-ada', name: 'Ada Lovelace', count: 3 },
  { id: 'u-grace', name: 'Grace Hopper', count: 1 },
]

const renderCard = (over: Partial<React.ComponentProps<typeof PeopleCard>> = {}) => {
  const onValueChange = vi.fn()
  const utils = render(
    <PeopleCard people={PEOPLE} total={5} value="all" onValueChange={onValueChange} {...over} />,
  )
  return { onValueChange, ...utils }
}

// The group is named by what it does; the card (a region) carries the title.
// A sharer's button: the name is bidi-isolated (it is user text in an aria-label and a title).
const person = (name: string, count: number | string) => `${isolate(name)}, ${count}`

const group = () => screen.getByRole('group', { name: 'Show only what one person shared' })

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('PeopleCard', () => {
  it('is a region titled People, says what it does and what decides the access level', () => {
    renderCard()
    expect(screen.getByRole('heading', { level: 2, name: 'People' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'People' })).toBeInTheDocument()
    expect(screen.getByText('Show only what one person shared')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Your access is set by the person who shared. Ask them if you need to edit something you can only view.',
      ),
    ).toBeInTheDocument()
  })

  it('lists Everyone first with the total, then each sharer with their count', () => {
    renderCard()
    const buttons = within(group()).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Everyone, 5',
      person('Ada Lovelace', 3),
      person('Grace Hopper', 1),
    ])
  })

  it('presses the item that matches value, and only that one', () => {
    renderCard({ value: 'u-grace' })
    expect(screen.getByRole('button', { name: person('Grace Hopper', 1) })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Everyone, 5' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: person('Ada Lovelace', 3) })).toHaveAttribute('aria-pressed', 'false')
  })

  it('presses Everyone for the value "all"', () => {
    renderCard({ value: 'all' })
    expect(screen.getByRole('button', { name: 'Everyone, 5' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('calls onValueChange with the person id when an item is clicked', async () => {
    const { onValueChange } = renderCard()
    await userEvent.click(screen.getByRole('button', { name: person('Ada Lovelace', 3) }))
    expect(onValueChange).toHaveBeenCalledWith('u-ada')
  })

  it('calls onValueChange("all") from Everyone once a person is chosen', async () => {
    const { onValueChange } = renderCard({ value: 'u-ada' })
    await userEvent.click(screen.getByRole('button', { name: 'Everyone, 5' }))
    expect(onValueChange).toHaveBeenCalledWith('all')
  })

  it('is reachable and operable from the keyboard', async () => {
    const { onValueChange } = renderCard()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Everyone, 5' })).toHaveFocus()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(onValueChange).toHaveBeenCalledWith('u-ada')
  })

  it('formats large counts with grouping', () => {
    renderCard({ total: 1234, people: [{ id: 'u-ada', name: 'Ada Lovelace', count: 1200 }] })
    expect(screen.getByRole('button', { name: 'Everyone, 1,234' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: person('Ada Lovelace', '1,200') })).toBeInTheDocument()
  })

  it('draws a 28px tile for Everyone and a 28px avatar for each person', () => {
    renderCard()
    const everyone = screen.getByRole('button', { name: 'Everyone, 5' })
    expect(everyone.querySelector('.h-7.w-7.bg-muted')).not.toBeNull()
    const ada = screen.getByRole('button', { name: person('Ada Lovelace', 3) })
    expect(ada.querySelector('.h-7.w-7')).not.toBeNull()
  })

  it('renders nothing at all when nobody resolves (no sharer has a name)', () => {
    const { container } = renderCard({ people: [] })
    expect(container).toBeEmptyDOMElement()
  })

  it('isolates a name in the other script, in its label, its title and its accessible name', () => {
    renderCard({ people: [{ id: 'u-sara', name: 'سارة Khan', count: 2 }], total: 2 })
    const button = screen.getByRole('button', { name: person('سارة Khan', 2) })
    expect(button).toHaveAttribute('aria-label', `${isolate('سارة Khan')}, 2`)
    expect(button.querySelector('[title]')).toHaveAttribute('title', isolate('سارة Khan'))
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    renderCard()
    expect(screen.getByRole('heading', { level: 2, name: 'الأشخاص' })).toBeInTheDocument()
    expect(screen.getByText('اعرض فقط ما شاركه شخص واحد')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الجميع، 5' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(
      inMode(<PeopleCard people={PEOPLE} total={5} value="u-ada" onValueChange={() => {}} />, mode),
    )
    await expectNoAxeViolations(container)
  })
})
