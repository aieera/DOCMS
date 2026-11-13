// ADR 0066 — comments panel. Threaded view with:
//   - Top-level comment list (ordered by created_at)
//   - Inline replies under each thread root
//   - Resolve / unresolve toggle on the root
//   - Emoji reactions (CommentReactions)
//   - @mention autocomplete from the tenant directory (CommentInput)
//   - Real-time updates: invalidates the comments query on any
//     dms.comment.* WS message for this document_id
//
// The component is intentionally self-contained: pass it a
// documentId and it manages its own queries + WS subscription. `headerAddon` is a slot beside the
// title (the viewer puts the presence strip there).
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { MessageSquare, Check, CheckCircle2, Reply, Trash2 } from 'lucide-react'

import {
  listComments, createComment, replyToComment, deleteComment,
  resolveComment, unresolveComment,
  parseBodyForRender,
  type Comment,
} from '@/api/comments'
import { listUserDirectory } from '@/api/auth'
import { readErrorMessage } from '@/api/client'
import { useAuthStore } from '@/store/authStore'
import { useWebSocket } from '@/hooks/useWebSocket'
import { Spinner } from '@/components/ui/Spinner'
import { formatRelativeTime } from '@/lib/formatters'

import { CommentInput } from './CommentInput'
import { ReactionBar } from './CommentReactions'
import { BidiText } from '@/components/shared/BidiText'

// The panel toasts a failed action itself, so the client's generic toast is off (one failure, one toast).
const SILENT = { suppressErrorToast: true }

export function CommentsPanel({ documentId, headerAddon }: { documentId: string; headerAddon?: ReactNode }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const me = useAuthStore((s) => s.user)
  const [showResolved, setShowResolved] = useState(false)
  const titleId = useId()

  const { data: comments, isLoading } = useQuery({
    queryKey: ['comments', documentId, showResolved],
    queryFn: () => listComments(documentId, showResolved),
  })

  // Resolve comment author UUIDs → display names. Backend returns
  // only author_id on the comment; without this lookup the bubble
  // header rendered a UUID prefix ("7bb83dcf") instead of a person.
  // Uses the tenant directory (member-accessible), NOT /admin/users —
  // that one is admin-gated and broke names + mentions for members.
  const { data: usersList } = useQuery({
    queryKey: ['user-directory'],
    queryFn: () => listUserDirectory(),
    staleTime: 5 * 60_000,
  })
  const authorNames = useMemo(() => {
    const m = new Map<string, string>()
    for (const u of usersList ?? []) {
      m.set(u.id, u.display_name || u.email)
    }
    return m
  }, [usersList])

  // Real-time (CB-3): the collaboration /ws socket subscribes to this
  // document after auth and relays comment_added / comment_updated /
  // comment_deleted frames (doc_id-scoped). Any of them makes the REST
  // comment list stale. If the server revokes the subscription (view
  // lost), live updates stop and the list is refetched so the REST
  // permission check decides what remains visible.
  useWebSocket((data) => {
    const msg = data as { type?: string; doc_id?: string; comment_id?: string }
    if (msg?.doc_id !== documentId) return
    if (msg.type === 'comment_added' || msg.type === 'comment_updated' || msg.type === 'comment_deleted') {
      qc.invalidateQueries({ queryKey: ['comments', documentId] })
      if (msg.comment_id) qc.invalidateQueries({ queryKey: ['comment-reactions', msg.comment_id] })
    }
  }, {
    docId: documentId,
    onRevoked: () => { qc.invalidateQueries({ queryKey: ['comments', documentId] }) },
  })

  // Group flat list into thread roots + replies.
  const threads = useMemo(() => groupThreads(comments ?? []), [comments])

  return (
    <section aria-labelledby={titleId} className="flex w-full flex-col gap-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold leading-5">
          <MessageSquare className="h-4 w-4" aria-hidden="true" /> {t('viewer.comments.title')}
        </h2>
        {headerAddon}
        <label className="ms-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
          {t('viewer.comments.show_resolved')}
        </label>
      </header>

      <div className="space-y-3" data-testid="comments-list">
        {isLoading && <Spinner />}
        {threads.length === 0 && !isLoading && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <MessageSquare className="h-6 w-6 text-muted-foreground/40" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t('viewer.comments.empty')}</p>
          </div>
        )}
        {threads.map((th) => (
          <ThreadCard key={th.root.id} thread={th} currentUserId={me?.id ?? ''} authorNames={authorNames} />
        ))}
      </div>

      <NewCommentForm documentId={documentId} />
    </section>
  )
}

// ---- thread card ---------------------------------------------------------

interface Thread {
  root: Comment
  replies: Comment[]
}

function groupThreads(comments: Comment[]): Thread[] {
  const byRoot = new Map<string, Thread>()
  for (const c of comments) {
    if (!c.parent_comment_id) byRoot.set(c.id, { root: c, replies: [] })
  }
  for (const c of comments) {
    if (c.parent_comment_id) {
      const t = byRoot.get(c.parent_comment_id)
      if (t) t.replies.push(c)
    }
  }
  return Array.from(byRoot.values()).sort((a, b) =>
    a.root.created_at.localeCompare(b.root.created_at),
  )
}

