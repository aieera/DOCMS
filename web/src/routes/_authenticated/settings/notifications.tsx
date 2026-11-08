import { createFileRoute, redirect } from '@tanstack/react-router'

// The old page is the Notifications section of My settings now: bookmarks land there.
export const Route = createFileRoute('/_authenticated/settings/notifications')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { section: 'notifications' }, replace: true })
  },
})
