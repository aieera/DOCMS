import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Lock, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

import { useAppMutation } from '@/hooks/useAppMutation'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { Card } from '@/components/ui/card'
import { Spinner } from '@/components/ui/Spinner'
import {
  listIrmContainers,
  listContainerLicenses,
  revokeLicense,
  type IrmContainerLicense,
  type IrmContainerSummary,
} from '@/api/irm'

// /admin/tenant/irm — Protected exports dashboard. Read-only list of
// IRM containers and their per-recipient licenses, plus a per-license
// revoke. Revoking blocks the next open of that recipient's link.

// Merged surface — this standalone URL redirects into the canonical
// tabbed page (/admin/protection?tab=exports). The page component stays
// exported so the shell can embed it: one rendering, one URL.
export const Route = createFileRoute('/_authenticated/admin/tenant/irm')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/protection', search: { tab: 'exports' }, replace: true })
  },
})

function fmt(ts: string | null | undefined): string {
  if (!ts) return '—'
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString()
}

export function IrmPage() {
  const { t } = useTranslation('common')
  const containersQ = useQuery({
    queryKey: ['admin', 'irm', 'containers'],
    queryFn: listIrmContainers,
  })
  const [expanded, setExpanded] = useState<string | null>(null)

  return (
    // See classification.tsx: the old `mx-auto max-w-4xl p-6` centred
    // 896px of content in a 1596px panel and double-padded it. This tab
    // stays a single column -- it is one list of containers, and splitting
    // a list in two would only make it harder to scan down.
    <div className="space-y-6">
      <PageHeader
        variant="section"
        noMargin
        title={t('protection.irm.title')}
        description={t('protection.irm.description')}
      />

      <ExplainerBanner />

      {containersQ.isLoading ? (
        <Spinner />
      ) : (containersQ.data ?? []).length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          {t('protection.irm.empty')}
        </Card>
      ) : (
        <div className="space-y-3">
          {(containersQ.data ?? []).map((c) => (
            <ContainerRow
              key={c.id}
              container={c}
              expanded={expanded === c.id}
              onToggle={() => setExpanded((cur) => (cur === c.id ? null : c.id))}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function ExplainerBanner() {
  const { t } = useTranslation('common')
  return (
    <section className="rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        {/* See classification.tsx -- the banner is full width, its prose
            is capped to a readable measure. */}
        <div className="max-w-[85ch] text-muted-foreground">
          <p className="font-semibold text-foreground">{t('protection.how_it_works')}</p>
          <p className="mt-1">{t('protection.irm.explainer')}</p>
        </div>
      </div>
    </section>
  )
}

function ContainerRow({
  container,
  expanded,
  onToggle,
}: {
  container: IrmContainerSummary
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation('common')
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-3 p-4 text-start hover:bg-accent/40"
        aria-expanded={expanded}
      >
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <Lock className="h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{container.document_title}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {t('protection.irm.meta', {
              created: fmt(container.created_at),
              expires: fmt(container.expires_at),
            })}{' · '}
            {t('protection.irm.recipient_count', { count: container.recipient_count })}
          </div>
        </div>
        {container.revoked && (
          <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-foreground">
            {t('protection.irm.revoked')}
          </span>
        )}
      </button>

      {expanded && <LicenseList containerId={container.id} expiresAt={container.expires_at} />}
    </Card>
  )
}

function LicenseList({ containerId, expiresAt }: { containerId: string; expiresAt: string }) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const licensesQ = useQuery({
    queryKey: ['admin', 'irm', 'containers', containerId, 'licenses'],
    queryFn: () => listContainerLicenses(containerId),
  })
  const [confirm, setConfirm] = useState<IrmContainerLicense | null>(null)

  const revoke = useAppMutation({
    mutationFn: (licenseId: string) => revokeLicense(licenseId),
    onSuccess: () => {
      toast.success(t('protection.irm.revoked_toast'))
      setConfirm(null)
      qc.invalidateQueries({
        queryKey: ['admin', 'irm', 'containers', containerId, 'licenses'],
      })
      qc.invalidateQueries({ queryKey: ['admin', 'irm', 'containers'] })
    },
    defaultErrorMessage: t('protection.irm.revoke_failed'),
  })

  if (licensesQ.isLoading) {
    return (
      <div className="border-t border-border p-4">
        <Spinner />
      </div>
    )
  }

  const licenses = licensesQ.data ?? []

  return (
    <div className="border-t border-border">
      {licenses.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{t('protection.irm.no_licenses')}</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-start text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">{t('protection.irm.col_recipient')}</th>
              <th className="px-3 py-2">{t('protection.irm.col_expires')}</th>
              <th className="px-3 py-2">{t('protection.irm.col_opens')}</th>
              <th className="px-3 py-2">{t('protection.irm.col_last_opened')}</th>
              <th className="px-3 py-2">{t('protection.irm.col_status')}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {licenses.map((lic) => (
              <tr key={lic.license_id}>
                <td className="px-3 py-2">
                  <span className="font-medium">{lic.recipient_ref}</span>
                  <span className="ms-1 text-xs text-muted-foreground">
                    ({lic.recipient_type})
                  </span>
                </td>
                <td className="px-3 py-2">{fmt(expiresAt)}</td>
                <td className="px-3 py-2 font-mono">{lic.open_count}</td>
                <td className="px-3 py-2">{fmt(lic.last_opened_at)}</td>
                <td className="px-3 py-2">
                  {lic.revoked_at ? (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-foreground">
                      {t('protection.irm.revoked')}
                    </span>
                  ) : (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-foreground">
                      {t('protection.irm.active')}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-end">
                  {!lic.revoked_at && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1 text-destructive hover:text-destructive/80"
                      onClick={() => setConfirm(lic)}
                      disabled={revoke.isPending}
                    >
                      {t('protection.irm.revoke')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('protection.irm.revoke_title')}
        description={
          confirm
            ? t('protection.irm.revoke_desc', { recipient: confirm.recipient_ref })
            : ''
        }
        confirmLabel={t('protection.irm.revoke')}
        destructive
        loading={revoke.isPending}
        onConfirm={() => confirm && revoke.mutate(confirm.license_id)}
      />
    </div>
  )
}
