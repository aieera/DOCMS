import { describe, expect, it } from 'vitest'
import { isRedirect } from '@tanstack/react-router'

import { Route as SecurityRoute } from '../_authenticated/settings/security/index'
import { Route as MfaRoute } from '../_authenticated/settings/security/mfa'

// The old pages are the Security section of My settings now: a bookmark lands there, and Back does
// not bounce through the old URL (PF-40).
type Options = { beforeLoad: () => unknown; component?: unknown }

function thrownBy(route: { options: unknown }): unknown {
  try {
    ;(route.options as Options).beforeLoad()
  } catch (error) {
    return error
  }
  return undefined
}

describe('/settings/security', () => {
  it('redirects to the section, replacing the entry', () => {
    const thrown = thrownBy(SecurityRoute)
    expect(isRedirect(thrown)).toBe(true)
    expect((thrown as { options: Record<string, unknown> }).options).toMatchObject({
      to: '/settings',
      search: { section: 'security' },
      replace: true,
    })
    expect((thrown as { options: Record<string, unknown> }).options.hash).toBeUndefined()
  })

  it('renders nothing of its own', () => {
    expect((SecurityRoute.options as Options).component).toBeUndefined()
  })
})

describe('/settings/security/mfa', () => {
  it('redirects to the two-step row, replacing the entry', () => {
    const thrown = thrownBy(MfaRoute)
    expect(isRedirect(thrown)).toBe(true)
    expect((thrown as { options: unknown }).options).toMatchObject({
      to: '/settings',
      search: { section: 'security' },
      hash: 'two-step',
      replace: true,
    })
  })

  it('renders nothing of its own', () => {
    expect((MfaRoute.options as Options).component).toBeUndefined()
  })
})
