import { forwardRef } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AppTopbar } from '../app-topbar'
import { ThemeProvider } from '../theme-provider'
import { renderWithProviders } from '@/test/renderWithProviders'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { listMyTasks } from '@/api/tasks'
import { getNotifications, getUnreadCount, markAllRead, markAsRead } from '@/api/notifications'
import i18n from 'i18next'
import { shortcutLabel } from '@/lib/platform'
import { isolate } from '@/lib/bidi'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import enCommon from '../../../../public/locales/en/common.json'
import arCommon from '../../../../public/locales/ar/common.json'

const { navigateMock, logoutMock, routerState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  logoutMock: vi.fn(),
  routerState: { pathname: '/workspaces', matches: [] as unknown[] },
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  // Forwards its ref as the real Link does: a Radix menu item (asChild) selects through it.
  Link: forwardRef<
    HTMLAnchorElement,
    React.AnchorHTMLAttributes<HTMLAnchorElement> & { to?: string; search?: Record<string, string> }
  >(({ children, to, search, ...rest }, ref) => (
    <a ref={ref} href={search ? `${to}?${new URLSearchParams(search)}` : to} {...rest}>{children}</a>
  )),
  useNavigate: () => navigateMock,
  // The shell metadata (rail default, home crumb) is read from the matches; the
  // stub honours `select` like the real hook, since useRouteShell relies on it.
  useMatches: (opts?: { select?: (matches: unknown[]) => unknown }) =>
    opts?.select ? opts.select(routerState.matches) : routerState.matches,
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({ location: { pathname: routerState.pathname } }),
}))
vi.mock('@/hooks/useAuth', () => ({ useLogout: () => logoutMock }))
vi.mock('@/api/tasks', () => ({
  taskKeys: { mine: () => ['tasks', 'mine'] },
  listMyTasks: vi.fn(),
}))
vi.mock('@/api/notifications', () => ({
  getUnreadCount: vi.fn(),
  getNotifications: vi.fn().mockResolvedValue({ items: [], total_count: 0 }),
  markAsRead: vi.fn(),
  markAllRead: vi.fn(),
}))
// Heavy children that have their own suites and no bearing on the header
// geometry asserted here.
vi.mock('@/components/shared/LanguageSelector', () => ({
  LanguageSelector: ({ labelClassName }: { labelClassName?: string }) =>
    <div data-testid="language-stub" data-label-class={labelClassName} />,
}))

beforeEach(() => {
  navigateMock.mockReset()
  logoutMock.mockReset()
  routerState.pathname = '/workspaces'
  routerState.matches = []
  vi.mocked(listMyTasks).mockReset().mockResolvedValue([])
  vi.mocked(getUnreadCount).mockReset().mockResolvedValue(0)
  window.localStorage.clear()
  document.documentElement.classList.remove('dark')
  useUIStore.setState({ sidebarCollapsed: false, notificationsOpen: false, commandPaletteOpen: false })
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x', role: 'owner', tenant_id: 't-1', display_name: 'Amal Haddad' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })
})

function renderTopbar(onOpenMobileNav: () => void = () => {}) {
  return renderWithProviders(
    <ThemeProvider defaultMode="light">
      <AppTopbar onOpenMobileNav={onOpenMobileNav} />
    </ThemeProvider>,
  )
}

const header = () => screen.getByRole('banner')
const verticalSeparators = () => Array.from(header().querySelectorAll('[data-orientation="vertical"]'))
const precedes = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

// The rail appears at the `shell` breakpoint (801px), so the header's
// open-navigation button and breadcrumb/spacer swap must flip at the same
// width — otherwise there is a band with neither a rail nor a menu button.
describe('AppTopbar shell breakpoint', () => {
  it('shows the open-navigation button only below the shell breakpoint', () => {
    renderTopbar()
    const btn = screen.getByRole('button', { name: /open navigation/i })
    expect(btn).toHaveClass('shell:hidden')
    expect(btn).not.toHaveClass('lg:hidden')
  })

  it('shows the breadcrumbs from the shell breakpoint up and a spacer below it', () => {
    renderTopbar()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement as HTMLElement
    expect(crumbs).toHaveClass('hidden', 'shell:block')
    expect(crumbs).not.toHaveClass('lg:block')
    const spacer = crumbs.nextElementSibling as HTMLElement
    expect(spacer).toHaveClass('flex-1', 'shell:hidden')
    expect(spacer).not.toHaveClass('lg:hidden')
  })

  it('hides the language selector and the left divider below the shell breakpoint', () => {
    renderTopbar()
    expect(screen.getByTestId('language-stub').parentElement).toHaveClass('hidden', 'shell:block')
    expect(verticalSeparators()[0]).toHaveClass('hidden', 'shell:block')
  })
})

