// The inspector's Compliance tab (spec 8): the retention exemption, the records and integrity rows,
// the way into redaction (and its review queue while in that mode) and the compliance findings.
// Everything is read from `useViewer()`; the parts it hosts bring their own data.
import { useQuery } from '@tanstack/react-query'
import { Copy, Eraser } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { getVersions } from '@/api/documents'
import { RetentionExemptToggle } from '@/components/documents/RetentionExemptToggle'
import { CompliancePanel } from '@/components/intelligence/CompliancePanel'
import { RedactionReviewPanel } from '@/components/intelligence/RedactionReviewPanel'
import { IntegrityStatus } from '@/components/records/IntegrityStatus'
import { RecordStatus } from '@/components/records/RecordStatus'
import { InspectorSection } from '@/components/ui/InspectorPane'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Button } from '@/components/ui/shadcn/button'
import { copyText } from '@/lib/clipboard'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'

import { useRedactionBurn } from '../redactionBurn'
import { useRedactionLock } from '../redactionLock'
import { useViewer } from '../ViewerContext'

const H2 = 'text-sm leading-5 font-semibold'

export function ComplianceTab() {
  const { t } = useTranslation('documents')
  const { t: tc } = useTranslation('common')
  const { doc, documentId, versionId, caps, state, requestMode, isManager, wm } = useViewer()
  const burn = useRedactionBurn()
  const redacting = state.mode === 'redact' && Boolean(caps.redaction)
  // The queue's Apply is locked, with the reason, under a hold, on a declared record or a WORM lock
  // (B-I1: the server's queue path checks none of them; `false` while they are read), and while
  // another burn runs (BB-405: neither burn path refuses a stale version yet; PF-20). It takes the
  // viewer's burn lock as its request goes out (`reserveBurn`), from the version it carries.
  const lock = useRedactionLock(redacting)
  const applyBlockedReason = typeof lock === 'string' ? lock : burn.pending ? t('viewer.redaction.blocked') : lock
  // The queue's burn marks every approved candidate applied, so reviews wait while it runs (B-M1).
  const reviewBlockedReason = burn.pending?.kind === 'candidates' ? t('viewer.redaction.queue.review_locked') : undefined

  // The same list (and key) as the version history, so opening one fills the other.
  const versions = useQuery({
    queryKey: ['versions', documentId],
    queryFn: () => getVersions(documentId, { suppressErrorToast: true }),
  })
  const current = versions.data?.find((v) => v.id === doc.current_version_id)
  const sum = doc.sha256_hash

  const copySum = async () => {
    if (!sum) return
    try {
      await copyText(sum)
      notify.success(t('viewer.compliance.checksum_copied'))
    } catch {
      notify.error(t('viewer.compliance.checksum_copy_failed'))
    }
  }

  const records: PropertyItem[] = [
    {
      id: 'version',
      label: tc('explorer.prop.version'),
      value: current
        ? t('viewer.compliance.version_value', {
            n: formatNumber(current.version_number),
            what: current.label || current.change_summary || t('viewer.compliance.original_upload'),
          })
        : '—',
    },
    {
      id: 'checksum',
      label: t('viewer.compliance.checksum'),
      ltr: true,
      value: sum ? (
        <span className="flex items-center gap-1.5">
          <code dir="ltr" title={sum} className="min-w-0 flex-1 truncate font-mono text-xs">
            {sum}
          </code>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6 shrink-0"
            aria-label={t('viewer.compliance.copy_checksum')}
            onClick={() => void copySum()}
          >
            <Copy aria-hidden className="size-3.5" />
          </Button>
        </span>
      ) : (
        '—'
      ),
    },
    {
      id: 'copies',
      label: t('viewer.compliance.copies'),
      value:
        wm.status === 'ready'
          ? t('viewer.compliance.copies_both')
          : wm.status === 'processing'
            ? t('viewer.compliance.copies_processing')
            : t('viewer.compliance.copies_original'),
    },
    {
      id: 'record',
      // RecordStatus prints its own "Record" label, so the column shows none; the list keeps its term.
      label: <span className="sr-only">{t('viewer.records.label')}</span>,
      value: <RecordStatus documentId={documentId} canManage={isManager} />,
    },
    {
      id: 'integrity',
      label: t('viewer.compliance.integrity'),
      value: <IntegrityStatus documentId={documentId} />,
    },
  ]

  return (
    <>
      {/* The toggle hides itself from someone who may not manage it while nothing is set; the
          section goes with it, so no empty block is left behind. */}
      {(isManager || doc.retention_exempt) && (
        <InspectorSection data-testid="compliance-retention">
          <RetentionExemptToggle doc={doc} canManage={isManager} />
        </InspectorSection>
      )}

      <InspectorSection className="gap-3" data-testid="compliance-records">
        <h2 className={H2}>{t('viewer.compliance.records_title')}</h2>
        <PropertyList labelWidth={104} items={records} data-testid="records-list" />
      </InspectorSection>

      {caps.redaction && (
        <InspectorSection className="gap-3" data-testid="compliance-redaction">
          <h2 className={H2}>{t('viewer.compliance.redaction_title')}</h2>
          {redacting ? (
            <RedactionReviewPanel
              documentId={documentId}
              versionId={versionId}
              isAdminCaller={isManager}
              applyBlockedReason={applyBlockedReason}
              reviewBlockedReason={reviewBlockedReason}
              reserveBurn={(vid) => {
                const id = burn.reserve('candidates', undefined, vid)
                return id === null ? null : (queued) => (queued ? burn.confirm(id) : burn.cancel(id))
              }}
            />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t('viewer.compliance.redaction_text')}</p>
              <div>
                {/* Through the mode guard: entering redaction opens this tab's queue (PF-10). */}
                <Button variant="outline" size="sm" onClick={() => requestMode('redact')}>
                  <Eraser aria-hidden />
                  {t('viewer.compliance.redaction_open')}
                </Button>
              </div>
            </>
          )}
        </InspectorSection>
      )}

      <InspectorSection className="gap-3" data-testid="compliance-findings">
        <h2 className={H2}>{t('viewer.compliance.findings_title')}</h2>
        <CompliancePanel documentId={documentId} canRescan={isManager} />
      </InspectorSection>
    </>
  )
}
