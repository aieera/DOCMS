import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { DirectionRoot } from '@/components/layout/direction-root'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { AppToaster } from '@/components/ui/AppToaster'
import { routeTree } from './routeTree.gen'
// ADR 0106 — must run BEFORE first React render so the very first
// paint already has dir/lang stamped on <html>. Importing for side
// effects + awaiting initI18n() inside the bootstrap below.
import { initI18n } from '@/i18n'
import { registerNumberFormat } from '@/i18n/number-format'
import './styles/globals.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1 },
  },
})

// Route-transition pending UI. Rendered in place of the destination
// route's content while its lazy bundle + loader resolve — crucially
// it renders *inside* the persisted _authenticated layout, so the
// sidebar/topbar stay put instead of the whole screen going blank.
function RoutePending() {
  return (
    <div className="flex h-full min-h-[40vh] w-full items-center justify-center p-8">
      <div
        className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground"
        role="status"
        aria-label="Loading"
      />
    </div>
  )
}

const router = createRouter({
  routeTree,
  // Preload the target route's bundle + loader on link hover/focus so
  // navigation usually has nothing left to fetch — the single biggest
  // win against the multi-second blank transitions. React Query still
  // owns data freshness, so don't let the router cache preloaded data.
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  // Show the spinner quickly once a transition is actually in flight,
  // but hold it briefly so fast loads don't flash it.
  defaultPendingComponent: RoutePending,
  defaultPendingMs: 150,
  defaultPendingMinMs: 300,
})

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}

// Minimal pre-router fallback. Renders during the brief window
// between `createRoot` and i18n's first namespace bundle resolving
// — and any time a lazy route bundle is in flight. Lives inline
// (not a real component import) so it's still SSR-safe and never
// holds a translated string itself.
function LoadingScreen() {
  return (
    <div className="flex h-screen items-center justify-center bg-background text-sm text-muted-foreground">
      Loading…
    </div>
  )
}

// Kick off i18n first so the first paint already has dir/lang.
// initI18n's promise resolves on first-namespace load; we await it
// then mount. Errors don't block — a CDN miss on /locales/en/common.json
// should still let the app boot in keys-as-fallback mode.
initI18n()
  // Plural counts print through formatNumber ({{count, number}}); see number-format.ts.
  .then((t) => {
    registerNumberFormat()
    return t
  })
  .catch((err) => {
    console.warn('i18n init failed; falling back to keys-as-strings', err)
  })
  .finally(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <ThemeProvider>
          <QueryClientProvider client={queryClient}>
            {/* Radix primitives follow the locale's direction from here
                down (router and toaster included). */}
            <DirectionRoot>
              {/* Route-level Suspense. Distinct from i18n's
                  useSuspense=false; this catches TanStack Router lazy
                  bundles + any future React.lazy() splits. */}
              <Suspense fallback={<LoadingScreen />}>
                <RouterProvider router={router} />
              </Suspense>
              <AppToaster />
            </DirectionRoot>
          </QueryClientProvider>
        </ThemeProvider>
      </React.StrictMode>,
    )
  })
