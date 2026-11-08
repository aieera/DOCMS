import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Kbd } from '@/components/ui/shadcn/kbd'

interface TaskQuickAddProps {
  /**
   * Creates the task. It reports its own failure to the user (a toast); a
   * rejection here only tells the field to keep the text so it can be sent
   * again.
   */
  onAdd: (title: string) => Promise<void>
}

/** The inline "add a task for yourself" field in the Tasks toolbar. */
export function TaskQuickAdd({ onAdd }: TaskQuickAddProps) {
  const { t } = useTranslation('common')
  const labelId = useId()
  const hintId = `${labelId}-hint`
  const [title, setTitle] = useState('')
  const [pending, setPending] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // State alone is not enough: two submits in the same tick would both see
  // `pending === false`.
  const inFlight = useRef(false)

  const trimmed = title.trim()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (inFlight.current || trimmed === '') return
    inFlight.current = true
    setPending(true)
    try {
      await onAdd(trimmed)
      setTitle('')
    } catch {
      // The caller has already told the user why; the text stays for a retry.
    } finally {
      inFlight.current = false
      setPending(false)
      // Pressing Add moved focus to the button; typing the next task starts here.
      inputRef.current?.focus()
    }
  }

  return (
    <form onSubmit={submit} className="flex w-full items-center gap-2" data-testid="task-quick-add">
      <label id={labelId} htmlFor={`${labelId}-field`} className="sr-only">
        {t('tasks.add_label')}
      </label>
      {/* The Enter hint is a key badge inside the field, not placeholder text: the long prompt
          ("Add a task for yourself and press Enter") was cut off in the toolbar (QA #12). */}
      <div className="relative min-w-0 flex-1">
        <Input
          id={`${labelId}-field`}
          ref={inputRef}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('tasks.add_placeholder')}
          maxLength={200}
          // Follows what is typed. While empty it must not: an empty `dir=auto` field resolves to
          // LTR, which puts an Arabic placeholder on the wrong side (SearchInput's rule).
          dir={title ? 'auto' : undefined}
          autoComplete="off"
          aria-describedby={hintId}
          // Read-only (not disabled) while the add runs: a disabled field would
          // drop focus, and typing into it would be lost when it clears.
          readOnly={pending}
          aria-busy={pending || undefined}
          // Keeps the typed text clear of the badge at the end edge.
          className="w-full pe-14"
        />
        <Kbd
          aria-hidden="true"
          dir="ltr"
          className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2"
        >
          {t('tasks.add_key')}
        </Kbd>
        <span id={hintId} className="sr-only">
          {t('tasks.add_hint')}
        </span>
      </div>
      <Button type="submit" variant="outline" disabled={trimmed === '' || pending} className="shrink-0">
        {t('tasks.add')}
      </Button>
    </form>
  )
}
