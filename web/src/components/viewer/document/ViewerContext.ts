// What every part of the document viewer reads (deviation 2): the document, what its type
// supports, the view state, what the signed-in user may do with it, and the measured widths. The
// provider is built once, in `DocumentViewer`; the header, toolbar, canvas and inspector read it
// with `useViewer()` instead of taking a dozen props each.
//
// A `.ts` file on purpose (PF-23): the provider is written with `createElement`, so the file
// exports a component, a hook and a helper without tripping `react-refresh/only-export-components`.
import { createContext, createElement, useContext, type ReactNode } from 'react'

import { isLegalHold } from '@/lib/lifecycle'
import type { YDocStatus } from '@/lib/useYDoc'
import type { Document } from '@/types/api'

import type { TypeCaps, WatermarkInfo } from './typeCaps'
import type { ViewerState } from './useViewerState'
import type { ViewerCopy, ViewerMode, ViewerTab } from './viewerSearch'

/** Who else has this document open: one connection per viewer (PF-12), read by every presence strip. */
export interface ViewerPresenceInfo {
  /** The live connection's state; `null` until there is one. */
  status: YDocStatus | null
  /** Other people only: one entry per user id, the signed-in user left out. */
  peers: { id: string; name: string }[]
}

/** How Quick look hosts the viewer: a dialog over another page. */
export interface ViewerEmbedding {
  onClose(): void
  /**
   * The viewer hands the dialog, while it shows a document, what its own ways out (Escape, a click
   * outside) ask first, and `null` when it stops. The guard returns true when it took the close over
   * (regions pending: it asks, and closes on Discard), false when the dialog may close at once.
   */
  setLeaveGuard?(guard: ((close: () => void) => boolean) | null): void
}

export interface ViewerContextValue {
  doc: Document
  documentId: string
  workspaceId: string
  workspaceName?: string
  /** The version being shown; absent for a document with no uploaded file. */
  versionId?: string
  caps: TypeCaps
  state: ViewerState
  /**
   * The only way to change mode (PF-10). Entering redaction opens the Compliance tab; leaving it
   * with drawn regions asks first (Task 13 installs the guard), so nothing calls `state.set({ mode })`.
   * Built with `makeRequestMode(state.set)` (useViewerState.ts).
   */
  requestMode(next: ViewerMode): void
  /**
   * Opens the inspector on `tab` (`showTabPatch`): the one way to show a tab on someone's behalf (a
   * badge, a link, a toast). Where the inspector is stacked under the page, it is scrolled into view.
   */
  showTab(tab: ViewerTab): void
  /** The copy actually shown: `resolveCopy(state.copy, wm)`; `null` while the watermark status loads. */
  copy: ViewerCopy | null
  /** Owner, admin or compliance officer: the roles that manage a document today. */
  isManager: boolean
  canEdit: boolean
  canShare: boolean
  canDelete: boolean
  /** Under legal hold (`isLegalHold(doc.lifecycle_state)`, PF-19): frozen. */
  onHold: boolean
  wm: WatermarkInfo
  presence: ViewerPresenceInfo
  /** The width of the viewer's root, and of its central section (the toolbar's room). */
  rootWidth: number
  sectionWidth: number
  /** Set when the viewer is a dialog over another page (Quick look). Its `onClose` is guarded. */
  embedded?: ViewerEmbedding
  /** The inspector hands its element here, so `showTab` can bring it into view when stacked. */
  attachInspector(element: HTMLElement | null): void
}

const ViewerContext = createContext<ViewerContextValue | null>(null)

export function ViewerProvider({ value, children }: { value: ViewerContextValue; children?: ReactNode }) {
  return createElement(ViewerContext.Provider, { value }, children)
}

export function useViewer(): ViewerContextValue {
  const value = useContext(ViewerContext)
  if (!value) throw new Error('useViewer must be used inside a ViewerProvider')
  return value
}

/** Managers are `owner | admin | compliance_officer` — today's gate for the manage-only actions. */
export function isManagerRole(role?: string | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'compliance_officer'
}

export type ViewerAccess = Pick<ViewerContextValue, 'isManager' | 'canEdit' | 'canShare' | 'canDelete' | 'onHold'>

/**
 * Whether the signed-in user may re-run, reprocess or correct OCR on the document: the server's gate,
 * all of it (services/document: ocr_handler.go `rerun` and `correct`, processing_handler.go
 * `reprocess`, one rule for the three).
 *   - The role owner, admin or compliance_officer, checked first (403; re-OCR is expensive). That set
 *     is exactly `isManagerRole`'s, so `isManager` carries it; ViewerContext.test pins the set.
 *   - Edit on the document (403).
 *   - No legal hold (423).
 * Only then does the viewer offer a re-run, or a sentence that tells the reader to use one; everyone
 * else reads what happened. (A hold placed through the compliance API binds the document without
 * changing its lifecycle state, so `onHold` cannot see it: the server still answers 423 there.)
 */
export function canRerunOcr(access: Pick<ViewerAccess, 'isManager' | 'canEdit' | 'onHold'>): boolean {
  return access.isManager && access.canEdit && !access.onHold
}

/** `canRerunOcr` for the viewer the caller is in, and false outside one: nobody to act for. */
export function useCanRerunOcr(): boolean {
  const value = useContext(ViewerContext)
  return value ? canRerunOcr(value) : false
}

/**
 * What the signed-in user may do with `doc`, as `DocumentViewer` and the test helper both derive it.
 * A permission the server did not send means allowed (the server enforces; the UI only hides what
 * it knows is off). The hold is `isLegalHold` (PF-19), so both wire shapes of the state count.
 */
export function deriveViewerAccess(
  doc: Pick<Document, 'permissions' | 'lifecycle_state'>,
  role?: string | null,
): ViewerAccess {
  return {
    isManager: isManagerRole(role),
    canEdit: doc.permissions?.can_edit !== false,
    canShare: doc.permissions?.can_share !== false,
    canDelete: doc.permissions?.can_delete !== false,
    onHold: isLegalHold(doc.lifecycle_state),
  }
}
