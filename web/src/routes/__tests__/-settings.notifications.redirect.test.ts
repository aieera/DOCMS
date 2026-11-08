import { describe, expect, it } from 'vitest'
import { isRedirect } from '@tanstack/react-router'

import { Route } from '../_authenticated/settings/notifications'

// The old page is the Notifications section of My settings: a bookmark lands there, and Back does
// not bounce through the old URL (PF-40).
const opts = Route.options as unknown as { beforeLoad: () => unknown; component?: unknown }

describe('/settings/notifications', () => {
  it('redirects to the section, replacing the entry', () => {
    let thrown: unknown
    try {
      opts.beforeLoad()
    } catch (error) {
      thrown = error
    }
    expect(isRedirect(thrown)).toBe(true)
    expect((thrown as { options: unknown }).options).toMatchObject({
      to: '/settings',
      search: { section: 'notifications' },
      replace: true,
    })
  })

  it('renders nothing of its own', () => {
    expect(opts.component).toBeUndefined()
  })
})
