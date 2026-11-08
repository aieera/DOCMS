// The presigned PUT goes where the server said, except for a URL signed for
// this machine's loopback, which only the same-origin /s3 route can reach for a
// browser elsewhere.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import axios from 'axios'

import { uploadToPresigned } from '../upload'

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof axios }>()
  return { default: { ...actual.default, create: actual.default.create, put: vi.fn() } }
})

const file = new File(['x'], 'a.pdf', { type: 'application/pdf' })
const QUERY = '?X-Amz-Signature=abc'

describe('uploadToPresigned', () => {
  beforeEach(() => vi.mocked(axios.put).mockReset().mockResolvedValue({}))

  it('leaves a client-reachable URL exactly as signed', async () => {
    const url = `http://192.168.70.22:3000/dms-us-east-1-hot/t/a.pdf${QUERY}`
    await uploadToPresigned(url, file)
    expect(vi.mocked(axios.put).mock.calls[0][0]).toBe(url)
  })

  it('leaves a real S3 URL exactly as signed', async () => {
    const url = `https://s3.example.com/dms-us-east-1-hot/t/a.pdf${QUERY}`
    await uploadToPresigned(url, file)
    expect(vi.mocked(axios.put).mock.calls[0][0]).toBe(url)
  })

  it('routes a loopback URL through /s3', async () => {
    await uploadToPresigned(`http://localhost:9000/dms-us-east-1-hot/t/a.pdf${QUERY}`, file)
    expect(vi.mocked(axios.put).mock.calls[0][0]).toBe(`/s3/dms-us-east-1-hot/t/a.pdf${QUERY}`)
  })
})
