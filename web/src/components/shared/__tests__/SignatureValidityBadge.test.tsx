// ADR 0072: what the badge says about a verifier report. The reports here are the server's real
// shapes; report() is the sealed QA document as the server's stored-version validator returns it
// (GET /signatures/documents/{id}/versions/{versionId}/verification).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PAdESReport, PAdESSignatureInfo } from '@/api/signatures'

const validateVersion = vi.fn()
vi.mock('@/api/signatures', () => ({
  validateVersion: (...a: unknown[]) => validateVersion(...a),
}))

import { SignatureValidityBadge } from '../SignatureValidityBadge'

function sig(over: Partial<PAdESSignatureInfo> = {}): PAdESSignatureInfo {
  return {
    signer_name: 'SeDoc Dev Signer', level: 'PAdES-B-B', cert_status: 'unknown', chain_valid: false,
    timestamp_valid: false, tamper_evident: true,
    errors: ['chain_unverifiable: x509: certificate signed by unknown authority'],
    ...over,
  }
}

function report(over: Partial<PAdESReport> = {}): PAdESReport {
  return {
    signature_count: 2, signatures: [sig(), sig()], ltv_enabled: false, tamper_evident: true,
    parsed_at: '2026-11-07T14:50:07Z',
    ...over,
  }
}

const empty = (errors: string[]) => report({ signature_count: 0, signatures: [], errors })

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
}

function renderBadge(props: Partial<React.ComponentProps<typeof SignatureValidityBadge>> = {}, client = newClient()) {
  return render(
    <QueryClientProvider client={client}>
      <SignatureValidityBadge documentId="d1" versionId="v2" {...props} />
    </QueryClientProvider>,
  )
}

const badge = () => screen.getByTestId('signature-validity-badge')

async function expectVerdict(r: PAdESReport, tone: string, text: string) {
  validateVersion.mockResolvedValue(r)
  renderBadge({ autoValidate: true })
  await waitFor(() => expect(badge()).toHaveAttribute('data-tone', tone))
  expect(badge()).toHaveTextContent(text)
}

beforeEach(() => {
  validateVersion.mockReset()
})

