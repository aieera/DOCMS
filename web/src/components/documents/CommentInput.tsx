// The comment composer: a two-row textarea with @mention autocomplete and a primary button. Used for
// a new comment and for a reply (the button's label and the test-id prefix are the caller's).
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Send } from 'lucide-react'

import { listUserDirectory } from '@/api/auth'
import { displayToWire, insertMention, mentionsIn, wireToDisplay } from '@/api/comments'
import { Button } from '@/components/ui/shadcn/button'
import { Textarea } from '@/components/ui/shadcn/textarea'

// A fresh `@` and the name typed after it, up to the caret: letters and digits of any script (an
// Arabic name too, C-M-10), dots, underscores and hyphens.
const MENTION_AT_END = /@([\p{L}\p{M}\p{N}._-]*)$/u

interface CommentInputProps {
  /** The comment as it is posted: a mention is its wire token. The field shows it as "@name". */
  value: string
  onChange: (s: string) => void
  onSubmit: () => void
  submitting: boolean
  placeholder: string
  /** The submit button's label ("Comment", "Send reply"). */
  submitLabel: string
  testid: string
}

export function CommentInput({ value, onChange, onSubmit, submitting, placeholder, submitLabel, testid }: CommentInputProps) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)

  // What the person reads and edits; `value` is what gets posted.
  const shown = wireToDisplay(value)

  // Detect when the user typed a fresh `@` followed by some chars.
  useEffect(() => {
    const ta = taRef.current
    if (!ta) return
    const pos = ta.selectionStart
    const upTo = shown.slice(0, pos)
    const m = upTo.match(MENTION_AT_END)
    setMentionQuery(m ? m[1] : null)
  }, [shown])

  const { data: candidates } = useQuery({
    queryKey: ['mention-search', mentionQuery],
    queryFn: () => listUserDirectory(mentionQuery ?? ''),
    enabled: mentionQuery !== null,
    staleTime: 30_000,
  })

  const pickMention = (user: { id: string; name: string; email: string }) => {
    const ta = taRef.current
    if (!ta) return
    onChange(insertMention(value, ta.selectionStart, MENTION_AT_END, user))
    setMentionQuery(null)
    setTimeout(() => ta.focus(), 0)
  }

  const items = candidates?.slice(0, 5) ?? []

  return (
    <div className="relative">
      {/* Empty, the field follows the page's direction (so an Arabic placeholder is not snapped to
          the left); once there is text it follows that text (PF-22). */}
      <Textarea
        ref={taRef}
        rows={2}
        value={shown}
        dir={shown ? 'auto' : undefined}
        onChange={(e) => onChange(displayToWire(e.target.value, mentionsIn(value)))}
        onKeyDown={(e) => {
          // Not while the last one is still on its way: the button is disabled then, and so is this.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !submitting) onSubmit()
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-h-0 resize-none"
        data-testid={`${testid}-input`}
      />
      {mentionQuery !== null && items.length > 0 && (
        <ul
          className="absolute bottom-full start-0 z-10 mb-1 max-h-40 w-full overflow-y-auto rounded-md border border-border bg-card shadow"
          data-testid={`${testid}-mentions`}
        >
          {items.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => pickMention({ id: u.id, name: u.display_name ?? u.email, email: u.email })}
                className="block w-full px-2 py-1 text-start text-sm hover:bg-accent"
              >
                <strong dir="auto">{u.display_name ?? u.email}</strong>
                <span dir="ltr" className="ms-2 text-xs text-muted-foreground">{u.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex justify-end">
        <Button size="sm" onClick={onSubmit} loading={submitting} disabled={!value.trim()} data-testid={`${testid}-submit`}>
          {!submitting && <Send aria-hidden="true" className="rtl:-scale-x-100" />}
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}
