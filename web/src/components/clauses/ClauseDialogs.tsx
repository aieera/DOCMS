// The clause library's two dialogs: New clause and Edit clause. They own the form, its validation and
// the create / patch call; the page owns what happens next (refresh the list, select the row).
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { httpStatus } from '@/api/client'
import { createClause, patchClause, type Clause, type CreateClauseInput } from '@/api/clauses'
import { Dialog } from '@/components/ui/Dialog'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Textarea } from '@/components/ui/shadcn/textarea'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { changesOf, createInput, EMPTY_FORM, formOf, type ClauseFormValues } from './clauseForm'
import { reportMutationFailure } from './clauseMutationError'
import { useSingleFlight } from '@/hooks/useSingleFlight'

// Each call below reports its own failure, once. The client's generic toast for the same failure
// would be a second message (PF-17), so these calls ask it to stay quiet.
const QUIET = { suppressErrorToast: true } as const

// A box that can be empty gets no `dir`: under dir="auto" an empty box would pull its Arabic
// placeholder from the start side over to the left.
const dirOf = (value: string) => (value ? ('auto' as const) : undefined)

type FieldsProps = {
  values: ClauseFormValues
  onChange: (patch: Partial<ClauseFormValues>) => void
  bodyRows: number
  jurisdictionLabel: string
  nameError?: string
  bodyError?: string
}

function ClauseFields({ values, onChange, bodyRows, jurisdictionLabel, nameError, bodyError }: FieldsProps) {
  const { t } = useTranslation('common')
  const bodyId = useId()
  const bodyErrorId = `${bodyId}-error`
  return (
    <>
      <Input
        label={t('clauses.name')}
        value={values.name}
        dir={dirOf(values.name)}
        onChange={(e) => onChange({ name: e.target.value })}
        placeholder={t('clauses.name_placeholder')}
        error={nameError}
      />
      <div className="space-y-1.5">
        <Label htmlFor={bodyId} className={bodyError ? 'text-destructive' : undefined}>{t('clauses.body')}</Label>
        <Textarea
          id={bodyId}
          value={values.body}
          dir={dirOf(values.body)}
          onChange={(e) => onChange({ body: e.target.value })}
          placeholder={t('clauses.body_placeholder')}
          rows={bodyRows}
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={bodyError ? bodyErrorId : undefined}
          className="text-sm leading-[22px]"
        />
        {bodyError && <p id={bodyErrorId} className="text-xs font-medium text-destructive">{bodyError}</p>}
      </div>
      <Input
        label={jurisdictionLabel}
        value={values.jurisdiction}
        dir={dirOf(values.jurisdiction)}
        onChange={(e) => onChange({ jurisdiction: e.target.value })}
        placeholder={t('clauses.jurisdiction_placeholder')}
      />
      <Input
        label={t('clauses.tags')}
        value={values.tags}
        dir={dirOf(values.tags)}
        onChange={(e) => onChange({ tags: e.target.value })}
        placeholder={t('clauses.tags_placeholder')}
      />
    </>
  )
}

export function CreateClauseDialog({
  open,
  onOpenChange,
  onCreated,
  onCloseAutoFocus,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: (id: string) => void
  /** Lets the page keep focus for itself: after a create it belongs on the new row, not the opener. */
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { t } = useTranslation('common')
  const [values, setValues] = useState<ClauseFormValues>(EMPTY_FORM)
  // QA SD-21: refusals were toast-only ("Name is required" bottom-right, far from the field). House
  // style is the New-workspace pattern: an inline message under the field once the user tries to submit.
  const [submitted, setSubmitted] = useState(false)
  const flight = useSingleFlight()
  const nameError = submitted && !values.name.trim() ? t('clauses.name_required') : undefined
  const bodyError = submitted && !values.body.trim() ? t('clauses.body_required') : undefined

  const mut = useAppMutation({
    mutationFn: (input: CreateClauseInput) => createClause(input, QUIET),
    onSuccess: (created) => {
      notify.success(t('clauses.created'))
      onCreated(created.id)
      onOpenChange(false)
      // The dialog stays mounted, so the next "New clause" must open empty and without errors.
      setValues(EMPTY_FORM)
      setSubmitted(false)
    },
    onError: (error) => reportMutationFailure(t('clauses.create_error'), error),
    onSettled: flight.done,
  })

  const submit = () => {
    setSubmitted(true)
    if (!values.name.trim() || !values.body.trim() || !flight.start()) return
    mut.mutate(createInput(values))
  }

  // A cancelled attempt keeps what was typed but not its error messages.
  const handleOpenChange = (next: boolean) => {
    if (!next) setSubmitted(false)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} title={t('clauses.new')} onCloseAutoFocus={onCloseAutoFocus}>
      <div className="space-y-3">
        <ClauseFields
          values={values}
          onChange={(patch) => setValues((f) => ({ ...f, ...patch }))}
          bodyRows={8}
          jurisdictionLabel={t('clauses.jurisdiction_opt')}
          nameError={nameError}
          bodyError={bodyError}
        />
        <Button onClick={submit} disabled={mut.isPending} className="w-full">
          {mut.isPending ? t('clauses.creating') : t('clauses.create')}
        </Button>
      </div>
    </Dialog>
  )
}

// EditClauseDialog: PATCH /api/v1/clauses/{id}. Changing the name, body, jurisdiction or tags bumps
// the clause's version on the service, and a changed body also clears its approval (DEF-04), so
// the page refreshes the list on save to pick up the new version and the Draft badge.
export function EditClauseDialog({
  clause,
  onClose,
  onSaved,
  onGone,
}: {
  clause: Clause
  onClose: () => void
  onSaved: (updated: Clause) => void
  /** The save found no such clause: another tab deleted it. */
  onGone?: () => void
}) {
  const { t } = useTranslation('common')
  const [values, setValues] = useState<ClauseFormValues>(() => formOf(clause))
  // A double click must not PATCH twice: every PATCH bumps the version.
  const flight = useSingleFlight()
  const changes = changesOf(values, clause)
  const dirty = Object.keys(changes).length > 0
  const nextVersion = clause.version + 1
  const description = clause.approved_at
    ? `${t('clauses.edit_desc', { version: nextVersion })} ${t('clauses.edit_desc_approved')}`
    : t('clauses.edit_desc', { version: nextVersion })

  const mut = useAppMutation({
    mutationFn: () => patchClause(clause.id, changes, QUIET),
    onSuccess: (updated) => {
      notify.success(t('clauses.saved_toast', { version: updated.version }))
      onSaved(updated)
    },
    onError: (error) => {
      reportMutationFailure(t('clauses.save_error'), error)
      if (httpStatus(error) === 404) onGone?.()
    },
    onSettled: flight.done,
  })

  const save = () => {
    if (flight.start()) mut.mutate()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose() }}
      title={t('clauses.edit_title', { name: isolate(clause.name) })}
      description={description}
      size="lg"
    >
      <div className="space-y-3">
        <ClauseFields
          values={values}
          onChange={(patch) => setValues((f) => ({ ...f, ...patch }))}
          bodyRows={10}
          jurisdictionLabel={t('clauses.jurisdiction')}
        />
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>{t('clauses.cancel')}</Button>
          <Button onClick={save} disabled={!dirty || !values.name.trim() || !values.body.trim() || mut.isPending}>
            {mut.isPending ? t('clauses.saving') : t('clauses.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
