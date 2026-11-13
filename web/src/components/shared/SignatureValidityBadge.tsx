// ADR 0072 — PAdES-LTV validity badge.
//
// Renders a compact summary of the Tier-1 verifier's verdict on the document's current version +
// (when supplied) the Tier-2 EU DSS result. "Tier-2" is opt-in: it doesn't fire from the in-app UX
// (privacy + rate-limit concerns), but the badge accepts a tier2 prop so an admin tool can render
// the joint state.
//
// The verdict only ever comes from a report. With no report yet the badge says so: "Unsigned" is
// a finding about the file, and nothing has looked at the file until the verifier has run. It runs
// by itself with `autoValidate` (the panel sets it once a signature request has finished), and on
// Re-validate. The server validates the stored version itself (validateVersion), and a verdict is
// kept per version: a version's bytes never change.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { CheckCircle2, AlertTriangle, ShieldQuestion, RotateCw, ShieldOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { validateVersion, type PAdESReport } from '@/api/signatures'
import { Button } from '@/components/ui/shadcn/button'
import { useAppMutation } from '@/hooks/useAppMutation'

interface BadgeProps {
  documentId: string
  // versionId is the stored version the server validates. Without one there is nothing to check.
  versionId?: string
  // tier1 is a report the caller already holds. Without one the badge starts "not validated".
  tier1?: PAdESReport | null
  // autoValidate fetches a report on mount. The server reads the whole file to answer, so it is
  // for a document that has something to verify, not for every document.
  autoValidate?: boolean
  // tier2 is the optional EU DSS result. The frontend never calls
  // the EU validator itself — admins paste a result from the
  // nightly workflow when they want to surface it.
  tier2?: { passed: boolean; ranAt: string } | null
}

// A version's bytes never change; what can change a verdict is time (a certificate expiring) and
// a revocation, which Re-validate asks about on demand.
const REPORT_STALE_MS = 10 * 60_000

export function SignatureValidityBadge({ documentId, versionId, tier1, tier2, autoValidate = false }: BadgeProps) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const queryKey = ['pades-report', documentId, versionId ?? '']
  const auto = useQuery({
    queryKey,
    queryFn: () => validateVersion(documentId, versionId ?? '', { suppressErrorToast: true }),
    enabled: autoValidate && !!versionId,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: REPORT_STALE_MS,
    initialData: tier1 ?? undefined,
  })
  const revalidate = useAppMutation({
    // The failure is reported below, so the client's own toast would be a second message for it.
    mutationFn: () => validateVersion(documentId, versionId ?? '', { suppressErrorToast: true }),
    onSuccess: (r: PAdESReport) => {
      qc.setQueryData(queryKey, r)
      toast.success(t('viewer.signature_validity.revalidated'))
    },
    onError: () => toast.error(t('viewer.signature_validity.unreadable')),
  })

  const report = auto.data ?? null
  const tone = badgeTone(report, auto.isError && !report)
  const Icon = tone.icon
  const validating = !report && (auto.isFetching || revalidate.isPending)

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-md px-2 py-1 text-xs ${tone.cls}`}
      data-testid="signature-validity-badge"
      data-tone={tone.id}
    >
      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      <span>{validating ? t('viewer.signature_validity.validating') : summarize(t, tone.id, report)}</span>
      {report?.ltv_enabled && (
        <span className="rounded-full bg-white/40 px-1.5 py-0.5 font-mono text-[10px] dark:bg-black/30" data-testid="ltv-age">
          LTV {ltvAgeLabel(report.ltv_age)}
        </span>
      )}
      {tier2 && (
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
            tier2.passed ? 'bg-success/15 text-foreground' : 'bg-destructive/15 text-foreground'
          }`}
          data-testid="tier2-pill"
        >
          Tier-2 {tier2.passed ? '✓' : '✗'}
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="ms-1 h-6 px-1.5"
        onClick={() => revalidate.mutate()}
        loading={revalidate.isPending}
        disabled={!versionId}
        title={t('viewer.signature_validity.revalidate')}
        data-testid="signature-revalidate"
      >
        <RotateCw aria-hidden="true" className="h-3 w-3" />
      </Button>
    </div>
  )
}

type ToneId =
  | 'unverified' | 'unsigned' | 'not_pdf' | 'unreadable' | 'valid' | 'indeterminate' | 'revoked' | 'invalid'
  | 'overlay' | 'unchecked' | 'unknown'

interface Tone {
  id: ToneId
  cls: string
  icon: typeof CheckCircle2
}

const NEUTRAL = 'bg-muted text-muted-foreground shadow-xs'
const DANGER = 'bg-destructive/15 text-foreground shadow-xs'

function hasError(r: PAdESReport, code: string): boolean {
  return (r.errors ?? []).includes(code)
}

