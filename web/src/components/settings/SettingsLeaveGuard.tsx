import { useCallback, useLayoutEffect, useRef } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { focusIsLost } from '@/lib/focusIsLost'
import { useAuthStore } from '@/store/authStore'

import { codesStepHeld } from './security/useCodesStepGuard'

type Where = { pathname: string }

interface SettingsLeaveGuardProps {
  dirty: boolean
  /** Stay closed the dialog and focus had nowhere to go back to. */
  onFocusLost: () => void
}

/**
 * Leaving My settings with a draft: a route change asks here, closing or reloading the tab gets the
 * browser's prompt. A change of section keeps the path, so it never asks.
 *
 * Nothing asks once the session is gone. Sign-out and `endSession` clear the store and then navigate
 * the hard way: a prompt there would come after the session was revoked, and Stay would leave a dead
 * page (PF-20). Nothing asks while a dialog holds recovery codes either: that blocker refuses the
 * navigation anyway, so Leave would not leave, and the draft is still there after Finish.
 */
export function SettingsLeaveGuard({ dirty, onFocusLost }: SettingsLeaveGuardProps) {
  const { t } = useTranslation('common')
  const live = useRef(dirty)
  useLayoutEffect(() => {
    live.current = dirty
  })
  // Both stable, so the router keeps one blocker for the life of the page (the pattern of
  // useRedactionGuard).
  const armed = useCallback(
    () => live.current && useAuthStore.getState().isAuthenticated && !codesStepHeld(),
    [],
  )
  const shouldBlockFn = useCallback(
    ({ current, next }: { current: Where; next: Where }) => armed() && next.pathname !== current.pathname,
    [armed],
  )
  const blocker = useBlocker({ shouldBlockFn, enableBeforeUnload: armed, withResolver: true })

  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open && blocker.status === 'blocked') blocker.reset()
      }}
      title={t('unsaved.leave_title')}
      description={t('unsaved.leave_body')}
      confirmLabel={t('unsaved.leave')}
      cancelLabel={t('unsaved.stay')}
      destructive
      onConfirm={() => {
        if (blocker.status === 'blocked') blocker.proceed()
      }}
      // The dialog hands focus back to what had it, which is `<body>` after Back from the browser's
      // own button. This runs just before that; the microtask runs just after.
      onCloseAutoFocus={() => {
        queueMicrotask(() => {
          if (focusIsLost()) onFocusLost()
        })
      }}
    />
  )
}
