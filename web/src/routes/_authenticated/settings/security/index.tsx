import { createFileRoute, redirect } from '@tanstack/react-router'

// The old account-and-security page is the Security section of My settings now: passkeys and
// sessions are its cards and rows. Old bookmarks land there.
export const Route = createFileRoute('/_authenticated/settings/security/')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { section: 'security' }, replace: true })
  },
})
