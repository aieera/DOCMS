import { createFileRoute, redirect } from '@tanstack/react-router'

// The old MFA page is the Security section of My settings now: its methods are the Other verification
// methods card, and old bookmarks land on the two-step row above it.
export const Route = createFileRoute('/_authenticated/settings/security/mfa')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { section: 'security' }, hash: 'two-step', replace: true })
  },
})
