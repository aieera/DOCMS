import { describe, expect, it } from 'vitest'

import { baseStem, isSameName, nextFreeName, numberedName, shortFileName } from '../uploadNames'

describe('numberedName', () => {
  it.each([
    ['report.pdf', 2, 'report (2).pdf'],
    ['report.final.pdf', 3, 'report.final (3).pdf'],
    ['notes', 2, 'notes (2)'],
    // A leading dot is part of the name, not an extension.
    ['.env', 2, '.env (2)'],
    ['archive.tar.gz', 2, 'archive.tar (2).gz'],
    ['تقرير.pdf', 2, 'تقرير (2).pdf'],
  ])('%s with %i is %s', (name, n, expected) => {
    expect(numberedName(name, n)).toBe(expected)
  })
})

describe('isSameName', () => {
  it('ignores case and surrounding space', () => {
    expect(isSameName('Report.PDF', ' report.pdf ')).toBe(true)
  })
  it('treats composed and decomposed accents as one name', () => {
    expect(isSameName('café.pdf', 'café.pdf')).toBe(true)
  })
  it('keeps different names apart', () => {
    expect(isSameName('report.pdf', 'report (2).pdf')).toBe(false)
    expect(isSameName('report.pdf', 'report.docx')).toBe(false)
  })
})

describe('nextFreeName', () => {
  it('is " (2)" when nothing is numbered yet', () => {
    expect(nextFreeName('report.pdf', ['report.pdf'])).toBe('report (2).pdf')
  })

  it('skips the numbers already taken', () => {
    expect(nextFreeName('report.pdf', ['report.pdf', 'report (2).pdf', 'report (3).pdf'])).toBe('report (4).pdf')
  })

  it('fills the first gap', () => {
    expect(nextFreeName('report.pdf', ['report.pdf', 'report (3).pdf'])).toBe('report (2).pdf')
  })

  it('compares names the way isSameName does', () => {
    expect(nextFreeName('Report.pdf', ['REPORT (2).PDF'])).toBe('Report (3).pdf')
  })

  // Uploading "report (2).pdf" when it exists asks for the next copy of "report.pdf", not
  // "report (2) (2).pdf".
  it('does not stack counters: a name that already ends in " (n)" counts on from there', () => {
    expect(nextFreeName('report (2).pdf', ['report.pdf', 'report (2).pdf'])).toBe('report (3).pdf')
  })

  it('works for a name without an extension', () => {
    expect(nextFreeName('notes', ['notes', 'notes (2)'])).toBe('notes (3)')
  })
})

describe('baseStem', () => {
  it.each([
    ['report.pdf', 'report'],
    ['report (2).pdf', 'report'],
    ['report (12)', 'report'],
    ['notes', 'notes'],
    ['.env', '.env'],
    // Only a counter at the very end counts.
    ['report (2) final.pdf', 'report (2) final'],
  ])('%s is %s', (name, expected) => {
    expect(baseStem(name)).toBe(expected)
  })
})

describe('shortFileName', () => {
  const long = `qa_${'a'.repeat(247)}.txt`

  it('leaves a name that fits alone', () => {
    expect(shortFileName('report final.pdf')).toBe('report final.pdf')
    expect(shortFileName('a'.repeat(60))).toBe('a'.repeat(60))
  })

  it('keeps the start and the end with its extension, at most 60 characters', () => {
    const short = shortFileName(long)
    expect(Array.from(short)).toHaveLength(60)
    expect(short.startsWith('qa_aaa')).toBe(true)
    expect(short.endsWith('.txt')).toBe(true)
    expect(short).toContain('…')
  })

  it('does not cut a character that takes two code units in half', () => {
    const short = shortFileName(`${'😀'.repeat(100)}.pdf`)
    expect(short).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(short.endsWith('.pdf')).toBe(true)
  })

  it('takes a limit', () => {
    expect(Array.from(shortFileName(long, 20))).toHaveLength(20)
  })

  it('survives an extension longer than the limit', () => {
    expect(Array.from(shortFileName(`a.${'b'.repeat(200)}`, 20))).toHaveLength(20)
  })
})
