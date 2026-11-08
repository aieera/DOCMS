// The compliance badge in the viewer's title row (final review C-I-5): its risk words and its
// "Contains" hint come from the catalogue, in English and Arabic.
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import type { RiskLevel } from '@/api/compliance-pii'
import { isolateLtr } from '@/lib/bidi'

import { ComplianceBadge } from '../ComplianceBadge'

const wrap = (ui: ReactNode) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>

afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('<ComplianceBadge>', () => {
  it.each([
    ['critical', 'Critical risk'],
    ['high', 'High risk'],
    ['medium', 'Medium risk'],
    ['low', 'Low risk'],
  ] as const)('names a %s risk in words', (risk, text) => {
    render(wrap(<ComplianceBadge documentId="d1" inline={{ overall_risk: risk }} />))
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('draws nothing without a risk', () => {
    const { container } = render(wrap(<ComplianceBadge documentId="d1" inline={{ overall_risk: 'none' as RiskLevel }} />))
    expect(container).toBeEmptyDOMElement()
  })

  it('says which kinds of data it found, the first five', () => {
    render(wrap(<ComplianceBadge documentId="d1" inline={{ overall_risk: 'high', entity_types_found: ['SSN', 'EMAIL', 'PHONE', 'IBAN', 'DOB', 'MRN'] }} />))
    expect(screen.getByText('High risk')).toHaveAttribute('title', `Contains: ${isolateLtr('SSN, EMAIL, PHONE, IBAN, DOB')}`)
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    render(wrap(<ComplianceBadge documentId="d1" inline={{ overall_risk: 'critical', entity_types_found: ['SSN'] }} />))
    const label = screen.getByText(arDocuments.viewer.findings.risk.critical)
    expect(label).toHaveAttribute('title', arDocuments.viewer.compliance.badge_contains.replace('{{types}}', isolateLtr('SSN')))
  })
})
