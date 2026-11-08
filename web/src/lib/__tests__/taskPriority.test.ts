import { describe, it, expect, afterAll } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'

import { PRIORITY_TONE, priorityLabel } from '../taskPriority'
import arCommon from '../../../public/locales/ar/common.json'

describe('PRIORITY_TONE', () => {
  it('maps each priority to its dot tone', () => {
    expect(PRIORITY_TONE).toEqual({
      urgent: 'destructive',
      high: 'chart-1',
      normal: 'chart-5',
      low: 'muted',
    })
  })
})

describe('priorityLabel', () => {
  it('reads the capitalised catalogue labels, with normal now "Medium"', () => {
    expect(priorityLabel('urgent')).toBe('Urgent')
    expect(priorityLabel('high')).toBe('High')
    expect(priorityLabel('normal')).toBe('Medium')
    expect(priorityLabel('low')).toBe('Low')
  })

  describe('under Arabic', () => {
    afterAll(async () => {
      await act(async () => { await i18n.changeLanguage('en') })
    })

    it('reads the Arabic labels', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => { await i18n.changeLanguage('ar') })
      expect(priorityLabel('normal')).toBe('متوسطة')
      expect(priorityLabel('urgent')).toBe('عاجلة')
      expect(priorityLabel('high')).toBe('مرتفعة')
      expect(priorityLabel('low')).toBe('منخفضة')
    })
  })
})