// The verifier's own code for "changed after signing: a visible signature field was added".
const OVERLAY = 'visible_field_added_after_signing'
// Per-signature codes that say the signed bytes, or the signature itself, changed.
const TAMPER_CODES = ['digest_mismatch', 'byte_range_', 'bytes_after_signature', 'cms_invalid', 'signature_unreadable']

// The overlay is its own state only when nothing else changed: any other change reads as tampered.
function onlyOverlay(r: PAdESReport): boolean {
  return hasError(r, OVERLAY) &&
    !r.signatures.some((s) => s.errors?.some((e) => TAMPER_CODES.some((c) => e.startsWith(c))))
}

function badgeTone(r: PAdESReport | null, failed: boolean): Tone {
  if (failed) return { id: 'unreadable', cls: NEUTRAL, icon: ShieldQuestion }
  if (!r) return { id: 'unverified', cls: NEUTRAL, icon: ShieldQuestion }
  // A file PAdES does not apply to, and a check that did not finish, say nothing about tampering:
  // the report's tamper_evident means nothing here, so they are settled before it is read.
  if (hasError(r, 'not_a_pdf')) return { id: 'not_pdf', cls: NEUTRAL, icon: ShieldQuestion }
  if (hasError(r, 'validation_timeout')) return { id: 'unreadable', cls: NEUTRAL, icon: ShieldQuestion }
  if (r.signature_count === 0) {
    return { id: hasError(r, 'no_signatures') ? 'unsigned' : 'unreadable', cls: NEUTRAL, icon: ShieldQuestion }
  }
  if (!r.tamper_evident) return { id: onlyOverlay(r) ? 'overlay' : 'invalid', cls: DANGER, icon: ShieldOff }
  // An algorithm the verifier does not implement: that signature was not checked at all.
  if (r.signatures.some((s) => s.errors?.some((e) => e.startsWith('cms_unsupported')))) {
    return { id: 'unreadable', cls: NEUTRAL, icon: ShieldQuestion }
  }
  switch (aggregateStatus(r)) {
    case 'revoked':
      return { id: 'revoked', cls: DANGER, icon: ShieldOff }
    case 'indeterminate':
      return { id: 'indeterminate', cls: 'bg-warning/15 text-warning-strong shadow-xs', icon: AlertTriangle }
    case 'valid':
      return { id: 'valid', cls: 'bg-success/15 text-foreground shadow-xs', icon: CheckCircle2 }
    case 'unchecked':
      return { id: 'unchecked', cls: NEUTRAL, icon: ShieldQuestion }
    default:
      return { id: 'unknown', cls: NEUTRAL, icon: ShieldQuestion }
  }
}

// Aggregate across all signatures: any revoked → revoked; any indeterminate → indeterminate; valid
// needs every signature's status good AND its chain verified. A good revocation answer about a
// certificate nothing vouches for proves nothing, and it reads "intact, signer not verified". Every
// chain verified but a revocation status nobody could answer (a trusted CA with no OCSP or CRL)
// reads "by a trusted signer, revocation not checked": verified, not valid.
function aggregateStatus(r: PAdESReport): 'revoked' | 'indeterminate' | 'valid' | 'unchecked' | 'unknown' {
  const items = r.signatures
  if (items.some((s) => s.cert_status === 'revoked')) return 'revoked'
  if (items.some((s) => s.cert_status === 'indeterminate')) return 'indeterminate'
  if (items.every((s) => s.cert_status === 'valid' && s.chain_valid)) return 'valid'
  return items.every((s) => s.chain_valid) ? 'unchecked' : 'unknown'
}

function summarize(t: TFunction<'documents'>, tone: ToneId, r: PAdESReport | null): string {
  const count = r?.signature_count ?? 0
  switch (tone) {
    case 'unverified':    return t('viewer.signature_validity.not_validated')
    case 'unsigned':      return t('viewer.signature_validity.unsigned')
    case 'not_pdf':       return t('viewer.signature_validity.not_pdf')
    case 'unreadable':    return t('viewer.signature_validity.unreadable')
    case 'invalid':       return t('viewer.signature_validity.tampered')
    case 'overlay':       return t('viewer.signature_validity.overlay')
    case 'unchecked':     return t('viewer.signature_validity.trusted_unchecked', { count })
    case 'valid':         return t('viewer.signature_validity.valid', { count })
    case 'indeterminate': return t('viewer.signature_validity.indeterminate', { count })
    case 'revoked':       return t('viewer.signature_validity.revoked', { count })
    case 'unknown':       return t('viewer.signature_validity.intact', { count })
  }
}

// ltvAgeLabel returns a human-readable "30d" / "2h" string from a
// nanosecond duration (Go time.Duration JSON shape).
function ltvAgeLabel(ns?: number): string {
  if (!ns || ns < 0) return 'fresh'
  const seconds = Math.floor(ns / 1_000_000_000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}
