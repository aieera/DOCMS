import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { WidgetCard } from '../WidgetCard'

// PF-19: the Reports "Documents added" card puts a caption over a 28px total in the action slot.
// The default slot is a 20px line the action is centred on (QA #17.5); `start` lets a tall action
// size the slot instead of overhanging it.
describe('WidgetCard actionAlign', () => {
  const slotOf = () => screen.getByText('action').parentElement as HTMLElement

  it('centres the action on the title line by default, exactly as before', () => {
    render(<WidgetCard title="Card" action={<span>action</span>}><p>body</p></WidgetCard>)
    expect(slotOf()).toHaveClass('h-5', 'items-center', 'shrink-0')
  })

  it('names the default explicitly with the same slot', () => {
    render(<WidgetCard title="Card" actionAlign="title" action={<span>action</span>}><p>body</p></WidgetCard>)
    expect(slotOf()).toHaveClass('h-5', 'items-center')
  })

  it('"start" drops the 20px height and aligns to the top of the header', () => {
    render(<WidgetCard title="Card" actionAlign="start" action={<span>action</span>}><p>body</p></WidgetCard>)
    const slot = slotOf()
    expect(slot).not.toHaveClass('h-5')
    expect(slot).toHaveClass('items-start', 'shrink-0')
  })

  it('still draws no action on a failed card, whatever the alignment', () => {
    render(<WidgetCard title="Card" isError actionAlign="start" action={<span>action</span>}><p>body</p></WidgetCard>)
    expect(screen.queryByText('action')).toBeNull()
  })
})
