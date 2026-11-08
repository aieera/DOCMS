import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/shadcn/tabs'
import { routeLabelKey } from '@/lib/routeMeta'
import { RecordsAdminPage } from './records'
import { RetentionPage } from './retention'

// Merge — Records & retention. The records file plan already owns retention
// schedules + disposition, and the retention page owns retention policies —
// the same records-management domain. Tab state is URL-driven via `?tab=`;
// the standalone /admin/records and /admin/retention routes still resolve
// for back-compat.
type Tab = 'records' | 'retention'

function RecordsRetentionPage() {
  const { t } = useTranslation('common')
  const navigate = useNavigate()
  const { tab } = Route.useSearch()
  const active: Tab = tab ?? 'records'
  return (
    <div className="space-y-4">
      {/* The hub owns the one h1, named as its card and crumb are; the tabs' panels are sections. */}
      <PageHeader noMargin title={t(routeLabelKey('/admin/records-retention'))} description={t('admin.card.admin_records_retention.desc')} />
      <Tabs value={active} onValueChange={(v) => navigate({ to: '/admin/records-retention', search: { tab: v as Tab } })}>
        <TabsList>
          <TabsTrigger value="records">{t('adm.recret.tab_records')}</TabsTrigger>
          <TabsTrigger value="retention">{t('adm.recret.tab_retention')}</TabsTrigger>
        </TabsList>
        <TabsContent value="records" className="mt-4"><RecordsAdminPage /></TabsContent>
        <TabsContent value="retention" className="mt-4"><RetentionPage /></TabsContent>
      </Tabs>
    </div>
  )
}

export const Route = createFileRoute('/_authenticated/admin/records-retention')({
  component: RecordsRetentionPage,
  validateSearch: (raw: Record<string, unknown>): { tab?: Tab } =>
    raw.tab === 'records' || raw.tab === 'retention' ? { tab: raw.tab } : {},
})
