import { Trans, useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'

import type { SyncDevice } from '@/api/sync'
import { Button } from '@/components/ui/shadcn/button'
import { copyText } from '@/lib/clipboard'
import { buildSyncCommand } from '@/lib/syncCommand'

// Everything the admin needs to take a registered device from "a row on this
// page" to "a machine that is syncing": the device id the agent must be given
// and a command to run it with. The API key is the one thing this page cannot
// fill in, so the command carries a placeholder and the hints say where to get
// the key (and which user must create it).

export function ConnectSyncDevice({ device }: { device: SyncDevice }) {
  const { t } = useTranslation('common')

  const command = buildSyncCommand({
    deviceId: device.id,
    platform: device.platform,
    workspaceId: device.workspace_id,
    baseUrl: window.location.origin,
  })

  const copy = async (text: string) => {
    try {
      await copyText(text)
      toast.success(t('adm.sync.copied'))
    } catch {
      toast.error(t('adm.sync.copy_failed'))
    }
  }

  return (
    <div className="mb-5 space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t('adm.sync.connect_title', { device: device.name })}
      </div>
      <p className="max-w-[85ch] text-sm text-muted-foreground">{t('adm.sync.connect_intro')}</p>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{t('adm.sync.device_id')}</span>
        <code dir="ltr" className="rounded bg-background px-2 py-1 font-mono text-xs">
          {device.id}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t('adm.sync.copy_id')}
          onClick={() => void copy(device.id)}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{t('adm.sync.command')}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('adm.sync.copy_command')}
            onClick={() => void copy(command)}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
        </div>
        {/* Code stays LTR whatever the page direction. */}
        <pre
          data-testid="sync-command"
          dir="ltr"
          className="overflow-x-auto rounded-md bg-background p-3 text-start font-mono text-xs"
        >
          {command}
        </pre>
      </div>

      <ul className="max-w-[85ch] space-y-1 text-xs text-muted-foreground">
        <li>
          <Trans
            i18nKey="adm.sync.connect_key_hint"
            ns="common"
            components={{ 1: <Link to="/admin/api-keys" className="font-medium text-primary underline" /> }}
          />
        </li>
        {!device.workspace_id && <li>{t('adm.sync.connect_workspace_hint')}</li>}
        <li>{t('adm.sync.connect_agent_hint')}</li>
      </ul>
    </div>
  )
}
