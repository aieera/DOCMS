// The notification service stores finished English sentences: the row has a type and two strings,
// no parameters (services/*/ write them; see lib/notificationText). So an Arabic reader's inbox is
// translated here, from the sentences the services are known to write.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import i18n from 'i18next'

import arCommon from '../../../public/locales/ar/common.json'
import { isolate, isolateLtr } from '../bidi'
import { formatNumber } from '../formatters'
import { notificationText } from '../notificationText'

const row = (type: string, title: string, body = '') => ({ type, title, body })

describe('notificationText in English', () => {
  it.each([
    ['document.uploaded', 'Document uploaded', '"report.pdf" v2 is ready.'],
    ['document.shared', 'Document shared', '"report.pdf" was shared via link.'],
    ['document.shared', 'Secure share sent', 'You sent a zero-trust view-only share to a@b.co.'],
    ['document.shared', 'A document was shared with you', 'You now have permission to edit this document.'],
    ['folder.shared', 'A folder was shared with you', 'You now have permission to view this folder.'],
    ['workspace.shared', 'A workspace was shared with you', 'You now have permission to administer this workspace.'],
    ['comment.mention', 'You were mentioned in a comment', 'Please look at this'],
    ['task.mention', 'You were mentioned on a task', 'Please look at this'],
    ['task.assigned', 'A task was assigned to you', 'Check the contract'],
    ['task.overdue', 'Task is overdue', 'Check the contract'],
    ['task.completed', 'Task completed', 'Check the contract'],
    ['workflow.step_assigned', 'Workflow task assigned', 'You have a new workflow task: Approval'],
    ['workflow.cancelled', 'Approval cancelled', '"report.pdf" v3 was added during review, so its approval was cancelled.'],
    ['saved_search_match', 'New match for "Invoices"', '1 new match in your saved search'],
    ['saved_search_match', 'New matches for "Invoices"', '3 new matches in your saved search'],
    ['report_ready', 'Report "Q3" is ready', '12 rows — open the report to view or export.'],
    ['signature.requested', 'Signature Requested', 'Please sign "Contract.pdf".'],
    ['signature.cancelled', 'Signature request cancelled', 'The signature request for "Contract.pdf" was cancelled.'],
    ['signature.cancelled', 'Signature request cancelled', 'A signature request was cancelled.'],
  ])('reads as the server wrote it: %s %s %s', (type, title, body) => {
    const text = notificationText(row(type, title, body))
    expect(text.body.replace(/[⁦-⁩]/g, '')).toBe(body)
    expect(text.title.replace(/[⁦-⁩]/g, '')).toBe(title)
  })

  it('writes a due date as a date', () => {
    expect(notificationText(row('task.assigned', 'A task was assigned to you', 'Check the contract (due 2026-11-10)')).body.replace(/[\u2066-\u2069]/g, ''))
      .toBe('Check the contract (due Nov 10, 2026)')
  })

  it('leaves what it does not know as the server wrote it', () => {
    expect(notificationText(row('new.kind', 'Something new', 'A sentence from a newer service.'))).toEqual({
      title: 'Something new',
      body: 'A sentence from a newer service.',
    })
  })

  it('does not read a task named like a server sentence as one', () => {
    expect(notificationText(row('task.overdue', 'Task is overdue', '"x" v1 is ready.')).body).toBe('"x" v1 is ready.')
  })
})

describe('notificationText in Arabic', () => {
  beforeAll(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
  })
  afterAll(async () => {
    await i18n.changeLanguage('en')
  })

  it('translates the title and the sentence, and keeps the name as it is, isolated', () => {
    const { title, body } = notificationText(row('document.uploaded', 'Document uploaded', '"report.pdf" v2 is ready.'))
    expect(title).toBe(arCommon.notif_text.title.document_uploaded)
    expect(body).toContain(isolate('report.pdf'))
    expect(body).not.toMatch(/is ready/)
  })

  // Hand-back decision 4: the initiator of a run that new content cancelled hears of it in-app.
  it('translates a cancelled approval, keeping the file name isolated', () => {
    const { title, body } = notificationText(
      row('workflow.cancelled', 'Approval cancelled', '"report.pdf" v3 was added during review, so its approval was cancelled.'),
    )
    expect(title).toBe(arCommon.notif_text.title.approval_cancelled)
    expect(body).toContain(isolate('report.pdf'))
    expect(body).toContain(formatNumber(3))
    expect(body).not.toMatch(/during review/)
  })

  it('keeps a user\'s own words, the task\'s title and a comment, untouched', () => {
    expect(notificationText(row('task.overdue', 'Task is overdue', 'Check the contract')).body).toBe('Check the contract')
    expect(notificationText(row('comment.mention', 'You were mentioned in a comment', 'see p. 3')).body).toBe('see p. 3')
  })

  // services/signature lifecycle_events.go: the invitation and the cancel name the document.
  it('says a signing invitation and a cancel in the language', () => {
    const asked = notificationText(row('signature.requested', 'Signature Requested', 'Please sign "Contract.pdf".'))
    expect(asked.title).toBe(arCommon.notif_text.title.signature_requested)
    expect(asked.body).toBe(arCommon.notif_text.body.sign_titled.replace('{{file}}', isolate('Contract.pdf')))

    const cancelled = notificationText(row('signature.cancelled', 'Signature request cancelled', 'The signature request for "Contract.pdf" was cancelled.'))
    expect(cancelled.title).toBe(arCommon.notif_text.title.signature_cancelled)
    expect(cancelled.body).toBe(arCommon.notif_text.body.signature_cancelled.replace('{{file}}', isolate('Contract.pdf')))
    expect(notificationText(row('signature.cancelled', 'Signature request cancelled', 'A signature request was cancelled.')).body)
      .toBe(arCommon.notif_text.body.signature_cancelled_untitled)
  })

  it('isolates an address so it stays left to right', () => {
    expect(notificationText(row('document.shared', 'Secure share sent', 'You sent a zero-trust view-only share to a@b.co.')).body)
      .toContain(isolateLtr('a@b.co'))
  })

  it('counts by the language\'s own plurals', () => {
    const { title, body } = notificationText(row('saved_search_match', 'New matches for "Invoices"', '3 new matches in your saved search'))
    expect(title).toContain(isolate('Invoices'))
    expect(body).toBe(arCommon.notif_text.body.saved_search_few.replace('{{count, number}}', formatNumber(3)))
  })

  it('turns a digest into the language too, each line of it', () => {
    const { title, body } = notificationText(
      row('digest.comment.mention', '3 new comment mentions', '• You were mentioned in a comment\n• You were mentioned in a comment\n…and 1 more'),
    )
    expect(title).not.toMatch(/new/)
    expect(body.split('\n')[0]).toBe(`• ${arCommon.notif_text.title.mention_comment}`)
    expect(body.split('\n')[2]).not.toMatch(/more/)
  })
})