// From 801px the rail (240px) and the right cluster share the header; with
// the search box and the language label the cluster overflowed up to about
// 930px. Both now wait for the `wide` breakpoint (1181px); below it the search
// is a 36px icon button that opens the field over the header row.
describe('AppTopbar wide breakpoint', () => {
  it('hides the language label below the wide breakpoint (icon and chevron stay)', () => {
    renderTopbar()
    expect(screen.getByTestId('language-stub')).toHaveAttribute('data-label-class', 'hidden wide:inline')
  })
})

describe('AppTopbar frame', () => {
  it('is a 56px bar with a hairline bottom edge on the page background and no neumorphic shadow', () => {
    const { container } = renderTopbar()
    expect(header()).toHaveClass('h-14', 'border-b', 'border-border', 'bg-background')
    expect(container.innerHTML).not.toMatch(/shadow-neu/)
  })

  it('pads to match the content column (16px, 24px from the shell breakpoint)', () => {
    renderTopbar()
    expect(header()).toHaveClass('px-4', 'shell:px-6')
    expect(header().className).not.toMatch(/\blg:px-/)
  })

  it('orders the left cluster toggle, divider, breadcrumbs and the right cluster search to avatar', () => {
    renderTopbar()
    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
    const [leftDivider, rightDivider] = verticalSeparators()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    const search = screen.getByTestId('header-search')
    const tasks = screen.getByTestId('my-tasks-badge')
    const bell = screen.getByTestId('notifications-button')
    const language = screen.getByTestId('language-stub')
    const theme = screen.getByRole('button', { name: 'Theme: Light' })
    const avatar = screen.getByTestId('user-avatar-button')

    const order = [toggle, leftDivider, crumbs, search, tasks, bell, language, theme, rightDivider, avatar]
    for (let i = 0; i < order.length - 1; i++) {
      expect(precedes(order[i], order[i + 1]), `element ${i} should precede element ${i + 1}`).toBe(true)
    }
    expect(verticalSeparators()).toHaveLength(2)
    expect(leftDivider).toHaveClass('h-4')
    expect(rightDivider).toHaveClass('h-4')
    expect(rightDivider).not.toHaveClass('hidden')
  })
})

describe('AppTopbar sidebar toggles', () => {
  it('collapses and expands the rail from a 32px ghost panel-left button shown from the shell breakpoint', async () => {
    renderTopbar()
    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
    expect(toggle).toHaveClass('h-8', 'w-8', 'hidden', 'shell:inline-flex')
    expect(toggle.querySelector('svg')).toHaveClass('lucide-panel-left', 'rtl:-scale-x-100')

    await userEvent.click(toggle)
    expect(useUIStore.getState().sidebarCollapsed).toBe(true)
    const expand = screen.getByRole('button', { name: 'Expand sidebar' })
    expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).toBeNull()

    await userEvent.click(expand)
    expect(useUIStore.getState().sidebarCollapsed).toBe(false)
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })

  it('labels the toggle "Expand sidebar" when the persisted state is collapsed', () => {
    useUIStore.setState({ sidebarCollapsed: true })
    renderTopbar()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  })

  // QA 2026-11-04 #19: one stored preference on every route, the workspace page included.
  describe('on the workspace page', () => {
    const WORKSPACE = '/_authenticated/workspaces/$workspaceId/'
    beforeEach(() => {
      routerState.pathname = '/workspaces/ws-1'
      routerState.matches = [{ routeId: WORKSPACE, params: { workspaceId: 'ws-1' }, staticData: { homeCrumb: 'icon' } }]
    })

    it('follows the stored preference: "Collapse sidebar" while the rail is expanded', () => {
      renderTopbar()
      expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
    })

    it('flips the one stored preference', async () => {
      renderTopbar()
      await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
      expect(useUIStore.getState().sidebarCollapsed).toBe(true)
      await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
      expect(useUIStore.getState().sidebarCollapsed).toBe(false)
    })

    it('shows Home as an icon-only link in the breadcrumb', () => {
      renderTopbar()
      const home = within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Home' })
      expect(home).toHaveAttribute('aria-label', 'Home')
      expect(within(home).queryByText('Home')).toBeNull()
    })
  })

  it('opens the mobile navigation from a 32px panel-left button', async () => {
    const onOpen = vi.fn()
    renderTopbar(onOpen)
    const btn = screen.getByRole('button', { name: 'Open navigation' })
    expect(btn).toHaveClass('h-8', 'w-8')
    expect(btn.querySelector('svg')).toHaveClass('lucide-panel-left', 'rtl:-scale-x-100')
    await userEvent.click(btn)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(useUIStore.getState().sidebarCollapsed).toBe(false)
  })
})

