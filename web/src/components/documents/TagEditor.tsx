import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { Plus, Tag as TagIcon, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useUpdateDocument } from '@/hooks/useDocuments'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { notify } from '@/lib/notify'

type TagEditorProps = {
  documentId: string
  tags: string[]
  /** `sm` is the explorer pane's look, `md` the viewer's. */
  size?: 'sm' | 'md'
  /** Chips only, no remove or add controls (a document under legal hold). */
  readOnly?: boolean
}

/**
 * The tag chips of a document with the controls to add and remove them. Both sizes behave the same
 * (trim, lower-case, skip duplicates; Enter or leaving the field adds, Esc cancels); they differ in
 * how the add field is offered: `sm` opens it from a dashed "Add tag" chip, `md` shows it with an
 * Add button.
 */
export function TagEditor({ documentId, tags, size = 'sm', readOnly = false }: TagEditorProps) {
  const { t } = useTranslation('common')
  const labelId = useId()
  // A failed save is reported once, here, in the user's language (the client's own toast is off).
  const update = useUpdateDocument({
    onError: (e) => notify.error(readErrorMessage(e) ?? t('tags.update_failed')),
  })
  const [input, setInput] = useState('')
  const [adding, setAdding] = useState(false)
  // The small field closes on Enter, Esc and blur, and closing it can raise another of the three
  // (a removed input may still blur): the first one decides, the rest are ignored.
  const settled = useRef(false)
  // Enter and Esc close the small field and hand focus back to the "Add tag" chip it replaced
  // (focus would otherwise fall to the page); a blur closes it because focus is already elsewhere.
  const addChip = useRef<HTMLButtonElement>(null)
  const refocusChip = useRef(false)
  const current = tags ?? []
  const md = size === 'md'

  const addTag = () => {
    const tag = input.trim().toLowerCase()
    setInput('')
    if (tag && !current.includes(tag)) update.mutate({ id: documentId, body: { tags: [...current, tag] } })
  }

  const removeTag = (tag: string) => {
    const next = current.filter((x) => x !== tag)
    // The server ignores an empty list unless it is told to clear: the last tag goes with clear_tags.
    update.mutate({ id: documentId, body: next.length > 0 ? { tags: next } : { tags: [], clear_tags: true } })
  }

  const openAdder = () => {
    settled.current = false
    setAdding(true)
  }
  const closeAdder = (add: boolean, returnFocus = false) => {
    if (settled.current) return
    settled.current = true
    refocusChip.current = returnFocus
    if (add) addTag()
    else setInput('')
    setAdding(false)
  }
  useEffect(() => {
    if (!adding && refocusChip.current) {
      refocusChip.current = false
      addChip.current?.focus()
    }
  }, [adding])

  const inputProps = {
    value: input,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setInput(e.target.value),
    // Empty, the field follows the page; with text it follows the text (SP2 rule).
    dir: input ? ('auto' as const) : undefined,
    'aria-label': t('tags.add_placeholder'),
    placeholder: t('tags.add_placeholder'),
  }

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-sm leading-none font-medium">
        {t('tags.title')}
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-1.5">
        {current.map((tag) => (
          <span
            key={tag}
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 text-xs font-medium text-secondary-foreground',
              md ? 'h-[26px]' : 'h-6',
            )}
          >
            <TagIcon aria-hidden className={cn('shrink-0', md ? 'size-3.5' : 'size-3')} />
            {/* A long tag is cut by the pane: its whole text in a tooltip (QA #17.6). */}
            <bdi title={tag} className="min-w-0 truncate">{tag}</bdi>
            {!readOnly && (
              <button
                type="button"
                onClick={() => removeTag(tag)}
                aria-label={t('tags.remove', { tag: isolate(tag) })}
                className={cn(
                  'relative inline-flex shrink-0 items-center justify-center rounded-sm hover:bg-foreground/10',
                  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  // The 12px button keeps a 24px target without taking the room.
                  md ? 'size-5' : "size-3 after:absolute after:-inset-1.5 after:content-['']",
                )}
              >
                <X aria-hidden className={md ? 'size-3.5' : 'size-3'} />
              </button>
            )}
          </span>
        ))}
        {readOnly && current.length === 0 && <span className="text-sm text-muted-foreground">—</span>}
        {!readOnly && !md &&
          (adding ? (
            <Input
              {...inputProps}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  // The Enter that confirms an IME composition is the IME's, not a request to add: left
                  // unprevented so the composition commits (keyCode 229 is the placeholder some browsers send).
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  e.preventDefault()
                  closeAdder(true, true)
                } else if (e.key === 'Escape') {
                  closeAdder(false, true)
                }
              }}
              onBlur={() => closeAdder(true)}
              className="h-6 w-28 px-2 py-0 text-xs"
            />
          ) : (
            <button
              ref={addChip}
              type="button"
              onClick={openAdder}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-border px-2 text-xs font-medium text-muted-foreground',
                'hover:bg-accent hover:text-accent-foreground',
                'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
              )}
            >
              <Plus aria-hidden className="size-3" />
              {t('tags.add')}
            </button>
          ))}
      </div>
      {!readOnly && md && (
        <div className="flex items-center gap-2">
          <Input
            {...inputProps}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // As above: a composing Enter belongs to the IME.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                e.preventDefault()
                addTag()
              } else if (e.key === 'Escape') {
                setInput('')
              }
            }}
            onBlur={addTag}
            className="h-8 flex-1 text-sm"
          />
          <Button type="button" variant="outline" size="sm" disabled={input.trim() === ''} onClick={addTag}>
            {t('tags.add')}
          </Button>
        </div>
      )}
    </div>
  )
}
