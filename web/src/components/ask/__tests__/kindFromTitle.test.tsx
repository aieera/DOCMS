import { describe, it, expect } from 'vitest'

import { kindFromTitle } from '../kindFromTitle'

describe('kindFromTitle', () => {
  it.each([
    ['a.pdf', 'pdf'],
    ['a.DOCX', 'word'],
    ['a.doc', 'word'],
    ['a.odt', 'word'],
    ['a.rtf', 'word'],
    ['a.xlsx', 'sheet'],
    ['a.csv', 'sheet'],
    ['a.ods', 'sheet'],
    ['a.pptx', 'slides'],
    ['a.key', 'slides'],
    ['a.png', 'image'],
    ['a.jpg', 'image'],
    ['a.webp', 'image'],
    ['a.txt', 'text'],
    ['a.md', 'text'],
    ['a.mp4', 'video'],
    ['a.mov', 'video'],
    ['Lease renewal 2026.final.pdf', 'pdf'],
    ['عقد الإيجار.PDF', 'pdf'],
  ] as const)('%s is %s', (title, kind) => {
    expect(kindFromTitle(title)).toBe(kind)
  })

  it.each([
    ['no extension', 'Leave policy'],
    ['an empty title', ''],
    ['an unknown extension', 'a.xyz'],
    ['a trailing dot', 'a.'],
    ['a version number, not an extension', 'Policy v2.0 draft'],
    ['an Object.prototype name as the extension', 'a.constructor'],
  ])('%s is other', (_, title) => {
    expect(kindFromTitle(title)).toBe('other')
  })
})
