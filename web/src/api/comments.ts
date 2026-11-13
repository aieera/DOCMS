// ADR 0066 — comments + reactions client.
import type { CallOptions } from './callOptions'
import { api } from './client'

export interface Comment {
  tenant_id: string
  id: string
  document_id: string
  version_id?: string | null
  parent_comment_id?: string | null
  author_id: string
  body: string
  is_resolved: boolean
  resolved_by?: string | null
  resolved_at?: string | null
  created_at: string
  updated_at: string
  deleted_at?: string | null
}

export interface ReactionAggregate {
  emoji: string
  count: number
  users: string[]
}

export async function listComments(documentId: string, includeResolved = false): Promise<Comment[]> {
  const params = includeResolved ? { include_resolved: 'true' } : {}
  const { data } = await api.get<Comment[]>(`/documents/${documentId}/comments`, { params })
  return data ?? []
}

// `suppressErrorToast` (client-side only) on the calls below: the comments panel reports a failed
// action itself (its own toast, in the catalogue's words), so the client's generic toast would be a
// second message for the same failure. The request is unchanged.

export async function createComment(documentId: string, body: string, versionId?: string, opts?: CallOptions): Promise<Comment> {
  const { data } = await api.post<Comment>(
    `/documents/${documentId}/comments`,
    { body, version_id: versionId },
    opts as Parameters<typeof api.post>[2],
  )
  return data
}

export async function replyToComment(parentId: string, body: string, opts?: CallOptions): Promise<Comment> {
  const { data } = await api.post<Comment>(`/comments/${parentId}/replies`, { body }, opts as Parameters<typeof api.post>[2])
  return data
}

export async function updateComment(id: string, body: string): Promise<Comment> {
  const { data } = await api.patch<Comment>(`/comments/${id}`, { body })
  return data
}

export async function deleteComment(id: string, opts?: CallOptions): Promise<void> {
  await api.delete(`/comments/${id}`, opts as Parameters<typeof api.delete>[1])
}

export async function resolveComment(id: string, opts?: CallOptions): Promise<void> {
  await api.post(`/comments/${id}/resolve`, undefined, opts as Parameters<typeof api.post>[2])
}

export async function unresolveComment(id: string, opts?: CallOptions): Promise<void> {
  await api.post(`/comments/${id}/unresolve`, undefined, opts as Parameters<typeof api.post>[2])
}

export async function addReaction(commentId: string, emoji: string, opts?: CallOptions): Promise<void> {
  await api.post(`/comments/${commentId}/reactions`, { emoji }, opts as Parameters<typeof api.post>[2])
}

export async function removeReaction(commentId: string, emoji: string, opts?: CallOptions): Promise<void> {
  await api.delete(`/comments/${commentId}/reactions`, { data: { emoji }, ...opts })
}

export async function listReactions(commentId: string): Promise<ReactionAggregate[]> {
  const { data } = await api.get<ReactionAggregate[]>(`/comments/${commentId}/reactions`)
  return data ?? []
}

// ---- @mention helpers ----------------------------------------------------

// Wire format: @[Display Name](user-uuid). The backend's mentionRE
// matches exactly this shape.
export function mentionToken(displayName: string, userId: string): string {
  return `@[${displayName}](${userId})`
}

// Render a body with mentions formatted nicely. Returns an array of
// { text, user_id? } so callers can decide how to render mentions
// (link to the user, highlight, etc.).
export interface BodySegment {
  text: string
  userId?: string
}

const MENTION_RE = /@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)/g

// ---- composer: what the person edits vs. what is posted -------------------
//
// The composer's value (and what is POSTed) is the wire string, but the person edits the readable
// form: "@Alice" in place of "@[Alice](uuid)". wireToDisplay / displayToWire convert at the
// textarea's edge; mentionsIn says who is mentioned in the wire string, which is what turns an
// "@Alice" in the edited text back into a token. Edit a mention's name and it is plain text again.

/** The wire string as the person sees and edits it: every mention as "@name". */
export function wireToDisplay(wire: string): string {
  return wire.replace(MENTION_RE, (_m, name: string) => '@' + name)
}

/** Who a wire string mentions: display name → user id (the first one, if a name repeats). */
export function mentionsIn(wire: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of wire.matchAll(MENTION_RE)) if (!out.has(m[1])) out.set(m[1], m[2])
  return out
}

// A letter, mark or digit of any script: what, straight after a name, means the name goes on
// ("@Al" is not "@Alice"). Punctuation does not, so "@Alice." is still Alice.
const NAME_CHAR = /[\p{L}\p{M}\p{N}]/u

/**
 * The edited text back to the wire string: each "@name" of a known mention becomes its token.
 * Longest name first, so "@Al Smith" is not read as "@Al" followed by " Smith".
 */
export function displayToWire(display: string, mentions: ReadonlyMap<string, string>): string {
  if (mentions.size === 0 || !display.includes('@')) return display
  const names = [...mentions.keys()].sort((a, b) => b.length - a.length)
  let out = ''
  let i = 0
  while (i < display.length) {
    if (display[i] === '@') {
      const name = names.find((n) => {
        if (!display.startsWith(n, i + 1)) return false
        const next = display.slice(i + 1 + n.length).codePointAt(0)
        return next === undefined || !NAME_CHAR.test(String.fromCodePoint(next))
      })
      if (name !== undefined) {
        out += mentionToken(name, mentions.get(name) as string)
        i += 1 + name.length
        continue
      }
    }
    out += display[i]
    i += 1
  }
  return out
}

export interface MentionableUser {
  id: string
  /** What the mention reads as: the display name, or the email when there is none. */
  name: string
  email: string
}

/**
 * Picks `user` for the "@query" that ends at `caret` (an index into the readable text), and returns
 * the new wire string. A second person who shares a name with someone already mentioned is
 * labelled by email, so every "@name" in the text means one person.
 */
export function insertMention(wire: string, caret: number, atEnd: RegExp, user: MentionableUser): string {
  const mentions = mentionsIn(wire)
  const taken = mentions.get(user.name)
  const label = taken !== undefined && taken !== user.id ? user.email : user.name
  const display = wireToDisplay(wire)
  // A function, not a string: a "$" in a name is not a replacement pattern.
  const upTo = display.slice(0, caret).replace(atEnd, () => `@${label} `)
  mentions.set(label, user.id)
  return displayToWire(upTo + display.slice(caret), mentions)
}

export function parseBodyForRender(body: string | null | undefined): BodySegment[] {
  // Defensive: a missing body can crash the entire comment tree
  // with "Cannot read properties of undefined". Return an empty
  // segment list so the comment still renders (just with no text).
  if (!body) return []
  const out: BodySegment[] = []
  let last = 0
  for (const m of body.matchAll(MENTION_RE)) {
    const start = m.index ?? 0
    if (start > last) out.push({ text: body.slice(last, start) })
    out.push({ text: '@' + m[1], userId: m[2] })
    last = start + m[0].length
  }
  if (last < body.length) out.push({ text: body.slice(last) })
  return out
}
