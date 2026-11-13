import { useId } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Copy } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { copyText } from '@/lib/clipboard'
import { formatDateTime } from '@/lib/formatters'

/** What the server minted for one user, and whose it is. */
export interface IssuedResetLink {
  email: string
  reset_token: string
  expires_at: string
}

// The link the user opens: /reset-password reads the token from the query, then drops it from the
// address. The token is the whole secret, so this is built from the prop on every render and kept
// nowhere else; whoever owns `issued` clears it on `onClose`, and nothing here outlives that.
function buildResetURL(token: string): string {
  return `${window.location.origin}/reset-password?token=${encodeURIComponent(token)}`
}

/**
 * The reset link of one user, for the administrator to hand over (nothing is emailed). Controlled by
 * `issued`: a link opens it, null closes it. Closing asks the owner to drop the link (`onClose`).
 */
export function ResetLinkDialog({ issued, onClose }: { issued: IssuedResetLink | null; onClose: () => void }) {
  const { t } = useTranslation('common')
  const fieldId = useId()
  const url = issued ? buildResetURL(issued.reset_token) : ''

  const copy = async () => {
    try {
      await copyText(url)
      toast.success(t('identity.users.link_copied'))
    } catch {
      toast.error(t('identity.users.copy_failed'))
    }
  }

  return (
    <Dialog open={issued !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent width={480}>
        <DialogHeader>
          <DialogTitle>{t('identity.users.reset_link_title')}</DialogTitle>
          <DialogDescription>
            {issued && (
              <Trans
                ns="common"
                i18nKey="identity.users.reset_link_desc"
                values={{ email: issued.email }}
                components={[<bdi key="email" dir="ltr" />]}
              />
            )}
          </DialogDescription>
        </DialogHeader>
        {issued && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor={fieldId}>{t('identity.users.reset_link_label')}</Label>
              <div className="flex items-center gap-2">
                {/* A URL reads left to right in any language: an RTL page would reorder it. */}
                <Input
                  id={fieldId}
                  readOnly
                  dir="ltr"
                  value={url}
                  className="font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  onClick={copy}
                  aria-label={t('identity.users.copy_link')}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <p className="text-sm">
              <Trans
                ns="common"
                i18nKey="identity.users.reset_link_expires"
                values={{ when: formatDateTime(issued.expires_at) }}
                components={[<bdi key="when" />]}
              />
            </p>
            <p className="text-sm text-muted-foreground">{t('identity.users.reset_link_once')}</p>
            <p className="text-sm font-medium">{t('identity.users.reset_link_signs_out')}</p>
          </div>
        )}
        <DialogFooter>
          <Button type="button" onClick={onClose}>{t('identity.users.done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
