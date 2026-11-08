import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type StaticDataRouteOption,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { AppSidebar, MobileSidebar, SidebarContent, visibleNavGroups } from '../app-sidebar'
import '../route-shell'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { listSmartFolders } from '@/api/savedSearches'
import i18n from 'i18next'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

// The smart-folders block is the only network reader inside the sidebar.
vi.mock('@/api/savedSearches', () => ({ listSmartFolders: vi.fn() }))

function setRole(role: string, extra: Record<string, unknown> = {}) {
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x', role, tenant_id: 't-1', ...extra } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })
}

// A real TanStack memory router: the sidebar reads the pathname from
// useRouterState and renders real <Link>s, so the active state is
// exercised through the router rather than a mocked hook. Index + splat
// routes exist only so every location resolves and the root component
// (the thing under test) renders instead of a not-found screen.
//
// `staticData` is put on the routes the location resolves to, so the
// rail's per-route default goes through the real useMatches() and
// resolveRouteShell() rather than a mocked hook.
async function renderAt(path: string, ui: ReactNode, staticData?: StaticDataRouteOption) {
  const rootRoute = createRootRoute({ component: () => <>{ui}</> })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/', staticData }),
    createRoute({ getParentRoute: () => rootRoute, path: '$', staticData }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  let utils!: ReturnType<typeof render>
  await act(async () => {
    utils = render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  })
  return utils
}

const noop = () => {}

beforeEach(() => {
  // The router's scroll restoration calls window.scrollTo, which jsdom
  // reports as "not implemented" on every render.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.mocked(listSmartFolders).mockReset().mockResolvedValue([])
  setRole('owner')
  useUIStore.setState({ sidebarCollapsed: false })
})

// Switches the UI to Arabic for the duration of `fn`: the bundle is added so
// useDirection() really reads rtl, and English is restored afterwards.
async function underArabic(fn: () => Promise<void>) {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
  try {
    await fn()
  } finally {
    await act(async () => { await i18n.changeLanguage('en') })
  }
}

describe('SidebarContent', () => {
  it('marks the current route as the active page and no other', async () => {
    await renderAt('/tasks', <SidebarContent collapsed={false} />)
    const tasks = screen.getByRole('link', { name: 'Tasks' })
    expect(tasks).toHaveAttribute('aria-current', 'page')
    expect(tasks).toHaveClass('bg-sidebar-accent', 'text-sidebar-accent-foreground')
    const trash = screen.getByRole('link', { name: 'Trash' })
    expect(trash).not.toHaveAttribute('aria-current')
    expect(trash).not.toHaveClass('bg-sidebar-accent')
    // Exactly one active link in the whole rail.
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  })

  it('treats a nested path as active for its section', async () => {
    await renderAt('/admin/users', <SidebarContent collapsed={false} />)
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('aria-current', 'page')
  })

  describe('My settings', () => {
    it('links to the /settings hub, which is the account menu\'s target too', async () => {
      await renderAt('/', <SidebarContent collapsed={false} />)
      expect(screen.getByRole('link', { name: 'My settings' })).toHaveAttribute('href', '/settings')
    })

    it.each(['/settings', '/settings/security', '/settings/notifications', '/settings/security/mfa'])(
      'is the one active link at %s',
      async (path) => {
        await renderAt(path, <SidebarContent collapsed={false} />)
        const mine = screen.getByRole('link', { name: 'My settings' })
        expect(mine).toHaveAttribute('aria-current', 'page')
        expect(mine).toHaveClass('bg-sidebar-accent', 'text-sidebar-accent-foreground')
        // Admin is a separate section: /settings/* must not light it too.
        expect(screen.getByRole('link', { name: 'Admin' })).not.toHaveAttribute('aria-current')
        expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
      },
    )

    it('is not active on Admin pages whose path merely contains "settings"', async () => {
      await renderAt('/admin/settings', <SidebarContent collapsed={false} />)
      expect(screen.getByRole('link', { name: 'My settings' })).not.toHaveAttribute('aria-current')
      expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('aria-current', 'page')
    })
  })

  it('renders items as 32px rows with the 8px radius, 14px text and 8px gap', async () => {
    await renderAt('/tasks', <SidebarContent collapsed={false} />)
    const link = screen.getByRole('link', { name: 'Trash' })
    expect(link).toHaveClass('h-8', 'rounded-md', 'px-2', 'text-sm', 'gap-2')
    // 16px icon.
    expect(link.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it('shows the brand mark tile, name and the tagline', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    expect(screen.getByText('Document management')).toBeInTheDocument()
    const name = screen.getByText('SeDoc')
    const tile = name.closest('a')!.querySelector('.bg-primary')!
    expect(tile).toHaveClass('h-8', 'w-8', 'rounded-md', 'bg-primary')
    expect(tile.querySelector('svg')).toBeInTheDocument()
  })

  it('gives the brand row a 56px height, 16px side padding, a 10px gap and no bottom border', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    const row = screen.getByText('SeDoc').closest('div')!
    expect(row).toHaveClass('h-14', 'px-4')
    expect(row).not.toHaveClass('border-b')
    expect(screen.getByText('SeDoc').closest('a')).toHaveClass('gap-2.5')
  })

  it('draws the Files glyph in the brand tile', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    const tile = screen.getByText('SeDoc').closest('a')!.querySelector('.bg-primary')!
    expect(tile.querySelector('svg')).toHaveClass('lucide-files')
    expect(tile).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows a tooltip on no item while expanded (the labels are visible)', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    act(() => screen.getByRole('link', { name: 'Tasks' }).focus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('lists the four groups with 32px muted 12px-medium labels', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    for (const name of ['Workspace', 'Integrations', 'Inbox', 'Settings']) {
      const group = screen.getByRole('group', { name })
      const label = within(group).getByText(name, { selector: 'div' })
      expect(label).toHaveClass('h-8', 'text-xs', 'font-medium', 'text-muted-foreground')
      expect(label).not.toHaveClass('uppercase')
    }
  })

  // QA 2026-11-04 #16: Notifications was reachable only from the bell, and Trash sat in Inbox
  // beside Tasks although nothing arrives there.
  it('puts Notifications in the Inbox group after Tasks, and Trash last in the Workspace group', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    const inbox = screen.getByRole('group', { name: 'Inbox' })
    expect(within(inbox).getAllByRole('link').map((a) => a.textContent)).toEqual(['Tasks', 'Notifications'])
    expect(within(inbox).getByRole('link', { name: 'Notifications' })).toHaveAttribute('href', '/notifications')
    const workspace = within(screen.getByRole('group', { name: 'Workspace' })).getAllByRole('link')
    expect(workspace[workspace.length - 1]).toHaveAccessibleName('Trash')
    expect(workspace[workspace.length - 1]).toHaveAttribute('href', '/trash')
  })

  it('marks Notifications active on its page', async () => {
    await renderAt('/notifications', <SidebarContent collapsed={false} />)
    expect(screen.getByRole('link', { name: 'Notifications' })).toHaveAttribute('aria-current', 'page')
  })

  it('pins the Settings group to the bottom of the rail', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    expect(screen.getByRole('group', { name: 'Settings' })).toHaveClass('mt-auto')
    expect(screen.getByRole('group', { name: 'Workspace' })).not.toHaveClass('mt-auto')
    expect(screen.getByRole('group', { name: 'Inbox' })).not.toHaveClass('mt-auto')
    // Settings is the last group.
    const groups = screen.getAllByRole('group')
    expect(groups[groups.length - 1]).toBe(screen.getByRole('group', { name: 'Settings' }))
  })

  it('does not use the neumorphic shadows', async () => {
    const { container } = await renderAt('/tasks', <SidebarContent collapsed={false} />)
    expect(container.innerHTML).not.toMatch(/shadow-neu/)
  })

  describe('role gating', () => {
    it('shows Admin, Reports and Integrations to an owner', async () => {
      await renderAt('/', <SidebarContent collapsed={false} />)
      expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Reports' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Integrations' })).toBeInTheDocument()
    })

    it('hides every gated link and the Integrations group from a member', async () => {
      setRole('member')
      await renderAt('/', <SidebarContent collapsed={false} />)
      expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
      expect(screen.queryByRole('link', { name: 'Reports' })).toBeNull()
      expect(screen.queryByRole('link', { name: 'Integrations' })).toBeNull()
      expect(screen.queryByRole('group', { name: 'Integrations' })).toBeNull()
      expect(screen.getByRole('link', { name: 'My settings' })).toBeInTheDocument()
    })

    it('shows Admin but not Reports to a compliance officer', async () => {
      setRole('compliance_officer')
      await renderAt('/', <SidebarContent collapsed={false} />)
      expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Reports' })).toBeNull()
    })

    it('shows everything to a platform admin regardless of role', async () => {
      setRole('member', { is_platform_admin: true })
      await renderAt('/', <SidebarContent collapsed={false} />)
      expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Reports' })).toBeInTheDocument()
    })
  })

  describe('collapsed', () => {
    it('drops the tagline, brand name and group headings but keeps every item named, with its label visually hidden', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      expect(screen.queryByText('Document management')).toBeNull()
      expect(screen.queryByText('SeDoc')).toBeNull()
      const tasks = screen.getByRole('link', { name: 'Tasks' })
      expect(tasks).toHaveAttribute('aria-current', 'page')
      // The label stays in the DOM, visually hidden; the visible name is the tooltip.
      expect(within(tasks).getByText('Tasks')).toHaveClass('sr-only')
      expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      // The group headings are gone (the groups keep their accessible names).
      expect(screen.queryByText('Workspace', { selector: 'div' })).toBeNull()
      expect(screen.getByRole('group', { name: 'Workspace' })).toBeInTheDocument()
    })

    it('replaces the native title with a tooltip', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      for (const link of within(screen.getByRole('navigation', { name: 'Primary' })).getAllByRole('link')) {
        expect(link).not.toHaveAttribute('title')
      }
    })

    it('renders items as 40x32 centred icon buttons', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      const link = screen.getByRole('link', { name: 'Trash' })
      expect(link).toHaveClass('mx-auto', 'h-8', 'w-10', 'justify-center', 'px-0')
      expect(link).not.toHaveClass('px-2')
      expect(link.querySelector('svg')).toHaveClass('h-4', 'w-4')
    })

    it('shows the label in a tooltip when an item takes keyboard focus', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      expect(screen.queryByRole('tooltip')).toBeNull()
      act(() => screen.getByRole('link', { name: 'Trash' }).focus())
      const tip = await screen.findByRole('tooltip')
      expect(tip).toHaveTextContent('Trash')
      // The link keeps its own name; the tooltip only describes it.
      expect(screen.getByRole('link', { name: 'Trash' })).toHaveAttribute('aria-describedby')
    })

    it('puts the tooltip beside the rail: right in ltr, left in rtl', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      act(() => screen.getByRole('link', { name: 'Trash' }).focus())
      await screen.findByRole('tooltip')
      expect(document.querySelector('[data-side]')).toHaveAttribute('data-side', 'right')
    })

    it('mirrors the tooltip side under Arabic', async () => {
      await underArabic(async () => {
        await renderAt('/tasks', <SidebarContent collapsed />)
        act(() => screen.getByRole('link', { name: 'المهام' }).focus())
        await screen.findByRole('tooltip')
        expect(document.querySelector('[data-side]')).toHaveAttribute('data-side', 'left')
      })
    })

    it('separates the groups after the first with a hairline and 12px of top padding', async () => {
      await renderAt('/', <SidebarContent collapsed />)
      const workspace = screen.getByRole('group', { name: 'Workspace' })
      expect(workspace).not.toHaveClass('border-t')
      expect(workspace).not.toHaveClass('pt-3')
      for (const name of ['Integrations', 'Inbox', 'Settings']) {
        const group = screen.getByRole('group', { name })
        expect(group).toHaveClass('border-t', 'border-sidebar-border', 'pt-3')
      }
    })

    it('keeps the Settings group pinned to the bottom', async () => {
      await renderAt('/', <SidebarContent collapsed />)
      expect(screen.getByRole('group', { name: 'Settings' })).toHaveClass('mt-auto')
    })

    it('keeps the brand tile as a named link to the dashboard (the toggle lives in the header)', async () => {
      await renderAt('/tasks', <SidebarContent collapsed />)
      const brand = screen.getByRole('link', { name: 'SeDoc' })
      expect(brand).toHaveAttribute('href', '/')
      expect(brand.querySelector('.bg-primary')).toHaveClass('h-8', 'w-8', 'rounded-md')
      expect(screen.queryByRole('button')).toBeNull()
    })
  })

  describe.each(AXE_MODES)('axe, %s', (mode) => {
    it('has no violations in the collapsed rail with a tooltip open', async () => {
      await renderAt('/tasks', inMode(<SidebarContent collapsed />, mode))
      act(() => screen.getByRole('link', { name: 'Trash' }).focus())
      await screen.findByRole('tooltip')
      await expectNoAxeViolations(document.body)
    })

    it('has no violations in the expanded rail', async () => {
      await renderAt('/tasks', inMode(<SidebarContent collapsed={false} />, mode))
      await expectNoAxeViolations(document.body)
    })
  })

  describe('visibleNavGroups', () => {
    const paths = (groups: ReturnType<typeof visibleNavGroups>) => groups.flatMap((g) => g.items.map((i) => i.to))

    it('hides the gated links, and so the Integrations group, from a member', () => {
      const groups = visibleNavGroups('member', false)
      expect(paths(groups)).not.toContain('/admin')
      expect(paths(groups)).not.toContain('/reports')
      expect(paths(groups)).not.toContain('/integrations')
      expect(groups.map((g) => g.labelKey)).not.toContain('sidebar.integrations')
      expect(paths(groups)).toContain('/settings')
      expect(paths(groups)).not.toContain('/settings/security')
    })

    it('gives an owner every link and a compliance officer Admin without Reports', () => {
      expect(paths(visibleNavGroups('owner', false))).toEqual(expect.arrayContaining(['/admin', '/reports', '/integrations']))
      const officer = paths(visibleNavGroups('compliance_officer', false))
      expect(officer).toContain('/admin')
      expect(officer).not.toContain('/reports')
    })

    // The route has no role gate, and the service filters templates per caller.
    it('gives every role the Workflows page, in the Workspace group', () => {
      for (const role of ['member', 'compliance_officer', 'admin', 'owner']) {
        const workspace = visibleNavGroups(role, false).find((g) => g.labelKey === 'sidebar.workspace')
        expect(workspace?.items.map((i) => i.to)).toContain('/workflows')
      }
    })

    it('gives a platform admin everything regardless of role', () => {
      expect(paths(visibleNavGroups('member', true))).toEqual(expect.arrayContaining(['/admin', '/reports', '/integrations']))
    })
  })

  it('has no collapse control of its own (the header toggles the rail)', async () => {
    await renderAt('/', <SidebarContent collapsed={false} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  describe('smart folders', () => {
    it('renders saved smart folders inside the Workspace group when expanded', async () => {
      vi.mocked(listSmartFolders).mockResolvedValue([
        { id: 'sf-1', name: 'Expiring contracts', query: 'contract', tree_visibility: 'private' } as never,
      ])
      await renderAt('/', <SidebarContent collapsed={false} />)
      const workspace = screen.getByRole('group', { name: 'Workspace' })
      const folder = await within(workspace).findByTestId('smart-folder-sf-1')
      expect(folder).toHaveTextContent('Expiring contracts')
      expect(folder).toHaveClass('h-8', 'rounded-md')
      expect(within(workspace).getByText('Smart folders')).toBeInTheDocument()
      // ... and so above the pinned Settings group, not below it.
      const settings = screen.getByRole('group', { name: 'Settings' })
      expect(folder.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    // A smart folder's name is user text (QA 2026-11-04 #14, #17.6): its own direction, and the
    // full name as a tooltip where the 240px rail truncates it.
    it('isolates a smart folder name and gives it its full name as a tooltip', async () => {
      vi.mocked(listSmartFolders).mockResolvedValue([
        { id: 'sf-1', name: 'عقود Acme المنتهية', query: 'contract', tree_visibility: 'private' } as never,
      ])
      await renderAt('/', <SidebarContent collapsed={false} />)
      const folder = await screen.findByTestId('smart-folder-sf-1')
      const name = within(folder).getByText('عقود Acme المنتهية')
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveClass('truncate')
      expect(folder).toHaveAttribute('title', 'عقود Acme المنتهية')
    })

    it('hides smart folders when collapsed', async () => {
      vi.mocked(listSmartFolders).mockResolvedValue([
        { id: 'sf-1', name: 'Expiring contracts', query: 'contract' } as never,
      ])
      await renderAt('/', <SidebarContent collapsed />)
      expect(screen.queryByTestId('smart-folder-sf-1')).toBeNull()
    })
  })
})

describe('AppSidebar', () => {
  it('is a 240px flat sidebar-surface rail that only shows from the shell breakpoint', async () => {
    await renderAt('/', <AppSidebar />)
    const aside = screen.getByTestId('app-sidebar')
    expect(aside.tagName).toBe('ASIDE')
    expect(aside).toHaveClass('w-60', 'bg-sidebar', 'border-e', 'border-sidebar-border')
    expect(aside).toHaveClass('hidden', 'shell:block')
    expect(aside).not.toHaveClass('lg:block')
    expect(aside.className).not.toMatch(/shadow-neu/)
  })

  it('shrinks to 64px when the store says collapsed', async () => {
    useUIStore.setState({ sidebarCollapsed: true })
    await renderAt('/', <AppSidebar />)
    const aside = screen.getByTestId('app-sidebar')
    expect(aside).toHaveClass('w-16')
    expect(aside).not.toHaveClass('w-60')
    expect(aside).not.toHaveClass('w-14')
  })

  it('follows the persisted collapsed state when the header toggle flips it', async () => {
    await renderAt('/', <AppSidebar />)
    expect(screen.queryByRole('button')).toBeNull()
    act(() => useUIStore.getState().toggleSidebar())
    expect(screen.getByTestId('app-sidebar')).toHaveClass('w-16')
    expect(screen.queryByText('Document management')).toBeNull()
  })
})

describe('MobileSidebar', () => {
  it('opens a navigation sheet that is hidden from the shell breakpoint up', async () => {
    await renderAt('/tasks', <MobileSidebar open onOpenChange={noop} />)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveClass('shell:hidden', 'bg-sidebar')
    expect(dialog).not.toHaveClass('lg:hidden')
    expect(within(dialog).getByRole('link', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page')
    // The sheet always shows the expanded rail.
    expect(within(dialog).getByText('Document management')).toBeInTheDocument()
  })

  it('slides in from the inline start as a 280px unpadded drawer', async () => {
    await renderAt('/tasks', <MobileSidebar open onOpenChange={noop} />)
    const dialog = await screen.findByRole('dialog')
    // The Sheet's default is 400px with p-6; the drawer must keep today's 280px with no padding.
    expect(dialog.style.width).toBe('280px')
    expect(dialog).toHaveClass('p-0', 'start-0', 'border-sidebar-border')
    expect(dialog).not.toHaveClass('p-6')
    expect(dialog).not.toHaveClass('end-0')
  })

  it('stays on the inline start under Arabic', async () => {
    await underArabic(async () => {
      await renderAt('/tasks', <MobileSidebar open onOpenChange={noop} />)
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveClass('start-0', 'rtl:data-[state=open]:slide-in-from-right')
      expect(dialog.style.width).toBe('280px')
    })
  })

  // Below 801px the header hides its language control, so the sheet is the
  // phone's only way to switch language.
  it('has the language control in a footer row under the nav, label shown', async () => {
    await renderAt('/', <MobileSidebar open onOpenChange={noop} />)
    const dialog = await screen.findByRole('dialog')
    const language = within(dialog).getByRole('combobox', { name: 'Language' })
    const nav = within(dialog).getByRole('navigation', { name: 'Primary' })
    expect(nav).not.toContainElement(language)
    expect(nav.compareDocumentPosition(language) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const footer = within(dialog).getByTestId('sidebar-footer')
    expect(footer).toContainElement(language)
    expect(footer).toHaveClass('border-t', 'border-sidebar-border')
    expect(within(language).getByText('English').className).not.toMatch(/\bhidden\b/)
  })

  it('the desktop rail has no footer row (the header carries the language control there)', async () => {
    await renderAt('/', <AppSidebar />)
    expect(screen.queryByTestId('sidebar-footer')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Language' })).toBeNull()
  })

  it('closes through the sheet\'s own close control', async () => {
    const onOpenChange = vi.fn()
    await renderAt('/', <MobileSidebar open onOpenChange={onOpenChange} />)
    const dialog = await screen.findByRole('dialog')
    // The rail inside has no toggle; the sheet's X is the only button.
    const close = within(dialog).getByRole('button', { name: 'Close' })
    expect(within(dialog).getAllByRole('button')).toEqual([close])
    await userEvent.click(close)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