describe('AppTopbar breadcrumbs', () => {
  it('starts with a Home link and ends with the current page', () => {
    routerState.matches = [{ routeId: '/_authenticated/workspaces/', params: {} }]
    renderTopbar()
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    const home = within(nav).getByRole('link', { name: 'Home' })
    expect(home).toHaveAttribute('href', '/')
    expect(within(nav).getByText('Workspaces')).toBeInTheDocument()
  })
})

// The header's search is a real field with its dropdown under it (components/search/
// SearchCombobox.tsx, which has its own suite); this is how the header carries it. Below
// `wide` the field is an icon button that turns the header row into the field.
describe('AppTopbar search', () => {
  it('holds one combobox named "Search documents…" and an icon button with the same name', () => {
    renderTopbar()
    const field = screen.getByRole('combobox', { name: 'Search documents…' })
    expect(field.tagName).toBe('INPUT')
    expect(header()).toContainElement(field)
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    const icon = screen.getByRole('button', { name: 'Search documents…' })
    expect(icon).toBe(screen.getByTestId('header-search-open'))
    expect(icon).toHaveAttribute('type', 'button')
    expect(icon).toHaveClass('wide:hidden')
  })

  it('opens no dialog: clicking the field drops its suggestions under it in the header', async () => {
    renderTopbar()
    await userEvent.click(screen.getByRole('combobox', { name: 'Search documents…' }))
    const panel = await screen.findByTestId('search-dropdown')
    expect(header()).toContainElement(panel)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('is a 36px ghost icon button below the wide breakpoint', () => {
    renderTopbar()
    const trigger = screen.getByTestId('header-search-open')
    expect(trigger).toHaveClass('h-9', 'w-9')
    expect(trigger.className).not.toMatch(/(^|\s)(hidden|shell:hidden)(\s|$)/)
    const icon = trigger.querySelector('svg') as SVGElement
    expect(icon).toHaveClass('lucide-search')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(icon).toHaveClass('h-4', 'w-4')
    // Spec 8.1: the Search glyph is muted (the button's own text is foreground).
    expect(icon).toHaveClass('text-muted-foreground')
  })

  // QA 2026-11-04 #8: between 1181 and 1279px the 260px box squeezed the breadcrumb; it is
  // 200px there and 260px from 1280px.
  it('is an outline field from the wide breakpoint, 200px then 260px from 1280px, shortcut chip at the end', () => {
    renderTopbar()
    const wrap = screen.getByTestId('header-search')
    expect(wrap).toHaveClass('hidden', 'wide:flex', 'wide:w-[200px]', 'xl:w-[260px]')
    const bar = screen.getByTestId('header-search-bar')
    expect(bar).toHaveClass('h-9', 'border', 'border-input', 'bg-outline-bg', 'shadow-xs', 'ps-3', 'wide:pe-1.5')
    expect(wrap).toContainElement(bar)
    const field = screen.getByRole('combobox', { name: 'Search documents…' })
    const kbd = bar.querySelector('kbd') as HTMLElement
    expect(kbd).toHaveTextContent(shortcutLabel('K'))
    expect(kbd).toHaveAttribute('aria-hidden', 'true')
    expect(kbd).toHaveAttribute('dir', 'ltr')
    expect(kbd).toHaveClass('hidden', 'wide:inline-flex')
    expect(bar.lastElementChild).toBe(kbd)
    expect(precedes(bar.firstElementChild as Element, field)).toBe(true)
    expect(precedes(field, kbd)).toBe(true)
  })

  it('Ctrl+K and "/" focus the field and open its dropdown', async () => {
    renderTopbar()
    const field = screen.getByRole('combobox', { name: 'Search documents…' })
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(field).toHaveFocus())
    expect(await screen.findByTestId('search-dropdown')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}{Escape}')
    expect(field).not.toHaveFocus()
    fireEvent.keyDown(document.body, { key: '/' })
    await waitFor(() => expect(field).toHaveFocus())
  })

  it('the icon button brings the field over the header row', async () => {
    renderTopbar()
    await userEvent.click(screen.getByTestId('header-search-open'))
    expect(screen.getByTestId('header-search')).toHaveClass('absolute', 'inset-0')
    expect(screen.getByRole('combobox', { name: 'Search documents…' })).toHaveFocus()
    expect(await screen.findByTestId('search-dropdown')).toBeInTheDocument()
  })
})

// The notification badge: the same CountPill on the tasks link and on the bell,
// ringed in the page background so it reads on any surface. QA 2026-11-04 #16:
// 3px in from the corner it covered the glyph; it now sits on the corner
// (4px out, the inline-end side). It takes pointer events: it is the button's
// child, so a click on the part that overhangs the 36px box still reaches the
// button (e2e/72 clicks that corner). With `pointer-events-none` the overhang
// fell through to the header and the click missed.
const BADGE_CLASSES = [
  'absolute',
  '-end-1',
  '-top-1',
  'ring-2',
  'ring-background',
  'h-[18px]',
  'min-w-[18px]',
  'rounded-full',
  'bg-primary',
]

describe('AppTopbar counters', () => {
  it('is a router link to /tasks, a 36px ghost icon button, with the open count as a canvas badge', async () => {
    vi.mocked(listMyTasks).mockResolvedValue([
      { status: 'open' },
      { status: 'in_progress' },
      { status: 'open' },
      { status: 'done' },
    ] as never)
    renderTopbar()
    const badge = await screen.findByTestId('my-tasks-count')
    const link = screen.getByRole('link', { name: 'My tasks (3 open)' })
    expect(link).toHaveAttribute('href', '/tasks')
    expect(link).toHaveAttribute('data-testid', 'my-tasks-badge')
    expect(link).toHaveAttribute('title', 'My tasks (3 open)')
    expect(link).toHaveClass('relative', 'h-9', 'w-9', 'inline-flex', 'items-center', 'justify-center')
    expect(link.querySelector('svg')).toHaveClass('lucide-check-square')
    // A link, not a button that navigates: it can be opened in a new tab.
    expect(screen.queryByRole('button', { name: /My tasks/ })).toBeNull()

    expect(link).toContainElement(badge)
    expect(badge).toHaveTextContent('3')
    expect(badge).toHaveClass(...BADGE_CLASSES)
    expect(badge).not.toHaveClass('pointer-events-none')
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge.tagName).toBe('SPAN')
  })

  it('caps the task badge at 99+', async () => {
    vi.mocked(listMyTasks).mockResolvedValue(
      Array.from({ length: 120 }, () => ({ status: 'open' })) as never,
    )
    renderTopbar()
    expect(await screen.findByTestId('my-tasks-count')).toHaveTextContent('99+')
    expect(screen.getByRole('link', { name: 'My tasks (120 open)' })).toHaveAttribute('href', '/tasks')
  })

  it('omits the task badge when nothing is open, and the link keeps its plain name', async () => {
    renderTopbar()
    const link = await screen.findByRole('link', { name: 'My tasks' })
    expect(link).toHaveAttribute('href', '/tasks')
    expect(screen.queryByTestId('my-tasks-count')).toBeNull()
  })

  it('shows the unread count on the notifications bell as the same badge, capped at 99+', async () => {
    vi.mocked(getUnreadCount).mockResolvedValue(120)
    renderTopbar()
    const badge = await screen.findByTestId('notifications-unread-dot')
    expect(badge).toHaveTextContent('99+')
    expect(badge).toHaveClass(...BADGE_CLASSES)
    expect(badge).not.toHaveClass('pointer-events-none')
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge.tagName).toBe('SPAN')
    const bell = screen.getByRole('button', { name: 'Notifications (120 unread)' })
    expect(bell).toHaveClass('h-9', 'w-9', 'relative')
    expect(bell).toContainElement(badge)
  })

  it('has no badge on the bell when everything is read', async () => {
    renderTopbar()
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument()
    expect(screen.queryByTestId('notifications-unread-dot')).toBeNull()
  })
})

