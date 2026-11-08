// /accept-invite on a real router, for `-accept-invite*.test.tsx`. Not a test file (the `-` prefix
// keeps it out of the route tree, the name out of the test glob). Each test file keeps its own mocks
// of the router and `@/api/auth`: they are hoisted per file and run before this module loads the route.
import { fireEvent, screen } from '@testing-library/react'

import type { AxeMode } from '@/test/axe'
import { Route } from '../accept-invite'
import { renderAuthRoute } from './-authRoute'

export const LINK = '/accept-invite?tenant=acme&token=inv-token'
// services/auth/internal/handler/endpoints.go:81-87
export const ACTIVATED = {
  user_id: '019a5c1e-0000-7000-8000-000000000001',
  email: 'new@acme.test',
  display_name: 'New Person',
  tenant_id: '019a5c1e-0000-7000-8000-000000000002',
  tenant_slug: 'acme',
}

export const open = (path = LINK, mode?: AxeMode) => renderAuthRoute(Route, '/accept-invite', path, { mode })
export const activateButton = () => screen.getByRole('button', { name: /Activate account/ })
export const activate = () => fireEvent.click(activateButton())
