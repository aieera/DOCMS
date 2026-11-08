import type { ReactNode } from 'react'
import { Trans } from 'react-i18next'
import { AlertCircle, Info } from 'lucide-react'

import { cn } from '@/lib/cn'

// One inline message for a failed sign-in step, under the heading and above the fields
// (spec SP6 4.4). `error` is a role="alert" (announced at once); `muted` is a role="status"
// for a note that is not a failure ("Passkey sign-in was cancelled."). `reference` is the
// server's correlation id on a 5xx; the id sits in a <bdi dir="ltr"> inside the sentence, since
// globals.css gives every <p> `unicode-bidi: plaintext`, which ignores a dir attribute on the <p>.
// `break-all` keeps an unexpectedly long id from overflowing a narrow card. The caller clears the
// alert on edit.
export interface AuthAlertProps {
  tone?: 'error' | 'muted'
  children: ReactNode
  reference?: string | null
}

export function AuthAlert({ tone = 'error', children, reference }: AuthAlertProps) {
  const isError = tone === 'error'
  const Icon = isError ? AlertCircle : Info
  return (
    <div
      data-testid="auth-alert"
      role={isError ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-[10px] border p-3 text-[13px] leading-[19px] text-foreground',
        isError ? 'border-destructive/30 bg-destructive/10' : 'bg-muted',
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('mt-px h-4 w-4 shrink-0', isError ? 'text-destructive' : 'text-muted-foreground')}
      />
      <div className="min-w-0 flex-1">
        <div>{children}</div>
        {reference ? (
          <p className="mt-1 break-all text-xs leading-4 text-foreground/70">
            <Trans
              i18nKey="auth:error.reference"
              values={{ id: reference }}
              components={[<bdi key="id" dir="ltr" />]}
            />
          </p>
        ) : null}
      </div>
    </div>
  )
}
