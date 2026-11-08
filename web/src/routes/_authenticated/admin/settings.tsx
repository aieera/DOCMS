import { createFileRoute, redirect } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { toast } from 'sonner'
import { Save, AlertTriangle } from 'lucide-react'

import { getTenantSettings, updateTenantSettings } from '@/api/admin'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { Card } from '@/components/ui/card'

// Tenant-wide feature flags (ADR 0019). Backed by GET / PUT
// /api/v1/admin/settings on the billing service. Owner-only — the
// billing handler enforces it, and the admin landing only links here
// for owner/admin roles.
//
// The legacy version of this file rendered the personal MFA + session
// page (/settings/security duplicates), which was the wrong surface
// for /admin/settings. This route now matches its title and the link
// from the admin landing.

interface FeatureFlags {
  ai_enabled: boolean
  advanced_workflow: boolean
  sso_enabled: boolean
  e_signatures: boolean
  custom_branding: boolean
  api_access: boolean
  data_rooms: boolean
  auto_detect_document_type?: boolean // New flag for auto-detecting document type
}

// Canonical flag order + English fallbacks. Display text comes from the
// catalogue (adm.flag.<key> / adm.flag.<key>_help) at render time.
const FLAG_LABELS: Record<string, { title: string; help: string }> = {
  ai_enabled:        { title: 'AI features',          help: 'Doc Q&A, semantic search, classification, NER.' },
  advanced_workflow: { title: 'Advanced workflows',   help: 'Approval chains, parallel routing, conditional branches.' },
  sso_enabled:       { title: 'SSO (SAML / OIDC)',    help: 'External identity providers for tenant sign-in.' },
  e_signatures:      { title: 'E-signatures',         help: 'In-app signing + DocuSign / Adobe Sign / QES connectors.' },
  custom_branding:   { title: 'Custom branding',      help: 'Tenant logo + accent color on signing + share-link pages.' },
  api_access:        { title: 'Public API',           help: 'External API keys + scoped REST access.' },
  data_rooms:        { title: 'Data rooms',           help: 'Time-limited M&A / due-diligence collaboration spaces.' },
  auto_detect_document_type: {
    title: 'Auto-detect document type on upload',
    help: 'If enabled, the system will automatically classify document type on upload and skip the manual prompt.'
  },
}

export function SettingsPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const { data, isLoading, isError, error, refetch } = useQuery<FeatureFlags>({
    queryKey: ['admin', 'tenant-settings'],
    queryFn: () => getTenantSettings() as Promise<FeatureFlags>,
    // 60s staleTime suppresses focus-triggered refetches while the user
    // is editing. The unsaved-draft guard below is the real fix; this
    // also reduces network noise.
    staleTime: 60_000,
  })
  const [draft, setDraft] = useState<FeatureFlags | null>(null)
  // Seed the draft from the server ONCE on initial load. Any later
  // refetch (focus, refetchInterval, manual refetch()) must not stomp
  // unsaved changes — see report 2026-05-28. The save mutation's
  // onSuccess explicitly resets the draft after a successful PUT, so
  // post-save sync still happens.
  useEffect(() => { if (data && draft === null) setDraft({ ...data }) }, [data, draft])

  const save = useAppMutation({
    mutationFn: () => updateTenantSettings(draft as unknown as Record<string, unknown>),
    onSuccess: (out) => {
      toast.success(t('adm.flag.saved'))
      qc.setQueryData(['admin', 'tenant-settings'], out)
      setDraft({ ...(out as FeatureFlags) })
    },
    onError: (e: Error) => toast.error(e.message || t('adm.flag.err_save')),
  })

  const dirty = !!draft && !!data && Object.keys(FLAG_LABELS).some((k) =>
    draft[k as keyof FeatureFlags] !== data[k as keyof FeatureFlags],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        variant="section"
        // A section of the Tenant settings hub, named as its tab is: not the hub's own name again.
        title={t('adm.tset.tab_flags')}
        description={t('adm.flag.description')}
        actions={
          <Button
            onClick={() => save.mutate()}
            disabled={!dirty}
            loading={save.isPending}
            data-testid="save-tenant-settings"
          >
            <Save className="me-1 h-4 w-4" /> {t('adm.flag.save')}
          </Button>
        }
      />

      {isLoading && <Skeleton className="h-64" />}

      {isError && (
        <Card className="flex items-start gap-2 border-destructive/40 bg-destructive/5 p-4 text-sm" data-testid="tenant-settings-error">
          <AlertTriangle className="mt-0.5 h-4 w-4 text-destructive" />
          <div className="flex-1">
            <p className="font-medium">{t('adm.flag.err_load')}</p>
            <p className="text-muted-foreground">
              {error instanceof Error ? error.message : t('adm.flag.err_server')}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()}>{t('adm.flag.retry')}</Button>
        </Card>
      )}

      {draft && (
        <ul className="space-y-2" data-testid="feature-flags-list">
          {Object.keys(FLAG_LABELS).map((key) => (
            <li key={key}>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t(`adm.flag.${key}`, { defaultValue: FLAG_LABELS[key].title })}</p>
                  <p className="text-xs text-muted-foreground">{t(`adm.flag.${key}_help`, { defaultValue: FLAG_LABELS[key].help })}</p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={!!draft[key as keyof FeatureFlags]}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                    className="h-4 w-4 rounded border-border"
                    data-testid={`flag-${key}`}
                  />
                  {draft[key as keyof FeatureFlags] ? t('adm.flag.enabled') : t('adm.flag.disabled')}
                </label>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Merged surface — this standalone URL redirects into the canonical
// tabbed page (/admin/tenant-settings?tab=flags). The page component stays
// exported so the shell can embed it: one rendering, one URL.
export const Route = createFileRoute('/_authenticated/admin/settings')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/tenant-settings', search: { tab: 'flags' }, replace: true })
  },
})