// The dashboard's Unread KPI (and later the attention list) opens this
// menu from outside the header, so its open state lives in the UI store.
describe('AppTopbar notifications menu', () => {
  it('opens when the store opens it from elsewhere on the page', async () => {
    renderTopbar()
    expect(screen.queryByTestId('notif-see-all')).toBeNull()
    act(() => useUIStore.getState().openNotifications())
    expect(await screen.findByTestId('notif-see-all')).toBeInTheDocument()
  })

  it('writes its own open and close back to the store', async () => {
    renderTopbar()
    await userEvent.click(screen.getByTestId('notifications-button'))
    expect(await screen.findByTestId('notif-see-all')).toBeInTheDocument()
    expect(useUIStore.getState().notificationsOpen).toBe(true)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('notif-see-all')).toBeNull())
    expect(useUIStore.getState().notificationsOpen).toBe(false)
  })

  // The flag outlives the header (it is store state, not menu state), so a
  // menu open at logout would otherwise reopen on the next shell mount.
  it('resets the open flag when the header unmounts', async () => {
    const { unmount } = renderTopbar()
    act(() => useUIStore.getState().openNotifications())
    expect(await screen.findByTestId('notif-see-all')).toBeInTheDocument()
    unmount()
    expect(useUIStore.getState().notificationsOpen).toBe(false)
  })
})

