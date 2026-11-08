import { toast } from 'sonner'

import i18n from '@/i18n'

// notify — the typed face of sonner for the redesigned screens (spec §6.25).
// A thin wrapper: the toast stays a sonner toast, so the `toast.*` calls
// already spread through the app keep working next to it. What it adds is
// the two things a toast has needed by hand until now:
//   * `undo`   — an inverse call offered in the action slot. Its failure is
//                reported here, so no call site writes its own catch.
//   * `action` — a plain button in the same slot for a forward step that
//                undoes nothing (e.g. Restore's "Open").
// A toast carries one or the other, never both: the union makes asking for
// both a type error instead of a convention.
export type NotifyOpts = {
  description?: string
  duration?: number
  /** A fixed id: a repeat replaces the toast on screen instead of stacking under it. */
  id?: string
} & (
  | { undo?: { onUndo: () => void | Promise<void>; label?: string }; action?: never }
  | { action?: { label: string; onClick: () => void }; undo?: never }
)

type Kind = 'success' | 'error' | 'info' | 'warning'

// Long enough to read and reach for the button; sonner pauses the timer while
// the pointer or focus is on the toast.
const DEFAULT_DURATION_MS = 4000
const ACTION_DURATION_MS = 8000

// Runs the inverse call and reports its outcome. onUndo is invoked
// synchronously on the click; a rejection and a synchronous throw both end in
// the same error toast. That toast is raised with the message alone, so it
// has no Undo of its own and a failing undo cannot recurse.
async function runUndo(onUndo: () => void | Promise<void>): Promise<void> {
  try {
    await onUndo()
  } catch {
    toast.error(i18n.t('notify.undo_failed'))
  }
}

function show(kind: Kind, message: string, opts: NotifyOpts = {}): string | number {
  const { description, duration, undo, action, id } = opts
  return toast[kind](message, {
    id,
    description,
    duration: duration ?? (undo || action ? ACTION_DURATION_MS : DEFAULT_DURATION_MS),
    action: undo
      ? { label: undo.label ?? i18n.t('notify.undo'), onClick: () => { void runUndo(undo.onUndo) } }
      : action,
  })
}

export const notify = {
  success: (message: string, opts?: NotifyOpts) => show('success', message, opts),
  error: (message: string, opts?: NotifyOpts) => show('error', message, opts),
  info: (message: string, opts?: NotifyOpts) => show('info', message, opts),
  warning: (message: string, opts?: NotifyOpts) => show('warning', message, opts),
}
