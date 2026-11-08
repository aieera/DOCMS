import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip'

describe('Tooltip', () => {
  // No ancestor provider anywhere in the app: Radix's Tooltip.Root throws
  // "`Tooltip` must be used within `TooltipProvider`" unless Tooltip supplies
  // its own, so every new component that shows a tooltip would crash.
  it('renders without an ancestor TooltipProvider and shows its content on focus', async () => {
    render(
      <Tooltip>
        <TooltipTrigger>i</TooltipTrigger>
        <TooltipContent>Tip</TooltipContent>
      </Tooltip>,
    )
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'i' })).toHaveFocus()
    expect(await screen.findByRole('tooltip', { name: 'Tip' })).toBeInTheDocument()
  })

  it('still works inside an explicit TooltipProvider (existing callers)', async () => {
    render(
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger>i</TooltipTrigger>
          <TooltipContent>Tip</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    )
    await userEvent.tab()
    expect(await screen.findByRole('tooltip', { name: 'Tip' })).toBeInTheDocument()
  })
})
