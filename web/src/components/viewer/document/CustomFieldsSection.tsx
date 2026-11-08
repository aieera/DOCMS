// The tenant's custom-metadata fields for one document (the route's `CustomFieldsSidebarSlot` and
// `EditCustomFieldsSheet`, moved here). The tenant's JSON Schema (admin surface at
// /admin/metadata-schema) is read against the document's `custom_metadata`: one row per declared
// property, a dash for an unset value, an asterisk on the required ones. The whole section hides when
// the schema declares nothing. `readOnly` (a document the user cannot edit) drops the edit control.
import { useQuery } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { getMetadataSchema } from '@/api/metadataSchema'
import { InspectorSection } from '@/components/ui/InspectorPane'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Button } from '@/components/ui/shadcn/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/shadcn/sheet'
import { useUpdateDocument } from '@/hooks/useDocuments'
import { isolate } from '@/lib/bidi'
import { notify } from '@/lib/notify'
import { fieldLabel } from '@/lib/schemaFields'
import type { Document } from '@/types/api'

import { CustomFieldRenderer, RequiredMark, type MetadataSchema } from './CustomFieldRenderer'

const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)

type CustomFieldsSectionProps = {
  doc: Document
  /** A document the user cannot edit: the values show, the edit control does not. */
  readOnly?: boolean
}

export function CustomFieldsSection({ doc, readOnly = false }: CustomFieldsSectionProps) {
  const { t } = useTranslation('documents')
  const { data } = useQuery({
    queryKey: ['admin', 'metadata-schema'],
    queryFn: getMetadataSchema,
    // The schema is tenant-wide and rarely changes during a session; 5 minutes keeps the section
    // snappy without going stale right after the admin saves the schema in another tab.
    staleTime: 5 * 60_000,
  })
  const [showEmpty, setShowEmpty] = useState(false)
  const [editOpen, setEditOpen] = useState(false)

  const schema = data as MetadataSchema | undefined
  const entries = Object.entries(schema?.properties ?? {})
  if (entries.length === 0) return null

  const required = new Set(schema?.required ?? [])
  const values = doc.custom_metadata ?? {}

  // Default: required and filled fields. Empty optional ones collapse behind a count, so a tenant
  // with 20 fields does not get a rail of dashes on every document. A required field stays visible
  // while empty: it needs attention.
  const visible = showEmpty ? entries : entries.filter(([key]) => required.has(key) || !isEmpty(values[key]))
  const hiddenCount = entries.filter(([key]) => !required.has(key) && isEmpty(values[key])).length

  const items: PropertyItem[] = visible.map(([key, spec]) => {
    const raw = values[key]
    return {
      id: key,
      // The schema's `title` is the label and `description` the helper text (a description used as
      // the label leaked placeholders such as "e.g. INV-2026-0042"); a tidied key stands in, never the raw one.
      label: (
        <>
          <span title={spec?.description || undefined}>{fieldLabel(key, spec)}</span>
          {required.has(key) && <RequiredMark />}
        </>
      ),
      value:
        raw == null || raw === '' ? (
          <span className="text-muted-foreground">—</span>
        ) : typeof raw === 'object' ? (
          <code className="font-mono text-xs break-all">{JSON.stringify(raw)}</code>
        ) : (
          <span>{String(raw)}</span>
        ),
    }
  })

  return (
    <InspectorSection data-testid="custom-fields-sidebar">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm leading-5 font-semibold">{t('viewer.custom.title')}</h2>
        {!readOnly && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="-my-1.5 text-muted-foreground"
            onClick={() => setEditOpen(true)}
            aria-label={t('viewer.custom.edit')}
            title={t('viewer.custom.edit')}
            data-testid="edit-custom-fields"
          >
            <Pencil aria-hidden className="size-3.5" />
          </Button>
        )}
      </div>
      <PropertyList labelWidth={104} items={items} data-testid="custom-fields-list" />
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowEmpty((s) => !s)}
          className="w-full rounded-md border border-dashed border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          data-testid="toggle-empty-custom-fields"
        >
          {t(showEmpty ? 'viewer.custom.hide_empty' : 'viewer.custom.show_empty', { count: hiddenCount })}
        </button>
      )}
      {!readOnly && <EditCustomFieldsSheet doc={doc} schema={schema} open={editOpen} onOpenChange={setEditOpen} />}
    </InspectorSection>
  )
}