describe('<SignatureValidityBadge>', () => {
  it('does not call a document unsigned before anything has checked it', () => {
    renderBadge()
    expect(badge()).toHaveAttribute('data-tone', 'unverified')
    expect(badge()).toHaveTextContent('Not validated yet')
    expect(badge()).not.toHaveTextContent('Unsigned')
    expect(validateVersion).not.toHaveBeenCalled()
  })

  it('shows intact signatures from an untrusted key as intact, not as valid or tampered', async () => {
    await expectVerdict(report(), 'unknown', '2 signatures intact, signer not verified')
    expect(badge()).not.toHaveTextContent('Tampered')
    expect(badge()).not.toHaveTextContent('Unsigned')
  })

  it('never reads a non-PDF as tampered', async () => {
    await expectVerdict(empty(['not_a_pdf']), 'not_pdf', 'No seal: only a PDF can carry a PAdES signature')
    expect(badge()).not.toHaveTextContent('Tampered')
  })

  it('reads a PDF with no signature as unsigned', async () => {
    await expectVerdict(empty(['no_signatures']), 'unsigned', 'Unsigned')
  })

  it('reads a file the verifier could not parse as not validated, not as unsigned', async () => {
    await expectVerdict(empty(['parse_error']), 'unreadable', 'Could not validate this file')
  })

  it('reads a validation that ran out of time as not validated, not as tampered', async () => {
    await expectVerdict(report({ tamper_evident: false, errors: ['validation_timeout'] }), 'unreadable', 'Could not validate this file')
  })

  it('does not call a signature intact when its algorithm could not be checked', async () => {
    await expectVerdict(
      report({ signatures: [sig({ errors: ['cms_unsupported: cms: unsupported algorithm: digest 1.2.3'] }), sig()] }),
      'unreadable', 'Could not validate this file',
    )
  })

  it('reads a modified document as tampered', async () => {
    await expectVerdict(
      report({ tamper_evident: false, signatures: [sig({ tamper_evident: false, errors: ['digest_mismatch'] }), sig()] }),
      'invalid', 'Tampered after signing',
    )
  })

  it('calls signatures valid only when status and chain both hold', async () => {
    await expectVerdict(
      report({ signature_count: 1, signatures: [sig({ cert_status: 'valid', chain_valid: true, errors: undefined })] }),
      'valid', '1 valid signature',
    )
  })

  it('does not call a good revocation status valid over an unverified chain', async () => {
    await expectVerdict(
      report({ signatures: [sig({ cert_status: 'valid' }), sig({ cert_status: 'valid' })] }),
      'unknown', '2 signatures intact, signer not verified',
    )
  })

  it('reads a certificate expired since signing as indeterminate', async () => {
    await expectVerdict(
      report({ signature_count: 1, signatures: [sig({ cert_status: 'indeterminate', chain_valid: true })] }),
      'indeterminate', '1 signature (cert expired since signing)',
    )
  })

  it('reads a revoked certificate as revoked', async () => {
    await expectVerdict(
      report({ signature_count: 1, signatures: [sig({ cert_status: 'revoked', chain_valid: true })] }),
      'revoked', '1 signature revoked',
    )
  })

  it('says it could not validate when the file cannot be fetched', async () => {
    validateVersion.mockRejectedValue(new Error('boom'))
    renderBadge({ autoValidate: true })
    await waitFor(() => expect(badge()).toHaveAttribute('data-tone', 'unreadable'))
  })

  it('re-validates on request and shows the new verdict', async () => {
    validateVersion.mockResolvedValue(report())
    renderBadge()
    await userEvent.click(screen.getByTestId('signature-revalidate'))
    await waitFor(() => expect(badge()).toHaveAttribute('data-tone', 'unknown'))
    expect(validateVersion).toHaveBeenCalledTimes(1)
  })

  // The server validates the stored version itself: the badge names the version and sends no file.
  it('asks the server to validate the version on show', async () => {
    await expectVerdict(report(), 'unknown', 'intact')
    expect(validateVersion).toHaveBeenCalledWith('d1', 'v2', { suppressErrorToast: true })
  })

  // A version's bytes never change, so a verdict is kept per version: opening the panel again does
  // not ask again, and a new version is a new question.
  it('keeps the verdict per version', async () => {
    validateVersion.mockResolvedValue(report())
    const client = newClient()
    const first = renderBadge({ autoValidate: true }, client)
    await waitFor(() => expect(badge()).toHaveAttribute('data-tone', 'unknown'))
    first.unmount()
    const again = renderBadge({ autoValidate: true }, client)
    await waitFor(() => expect(badge()).toHaveAttribute('data-tone', 'unknown'))
    expect(validateVersion).toHaveBeenCalledTimes(1)
    again.unmount()
    renderBadge({ autoValidate: true, versionId: 'v3' }, client)
    await waitFor(() => expect(validateVersion).toHaveBeenCalledTimes(2))
    expect(validateVersion).toHaveBeenLastCalledWith('d1', 'v3', { suppressErrorToast: true })
  })

  it('has nothing to validate without a version', () => {
    renderBadge({ autoValidate: true, versionId: undefined })
    expect(badge()).toHaveAttribute('data-tone', 'unverified')
    expect(screen.getByTestId('signature-revalidate')).toBeDisabled()
    expect(validateVersion).not.toHaveBeenCalled()
  })

  // Owner decision 6: this server's own signer, once it is a configured trust anchor.
  it('reads a seal by a trusted signer as valid', async () => {
    const trusted = sig({ cert_status: 'valid', chain_valid: true, trust_anchor: true, errors: undefined })
    await expectVerdict(report({ signatures: [trusted, trusted] }), 'valid', '2 valid signatures')
  })

  // A signer that chains to a trusted CA, with no revocation source to ask: verified, but its
  // revocation could not be checked. Neither "valid" nor "signer not verified".
  it('says when a trusted signer could not be checked for revocation', async () => {
    const chained = sig({ cert_status: 'unknown', chain_valid: true, errors: undefined })
    await expectVerdict(
      report({ signatures: [chained, chained] }),
      'unchecked', '2 signatures by a trusted signer, revocation not checked',
    )
    expect(badge()).not.toHaveTextContent('not verified')
  })

  // Owner decision 6: an unsigned signature field painted over the page after signing.
  it('names a visible field added after signing as its own state', async () => {
    const overlay = 'visible_field_added_after_signing: a visible signature field was added after signing: object 14 added to /Annots'
    await expectVerdict(
      report({
        tamper_evident: false, errors: ['visible_field_added_after_signing'],
        signatures: [sig({ tamper_evident: false, errors: [overlay] }), sig({ tamper_evident: false, errors: [overlay] })],
      }),
      'overlay', 'Changed after signing: a visible signature field was added',
    )
    expect(badge()).not.toHaveTextContent('Tampered')
    expect(badge()).not.toHaveTextContent('intact')
  })

  it('still reads tampered when the overlay comes with another change', async () => {
    await expectVerdict(
      report({
        tamper_evident: false, errors: ['visible_field_added_after_signing'],
        signatures: [
          sig({ tamper_evident: false, errors: ['visible_field_added_after_signing: x'] }),
          sig({ tamper_evident: false, errors: ['digest_mismatch'] }),
        ],
      }),
      'invalid', 'Tampered after signing',
    )
  })
})
