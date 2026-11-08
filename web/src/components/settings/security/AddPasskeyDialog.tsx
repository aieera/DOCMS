import { useState, type FormEvent, type RefObject } from 'react'
import { Fingerprint } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SILENT } from '@/api/callOptions'
import { httpStatus } from '@/api/client'
import { failedAfterCeremony, registerPasskey, type PasskeyView } from '@/api/webauthn'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { Input } from '@/components/ui/shadcn/input'
import { notify } from '@/lib/notify'

import { keepFocusOnPage } from './focusFallback'
import { useSingleCall } from './useSingleCall'

/**
 * What a failed registration tells the user, or null for a cancel: the user dismissed the browser's
 * prompt, or it timed out, and nothing needs saying (PF-29; the old page toasted the browser's words).
 */
function failureKey(err: unknown): string | null {
  // The browser's refusal by its `name`: `instanceof DOMException` is false across realms.
  const name = (err as { name?: unknown } | null | undefined)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return null
  // The authenticator already holds a passkey for this account: the server excludes the ones it has.
  if (name === 'InvalidStateError') return 'settings.security.passkey_exists'
  // The device made one and the server didn't keep it (C M-4).
  if (failedAfterCeremony(err)) return 'settings.security.passkey_add_failed_device'
  if (httpStatus(err) === 501) return 'settings.sec.passkey_not_configured'
  return 'settings.security.passkey_add_failed'
}

interface AddPasskeyDialogProps {
  /** The new passkey, as the server stored it. The dialog closes right after. */
  onAdded: (passkey: PasskeyView) => void
  onClose: () => void
  /** Where focus goes when the opener has left: the first passkey replaces the empty state. */
  nearFocus: RefObject<HTMLElement>
}

/** Name a passkey, then the browser's own prompt makes it. Mounted while open: Cancel forgets the name. */
export function AddPasskeyDialog({ onAdded, onClose, nearFocus }: AddPasskeyDialogProps) {
  const { t } = useTranslation('common')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { pending, run } = useSingleCall()
  const trimmed = name.trim()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!trimmed) return
    setError(null)
    void run(
      async () => {
        onAdded(await registerPasskey(trimmed, SILENT))
        notify.success(t('settings.sec.passkey_added'))
        onClose()
      },
      (err) => {
        const key = failureKey(err)
        if (key) setError(t(key))
      },
    )
  }

  return (
    // Not while the ceremony runs: its failure would have nowhere to show (C M-4).
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent width={480} hideCloseButton={pending} onCloseAutoFocus={keepFocusOnPage(nearFocus)}>
        <DialogHeader>
          <DialogTitle>{t('settings.sec.add_passkey_title')}</DialogTitle>
          <DialogDescription>{t('settings.sec.name_hint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="add-passkey-dialog">
          <Input
            label={t('settings.sec.friendly_name')}
            placeholder={t('settings.sec.friendly_placeholder')}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            dir={name ? 'auto' : undefined}
            autoComplete="off"
            autoFocus
            data-testid="passkey-name"
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-0">
            <Button type="button" variant="ghost" aria-disabled={pending || undefined} onClick={() => !pending && onClose()}>
              {t('actions.cancel')}
            </Button>
            {/* Disabled only for an empty name, which the user is typing into: not while it runs. */}
            <Button type="submit" disabled={!trimmed} aria-busy={pending || undefined} data-testid="passkey-confirm">
              {pending ? <Spinner className="h-4 w-4 text-current" /> : <Fingerprint aria-hidden="true" className="h-4 w-4" />}
              {t('settings.security.continue')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