function ThreadCard({ thread, currentUserId, authorNames }: { thread: Thread; currentUserId: string; authorNames: Map<string, string> }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [replying, setReplying] = useState(false)

  const toggleResolve = useAppMutation({
    // No onError of its own: the hook's default toast (with the panel's fallback) is the one shown.
    mutationFn: () => (thread.root.is_resolved ? unresolveComment(thread.root.id, SILENT) : resolveComment(thread.root.id, SILENT)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['comments', thread.root.document_id] }),
    defaultErrorMessage: t('viewer.comments.action_failed'),
  })

  return (
    <article
      className={`rounded-md border p-3 ${
        thread.root.is_resolved
          ? 'border-success/40 bg-success/10'
          : 'border-border bg-background'
      }`}
      data-testid={`thread-${thread.root.id}`}
    >
      <CommentBubble c={thread.root} currentUserId={currentUserId} authorNames={authorNames} />
      {thread.replies.length > 0 && (
        <div className="mt-2 space-y-2 border-s-2 border-border ps-3">
          {thread.replies.map((r) => (
            <CommentBubble key={r.id} c={r} currentUserId={currentUserId} authorNames={authorNames} />
          ))}
        </div>
      )}

      <div className="mt-2 flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setReplying((v) => !v)}
          aria-expanded={replying}
          className="text-muted-foreground hover:underline"
        >
          <Reply className="me-1 inline h-3 w-3 rtl:-scale-x-100" aria-hidden="true" /> {t('viewer.comments.reply')}
        </button>
        <button
          type="button"
          onClick={() => toggleResolve.mutate()}
          className={thread.root.is_resolved ? 'text-success' : 'text-muted-foreground hover:underline'}
          data-testid={`resolve-${thread.root.id}`}
        >
          {thread.root.is_resolved ? (
            <><CheckCircle2 className="me-1 inline h-3 w-3" aria-hidden="true" /> {t('viewer.comments.resolved_reopen')}</>
          ) : (
            <><Check className="me-1 inline h-3 w-3" aria-hidden="true" /> {t('viewer.comments.mark_resolved')}</>
          )}
        </button>
      </div>

      {replying && (
        <div className="mt-2">
          <ReplyForm parentId={thread.root.id} onSubmitted={() => setReplying(false)} />
        </div>
      )}
    </article>
  )
}

function CommentBubble({ c, currentUserId, authorNames }: { c: Comment; currentUserId: string; authorNames: Map<string, string> }) {
  const { t } = useTranslation('documents')
  const segments = parseBodyForRender(c.body)
  const qc = useQueryClient()
  const remove = useAppMutation({
    mutationFn: () => deleteComment(c.id, SILENT),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['comments', c.document_id] }),
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? t('viewer.comments.action_failed')),
  })
  return (
    <div className="text-sm">
      <div className="flex items-baseline gap-2">
        <strong><bdi>{authorNames.get(c.author_id) ?? c.author_id.slice(0, 8)}</bdi></strong>
        <span className="text-xs text-muted-foreground">{formatRelativeTime(c.created_at)}</span>
        {c.author_id === currentUserId && (
          <button
            type="button"
            onClick={() => remove.mutate()}
            aria-label={t('viewer.comments.delete')}
            title={t('viewer.comments.delete')}
            className="ms-auto text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>
      <p dir="auto" className="mt-1 whitespace-pre-wrap break-words">
        {segments.map((s, i) =>
          s.userId ? (
            <span key={i} className="rounded bg-primary/10 px-1 text-foreground">
              {s.text}
            </span>
          ) : (
            <span key={i}><BidiText text={s.text} /></span>
          ),
        )}
      </p>
      <ReactionBar commentId={c.id} />
    </div>
  )
}

// ---- new comment form ----------------------------------------------------

function NewCommentForm({ documentId }: { documentId: string }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [body, setBody] = useState('')
  const create = useAppMutation({
    mutationFn: () => createComment(documentId, body, undefined, SILENT),
    onSuccess: () => {
      setBody('')
      qc.invalidateQueries({ queryKey: ['comments', documentId] })
    },
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? t('viewer.comments.action_failed')),
  })

  return (
    <CommentInput
      value={body}
      onChange={setBody}
      onSubmit={() => body.trim() && create.mutate()}
      submitting={create.isPending}
      placeholder={t('viewer.comments.placeholder')}
      submitLabel={t('viewer.comments.submit')}
      testid="new-comment"
    />
  )
}

function ReplyForm({ parentId, onSubmitted }: { parentId: string; onSubmitted: () => void }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [body, setBody] = useState('')
  const reply = useAppMutation({
    mutationFn: () => replyToComment(parentId, body, SILENT),
    onSuccess: () => {
      onSubmitted()
      qc.invalidateQueries({ queryKey: ['comments'] })
    },
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? t('viewer.comments.action_failed')),
  })
  return (
    <CommentInput
      value={body}
      onChange={setBody}
      onSubmit={() => body.trim() && reply.mutate()}
      submitting={reply.isPending}
      placeholder={t('viewer.comments.reply_placeholder')}
      submitLabel={t('viewer.comments.send_reply')}
      testid={`reply-${parentId}`}
    />
  )
}
