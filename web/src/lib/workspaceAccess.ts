import type { Workspace } from '@/types/api'

// Who can reach a workspace, and how much of the library each one holds.
//
// The gateway serialises proto int64 counts (`document_count`, `member_count`,
// `shared_with_count`) as JSON *strings* while the TS types say number. Every
// read here goes through Number(): `"3" + "1"` is "31", and `"1" === 1` is
// false (the meta row used to read "1 members" for that reason).

const toCount = (v: unknown): number | undefined => {
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/**
 * How many people other than the creator can reach the workspace. Uses the
 * explicit `shared_with_count` (members plus active grants) when the response
 * carries one. Older responses only have `member_count`, which includes the
 * auto-enrolled creator, so one is taken off (members default to 1).
 */
export function workspaceSharedCount(ws: {
  shared_with_count?: number | string
  member_count?: number | string
}): number {
  return toCount(ws.shared_with_count) ?? Math.max(0, (toCount(ws.member_count) ?? 1) - 1)
}

/** Shared means someone besides the creator has access; `member_count` alone never says so. */
export function isSharedWorkspace(ws: {
  shared_with_count?: number | string
  member_count?: number | string
}): boolean {
  return workspaceSharedCount(ws) > 0
}

/**
 * Each workspace's rounded percentage of the documents across `list` (the
 * workspaces this user can see). Every share is 0 when the library is empty.
 */
export function workspaceShares(list: Workspace[]): Map<string, number> {
  const docs = (w: Workspace) => toCount(w.document_count) ?? 0
  const total = list.reduce((sum, w) => sum + docs(w), 0)
  return new Map(list.map((w) => [w.id, total > 0 ? Math.round((docs(w) / total) * 100) : 0]))
}
