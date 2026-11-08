import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/shadcn/context-menu'

const DESTRUCTIVE = [
  'text-destructive', 'focus:bg-destructive/10', 'hover:bg-destructive/10', 'focus:text-destructive',
]

function renderDropdown(contentClassName?: string) {
  return render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent className={contentClassName}>
        <DropdownMenuLabel>Contracts</DropdownMenuLabel>
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive>Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
}

describe('dropdown-menu restyle', () => {
  it('the content is at least 208px wide, radius 10, bordered, on the popover surface', () => {
    renderDropdown()
    const menu = screen.getByRole('menu')
    expect(menu).toHaveClass('min-w-52', 'rounded-[10px]', 'border', 'bg-popover', 'p-1', 'shadow-md')
    expect(menu).not.toHaveClass('rounded-2xl', 'shadow-lg')
  })

  it('a caller width or min-width still overrides the default', () => {
    renderDropdown('min-w-[220px] w-56')
    const menu = screen.getByRole('menu')
    expect(menu).toHaveClass('min-w-[220px]', 'w-56')
    expect(menu).not.toHaveClass('min-w-52')
  })

  it('an item is 32px tall, radius 6, 14px, with 16px icons', () => {
    renderDropdown()
    const item = screen.getByRole('menuitem', { name: 'Rename' })
    expect(item).toHaveClass(
      'min-h-8', 'gap-2', 'rounded-[6px]', 'px-2', 'text-sm',
      '[&_svg]:h-4', '[&_svg]:w-4', 'focus:bg-accent', 'focus:text-accent-foreground',
    )
    expect(item).not.toHaveClass('rounded-sm', ...DESTRUCTIVE)
  })

  it('`destructive` swaps the focus wash for the red one and turns the text red', () => {
    renderDropdown()
    const item = screen.getByRole('menuitem', { name: 'Delete' })
    expect(item).toHaveClass(...DESTRUCTIVE)
    expect(item).not.toHaveClass('focus:bg-accent', 'focus:text-accent-foreground')
  })

  it('`destructive` does not leak onto the DOM', () => {
    renderDropdown()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).not.toHaveAttribute('destructive')
  })

  it('the separator is a hairline and the label a muted 12px heading', () => {
    renderDropdown()
    expect(screen.getByRole('separator')).toHaveClass('-mx-1', 'my-1', 'h-px', 'bg-border')
    expect(screen.getByText('Contracts')).toHaveClass(
      'px-2', 'py-1.5', 'text-xs', 'font-medium', 'text-muted-foreground',
    )
  })

  it('checkbox and radio items take the same 32px, radius-6 row', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked>Pinned</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="a">
            <DropdownMenuRadioItem value="a">Name</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    for (const role of ['menuitemcheckbox', 'menuitemradio'] as const) {
      const row = screen.getByRole(role)
      expect(row).toHaveClass('min-h-8', 'rounded-[6px]')
      expect(row).not.toHaveClass('rounded-sm')
    }
  })

  it('a selected destructive item still fires onSelect', async () => {
    const onSelect = vi.fn()
    const user = userEvent.setup()
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem destructive onSelect={onSelect}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})

describe('context-menu restyle', () => {
  function openContextMenu() {
    render(
      <ContextMenu>
        <ContextMenuTrigger>Row</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuLabel>Contracts</ContextMenuLabel>
          <ContextMenuItem>Rename</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem destructive>Delete</ContextMenuItem>
          <ContextMenuCheckboxItem checked>Pinned</ContextMenuCheckboxItem>
        </ContextMenuContent>
      </ContextMenu>,
    )
    fireEvent.contextMenu(screen.getByText('Row'))
  }

  it('takes the same content frame as the dropdown', () => {
    openContextMenu()
    const menu = screen.getByRole('menu')
    expect(menu).toHaveClass('min-w-52', 'rounded-[10px]', 'border', 'bg-popover', 'p-1', 'shadow-md')
    expect(menu).not.toHaveClass('rounded-2xl', 'min-w-[10rem]')
  })

  it('takes the same item, destructive, separator and label styles', () => {
    openContextMenu()
    const rename = screen.getByRole('menuitem', { name: 'Rename' })
    expect(rename).toHaveClass('min-h-8', 'gap-2', 'rounded-[6px]', 'px-2', 'text-sm', '[&_svg]:h-4', '[&_svg]:w-4')
    expect(rename).not.toHaveClass(...DESTRUCTIVE)

    const del = screen.getByRole('menuitem', { name: 'Delete' })
    expect(del).toHaveClass(...DESTRUCTIVE)
    expect(del).not.toHaveClass('focus:bg-accent')
    expect(del).not.toHaveAttribute('destructive')

    expect(screen.getByRole('separator')).toHaveClass('-mx-1', 'my-1', 'h-px', 'bg-border')
    expect(screen.getByText('Contracts')).toHaveClass(
      'px-2', 'py-1.5', 'text-xs', 'font-medium', 'text-muted-foreground',
    )
    expect(screen.getByRole('menuitemcheckbox')).toHaveClass('min-h-8', 'rounded-[6px]')
  })
})
