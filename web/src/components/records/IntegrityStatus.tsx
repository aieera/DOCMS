import { useTranslation } from 'react-i18next'
import { ShieldCheck, ShieldAlert, ShieldQuestion, Lock } from 'lucide-react'

import { formatDate } from '@/lib/formatters'
import { isolateLtr } from '@/lib/bidi'

import { useIntegrityState } from './useIntegrity'

function short(h?: string) {
  return h ? `${h.slice(0, 8)}…${h.slice(-6)}` : '—'
}

/**
 * What is known about a document's audit integrity: the verified or tampered badge with the root
 * hash and the number of events it covers (or "Not verified" until someone runs Verify), and the
 * WORM indicator when the stored file is object-locked (its day is the UTC day it was locked until).
 * It only shows, and reads `useIntegrityState`; Verify and the WORM lock are actions of the More
 * menu (`useIntegrity().verify`, `WormLockDialog`).
 */
export function IntegrityStatus({ documentId }: { documentId: string }) {
  const { t } = useTranslation('documents')
  const { worm, proof } = useIntegrityState(documentId)

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="integrity-status">
      {proof ? (
        <>
          {proof.valid ? (
            <span className="inline-flex items-center gap-1 rounded bg-success/15 px-1.5 py-0.5 text-foreground" data-testid="badge-verified">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" /> {t('viewer.records.verified')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-foreground" data-testid="badge-tampered">
              <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5 text-destructive" /> {t('viewer.records.tampered')}
            </span>
          )}
          <span
            className="text-muted-foreground"
            title={t('viewer.records.proof_title', {
              root: isolateLtr(proof.root_hash),
              broken: isolateLtr(proof.broken_at ?? '—'),
            })}
          >
            {t('viewer.records.root', { hash: isolateLtr(short(proof.root_hash)) })}
            {' · '}
            {t('viewer.records.events', { count: Number(proof.count) })}
          </span>
        </>
      ) : (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <ShieldQuestion aria-hidden="true" className="h-3.5 w-3.5" /> {t('viewer.records.not_verified')}
        </span>
      )}

      {worm?.locked && (
        <span className="inline-flex items-center gap-1 rounded bg-info/10 px-1.5 py-0.5 text-foreground" data-testid="worm-indicator">
          <Lock aria-hidden="true" className="h-3.5 w-3.5 text-info" />
          {t('viewer.records.worm_until', { date: worm.worm_retain_until ? formatDate(worm.worm_retain_until, { utc: true }) : '' })}
        </span>
      )}
    </div>
  )
}
