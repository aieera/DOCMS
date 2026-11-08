// One custom field's input in the edit sheet, picked by its JSON Schema spec (enum, boolean,
// number, array of strings, or a string with an optional format). Moved from the document route's
// `FieldRenderer` with its behaviour; its literals are `viewer.custom.*` keys.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/shadcn/input'
import { LabeledSelect } from '@/components/ui/shadcn/select'

export type MetadataPropertySpec = {
  /** The label the document's field list shows (`fieldLabel`); the form still labels by `description`. */
  title?: string
  description?: string
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
  format?: string
  enum?: string[]
  items?: { type?: string }
  minimum?: number
  maximum?: number
}

export type MetadataSchema = {
  type?: 'object'
  properties?: Record<string, MetadataPropertySpec>
  required?: string[]
}

/** The asterisk of a required field, with the word for a screen reader (the star alone says nothing). */
export function RequiredMark() {
  const { t } = useTranslation('documents')
  return (
    <>
      <span aria-hidden className="ms-0.5 text-destructive">
        *
      </span>
      <span className="sr-only">{t('viewer.custom.required')}</span>
    </>
  )
}

type CustomFieldRendererProps = {
  name: string
  spec: MetadataPropertySpec
  required: boolean
  value: unknown
  onChange: (v: unknown) => void
}

// The value a "None" option stands for in the enum select (Radix Select cannot hold an empty value).
const NONE = '__none__'

export function CustomFieldRenderer({ name, spec, required, value, onChange }: CustomFieldRendererProps) {
  const { t } = useTranslation('documents')
  const label = spec.description || name

  // Enum -> labelled select. Add a leading "None" so the user can clear an optional enum back to empty.
  if (Array.isArray(spec.enum)) {
    const options = [
      ...(required ? [] : [{ value: NONE, label: t('viewer.custom.none') }]),
      ...spec.enum.map((v) => ({ value: v, label: v })),
    ]
    return (
      <LabeledSelect
        label={label}
        value={typeof value === 'string' ? value : NONE}
        onValueChange={(v) => onChange(v === NONE ? '' : v)}
        options={options}
        placeholder={t('viewer.custom.select')}
      />
    )
  }

  // Boolean -> checkbox with an inline label.
  if (spec.type === 'boolean') {
    return (
      <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-border"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="flex items-center gap-1 text-sm font-medium">
          {label}
          {required && <RequiredMark />}
        </span>
      </label>
    )
  }

  // Number / integer.
  if (spec.type === 'number' || spec.type === 'integer') {
    return (
      <Input
        label={label}
        type="number"
        step={spec.type === 'integer' ? 1 : 'any'}
        min={spec.minimum}
        max={spec.maximum}
        value={value == null ? '' : String(value)}
        onChange={(e) => {
          const raw = e.target.value
          if (raw === '') onChange(undefined)
          else {
            const n = Number(raw)
            if (!Number.isNaN(n)) onChange(spec.type === 'integer' ? Math.trunc(n) : n)
          }
        }}
        required={required}
      />
    )
  }

  // Array of strings -> comma-separated tags input.
  if (spec.type === 'array') return <ArrayField label={label} value={value} onChange={onChange} />

  // String with an optional format.
  const inputType =
    spec.format === 'date' ? 'date' : spec.format === 'email' ? 'email' : spec.format === 'uri' || spec.format === 'url' ? 'url' : 'text'

  const text = typeof value === 'string' ? value : ''
  return (
    <Input
      label={label}
      type={inputType}
      value={text}
      // Free text reads in its own direction; a date, e-mail address or URL is left to the page.
      dir={inputType === 'text' && text ? 'auto' : undefined}
      onChange={(e) => onChange(e.target.value)}
      required={required}
    />
  )
}

// A list typed as text, split on the ASCII comma and on the Arabic «،» (an Arabic keyboard types
// the second, C-M-8). The text is the field's own while it is edited: re-joining the parsed list
// on each keystroke swallowed a comma as soon as it was typed. It starts from the saved list, joined
// with the page language's comma.
function ArrayField({ label, value, onChange }: { label: string; value: unknown; onChange: (v: unknown) => void }) {
  const { t } = useTranslation('documents')
  const [text, setText] = useState(() =>
    Array.isArray(value) ? (value as unknown[]).map(String).join(t('viewer.custom.array_separator')) : '',
  )
  return (
    <Input
      label={t('viewer.custom.array_label', { label })}
      value={text}
      // Empty, the field follows the page; with text it follows the text (SP2 rule).
      dir={text ? 'auto' : undefined}
      onChange={(e) => {
        setText(e.target.value)
        onChange(
          e.target.value
            .split(/[,\u060C]/)
            .map((s) => s.trim())
            .filter(Boolean),
        )
      }}
      placeholder={t('viewer.custom.array_placeholder')}
    />
  )
}
