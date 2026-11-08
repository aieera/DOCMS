// Save (or update) a report, with an optional delivery schedule.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  createReport, updateReport,
  type AnalyticsQuery, type SavedReport, type SaveReportInput,
} from '@/api/analytics'
import { useAppMutation } from '@/hooks/useAppMutation'
import { Button } from '@/components/ui/shadcn/button'
import { Dialog } from '@/components/ui/Dialog'
import { Input } from '@/components/ui/shadcn/input'
import { notify } from '@/lib/notify'

export type ChartType = 'table' | 'bar' | 'line' | 'pie'

// The mutation below raises the one toast for a failed save (PF-17).
const SILENT = { suppressErrorToast: true }

const INTERVALS: Array<{ labelKey: string; minutes: number }> = [
  { labelKey: 'reports.interval_hourly', minutes: 60 },
  { labelKey: 'reports.interval_daily', minutes: 1440 },
  { labelKey: 'reports.interval_weekly', minutes: 10080 },
]

// Keys, each written out so a reader can grep for it. These rendered the raw enum value ("in_app").
const CHANNELS: Array<{ value: string; labelKey: string }> = [
  { value: 'in_app', labelKey: 'reports.channel_in_app' },
  { value: 'email', labelKey: 'reports.channel_email' },
  { value: 'digest', labelKey: 'reports.channel_digest' },
]

export function SaveReportDialog({ existing, query, chartType, onClose, onSaved }: {
  existing: SavedReport | null
  query: AnalyticsQuery
  chartType: ChartType
  onClose: () => void
  onSaved: (r: SavedReport) => void
}) {
  const { t } = useTranslation('common')
  const [name, setName] = useState(existing?.name ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const [scheduled, setScheduled] = useState(existing?.schedule_enabled ?? false)
  const [intervalMinutes, setIntervalMinutes] = useState(existing?.schedule_interval_minutes || 1440)
  const [cron, setCron] = useState(existing?.schedule_cron ?? '')
  const [channels, setChannels] = useState<string[]>(existing?.channels ?? ['in_app'])

  const save = useAppMutation({
    mutationFn: () => {
      const input: SaveReportInput = {
        name, description, query, chart_type: chartType,
        schedule_enabled: scheduled,
        schedule_cron: cron.trim(),
        schedule_interval_minutes: cron.trim() ? 0 : intervalMinutes,
        channels,
      }
      return existing ? updateReport(existing.id, input, SILENT) : createReport(input, SILENT)
    },
    onSuccess: (r) => { notify.success(t('reports.saved')); onSaved(r) },
    defaultErrorMessage: t('reports.save_error'),
  })

  const toggleChannel = (c: string) => {
    setChannels((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]))
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={existing ? t('reports.save_changes') : t('reports.save_report')}>
      <div className="space-y-3">
        <Input label={t('reports.name')} value={name} onChange={(e) => setName(e.target.value)} data-testid="report-name" />
        <Input label={t('reports.desc')} value={description} onChange={(e) => setDescription(e.target.value)} />

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={scheduled} onChange={(e) => setScheduled(e.target.checked)} data-testid="report-scheduled" />
          {t('reports.schedule')}
        </label>

        {scheduled && (
          <div className="space-y-2 rounded-md bg-muted p-3">
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium">{t('reports.frequency')}</span>
              <select
                value={cron.trim() ? 'cron' : String(intervalMinutes)}
                onChange={(e) => {
                  if (e.target.value === 'cron') setCron('0 9 * * 1')
                  else { setCron(''); setIntervalMinutes(Number(e.target.value)) }
                }}
                className="w-full rounded-md border border-input bg-muted px-2 py-1.5"
              >
                {INTERVALS.map((i) => <option key={i.minutes} value={i.minutes}>{t(i.labelKey)}</option>)}
                <option value="cron">{t('reports.custom_cron')}</option>
              </select>
            </label>
            {cron.trim() !== '' && (
              <Input
                label={t('reports.cron_label')}
                value={cron}
                onChange={(e) => setCron(e.target.value)}
              />
            )}
            <div>
              <p className="mb-1 text-xs font-medium">{t('reports.notify_via')}</p>
              <div className="flex gap-3 text-sm">
                {CHANNELS.map((c) => (
                  <label key={c.value} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={channels.includes(c.value)} onChange={() => toggleChannel(c.value)} />
                    {t(c.labelKey)}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>{t('reports.cancel')}</Button>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending || !name.trim() || (scheduled && channels.length === 0)}
            data-testid="report-save-confirm"
          >
            {t('reports.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
