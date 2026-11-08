// The emoji reactions under a comment: the counts people left (toggle yours by pressing one) and a
// picker with a few quick emoji.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Smile } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { addReaction, listReactions, removeReaction } from '@/api/comments'
import { useAppMutation } from '@/hooks/useAppMutation'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/store/authStore'

const QUICK_EMOJI = ['👍', '🎉', '❤️', '👀']

export function ReactionBar({ commentId }: { commentId: string }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const me = useAuthStore((s) => s.user)
  const { data: reactions } = useQuery({
    queryKey: ['comment-reactions', commentId],
    queryFn: () => listReactions(commentId),
    staleTime: 30_000,
  })
  const toggle = useAppMutation({
    mutationFn: async (emoji: string) => {
      const mineHas = reactions?.find((r) => r.emoji === emoji)?.users.includes(me?.id ?? '')
      // One failure, one toast: the client's is off, and the hook's default (with the fallback) shows.
      if (mineHas) await removeReaction(commentId, emoji, { suppressErrorToast: true })
      else await addReaction(commentId, emoji, { suppressErrorToast: true })
    },
    defaultErrorMessage: t('viewer.comments.action_failed'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['comment-reactions', commentId] })
    },
  })

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1" data-testid={`reactions-${commentId}`}>
      {(reactions ?? []).map((r) => {
        const mine = !!me && r.users.includes(me.id)
        return (
          <button
            key={r.emoji}
            type="button"
            // A toggle: pressed when the signed-in user's own reaction is among them.
            aria-pressed={mine}
            onClick={() => toggle.mutate(r.emoji)}
            className={cn('rounded-full border px-2 py-0.5 text-xs', mine ? 'border-primary/50 bg-primary/10' : 'border-border')}
            data-testid={`reaction-${commentId}-${r.emoji}`}
          >
            {r.emoji} {r.count}
          </button>
        )
      })}
      <ReactionPicker onPick={(e) => toggle.mutate(e)} />
    </div>
  )
}

function ReactionPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useTranslation('documents')
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="rounded-full border border-border px-1.5 py-0.5 text-xs"
        aria-label={t('viewer.comments.add_reaction')}
        aria-expanded={open}
      >
        <Smile className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute z-10 mt-1 flex gap-1 rounded-md border border-border bg-card p-1 shadow">
          {QUICK_EMOJI.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => { onPick(e); setOpen(false) }}
              className="rounded p-1 hover:bg-accent"
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
