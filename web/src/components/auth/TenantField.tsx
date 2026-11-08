import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/cn'
import { tenantHint } from '@/lib/tenantHint'

// The sign-in "Tenant" field (spec SP6 4.4). When the tenant is already known (a ?tenant= link,
// the last tenant used on this device, the deployment's default) it is a locked chip: the slug
// and a "Change" button that swaps in the input, focused with its text selected. Otherwise it is
// the input with its help line. `initiallyLocked` is read once, at mount; the chip never relocks.
// `changeable={false}` is for an invite link, where the slug is a fact about the link.
//
// The chip states a fact, so it only shows a value the shared slug rule accepts (`tenantHint`,
// lib/tenantHint.ts): anything else (typed text, a bidi control, empty) renders as the editable
// input whatever `initiallyLocked` says. That is also what lets the aria-label for Change name the
// slug as it is: a slug is letters, digits, ".", "_" and "-" only, so it needs no bidi isolate.
export interface TenantFieldProps {
  value: string
  onChange: (slug: string) => void
  initiallyLocked: boolean
  changeable?: boolean
  error?: string | null
  inputRef?: Ref<HTMLInputElement>
}

const LABEL_CLASS = 'block text-sm font-medium leading-none text-foreground'
const ERROR_CLASS = 'mt-1.5 text-xs leading-4 text-destructive'

export function TenantField({
  value,
  onChange,
  initiallyLocked,
  changeable = true,
  error,
  inputRef,
}: TenantFieldProps) {
  const { t } = useTranslation('auth')
  const [locked, setLocked] = useState(initiallyLocked && tenantHint(value) !== undefined)
  const base = useId()
  const labelId = `${base}-label`
  const inputId = `${base}-input`
  const helpId = `${base}-help`
  const errorId = `${base}-error`

  // After Change the input mounts; focus it with its text selected. It is found through the
  // field's own root, so the caller's `inputRef` goes straight onto the input.
  const rootRef = useRef<HTMLDivElement>(null)
  const focusAfterUnlock = useRef(false)
  useEffect(() => {
    if (locked || !focusAfterUnlock.current) return
    focusAfterUnlock.current = false
    const input = rootRef.current?.querySelector('input')
    input?.focus()
    input?.select()
  }, [locked])

  if (locked) {
    const initial = Array.from(value)[0]?.toUpperCase() ?? ''
    return (
      <div ref={rootRef}>
        <p id={labelId} className={cn(LABEL_CLASS, 'mb-1.5')}>
          {t('field.tenant')}
        </p>
        <div
          data-testid="tenant-chip"
          role="group"
          aria-labelledby={labelId}
          aria-describedby={error ? errorId : undefined}
          className="flex h-11 items-center gap-2.5 rounded-[10px] border bg-muted ps-3 pe-1.5"
        >
          <span
            aria-hidden="true"
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] bg-primary text-xs font-bold text-primary-foreground"
          >
            {initial}
          </span>
          {/* The span keeps the page's direction, so the slug starts beside the tile in Arabic too; the
              slug itself reads left to right in its isolate (seat A M-3). */}
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            <bdi dir="ltr">{value}</bdi>
          </span>
          {changeable ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="tenant-change"
              aria-label={t('field.change_tenant', { slug: value })}
              onClick={() => {
                focusAfterUnlock.current = true
                setLocked(false)
              }}
            >
              {t('field.change')}
            </Button>
          ) : null}
        </div>
        {error ? (
          <p id={errorId} className={ERROR_CLASS}>
            {error}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div ref={rootRef}>
      <Label htmlFor={inputId} className="mb-1.5 block">
        {t('field.tenant')}
      </Label>
      <Input
        ref={inputRef}
        id={inputId}
        name="tenantSlug"
        type="text"
        autoComplete="organization"
        autoCapitalize="none"
        spellCheck={false}
        dir="ltr"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('field.tenant_placeholder')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${errorId} ${helpId}` : helpId}
        className={cn('h-10', error && 'border-destructive ring-[3px] ring-destructive/20')}
      />
      {error ? (
        <p id={errorId} className={ERROR_CLASS}>
          {error}
        </p>
      ) : null}
      <p id={helpId} className="mt-1.5 text-xs leading-4 text-muted-foreground">
        {t('field.tenant_help')}
      </p>
    </div>
  )
}
