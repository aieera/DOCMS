import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

import { AppLayout } from '../app-layout'

// The shell's offset logic is what is under test; the rail and header
// have their own suites, so they are stubbed to keep this one about the
// layout wrapper. The route metadata is mocked too: it is a mutable
// fixture here, and route-shell.test.ts covers how it is derived.
vi.mock('../app-sidebar', () => ({
  AppSidebar: () => <aside data-testid="sidebar-stub" />,
  MobileSidebar: () => null,
}))
vi.mock('../app-topbar', () => ({
  AppTopbar: () => <header data-testid="topbar-stub" />,
}))
// The palette has its own suite; here only where AppLayout mounts it matters.
vi.mock('@/components/ui/CommandPalette', () => ({
  CommandPalette: () => <div data-testid="palette-stub" />,
}))

const shell = vi.hoisted(() => ({
  current: { shell: 'app', flush: false } as { shell: 'app' | 'bare'; flush: boolean },
  collapsed: false,
}))
vi.mock('../route-shell', () => ({
  useRouteShell: () => shell.current,
  useRailCollapsed: () => shell.collapsed,
}))

// <main>'s parent is the padded wrapper that reserves room for the rail.
function contentColumn() {
  return screen.getByRole('main').parentElement as HTMLElement
}

beforeEach(() => {
  shell.current = { shell: 'app', flush: false }
  shell.collapsed = false
})

describe('AppLayout offset', () => {
  it('reserves 240px for the rail from the shell breakpoint up', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    const col = contentColumn()
    expect(col).toHaveClass('shell:ps-60')
    expect(col).not.toHaveClass('shell:ps-16')
    expect(col.className).not.toMatch(/\blg:ps-/)
  })

  it('reserves 64px when the rail is collapsed (the collapsed offset wins)', () => {
    shell.collapsed = true
    render(<AppLayout><p>page</p></AppLayout>)
    const col = contentColumn()
    expect(col).toHaveClass('shell:ps-16')
    expect(col).not.toHaveClass('shell:ps-60')
    expect(col).not.toHaveClass('shell:ps-14')
    expect(col.className).not.toMatch(/\blg:ps-/)
  })

  it('pads the content 16px, 24px from the shell breakpoint, full width with no centred max-width column', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    const wrapper = screen.getByText('page').parentElement as HTMLElement
    expect(wrapper.parentElement).toBe(screen.getByRole('main'))
    expect(wrapper).toHaveClass('w-full', 'p-4', 'shell:p-6')
    expect(wrapper.className).not.toMatch(/\bmx-auto\b|\bmax-w-|\bsm:p-|\blg:p-/)
  })

  it('renders the page inside the main landmark', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getByRole('main')).toHaveTextContent('page')
  })

  it('keeps the rail, the header and the skip link in the app shell', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getByTestId('sidebar-stub')).toBeInTheDocument()
    expect(screen.getByTestId('topbar-stub')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-content')
  })
})

// Search: the header's field (in AppTopbar) is the one search surface in the app shell;
// the centred palette is mounted only where there is no header (the bare shell).
describe('AppLayout command palette', () => {
  it('mounts no palette in the app shell: the header search field is the one search surface', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.queryByTestId('palette-stub')).toBeNull()
    expect(screen.getByTestId('topbar-stub')).toBeInTheDocument()
  })

  it('mounts none in a flush app shell either', () => {
    shell.current = { shell: 'app', flush: true }
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.queryByTestId('palette-stub')).toBeNull()
  })

  it('mounts exactly one palette in the bare shell, where there is no header to type in', () => {
    shell.current = { shell: 'bare', flush: false }
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getAllByTestId('palette-stub')).toHaveLength(1)
    expect(screen.queryByTestId('topbar-stub')).toBeNull()
  })
})

describe('AppLayout bare shell', () => {
  beforeEach(() => {
    shell.current = { shell: 'bare', flush: false }
  })

  it('renders no rail and no header, only the page in a full-viewport main', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.queryByTestId('sidebar-stub')).toBeNull()
    expect(screen.queryByTestId('topbar-stub')).toBeNull()
    const main = screen.getByRole('main')
    expect(main).toHaveAttribute('id', 'main-content')
    expect(main).toHaveClass('h-dvh', 'overflow-auto', 'bg-background')
    // No padding wrapper: the route owns its layout.
    expect(main.firstElementChild).toBe(screen.getByText('page'))
    expect(main.className).not.toMatch(/\bp-\d/)
  })

  it('keeps the skip link', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-content')
  })

  it('ignores the rail state', () => {
    shell.collapsed = true
    const { container } = render(<AppLayout><p>page</p></AppLayout>)
    expect(container.innerHTML).not.toMatch(/shell:ps-/)
  })
})

describe('AppLayout flush', () => {
  beforeEach(() => {
    shell.current = { shell: 'app', flush: true }
  })

  it('drops the padding wrapper so the page is a direct child of main, which stops scrolling from the shell breakpoint', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    const main = screen.getByRole('main')
    expect(screen.getByText('page').parentElement).toBe(main)
    expect(main).toHaveClass('shell:overflow-hidden')
    expect(main.innerHTML).not.toMatch(/shell:p-6/)
  })

  it('keeps the rail and the header', () => {
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getByTestId('sidebar-stub')).toBeInTheDocument()
    expect(screen.getByTestId('topbar-stub')).toBeInTheDocument()
  })

  it('padded pages do not get shell:overflow-hidden', () => {
    shell.current = { shell: 'app', flush: false }
    render(<AppLayout><p>page</p></AppLayout>)
    expect(screen.getByRole('main')).not.toHaveClass('shell:overflow-hidden')
  })
})
