// Reports: a fixed Overview and, for admins and owners, the Custom report builder (ADR 0119), both
// built from components/reports. The tab and the range are the URL's. Both tabs' state lives here,
// so a tab switch loses neither the builder's result nor a run in flight.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { PageLayout } from '@/components/layout/page-layout'
import { ReportBuilder } from '@/components/reports/ReportBuilder'
import { CustomActions, OverviewActions } from '@/components/reports/ReportsActions'
import { ReportsOverviewPanel } from '@/components/reports/ReportsOverview'
import { parseReportRange, type ReportRange } from '@/components/reports/reportsRange'
import { useReportBuilder } from '@/components/reports/useReportBuilder'
import { useReportsOverview } from '@/components/reports/useReportsOverview'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import { useAuthStore } from '@/store/authStore'
import '@/styles/reports-print.css'

type ReportsTab = 'overview' | 'custom'
type ReportsSearch = { tab?: ReportsTab; range?: ReportRange }

const OVERVIEW_LEAD: Record<ReportRange, string> = {
  '12m': 'reports.lead_12m',
  '6m': 'reports.lead_6m',
  ytd: 'reports.lead_ytd',
}

export const Route = createFileRoute('/_authenticated/reports')({
  validateSearch: (s: Record<string, unknown>): ReportsSearch => ({
    tab: s.tab === 'overview' || s.tab === 'custom' ? s.tab : undefined,
    // `parseReportRange` reads a mistyped value as 12m. Here it is dropped, not written back.
    range: parseReportRange(s.range) === s.range ? (s.range as ReportRange) : undefined,
  }),
  component: ReportsPage,
})

function ReportsPage() {
  const { t } = useTranslation('common')
  const role = useAuthStore((s) => s.user?.role)
  // The builder is admin-gated server-side. `enabled` stops only the hook's reads, so what keeps
  // anyone else from running, saving or deleting is never being given `ReportBuilder`.
  const canBuild = role === 'admin' || role === 'owner'
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/reports' })
  const writeSearch = (change: ReportsSearch) => {
    void navigate({ to: '/reports', search: (prev) => ({ ...prev, ...change }), replace: true })
  }

  const tab: ReportsTab = canBuild && search.tab === 'custom' ? 'custom' : 'overview'
  const range = parseReportRange(search.range)
  const overview = useReportsOverview(range)
  const custom = tab === 'custom'
  const builder = useReportBuilder({ enabled: canBuild, hidden: !custom })

  const page = (
    <PageLayout
      // The print stylesheet's scope (styles/reports-print.css).
      className="print-report"
      header={
        <PageHeader
          title={t('reports.title')}
          description={custom ? t('reports.description') : t(OVERVIEW_LEAD[range])}
          // On a phone the actions are a row of their own, for the range select to fill (§7.1).
          // On paper there are none: the lead says which range this is.
          className="max-sm:[&>div:last-child]:w-full print:[&>div:last-child]:hidden"
          actions={custom
            ? <CustomActions builder={builder} />
            : <OverviewActions overview={overview} onRangeChange={(next) => writeSearch({ range: next })} />}
        />
      }
      toolbar={canBuild && (
        <TabsList aria-label={t('reports.tabs_label')}>
          <TabsTrigger value="overview">{t('reports.tab_overview')}</TabsTrigger>
          <TabsTrigger value="custom">{t('reports.tab_custom')}</TabsTrigger>
        </TabsList>
      )}
    >
      {canBuild ? (
        <>
          {/* Unmounts when inactive: its data lives up here, and Recharts should not measure a hidden box. */}
          <TabsContent value="overview" className="mt-0">
            <ReportsOverviewPanel overview={overview} />
          </TabsContent>
          {/* `forceMount` alone leaves it showing: Radix computes `hidden` from it, so it is set here (PF-21). */}
          <TabsContent value="custom" forceMount hidden={!custom} className="mt-0">
            <ReportBuilder builder={builder} />
          </TabsContent>
        </>
      ) : (
        <ReportsOverviewPanel overview={overview} />
      )}
    </PageLayout>
  )

  return canBuild
    ? <Tabs value={tab} onValueChange={(next) => writeSearch({ tab: next === 'custom' ? 'custom' : 'overview' })}>{page}</Tabs>
    : page
}
