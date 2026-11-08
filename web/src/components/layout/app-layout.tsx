import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { CommandPalette } from '@/components/ui/CommandPalette'
import { AppSidebar, MobileSidebar } from './app-sidebar'
import { AppTopbar } from './app-topbar'
import { useRailCollapsed, useRouteShell } from './route-shell'

// New canonical app shell. Composes the sidebar (desktop persistent
// + mobile drawer) and the sticky topbar around route content. The
// previous AppLayout.tsx is kept on disk so any direct imports still
// work, but all _authenticated routes flow through this one.
//
// A route can change the shell through `staticData` (route-shell.ts):
// `shell: 'bare'` drops the rail and header for a full-bleed page, `flush`
// drops the content padding for a page that owns its scroll.
//
// The command palette is mounted in both modes (the bare branch returns early,
// so it appears twice below): Ctrl/Cmd+K and `/` work on a bare page too, where
// there is no header trigger to open it.
export function AppLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common')
  const { shell, flush } = useRouteShell()
  const collapsed = useRailCollapsed()
  const [mobileOpen, setMobileOpen] = useState(false)
  const skipLink = (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:start-2 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-3 focus:py-1.5 focus:text-sm focus:text-background"
    >
      {t('a11y.skip_to_content')}
    </a>
  )

  if (shell === 'bare') {
    // Full-bleed escape: no rail, no header, no padding. The route draws its own
    // header and owns the whole viewport (it scrolls inside `main`).
    return (
      <>
        {skipLink}
        <CommandPalette />
        <main id="main-content" className="h-dvh overflow-auto bg-background">
          {children}
        </main>
      </>
    )
  }

  return (
    // h-dvh (not min-h-screen): the shell owns exactly one viewport and
    // `main` below is the single scroll container. Pages that manage
    // their own internal scrolling (e.g. the workspace file browser)
    // get a bounded height at every zoom level instead of growing the
    // body and sprouting a second scrollbar.
    <div className="relative isolate h-dvh bg-background text-foreground">
      {skipLink}
      <AppSidebar />
      <MobileSidebar open={mobileOpen} onOpenChange={setMobileOpen} />
      <CommandPalette />
      <div
        className={cn(
          // Single soft canvas behind the rail, topbar, and content —
          // no separate backdrop/panel treatment.
          'flex h-full flex-col bg-background transition-[padding] duration-200 ease-out motion-reduce:transition-none',
          // The sidebar is hidden below the shell breakpoint (801px); from
          // it up we reserve space for it (240px, or 64px collapsed) so the
          // content doesn't slide under the panel.
          collapsed ? 'shell:ps-16' : 'shell:ps-60',
        )}
      >
        <AppTopbar onOpenMobileNav={() => setMobileOpen(true)} />
        <main
          id="main-content"
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background',
            // A flush page owns its scroll from the shell breakpoint up; below
            // it the page scrolls in `main` as usual.
            flush && 'shell:overflow-hidden',
          )}
        >
          {flush ? children : <div className="flex w-full flex-1 flex-col p-4 shell:p-6">{children}</div>}
        </main>
      </div>
    </div>
  )
}