// QA 2026-11-04 #16: "See all" opened a drawer, the drawer linked the page:
// three levels for one list. It goes to the page now.
describe('AppTopbar notifications list', () => {
  const NOTE = {
    id: 'n-1',
    type: 'document.shared',
    title: 'عقد Acme shared with you',
    body: 'Layla shared «عقد Acme» with you',
    read: false,
    created_at: '2026-11-04T09:00:00Z',
  }

  it('"See all" is a link to /notifications that closes the menu', async () => {
    renderTopbar()
    await userEvent.click(screen.getByTestId('notifications-button'))
    const seeAll = await screen.findByRole('menuitem', { name: 'See all' })
    expect(seeAll).toHaveAttribute('href', '/notifications')
    await userEvent.click(seeAll)
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(useUIStore.getState().notificationsOpen).toBe(false)
    // No drawer between the menu and the page.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // QA review X Minor 7: Radix Menu cancels Tab and moves focus only between menu items, and only
  // "See all" was one. The rows, "Mark all read" and "Preferences" could not be reached by keyboard.
  describe('every control is a menu item', () => {
    const TASK = { ...NOTE, id: 'n-2', type: 'task.assigned', title: 'You were assigned a task', body: 'Countersign', resource_type: 'task', resource_id: 'tk-1' }
    const READ = { ...NOTE, id: 'n-3', title: 'Old news', body: '', read: true }
    beforeEach(() => {
      vi.mocked(getNotifications).mockResolvedValue({ items: [NOTE, TASK, READ], total_count: 3 } as never)
    })
    afterEach(() => {
      vi.mocked(getNotifications).mockResolvedValue({ items: [], total_count: 0 } as never)
    })

    const openWithKeyboard = async () => {
      const user = userEvent.setup()
      renderTopbar()
      screen.getByTestId('notifications-button').focus()
      await user.keyboard('{Enter}')
      await screen.findByText(NOTE.title)
      return user
    }
    // From the first item (Home), down the list as a keyboard user goes.
    const focusItem = async (user: ReturnType<typeof userEvent.setup>, testId: string) => {
      await user.keyboard('{Home}')
      for (let i = 0; i < 12 && document.activeElement !== screen.getByTestId(testId); i++) await user.keyboard('{ArrowDown}')
      expect(screen.getByTestId(testId)).toHaveFocus()
    }

    it('lists mark all read, see all, each row with its mark-read, and preferences as items', async () => {
      await openWithKeyboard()
      const menu = screen.getByRole('menu')
      const ids = within(menu).getAllByRole('menuitem').map((el) => el.getAttribute('data-testid'))
      expect(ids).toEqual([
        'notif-mark-all-read',
        'notif-see-all',
        'notif-open-n-1',
        'notif-read-n-1',
        'notif-open-n-2',
        'notif-read-n-2',
        'notif-open-n-3',
        'notif-preferences',
      ])
      expect(within(menu).getAllByRole('menuitem', { name: 'Mark as read' })).toEqual([
        screen.getByTestId('notif-read-n-1'),
        screen.getByTestId('notif-read-n-2'),
      ])
    })

    it('opens a row from the keyboard, and the menu closes', async () => {
      const user = await openWithKeyboard()
      await focusItem(user, 'notif-open-n-2')
      await user.keyboard('{Enter}')
      expect(navigateMock).toHaveBeenCalledWith({ to: '/tasks' })
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      expect(useUIStore.getState().notificationsOpen).toBe(false)
    })

    it('marks one row read from the keyboard and stays open', async () => {
      const user = await openWithKeyboard()
      await focusItem(user, 'notif-read-n-1')
      await user.keyboard('{Enter}')
      await waitFor(() => expect(markAsRead).toHaveBeenCalledWith('n-1', expect.anything()))
      expect(screen.getByRole('menu')).toBeInTheDocument()
      expect(navigateMock).not.toHaveBeenCalled()
    })

    // R1 re-review M-3: the focused mark-read item unmounts once the row reads as read, and focus
    // fell to the menu itself, so the next arrow started again from the top.
    it('keeps the reader\'s place after marking a row read from the keyboard: focus moves to that row', async () => {
      vi.mocked(getNotifications)
        .mockResolvedValue({ items: [{ ...NOTE, read: true }, TASK, READ], total_count: 3 } as never)
        .mockResolvedValueOnce({ items: [NOTE, TASK, READ], total_count: 3 } as never)
      vi.mocked(markAsRead).mockResolvedValue(undefined as never)
      const user = await openWithKeyboard()
      await focusItem(user, 'notif-read-n-1')
      await user.keyboard('{Enter}')
      await waitFor(() => expect(screen.queryByTestId('notif-read-n-1')).toBeNull())
      await waitFor(() => expect(screen.getByTestId('notif-open-n-1')).toHaveFocus())
      await user.keyboard('{ArrowDown}')
      expect(screen.getByTestId('notif-open-n-2')).toHaveFocus()
    })

    it('gives focus back to the bell on Escape', async () => {
      const user = await openWithKeyboard()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      expect(screen.getByTestId('notifications-button')).toHaveFocus()
    })

    it('marks all read from the keyboard and stays open', async () => {
      const user = await openWithKeyboard()
      await focusItem(user, 'notif-mark-all-read')
      await user.keyboard('{Enter}')
      await waitFor(() => expect(markAllRead).toHaveBeenCalled())
      expect(screen.getByRole('menu')).toBeInTheDocument()
    })

    it('reaches the preferences link from the keyboard', async () => {
      const user = await openWithKeyboard()
      await focusItem(user, 'notif-preferences')
      expect(screen.getByTestId('notif-preferences')).toHaveAttribute('href', '/settings?section=notifications')
      await user.keyboard('{Enter}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    })

    it('opens a row on a click too, and marks it read on a click without opening it', async () => {
      const user = await openWithKeyboard()
      await user.click(screen.getByTestId('notif-read-n-1'))
      await waitFor(() => expect(markAsRead).toHaveBeenCalledWith('n-1', expect.anything()))
      expect(navigateMock).not.toHaveBeenCalled()
      await user.click(screen.getByTestId('notif-open-n-2'))
      expect(navigateMock).toHaveBeenCalledWith({ to: '/tasks' })
    })

    it('has no axe violations with the rows open', async () => {
      await openWithKeyboard()
      await expectNoAxeViolations(document.body)
    })
  })

  it('isolates a notification\'s title and body and gives the truncated title a tooltip', async () => {
    vi.mocked(getNotifications).mockResolvedValueOnce({ items: [NOTE], total_count: 1 } as never)
    renderTopbar()
    await userEvent.click(screen.getByTestId('notifications-button'))
    const title = await screen.findByText(NOTE.title)
    expect(title).toHaveAttribute('dir', 'auto')
    expect(title).toHaveClass('truncate')
    expect(title).toHaveAttribute('title', NOTE.title)
    expect(screen.getByText(NOTE.body)).toHaveAttribute('dir', 'auto')
  })
})

describe('AppTopbar theme toggle', () => {
  const html = () => document.documentElement
  const icon = (btn: HTMLElement) => btn.querySelector('svg') as SVGElement

  // QA 2026-11-04 #17.4: one click stepped light -> dark -> system with nothing saying what came
  // next. A menu now lists the three modes, the current one checked.
  const openThemeMenu = async (name = 'Theme: Light') => {
    await userEvent.click(screen.getByRole('button', { name }))
    return screen.findByRole('menu')
  }

  it('is a 36px ghost button that opens a menu, its icon and name showing the stored mode', async () => {
    renderTopbar()
    const btn = screen.getByRole('button', { name: 'Theme: Light' })
    expect(btn).toHaveClass('h-9', 'w-9')
    expect(btn).toHaveAttribute('aria-haspopup', 'menu')
    expect(btn).toHaveAttribute('title', 'Theme: Light')
    expect(icon(btn)).toHaveClass('lucide-sun')
    const menu = await openThemeMenu()
    const items = within(menu).getAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual(['Light', 'Dark', 'System'])
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    // The current mode carries a check mark; the others none.
    expect(items[0].querySelector('.lucide-check')).not.toBeNull()
    expect(items[1].querySelector('.lucide-check')).toBeNull()
  })

  it('applies the chosen mode: name, icon and stored value follow it, <html> the resolved theme', async () => {
    renderTopbar()
    await openThemeMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    const btn = screen.getByRole('button', { name: 'Theme: Dark' })
    expect(html()).toHaveClass('dark')
    expect(window.localStorage.getItem('vaultdms-theme')).toBe('dark')
    expect(icon(btn)).toHaveClass('lucide-moon')

    // jsdom's matchMedia reports no dark preference, so "system" resolves light: the page looks
    // as it did in light mode, the button does not.
    const menu = await openThemeMenu('Theme: Dark')
    expect(within(menu).getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'System' }))
    expect(screen.getByRole('button', { name: 'Theme: System' })).toBeInTheDocument()
    expect(window.localStorage.getItem('vaultdms-theme')).toBe('system')
    expect(html()).not.toHaveClass('dark')
    expect(icon(screen.getByRole('button', { name: 'Theme: System' }))).toHaveClass('lucide-monitor')
  })

  it('names the modes in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      renderTopbar()
      const name = arCommon.theme.toggle_with_mode.replace('{{mode}}', arCommon.theme.light)
      const menu = await openThemeMenu(name)
      expect(within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual([
        arCommon.theme.light, arCommon.theme.dark, arCommon.theme.system,
      ])
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  describe.each(AXE_MODES)('axe, %s', (mode) => {
    it('has no violations with the theme menu open', async () => {
      renderWithProviders(inMode(
        <ThemeProvider defaultMode="light">
          <AppTopbar onOpenMobileNav={() => {}} />
        </ThemeProvider>,
        mode,
      ))
      await openThemeMenu()
      await expectNoAxeViolations(document.body)
    })
  })

  it('shows the monitor, not the resolved theme, in system mode on a dark OS', () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('dark'), media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    try {
      window.localStorage.setItem('vaultdms-theme', 'system')
      renderWithProviders(
        <ThemeProvider defaultMode="system">
          <AppTopbar onOpenMobileNav={() => {}} />
        </ThemeProvider>,
      )
      const btn = screen.getByRole('button', { name: 'Theme: System' })
      expect(html()).toHaveClass('dark')
      expect(icon(btn)).toHaveClass('lucide-monitor')
      expect(icon(btn)).not.toHaveClass('lucide-moon')
    } finally {
      matchMedia.mockRestore()
    }
  })

  it('uses one interpolated string for its name and tooltip, in English and Arabic', async () => {
    expect(enCommon.theme).toMatchObject({ toggle_with_mode: 'Theme: {{mode}}' })
    expect(arCommon.theme.toggle_with_mode).toContain('{{mode}}')
    renderTopbar()
    const btn = screen.getByRole('button', { name: 'Theme: Light' })
    expect(btn).toHaveAttribute('title', 'Theme: Light')

    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const name = arCommon.theme.toggle_with_mode.replace('{{mode}}', arCommon.theme.light)
      expect(screen.getByRole('button', { name })).toHaveAttribute('title', name)
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

describe('AppTopbar account menu', () => {
  const NAME = 'Amal Haddad'
  const EMAIL = 'amal.haddad@example.com'
  const accountName = (name: string) => 'Account: ' + isolate(name)

  function signInAs(display_name: string) {
    useAuthStore.setState({
      user: { id: 'u-1', email: EMAIL, role: 'owner', tenant_id: 't-1', display_name } as never,
    })
  }
  const openMenu = async () => {
    await userEvent.click(screen.getByTestId('user-avatar-button'))
    return screen.findByRole('menu')
  }

  it('is a 32px round muted button showing the first initial, named for the account', () => {
    signInAs(NAME)
    renderTopbar()
    const avatar = screen.getByRole('button', { name: accountName(NAME) })
    expect(avatar).toBe(screen.getByTestId('user-avatar-button'))
    expect(avatar).toHaveClass('h-8', 'w-8', 'rounded-full', 'bg-muted', 'text-xs', 'font-semibold', 'text-foreground')
    expect(avatar.textContent).toBe('A')
  })

  it('shows one grapheme: the first letter of the first word, upper-cased', () => {
    signInAs('amal haddad')
    renderTopbar()
    expect(screen.getByTestId('user-avatar-button').textContent).toBe('A')
  })

  it('shows a visible initial for a name that starts with an invisible bidi mark', () => {
    signInAs('\u200FAmal')
    renderTopbar()
    const avatar = screen.getByTestId('user-avatar-button')
    expect(avatar.textContent).toBe('A')
    expect(avatar).toHaveAccessibleName(accountName('\u200FAmal'))
  })

  it('shows the first letter of a name in another script, and isolates it in the name', () => {
    signInAs('أمل حداد')
    renderTopbar()
    const avatar = screen.getByTestId('user-avatar-button')
    expect(avatar.textContent).toBe('أ')
    expect(avatar).toHaveAccessibleName(accountName('أمل حداد'))
  })

  it('falls back to the plain account-menu name and a "?" before any user is known', () => {
    useAuthStore.setState({ user: null })
    renderTopbar()
    const avatar = screen.getByTestId('user-avatar-button')
    expect(avatar).toHaveAccessibleName('Account menu')
    expect(avatar.textContent).toBe('?')
  })

  it('is disabled, named "Loading account…" and blank while auth hydrates', () => {
    useAuthStore.setState({ user: null, isHydrating: true })
    renderTopbar()
    const avatar = screen.getByRole('button', { name: 'Loading account…' })
    expect(avatar).toBe(screen.getByTestId('user-avatar-button'))
    expect(avatar).toBeDisabled()
    expect(avatar.textContent).toBe('')
  })

  it('lists the name, the email as LTR text, My settings and Sign out', async () => {
    signInAs(NAME)
    renderTopbar()
    const menu = await openMenu()

    const name = within(menu).getByText(NAME)
    expect(name).toHaveClass('text-sm', 'font-medium')
    expect(name).toHaveAttribute('dir', 'auto')
    const email = within(menu).getByText(EMAIL)
    expect(email).toHaveClass('text-xs', 'text-muted-foreground')
    expect(email).toHaveAttribute('dir', 'ltr')

    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['My settings', 'Sign out'])
    // A divider sits between the two actions.
    const [settings, signOut] = items
    const dividers = within(menu).getAllByRole('separator')
    expect(dividers.some((d) => precedes(settings, d) && precedes(d, signOut))).toBe(true)
  })

  // QA 2026-11-04 #17.6: the 220px menu truncates a long name or email; the whole of it on hover.
  it('gives the truncated name and email their full text as a tooltip', async () => {
    signInAs(NAME)
    renderTopbar()
    const menu = await openMenu()
    expect(within(menu).getByText(NAME)).toHaveAttribute('title', NAME)
    expect(within(menu).getByText(EMAIL)).toHaveAttribute('title', EMAIL)
  })

  it('sends My settings to the /settings hub', async () => {
    signInAs(NAME)
    renderTopbar()
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'My settings' }))
    expect(navigateMock).toHaveBeenCalledTimes(1)
    expect(navigateMock).toHaveBeenCalledWith({ to: '/settings' })
    expect(logoutMock).not.toHaveBeenCalled()
  })

  it('signs out from the destructive Sign out item, with no hand-rolled colour classes', async () => {
    signInAs(NAME)
    renderTopbar()
    await openMenu()
    const signOut = screen.getByRole('menuitem', { name: 'Sign out' })
    // The shared `destructive` item style (DropdownMenuItem), not a local
    // text-destructive that kept the neutral focus background.
    expect(signOut).toHaveClass('text-destructive', 'focus:bg-destructive/10', 'focus:text-destructive')
    expect(signOut).not.toHaveClass('focus:bg-accent')
    expect(screen.getByRole('menuitem', { name: 'My settings' })).not.toHaveClass('text-destructive')

    await userEvent.click(signOut)
    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('ships the account strings in both locales', () => {
    expect(enCommon.a11y.account_menu_named).toBe('Account: {{name}}')
    expect(arCommon.a11y.account_menu_named).toBe('الحساب: {{name}}')
    expect(enCommon.account).toEqual({ my_settings: 'My settings', sign_out: 'Sign out' })
    expect(arCommon.account).toEqual({ my_settings: 'إعداداتي', sign_out: 'تسجيل الخروج' })
  })

  it('names the account in Arabic with the name isolated', async () => {
    signInAs('أمل حداد')
    renderTopbar()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const avatar = screen.getByTestId('user-avatar-button')
      expect(avatar).toHaveAccessibleName('الحساب: ' + isolate('أمل حداد'))
      await userEvent.click(avatar)
      const menu = await screen.findByRole('menu')
      expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['إعداداتي', 'تسجيل الخروج'])
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  describe.each(AXE_MODES)('axe, %s', (mode) => {
    it('has no violations with the account menu open', async () => {
      signInAs(NAME)
      renderWithProviders(inMode(
        <ThemeProvider defaultMode="light">
          <AppTopbar onOpenMobileNav={() => {}} />
        </ThemeProvider>,
        mode,
      ))
      await userEvent.click(screen.getByTestId('user-avatar-button'))
      await screen.findByRole('menu')
      await expectNoAxeViolations(document.body)
    })
  })
})

describe('header copy', () => {
  it('ships header.home and header.search_documents in both locales', () => {
    expect(enCommon.header).toEqual({ home: 'Home', search_documents: 'Search documents…' })
    expect(arCommon.header).toEqual({ home: 'الرئيسية', search_documents: 'ابحث في المستندات…' })
  })
})
