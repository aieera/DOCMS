import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import {
  Dialog as DialogRoot,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { isolate } from '@/lib/bidi'
import { formatDate, formatRelativeTime } from '@/lib/formatters'
import { shortFileName } from '@/lib/uploadNames'
import { wormDay, wormLockedUntil } from '@/lib/worm'
import {
  useUploadStore,
  type ContentDuplicatePrompt,
  type DuplicatePrompt,
  type NameConflictChoice,
  type NameConflictPrompt,
} from '@/store/uploadStore'

// DuplicateUploadDialog renders the pending "this file already exists" prompt
// from the upload store and resolves the upload flow's awaited decision.
// Mounted once globally (in the authenticated layout) so no upload call
// site has to wire it. Closing it any other way (Escape, the backdrop) is
// "skip": the safe default that never silently creates a duplicate.
//
// Two kinds of prompt share it:
//   - content: the bytes already exist in the workspace. Skip = drop this
//     file; Upload anyway = a new document row is created even though the
//     content already exists.
//   - name: a document with the file's name is already in the target folder
//     (QA 2026-11-04 #13). Upload as a new version of it, keep both (the new
//     one gets a " (2)" name), or skip.
//
// Prompts queue (a batch can hold several same-name or same-content files), and
// one dialog answers them in turn (review M3, re-review N1/N2):
//   - the dialog root stays open from the first question to the last, so the
//     control that started the upload, recorded when it opened, gets the focus
//     back when the last one is answered;
//   - each question is its own body (keyed per prompt), and the next one is
//     announced in a polite status line ("Next file: …"): its title and
//     description change, which a screen reader does not re-read by itself;
//   - Skip takes the focus on every question, the first (onOpenAutoFocus) and
//     each next one, so an Enter carried over from the previous file, or
//     pressed as the prompt appears, never uploads anything;
//   - "next" means replacing a question still on screen, closing included: a
//     batch's next prompt usually arrives during the exit animation that the
//     previous answer started (re-review round 2, I1).
export function DuplicateUploadDialog() {
  const { t } = useTranslation('common')
  const prompt = useUploadStore((s) => s.duplicatePrompt)
  const resolveDuplicate = useUploadStore((s) => s.resolveDuplicate)
  const resolveNameConflict = useUploadStore((s) => s.resolveNameConflict)
  const skipRef = useRef<HTMLButtonElement>(null)

  // What the body shows: the head prompt, kept while the dialog is on screen (its closing animation
  // included) and dropped once the content has gone. Adjusted while rendering, the way React asks
  // derived state to be.
  const [shown, setShown] = useState<DuplicatePrompt | null>(prompt)
  // The status line. A prompt that replaces one still on screen is the next file, and says so: with
  // the dialog open, and also while it is closing because the queue emptied for a moment (a batch asks
  // about its files one at a time, so after a Skip the next prompt usually lands inside the ~200 ms
  // exit animation: re-review round 2, I1). The question a dialog opens with is announced by the
  // dialog itself, so the line stays empty for it.
  const [announcement, setAnnouncement] = useState('')
  if (prompt && prompt !== shown) {
    setShown(prompt)
    setAnnouncement(shown ? t('upload.next_prompt', { file: isolate(prompt.fileName) }) : '')
  }
  // The content has unmounted (closed, its exit animation over): the next prompt opens a new dialog.
  const onContentGone = useCallback(() => {
    setShown(null)
    setAnnouncement('')
  }, [])

  // The next question replacing one on screen: its Skip takes the focus (the button that answered the
  // previous one has gone with it). Keyed on the shown prompt, not the live queue head, so a prompt
  // that arrives while the dialog is closing counts too. Before paint, so Radix's focus trap never
  // finds the focus lost. The first question of a dialog is focused by onOpenAutoFocus instead.
  const shownId = shown ? promptKey(shown) : null
  const lastShownId = useRef<number | null>(null)
  useLayoutEffect(() => {
    const previous = lastShownId.current
    lastShownId.current = shownId
    if (shownId !== null && previous !== null && previous !== shownId) skipRef.current?.focus()
  }, [shownId])

  return (
    <DialogRoot
      open={!!prompt}
      // Escape, the backdrop and the close button are "skip", for either kind.
      onOpenChange={(open) => {
        if (!open) resolveDuplicate(false)
      }}
    >
      <DialogContent
        width={480}
        // Focused from the event, not with `autoFocus`, so the opener is still recorded for the return.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          skipRef.current?.focus()
        }}
      >
        {shown?.kind === 'name' ? (
          <NameConflictBody key={promptKey(shown)} prompt={shown} onResolve={resolveNameConflict} skipRef={skipRef} />
        ) : shown ? (
          <ContentDuplicateBody key={promptKey(shown)} prompt={shown} onResolve={resolveDuplicate} skipRef={skipRef} />
        ) : null}
        <p role="status" className="sr-only">
          {announcement}
        </p>
        <OnUnmount run={onContentGone} />
      </DialogContent>
    </DialogRoot>
  )
}

