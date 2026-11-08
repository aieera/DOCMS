import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/shared/PageHeader'
import { routeLabelKey } from '@/lib/routeMeta'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/shadcn/tabs'
import { CompliancePage } from './compliance'
import { ResidencyPage } from './residency'
import { CertificationDashboard } from '@/components/records/CertificationDashboard'

// Consolidated admin surface — Compliance + Residency merged per the
// 2026-05-29 admin-consolidation plan. They already showed overlapping
// region/encryption data; tabs let admins move between the snapshot
// view and the per-document migration workflow without two sidebar
// entries.
//
// Tab state is URL-driven (`?tab=compliance|residency`) so deep links
// from the sidebar / docs / audit log work. The page owns the one h1 (QA
// 2026-11-04 #18: the Records certification tab had none); the embedded
// panels carry section headings. The two legacy routes
// (/admin/compliance, /admin/residency) still resolve and render the
// same components for bookmark compatibility.

type Tab = 'compliance' | 'residency' | 'certification'

interface DGSearch {
  tab?: Tab
}

function DataGovernancePage() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const { tab } = Route.useSearch()
  const active: Tab = tab ?? 'compliance'

  return (
    <div className="space-y-4">
      <PageHeader
        noMargin
        title={t(routeLabelKey('/admin/data-governance'))}
        description={t('adm.dg.description')}
      />
      <Tabs
        value={active}
        onValueChange={(v) =>
          navigate({ to: '/admin/data-governance', search: { tab: v as Tab } })
        }
      >
        <TabsList>
          <TabsTrigger value="compliance">{t('adm.dg.tab_compliance')}</TabsTrigger>
          <TabsTrigger value="residency">{t('adm.dg.tab_residency')}</TabsTrigger>
          <TabsTrigger value="certification">{t('adm.dg.tab_certification')}</TabsTrigger>
        </TabsList>
        <TabsContent value="compliance" className="mt-4">
          <CompliancePage />
        </TabsContent>
        <TabsContent value="residency" className="mt-4">
          <ResidencyPage />
        </TabsContent>
        <TabsContent value="certification" className="mt-4">
          <CertificationDashboard />
        </TabsContent>
      </Tabs>
    </div>
  )
}

export const Route = createFileRoute('/_authenticated/admin/data-governance')({
  component: DataGovernancePage,
  validateSearch: (raw: Record<string, unknown>): DGSearch => {
    const t = raw.tab
    if (t === 'compliance' || t === 'residency' || t === 'certification') return { tab: t }
    return {}
  },
})
