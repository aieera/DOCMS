// How a failed workspace (or folder) request reads to the page (BUG-07): terminal, so the
// page shows the "no access" or "not found" state, or transient, so it keeps rendering and the
// request's own retry applies. Moved verbatim from the workspace route; the route re-exports
// `workspaceFailureKind` and `WorkspaceFailureKind`.

export type WorkspaceFailureKind = 'not-found' | 'forbidden'

/** 400 covers the invalid-uuid case: the backend rejects a malformed
 *  workspace id with INVALID_ARGUMENT long before it looks anything up,
 *  which for a URL the user opened means exactly "no such workspace". */
export function isMissingWorkspace(err: unknown): boolean {
  const status = (err as { response?: { status?: number } } | null)?.response?.status
  return status === 400 || status === 403 || status === 404
}

export function workspaceFailureKind(err: unknown): WorkspaceFailureKind | null {
  if (!err) return null
  const status = (err as { response?: { status?: number } }).response?.status
  if (status === 403) return 'forbidden'
  if (status === 400 || status === 404) return 'not-found'
  // Anything else (5xx, network) is transient — keep rendering the page
  // so its own retry/refetch paths still apply.
  return null
}
