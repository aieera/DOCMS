import type { Ref } from 'react'
import { AlertTriangle, Fingerprint, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { PasskeyView } from '@/api/webauthn'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'

// The rows of PasskeysCard: why passkeys can't be added here, and one passkey.

export function Blocker({ kind }: { kind: 'insecure-context' | 'unsupported-browser' }) {
  const { t } = useTranslation('common')
  return (
    <div className="mb-3 flex items-start gap-2 rounded-[10px] border border-warning/40 bg-warning/10 p-3 text-sm text-warning-strong">
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      {kind === 'insecure-context' ? (
        <div data-testid="passkey-insecure-context">
          <div className="font-medium">{t('settings.sec.needs_secure')}</div>
          <div className="mt-0.5">{t('settings.sec.insecure_body')}</div>
        </div>
      ) : (
        <div data-testid="passkey-unsupported-browser">{t('settings.sec.unsupported')}</div>
      )}
    </div>
  )
}

interface PasskeyItemProps {
  passkey: PasskeyView
  meta: string
  pending: boolean
  onRemove: () => void
  buttonRef: Ref<HTMLButtonElement>
}

export function PasskeyItem({ passkey, meta, pending, onRemove, buttonRef }: PasskeyItemProps) {
  const { t } = useTranslation('common')
  const label = t('settings.security.remove_passkey', { name: isolate(passkey.name) })
  return (
    <li data-testid={`passkey-row-${passkey.credential_id}`} className="flex items-center gap-3 rounded-[10px] border p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Fingerprint aria-hidden="true" className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span dir="auto" className="min-w-0 break-words text-sm font-medium leading-5 text-foreground">
            {passkey.name}
          </span>
          {passkey.backup_state && <StatusBadge tone="chart-2">{t('settings.sec.synced')}</StatusBadge>}
        </div>
        <div className="break-words text-xs leading-4 text-muted-foreground">{meta}</div>
      </div>
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0"
        onClick={onRemove}
        aria-label={label}
        aria-busy={pending || undefined}
        title={label}
        data-testid={`remove-passkey-${passkey.credential_id}`}
      >
        {pending ? (
          <Spinner className="h-4 w-4 text-muted-foreground" />
        ) : (
          <Trash2 aria-hidden="true" className="h-4 w-4 text-destructive" />
        )}
      </Button>
    </li>
  )
}
