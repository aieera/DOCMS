import type { QueryClient } from '@tanstack/react-query'

import type { EnrolledMethod, MFAMethod } from '@/api/mfa'

/** The key of `GET /auth/mfa/methods` the Security cards and dialogs read. */
export const METHODS_KEY = ['mfa', 'methods']

// Kinds whose last row has a removal on its way, per query client (one per page), so a dialog of one
// card sees what another card started. Read when a dialog draws: no card re-renders on a change here.
const leaving = new WeakMap<QueryClient, Set<MFAMethod>>()

/** A removal of the last row of `kind` started (`on`) or ended: until it ends, that kind is no way in. */
export function setLeaving(qc: QueryClient, kind: MFAMethod, on: boolean): void {
  const kinds = leaving.get(qc) ?? new Set<MFAMethod>()
  if (on) kinds.add(kind)
  else kinds.delete(kind)
  leaving.set(qc, kinds)
}

export function leavingKinds(qc: QueryClient): readonly MFAMethod[] {
  return [...(leaving.get(qc) ?? [])]
}

/** A factor the server confirmed is gone leaves the shared list at once, not on the next read (C M-1). */
export function dropMethod(qc: QueryClient, kind: MFAMethod): void {
  qc.setQueryData<EnrolledMethod[]>(METHODS_KEY, (rows) => rows?.filter((m) => m.method !== kind))
}

/**
 * Whether removing every `kind` leaves this user no way to confirm a sign-in. Under a `required`
 * policy, sign-in refuses a user with no method and two-step off (login.go:157-166), and nothing in
 * the product puts a factor back. One warning too many beats a lockout, so:
 * - a list that hasn't been read, or whose last read failed (pass `undefined`), counts as nothing left;
 * - push doesn't count: no client can finish a push sign-in (ADR 0122);
 * - two-step counts only while the store says it is on AND the list still has it: the store is read
 *   once per page, and another tab may have turned it off since;
 * - a kind in `leaving` is on its way out.
 */
export function leavesNoFactor(
  methods: readonly EnrolledMethod[] | undefined,
  twoStepOn: boolean,
  kind: MFAMethod,
  leaving: readonly MFAMethod[] = [],
): boolean {
  if (!methods) return true
  return !methods.some(
    (m) =>
      m.method !== kind &&
      m.method !== 'push' &&
      !leaving.includes(m.method) &&
      (m.method !== 'totp' || twoStepOn),
  )
}
