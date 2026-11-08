import type { ReactNode } from 'react'

// Controls whose backend does not exist yet (spec SP1 §9.4). A control without
// backend support is not rendered (hidden, not disabled: disabled reads as "not
// allowed for you"), and copy that would mention it is left out. Every case is
// a key here, named `<area>.<feature>`, never an ad-hoc boolean or env check.
//
// Every `enabled: false` key names a backlog id that appears in
// docs/superpowers/specs/redesign-backend-backlog.md (capabilities.test.ts
// checks it). Shipping the backend flips the key in the same PR that wires the
// client. Role gating is separate (`roles` on nav items, route guards), and so
// is deployment configuration (VITE_TERMS_URL and friends).
export const CAPABILITIES = {
  // SP2 list pages (Trash, Shared with me, Workspaces, Tasks).
  // Trash: the purge-countdown line on each deleted item.
  'trash.purgeCountdown': { enabled: false, backlog: 'BB-201' },
  // Trash: members see their own deleted folders (non-admin folder rows; needs BB-202).
  'trash.memberFolders': { enabled: false, backlog: 'BB-202' },
  // Trash: members can permanently delete the items they deleted themselves (deleter only; needs BB-203).
  'trash.memberPurge': { enabled: false, backlog: 'BB-203' },
  // Shared with me: the Workspaces segment (needs the BB-204 feed).
  'shared.workspaces': { enabled: false, backlog: 'BB-204' },
  // Shared with me: the "new" badge on unseen shares.
  'shared.newBadge': { enabled: false, backlog: 'BB-205' },
  // Shared with me: per-row actions menu.
  'shared.rowActions': { enabled: false, backlog: 'BB-206' },
  // Workspaces: invitations that are pending for the caller.
  'workspaces.invitations': { enabled: false, backlog: 'BB-207' },
  // Tasks: the "All" filter (BB-210, delivered by the DEF-03 fix).
  'tasks.allFilter': { enabled: true, backlog: 'BB-210' },
  // Workspaces: the "N empty folders - Clean up" line (BB-214, delivered by fix/qa-b4: the service
  // no longer lists a workspace's root folder as empty, so the cleanup cannot trash a Root).
  'workspaces.emptyFolderCleanup': { enabled: true, backlog: 'BB-214' },

  // SP3 workspace explorer (the files page).
  // Download several files or folders as one .zip.
  'files.zipDownload': { enabled: false, backlog: 'BB-301' },
  // Status bar: the workspace's total size.
  'files.workspaceSize': { enabled: false, backlog: 'BB-302' },
  // Folder size, descendant counts, and folder sizes in a selection.
  'files.folderSize': { enabled: false, backlog: 'BB-303' },
  // A sortable Type column (server-side sort by file type).
  'files.sortByType': { enabled: false, backlog: 'BB-304' },
  // The "AI suggestion waiting" marker on rows and tiles.
  'files.rowSuggestionFlag': { enabled: false, backlog: 'BB-305' },
  // Page count and image dimensions in the meta line and properties.
  'files.pageInfo': { enabled: false, backlog: 'BB-306' },

  // SP4 document viewer.
  // Page previews, zoom and thumbnails for Office files (needs browser-reachable page images).
  'viewer.officePreview': { enabled: false, backlog: 'BB-406' },
  // Draw area and Find & redact on rotated or cropped PDF pages (needs normalised coordinates).
  'viewer.redactRotatedPages': { enabled: false, backlog: 'BB-403' },
  // Redaction mode's own Draw area, Find & redact and Apply (`POST /redact`). Off until DEF-14: the
  // server leaves the original of such a redaction downloadable, watermark-readable and restorable
  // (its source version is not registered as a redaction source), so the UI would claim a
  // protection it does not give. The review queue's Apply is unaffected.
  'viewer.drawnRedaction': { enabled: false, backlog: 'BB-410' },

  // SP5 knowledge pages (Ask, Clauses, Reports). Each is a control or section whose backend is not
  // built yet; BB-508 (history beyond 30) lifts a note and has no control, so it has no key.
  // Ask: "Helpful / Not helpful" under an answer.
  'ask.feedback': { enabled: false, backlog: 'BB-501' },
  // Clauses: the Categories nav group, the category badge and the dialog field.
  'clauses.category': { enabled: false, backlog: 'BB-502' },
  // Clauses: the Fallback position section of the detail pane (dialog fields, lead sentence).
  'clauses.fallback': { enabled: false, backlog: 'BB-503' },
  // Clauses: the Guidance section of the detail pane.
  'clauses.guidance': { enabled: false, backlog: 'BB-503' },
  // Clauses: "Used in N" on rows and the "Most used" sort.
  'clauses.usageCount': { enabled: false, backlog: 'BB-504' },
  // Clauses: "by {name}" after Updated and Approved.
  'clauses.updatedBy': { enabled: false, backlog: 'BB-505' },
  // Clauses: "Insert into a document".
  'clauses.insert': { enabled: false, backlog: 'BB-506' },
  // Clauses: the "In review" status and the "Needs review" segment.
  'clauses.inReview': { enabled: false, backlog: 'BB-507' },
  // Reports: scheduling the Overview as a report.
  'reports.scheduleOverview': { enabled: false, backlog: 'BB-509' },

  // SP6 sign-in and My settings. BB-608 (new recovery codes) was delivered by DEF-01, and BB-612
  // (true matrix defaults) and BB-613 (every channel off) lift a note and hide nothing, so none of
  // the three has a key.
  // Sign-in: "Email me a sign-in link" and its "Check your email" step.
  'auth.magicLink': { enabled: false, backlog: 'BB-601' },
  // Sign-in: the "Keep me signed in on this device" checkbox.
  'auth.rememberMe': { enabled: false, backlog: 'BB-602' },
  // Sign-in: the SSO button without an SSO link (discovery by tenant).
  'auth.ssoDiscovery': { enabled: false, backlog: 'BB-603' },
  // Forgot and reset password forms (the reset email is not sent yet).
  'auth.passwordReset': { enabled: false, backlog: 'BB-604' },
  // Profile: editable name and job title.
  'profile.edit': { enabled: false, backlog: 'BB-605' },
  // Profile: Upload photo and Remove photo.
  'profile.avatar': { enabled: false, backlog: 'BB-606' },
  // Security: the Password row (change password while signed in).
  'security.changePassword': { enabled: false, backlog: 'BB-607' },
  // Preferences: "Start in" (needs the per-user preferences row).
  'preferences.startIn': { enabled: false, backlog: 'BB-609' },
  // Notifications: the AI tag suggestions row of the matrix.
  'notifications.aiTagSuggestions': { enabled: false, backlog: 'BB-610' },
  // Notifications: the weekly summary row of the matrix.
  'notifications.weeklySummary': { enabled: false, backlog: 'BB-611' },
} as const satisfies Record<string, { enabled: boolean; backlog?: string }>

export type Capability = keyof typeof CAPABILITIES

// The lookup goes through a widened view on purpose: `Capability` is the typed
// union of the map's keys, but a key the map does not know must still read as
// hidden at runtime, so `can()` indexes the widened record and treats a miss as off.
const widened: Record<string, { enabled: boolean; backlog?: string }> = CAPABILITIES

export function can(cap: Capability): boolean {
  return widened[cap]?.enabled === true
}

// Not a component on purpose (no JSX, so it also works in plain .ts files):
// returns `children` when the capability is on, else `fallback ?? null`.
export function Capable(p: { cap: Capability; children: ReactNode; fallback?: ReactNode }): ReactNode {
  return can(p.cap) ? p.children : (p.fallback ?? null)
}
