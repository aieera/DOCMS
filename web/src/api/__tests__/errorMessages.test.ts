// Backend status strings must not reach users verbatim (BUG-31).
//
// pkg/errors ToGRPCError sends validation failures as
// status.Error(codes.InvalidArgument, e.Error()), and Error() formats
// as "<CODE>: <message>" — so the grpc-gateway body is
// {"code":3,"message":"INVALID_ARGUMENT: required"} and that whole
// string used to land in a toast. The direct HTTP handlers emit the
// same vocabulary through the {type, message} HTTPError envelope.
//
// The mapping is deliberately keyed on that shared vocabulary only. An
// unrecognized code must pass through untouched rather than be mangled
// into a wrong sentence — these tests pin both directions.

import { describe, it, expect } from 'vitest'
import { humanizeStatusMessage, readErrorMessage } from '@/api/client'

describe('humanizeStatusMessage', () => {
  it('rewrites the exact string users reported seeing', () => {
    const out = humanizeStatusMessage('INVALID_ARGUMENT: required')
    expect(out).not.toMatch(/INVALID_ARGUMENT/)
    expect(out).toBe('A required value was missing.')
  })

  it('rewrites canonical gRPC code names too', () => {
    expect(humanizeStatusMessage('PERMISSION_DENIED: workspace')).toMatch(/permission/i)
    expect(humanizeStatusMessage('NOT_FOUND: resource not found')).toMatch(/couldn't find/i)
    expect(humanizeStatusMessage('UNAVAILABLE: connection refused')).toMatch(/temporarily unavailable/i)
  })

  it('keeps the backend detail when it carries more than the code does', () => {
    const out = humanizeStatusMessage('LEGAL_HOLD: document is under legal hold until 2027')
    expect(out).toMatch(/legal hold/i)
    expect(out).toMatch(/2027/)
    expect(out).not.toMatch(/LEGAL_HOLD/)
  })

  it('passes through anything that is not a known status prefix', () => {
    // No invented sentences for vocabulary we don't own.
    expect(humanizeStatusMessage('Could not reach the printer')).toBe('Could not reach the printer')
    expect(humanizeStatusMessage('SOME_UNKNOWN_CODE: whatever')).toBe('SOME_UNKNOWN_CODE: whatever')
    // QA SD-08: raw lower-case fragments get sentence-cased so they
    // don't read as debug spew ("user with this email already exists").
    expect(humanizeStatusMessage('name already taken')).toBe('Name already taken')
  })
})

describe('refusals with a sentence of their own', () => {
  const concurrency = /someone else changed/i

  it('a foreign-key violation never claims someone else edited it', () => {
    const gateway = { response: { status: 400, data: { code: 3, message: 'INVALID_REFERENCE: referenced item does not exist' } } }
    const rest = { response: { status: 400, data: { type: 'INVALID_REFERENCE', message: 'referenced item does not exist' } } }
    const delet = { response: { status: 409, data: { type: 'STILL_REFERENCED', message: 'still referenced by other records' } } }
    expect(readErrorMessage(gateway)).toBe('That refers to something that no longer exists. Reload and try again.')
    expect(readErrorMessage(rest)).toBe('That refers to something that no longer exists. Reload and try again.')
    expect(readErrorMessage(delet)).toBe("Other items still use this, so it can't be removed.")
    for (const e of [gateway, rest, delet]) expect(readErrorMessage(e)).not.toMatch(concurrency)
  })

  it('a held document refused on any route is one sentence', () => {
    const refused = (type: string, message: string) => ({ response: { status: 423, data: { type, message } } })
    expect(readErrorMessage(refused('WORM_LOCKED', 'document is WORM-locked until its retention date')))
      .toBe('This document is WORM-locked until its retention date.')
    expect(readErrorMessage(refused('LEGAL_HOLD', 'document is under legal hold')))
      .toBe('This document is under legal hold.')
    expect(readErrorMessage(refused('RECORD_DECLARED', 'document is a declared record; immutable until disposition')))
      .toBe("This document is a declared record. It can't change until its disposition.")
  })

  it('a real concurrency conflict still says so', () => {
    expect(readErrorMessage({ response: { status: 409, data: { type: 'CONFLICT', message: 'stale base version' } } })).toMatch(concurrency)
    expect(humanizeStatusMessage('ABORTED: stale')).toMatch(concurrency)
  })

  it('a refused upload says why, through the storage proxy envelope', () => {
    const body = (message: string) => ({ response: { status: 400, data: { type: 'InvalidArgument', message } } })
    expect(readErrorMessage(body('UPLOAD_EXECUTABLE: file content is an executable program')))
      .toBe('This file was blocked because it contains a program, whatever its name says.')
    expect(readErrorMessage(body('UPLOAD_INFECTED: file failed the virus scan')))
      .toBe('This file was blocked because the virus scan flagged it.')
  })

  // Owner decision 6: the signature service refuses a request on a non-PDF with a code; the user
  // reads the catalogue's sentence in their language, not the server's English detail.
  it('a signature request on a non-PDF says only a PDF can be signed', () => {
    const refused = { response: { status: 422, data: {
      error: 'SIGNATURE_NOT_PDF: only a PDF can be signed; this version is image/jpeg',
      code: 'SIGNATURE_NOT_PDF', message: 'Only a PDF can be signed.', message_ar: 'لا يمكن توقيع إلا ملفات PDF.',
    } } }
    expect(readErrorMessage(refused))
      .toBe('Only a PDF can be signed. Convert the file to PDF, upload it as a new version, then request signatures.')
  })
})

describe('readErrorMessage', () => {
  it('humanizes the grpc-gateway body (message carries the code)', () => {
    const err = {
      response: { status: 400, data: { code: 3, message: 'INVALID_ARGUMENT: required' } },
    }
    expect(readErrorMessage(err)).toBe('A required value was missing.')
  })

  it('rejoins the {type, message} HTTPError envelope so the code is visible', () => {
    // Reading `message` alone surfaced the bare fragment "not a uuid".
    const err = {
      response: { status: 400, data: { type: 'INVALID_ARGUMENT', message: 'not a uuid', field: 'id' } },
    }
    expect(readErrorMessage(err)).toBe("That identifier isn't valid.")
  })

  it('sentence-cases plain lower-case backend messages (SD-08)', () => {
    const err = { response: { status: 409, data: { error: 'name already taken' } } }
    expect(readErrorMessage(err)).toBe('Name already taken')
  })

  it('still returns null when there is no parsable envelope', () => {
    expect(readErrorMessage(new Error('boom'))).toBeNull()
    expect(readErrorMessage(undefined)).toBeNull()
  })

  // A bodiless 502 reaches axios as `data: ''`, and a gateway can send an envelope whose message is
  // blank. Neither is a reason: callers write `readErrorMessage(e) ?? <their own sentence>`, which
  // an empty string would have defeated (an empty toast).
  describe('an empty or blank reason is no reason', () => {
    it.each([
      ['an empty body', ''],
      ['a body of spaces and newlines', '  \n\t '],
      ['an empty object', {}],
      ['an empty error string', { error: '' }],
      ['a blank message', { message: '   ' }],
      ['a blank detail', { detail: '' }],
      ['a blank nested license message', { error: { code: 'X', message: ' ' } }],
      ['a type with a blank message', { type: 'INTERNAL', message: '' }],
    ])('%s reads as null', (_label, data) => {
      expect(readErrorMessage({ response: { status: 502, data } })).toBeNull()
    })

    it('skips a blank field and reads the next one that says something', () => {
      expect(readErrorMessage({ response: { status: 500, data: { error: '', message: 'Database is down' } } })).toBe('Database is down')
      expect(readErrorMessage({ response: { status: 500, data: { message: ' ', detail: 'Database is down' } } })).toBe('Database is down')
    })

    it('keeps a real reason as it was, spaces and all around the words', () => {
      expect(readErrorMessage({ response: { status: 409, data: 'Folder is locked' } })).toBe('Folder is locked')
    })
  })
})
