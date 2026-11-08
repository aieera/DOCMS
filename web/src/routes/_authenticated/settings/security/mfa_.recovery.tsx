import { createFileRoute, redirect } from '@tanstack/react-router'

// Recovery codes moved to the Security section of My settings. Old bookmarks land on the row.
// DEF-01: new codes come from POST /auth/mfa/recovery-codes (RecoveryCodesDialog), never /auth/mfa/setup.
export const Route = createFileRoute('/_authenticated/settings/security/mfa_/recovery')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', search: { section: 'security' }, hash: 'recovery-codes', replace: true })
  },
})
