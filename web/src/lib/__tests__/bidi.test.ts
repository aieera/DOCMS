import { describe, it, expect } from 'vitest'
import { isolate, isolateCount, isolateLtr, ltrRuns } from '../bidi'

describe('isolate', () => {
  it('wraps a value in FSI ... PDI', () => {
    expect(isolate('Acme')).toBe('\u2068Acme\u2069')
  })

  it('leaves the empty string empty', () => {
    expect(isolate('')).toBe('')
  })
})

// "50+" in an RTL sentence: the digits stay LTR but a trailing "+" is a neutral
// that takes the sentence's direction and lands in front of them ("+50"). The count and its "+"
// travel as one LTR unit.
describe('isolateCount', () => {
  it('wraps a count and its "+" in an LRI ... PDI isolate when there are more', () => {
    expect(isolateCount('50', true)).toBe('\u206650+\u2069')
    expect(isolateCount('1,200', true)).toBe('\u20661,200+\u2069')
  })

  it('leaves a count that is the whole story exactly as it was formatted', () => {
    expect(isolateCount('50', false)).toBe('50')
    expect(isolateCount('1,200', false)).toBe('1,200')
  })
})

describe('isolateLtr', () => {
  it('wraps a value in LRI ... PDI so a leading sign stays in front of its digits', () => {
    expect(isolateLtr('+3')).toBe('\u2066+3\u2069')
  })

  it('leaves the empty string empty', () => {
    expect(isolateLtr('')).toBe('')
  })
})

// QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence. A value that must read left to
// right is cut out of the text so markup can hold it (<BidiText>); the text itself is never parsed
// as markup.
describe('ltrRuns', () => {
  const ltr = (text: string) => ltrRuns(text).filter((r) => r.ltr).map((r) => r.text)

  it('cuts out a phone number, with its sign and its groups', () => {
    expect(ltrRuns('اتصل على +971 55 808 6462 اليوم')).toEqual([
      { text: 'اتصل على ', ltr: false },
      { text: '+971 55 808 6462', ltr: true },
      { text: ' اليوم', ltr: false },
    ])
    expect(ltr('الرقم +971558086462.')).toEqual(['+971558086462'])
    expect(ltr('هاتف 050-123-4567 أو (04) 123 4567')).toEqual(['050-123-4567', '(04) 123 4567'])
  })

  it('cuts out emails and links, leaving sentence punctuation outside', () => {
    expect(ltr('راسلنا على info@acme.ae، أو زر https://acme.ae/contact?x=1.')).toEqual([
      'info@acme.ae',
      'https://acme.ae/contact?x=1',
    ])
    expect(ltr('الموقع www.acme.ae)')).toEqual(['www.acme.ae'])
  })

  it('cuts out an IBAN and a TRN in groups', () => {
    expect(ltr('الآيبان AE07 0331 2345 6789 0123 456 للدفع')).toEqual(['AE07 0331 2345 6789 0123 456'])
    expect(ltr('الآيبان AE070331234567890123456')).toEqual(['AE070331234567890123456'])
    expect(ltr('رقم التسجيل الضريبي 100-1234-5670-0003')).toEqual(['100-1234-5670-0003'])
  })

  it('cuts out a file name that starts in Latin script', () => {
    expect(ltr('تم رفع 2026 budget-v2.xlsx و Quote_77.pdf')).toEqual(['budget-v2.xlsx', 'Quote_77.pdf'])
    expect(ltr('تم رفع عقد.pdf')).toEqual([])
  })

  it('leaves ordinary numbers, words and Arabic alone', () => {
    expect(ltr('لديك 3 مهام و 12 مستندا في 2026')).toEqual([])
    expect(ltr('Version 1.2.3 is out')).toEqual([])
    expect(ltrRuns('مرحبا')).toEqual([{ text: 'مرحبا', ltr: false }])
  })

  it('gives back exactly the text it was given', () => {
    for (const s of ['', 'a', 'call +971 55 808 6462, or mail a@b.co.', '<b>x</b> +1 (555) 010-9999']) {
      expect(ltrRuns(s).map((r) => r.text).join('')).toBe(s)
    }
    expect(ltrRuns('')).toEqual([])
  })
})
