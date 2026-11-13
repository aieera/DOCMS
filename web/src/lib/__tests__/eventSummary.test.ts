// QA SD-11: the document Details panel listed raw event-bus topics
// ("dms.notify.document.uploaded.v1 — 2 minutes ago"). Topic names and
// schema versions are implementation detail; anything topic-shaped gets
// a human label, and real sentences pass through untouched.
import i18n from 'i18next'
import { describe, expect, it } from 'vitest'

import { humanizeEventSummary } from '@/lib/eventSummary'
import arCommon from '../../../public/locales/ar/common.json'
import enCommon from '../../../public/locales/en/common.json'

describe('humanizeEventSummary (SD-11)', () => {
  it('maps known topics to product vocabulary', () => {
    expect(humanizeEventSummary('dms.document.created.v1')).toBe('Document created')
    expect(humanizeEventSummary('dms.notify.document.uploaded.v1')).toBe('Content uploaded')
    expect(humanizeEventSummary('dms.version.uploaded.v1')).toBe('New version uploaded')
    expect(humanizeEventSummary('dms.document.deleted.v1')).toBe('Moved to Trash')
    expect(humanizeEventSummary('dms.document.restored.v1')).toBe('Restored from Trash')
    expect(humanizeEventSummary('dms.version.restored.v1')).toBe('Version restored')
  })

  it('names every step of a signature in the English and Arabic catalogues', () => {
    expect(humanizeEventSummary('dms.signature.requested.v1')).toBe('Signature requested')
    expect(humanizeEventSummary('dms.signature.signed.v1')).toBe('Signature recorded')
    expect(humanizeEventSummary('dms.signature.completed.v1')).toBe('Signature completed')
    expect(humanizeEventSummary('dms.notify.signature_completed.v1')).toBe('Requester notified of signature')
    for (const key of ['signature_signed', 'notify_signature_completed'] as const) {
      expect(enCommon.event[key]).toBeTruthy()
      expect(arCommon.event[key]).toBeTruthy()
      expect(arCommon.event[key]).not.toBe(enCommon.event[key])
    }
  })

  // QA 2026-11-07: a cancel and the QES steps now reach the document's trail.
  it('names a cancel and the qualified-signature steps', () => {
    expect(humanizeEventSummary('dms.signature.cancelled.v1')).toBe('Signature request cancelled')
    expect(humanizeEventSummary('dms.notify.signature_cancelled.v1')).toBe('Signers told of the cancellation')
    expect(humanizeEventSummary('dms.notify.signature_requested.v1')).toBe('Signers asked to sign')
    expect(humanizeEventSummary('dms.audit.qes.started.v1')).toBe('Qualified signing started')
    expect(humanizeEventSummary('dms.audit.qes.signed.v1')).toBe('Qualified signature created')
    for (const key of ['signature_cancelled', 'notify_signature_cancelled', 'audit_qes_started', 'audit_qes_signed'] as const) {
      expect(enCommon.event[key]).toBeTruthy()
      expect(arCommon.event[key]).toBeTruthy()
      expect(arCommon.event[key]).not.toBe(enCommon.event[key])
    }
  })

  // QA finding 5: the audit service records a workflow step as the decision it carries.
  it('says what happened on a workflow step', () => {
    expect(humanizeEventSummary('dms.workflow.step_approved.v1')).toBe('Approval step approved')
    expect(humanizeEventSummary('dms.workflow.step_rejected.v1')).toBe('Approval step rejected')
    expect(humanizeEventSummary('dms.workflow.step_delegated.v1')).toBe('Approval step delegated')
    expect(humanizeEventSummary('dms.workflow.step_escalated.v1')).toBe('Approval step escalated')
    expect(humanizeEventSummary('dms.workflow.step_recalled.v1')).toBe('Approval recalled')
    expect(humanizeEventSummary('dms.workflow.step_expired.v1')).toBe('Approval step expired')
    expect(humanizeEventSummary('dms.workflow.step_cancelled.v1')).toBe('Approval step cancelled')
  })

  it('says them in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    try {
      expect(humanizeEventSummary('dms.workflow.step_approved.v1')).toBe(arCommon.event.workflow_step_approved)
      expect(humanizeEventSummary('dms.workflow.step_rejected.v1')).toBe(arCommon.event.workflow_step_rejected)
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('prettifies unknown topic-shaped strings instead of leaking them', () => {
    expect(humanizeEventSummary('dms.workflow.step_completed.v2')).toBe('Workflow step completed')
  })

  it('uppercases acronyms when de-slugging (SD-11 retest)', () => {
    // "Ocr quality completed" reads as a typo; the acronym table fixes it.
    expect(humanizeEventSummary('dms.ocr.quality.completed.v1')).toBe('OCR quality completed')
    expect(humanizeEventSummary('dms.pii.finding_raised.v1')).toBe('PII finding raised')
  })

  // `folder.renamed` was missing from the catalogue, so Arabic showed the English fallback (SP3 visual
  // check 7). The English label would read the same through the fallback, which is why the catalogue
  // itself is asserted and the Arabic sentence is.
  describe('a folder rename (SP3 visual check 7)', () => {
    it('has event.folder_renamed in the English and Arabic catalogues', () => {
      expect(enCommon.event.folder_renamed).toBe('Folder renamed')
      expect(arCommon.event.folder_renamed).toBe('تمت إعادة تسمية المجلد')
      // The same set of folder events in both: none of the folder family exists in one language only.
      const folderKeys = (c: { event: Record<string, string> }) => Object.keys(c.event).filter((k) => k.startsWith('folder_')).sort()
      expect(folderKeys(arCommon)).toEqual(folderKeys(enCommon))
    })

    it('reads dms.folder.renamed.v1 from the catalogue in English', () => {
      expect(i18n.exists('event.folder_renamed', { ns: 'common' })).toBe(true)
      expect(humanizeEventSummary('dms.folder.renamed.v1')).toBe('Folder renamed')
    })

    it('reads dms.folder.renamed.v1 in Arabic, not through the English fallback', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
      try {
        expect(humanizeEventSummary('dms.folder.renamed.v1')).toBe('تمت إعادة تسمية المجلد')
      } finally {
        await i18n.changeLanguage('en')
      }
    })
  })

  it('leaves human sentences alone', () => {
    expect(humanizeEventSummary('Signature requested from Manu')).toBe('Signature requested from Manu')
  })
})