// Runs `run` when it unmounts: inside the dialog content, that is when Radix has removed the content
// (closed, its exit animation over), which no prop of the dialog reports synchronously.
function OnUnmount({ run }: { run: () => void }) {
  useEffect(() => run, [run])
  return null
}

// A stable key for each queued prompt object (the store queues a new object per question).
const promptKeys = new WeakMap<object, number>()
let lastPromptKey = 0
function promptKey(prompt: object): number {
  let key = promptKeys.get(prompt)
  if (key === undefined) {
    key = ++lastPromptKey
    promptKeys.set(prompt, key)
  }
  return key
}

function ContentDuplicateBody({
  prompt,
  onResolve,
  skipRef,
}: {
  prompt: ContentDuplicatePrompt
  onResolve: (proceed: boolean) => void
  skipRef: RefObject<HTMLButtonElement>
}) {
  const { t } = useTranslation('common')
  const matches = prompt.matches

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('upload.dup_title')}</DialogTitle>
        <DialogDescription title={prompt.fileName}>
          {t('upload.dup_desc', { count: matches.length, file: isolate(shortFileName(prompt.fileName)) })}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4" data-testid="duplicate-upload-dialog">
        <ul className="max-h-60 space-y-1 overflow-auto rounded-md border border-border bg-muted/20 p-2">
          {matches.map((m) => (
            <li key={m.document_id} className="flex items-center justify-between gap-2 px-1 py-1 text-sm">
              <span dir={m.title ? 'auto' : undefined} className="truncate" title={m.title || undefined}>
                {m.title || t('upload.dup_untitled')}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatRelativeTime(m.created_at)}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t('upload.dup_note')}</p>
        <div className="flex justify-end gap-2">
          <Button
            ref={skipRef}
            variant="outline"
            onClick={() => onResolve(false)}
            data-testid="duplicate-skip"
          >
            {t('upload.dup_skip')}
          </Button>
          <Button
            onClick={() => onResolve(true)}
            data-testid="duplicate-proceed"
          >
            {t('upload.dup_proceed')}
          </Button>
        </div>
      </div>
    </>
  )
}

function NameConflictBody({
  prompt,
  onResolve,
  skipRef,
}: {
  prompt: NameConflictPrompt
  onResolve: (choice: NameConflictChoice) => void
  skipRef: RefObject<HTMLButtonElement>
}) {
  const { t } = useTranslation('common')
  const ids = [useId(), useId(), useId()]
  const { existing } = prompt
  const changed = existing.updated_at || existing.created_at
  const lockedUntil = wormLockedUntil(existing.worm_retain_until)

  const options: {
    choice: NameConflictChoice
    label: string
    hint: string
    /** The whole name the hint shortens, on hover. */
    hintTitle?: string
    /** The server would refuse it: the hint says why. */
    disabled?: boolean
    variant: 'default' | 'outline' | 'ghost'
  }[] = [
    {
      choice: 'new_version',
      label: t('upload.conflict_new_version'),
      hint: lockedUntil ? t('explorer.versions.worm_blocked', { date: wormDay(lockedUntil) }) : t('upload.conflict_new_version_hint'),
      disabled: lockedUntil !== null,
      variant: 'default',
    },
    {
      choice: 'keep_both',
      label: t('upload.conflict_keep_both'),
      hint: t('upload.conflict_keep_both_hint', { name: isolate(shortFileName(prompt.suggestedName)) }),
      hintTitle: prompt.suggestedName,
      variant: 'outline',
    },
    {
      choice: 'skip',
      label: t('upload.conflict_skip'),
      hint: t('upload.conflict_skip_hint'),
      variant: 'ghost',
    },
  ]

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('upload.conflict_title')}</DialogTitle>
        <DialogDescription title={prompt.fileName}>
          {t('upload.conflict_desc', { file: isolate(shortFileName(prompt.fileName)) })}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4" data-testid="name-conflict-dialog">
        <div
          data-testid="name-conflict-existing"
          className="space-y-0.5 rounded-md border border-border bg-muted/20 px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span dir="auto" className="truncate" title={existing.title}>{existing.title}</span>
          </div>
          {changed && (
            <p className="ps-6 text-xs text-muted-foreground">
              {t('upload.conflict_last_changed', { date: formatDate(changed) })}
            </p>
          )}
        </div>
        {prompt.sameContent && (
          <p data-testid="name-conflict-same-content" className="text-xs text-muted-foreground">
            {t('upload.conflict_same_content')}
          </p>
        )}
        <ul className="space-y-3">
          {options.map((o, i) => (
            <li key={o.choice}>
              <Button
                ref={o.choice === 'skip' ? skipRef : undefined}
                variant={o.variant}
                className="w-full"
                aria-describedby={ids[i]}
                disabled={o.disabled}
                onClick={() => onResolve(o.choice)}
                data-testid={`name-conflict-${o.choice.replace('_', '-')}`}
              >
                {o.label}
              </Button>
              <p id={ids[i]} title={o.hintTitle} className="mt-1 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {o.hint}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
