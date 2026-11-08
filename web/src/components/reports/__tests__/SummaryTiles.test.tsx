// The Custom report's three headline tiles: a figure lines up with its label in either direction,
// a group's name reads in its own script.
import { describe, it, expect, afterEach } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import type { QueryResult } from '@/api/analytics'
import arCommon from '../../../../public/locales/ar/common.json'
import { SummaryTiles } from '../SummaryTiles'

const RESULT: QueryResult = {
  columns: ['document_class', 'count'],
  rows: [['contract', 42], ['invoice', 17]],
}

afterEach(async () => {
  cleanup()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('SummaryTiles — direction', () => {
  it('leaves the total and the group count to the page direction, and the group name to its own script', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(<SummaryTiles result={RESULT} dimCount={1} dataset="documents" />)

    // Digits are neutral: `dir="auto"` on them would resolve to left to right and strand them at the
    // far edge from their label in Arabic.
    expect(screen.getByText('59')).not.toHaveAttribute('dir')
    expect(screen.getByText('2')).not.toHaveAttribute('dir')
    expect(screen.getByText('contract')).toHaveAttribute('dir', 'auto')
  })
})
