// Submit for approval (spec §6.1), the parts that are plain functions (PF-23): which button the
// header shows. What a refused lifecycle change or redaction says lives in `lib/refusals` (B-M8:
// one "refused because held" rule for the viewer, the records controls and the Trash page); it is
// re-exported here for the Submit dialog.
import { normalizeLifecycleState } from '@/lib/lifecycle'

export { lifecycleErrorMessage, redactionErrorMessage } from '@/lib/refusals'

export type SubmitButtonState = 'submit' | 'submitted' | 'hidden'

/**
 * The header's Submit for approval button: `submit` for a draft that has a file, that the user may
 * edit and that is not held (what the server's `submit_for_review` needs); `submitted` while it is
 * in review; `hidden` otherwise. The state arrives in either wire shape (`LIFECYCLE_STATE_DRAFT`).
 */
export function submitButtonState(o: {
  lifecycle: string | null | undefined
  hasVersion: boolean
  canEdit: boolean
  onHold: boolean
}): SubmitButtonState {
  const state = normalizeLifecycleState(o.lifecycle)
  if (state === 'in_review') return 'submitted'
  if (state === 'draft' && o.hasVersion && o.canEdit && !o.onHold) return 'submit'
  return 'hidden'
}