type EditCustomFieldsSheetProps = {
  doc: Document
  schema: MetadataSchema | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}

function EditCustomFieldsSheet({ doc, schema, open, onOpenChange }: EditCustomFieldsSheetProps) {
  const { t } = useTranslation('documents')
  // The save is held here, not in the form: the form unmounts with the sheet, and TanStack Query
  // drops a `mutate` callback once its component is gone. A save still in flight when the sheet is
  // dismissed (Escape, a click outside) must still report and close.
  // A failed save is reported once, here, in the user's language (the client's own toast is off).
  const update = useUpdateDocument({
    onError: (e) => notify.error(readErrorMessage(e) ?? t('viewer.custom.save_failed')),
  })
  const save = (customMetadata: Record<string, unknown>) =>
    update.mutate(
      { id: doc.id, body: { custom_metadata: customMetadata } },
      {
        onSuccess: () => {
          notify.success(t('viewer.custom.saved'))
          onOpenChange(false)
        },
      },
    )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="end" width={440} className="flex flex-col" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{t('viewer.custom.edit')}</SheetTitle>
        </SheetHeader>
        {/* The form is mounted by the open sheet, so each opening starts from the saved values and a
            cancelled edit is not kept. */}
        <EditCustomFieldsForm
          doc={doc}
          schema={schema}
          saving={update.isPending}
          onSave={save}
          onCancel={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  )
}

type EditCustomFieldsFormProps = {
  doc: Document
  schema: MetadataSchema | undefined
  /** A save is in flight: the buttons wait. */
  saving: boolean
  onSave: (customMetadata: Record<string, unknown>) => void
  onCancel: () => void
}

function EditCustomFieldsForm({ doc, schema, saving, onSave, onCancel }: EditCustomFieldsFormProps) {
  const { t } = useTranslation(['documents', 'common'])
  const [values, setValues] = useState<Record<string, unknown>>(() => ({ ...(doc.custom_metadata ?? {}) }))
  const props = schema?.properties ?? {}
  const required = new Set(schema?.required ?? [])
  const entries = Object.entries(props)

  if (entries.length === 0) {
    return <p className="mt-6 text-sm text-muted-foreground">{t('viewer.custom.no_schema')}</p>
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const missing = Array.from(required).filter((k) => isEmpty(values[k]))
    if (missing.length) {
      notify.error(
        missing.length === 1
          ? // Named as the field list names it: the description is helper text (a placeholder, say).
            t('viewer.custom.required_field', { label: isolate(fieldLabel(missing[0], props[missing[0]])) })
          : t('viewer.custom.missing', { count: missing.length }),
      )
      return
    }
    // Empty optional fields are left out so the saved payload stays clean: the backend treats
    // absent and null alike.
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(values)) {
      if (!isEmpty(v)) clean[k] = v
    }
    onSave(clean)
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto pe-1">
        {entries.map(([key, spec]) => (
          <CustomFieldRenderer
            key={key}
            name={key}
            spec={spec}
            required={required.has(key)}
            value={values[key]}
            onChange={(v) => setValues((s) => ({ ...s, [key]: v }))}
          />
        ))}
      </div>
      <div className="sticky bottom-0 mt-3 flex justify-end gap-2 border-t border-border bg-background pt-3">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="submit" loading={saving} data-testid="save-custom-fields">
          {t('common:actions.save')}
        </Button>
      </div>
    </form>
  )
}
