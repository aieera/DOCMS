// The uploader's name and the tooltips that explain the two fallbacks (moved out of the document
// route, PF-37): the chain is name, then email, then "Deleted user", then "Unknown user".

import i18n from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'

import arDocuments from '../../../../../public/locales/ar/documents.json'
import { uploaderKind, uploaderLabel, uploaderTooltip } from '../uploader'

describe('uploaderLabel', () => {
  it('is the display name, trimmed', () => {
    expect(uploaderLabel({ created_by_name: '  Sam Rivera ', created_by: 'u-1' })).toBe('Sam Rivera')
  })

  it('falls back to the email when there is no name', () => {
    expect(uploaderLabel({ created_by_name: '   ', created_by_email: ' sam@acme.test ', created_by: 'u-1' })).toBe('sam@acme.test')
  })

  it('says "Deleted user" when there is only an id: the account is gone', () => {
    expect(uploaderLabel({ created_by_name: '', created_by: 'u-1' })).toBe('Deleted user')
  })

  it('says "Unknown user" when there is not even an id', () => {
    expect(uploaderLabel({})).toBe('Unknown user')
    expect(uploaderLabel({ created_by_name: undefined, created_by: '' })).toBe('Unknown user')
  })
})

describe('uploaderTooltip', () => {
  it('explains a deleted user', () => {
    expect(uploaderTooltip({ created_by: 'u-1' })).toBe('Uploaded by a user whose account has been removed from this tenant.')
  })

  it('explains an unknown one', () => {
    expect(uploaderTooltip({})).toBe('Uploader metadata missing — predates user tracking.')
  })

  it('is empty for a name or an email, and never shows the raw id', () => {
    expect(uploaderTooltip({ created_by_name: 'Sam Rivera', created_by: 'u-1' })).toBe('')
    expect(uploaderTooltip({ created_by_email: 'sam@acme.test', created_by: 'u-1' })).toBe('')
  })
})

describe('uploaderKind', () => {
  it('names the case without comparing translated text', () => {
    expect(uploaderKind({ created_by_name: 'Sam', created_by: 'u-1' })).toBe('name')
    expect(uploaderKind({ created_by_email: 'sam@acme.test' })).toBe('email')
    expect(uploaderKind({ created_by: 'u-1' })).toBe('deleted')
    expect(uploaderKind({})).toBe('unknown')
  })
})

describe('in Arabic', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('reads the fallbacks and tooltips from the catalogue', async () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    expect(uploaderLabel({ created_by: 'u-1' })).toBe('مستخدم محذوف')
    expect(uploaderLabel({})).toBe('مستخدم غير معروف')
    expect(uploaderTooltip({ created_by: 'u-1' })).toBe(arDocuments.viewer.uploader.deleted_tooltip)
    expect(uploaderTooltip({})).toBe(arDocuments.viewer.uploader.unknown_tooltip)
    // A real name is never translated.
    expect(uploaderLabel({ created_by_name: 'Sam Rivera' })).toBe('Sam Rivera')
  })
})
