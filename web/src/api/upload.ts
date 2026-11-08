import { api } from './client'
import axios from 'axios'
import type { UploadSession } from '@/types/api'

export async function initiateUpload(params: {
  filename: string; mime_type: string; size_bytes: number; sha256_hash?: string;
  workspace_id?: string; folder_id?: string;
}) {
  // suppressErrorToast: useUpload shows its own "<filename> — <reason>"
  // failure message; without this the interceptor raised a second,
  // near-duplicate toast for the same failure (QA SD-08).
  const { data } = await api.post<UploadSession>('/storage/uploads/initiate', params,
    { suppressErrorToast: true } as Parameters<typeof api.post>[2])
  return data
}

// toProxiedUploadUrl routes the presigned PUT through the web server's
// same-origin `/s3` route when the URL points at a loopback MinIO, the compose
// default for SEDOC_S3_PUBLIC_BASE. A browser on another machine would dial its
// own localhost, leaving a 0-byte document; the route forwards to MinIO with the
// Host the URL was signed for (s3ProxyRoutes in devProxy.ts). This covers the
// browser only: other clients use the URL as given, so anything that serves them
// sets SEDOC_S3_PUBLIC_BASE to an address they reach, and then this is a no-op.
function toProxiedUploadUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.port === '9000' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      return `/s3${u.pathname}${u.search}`
    }
  } catch {
    // Not an absolute URL — leave it untouched.
  }
  return raw
}

export async function uploadToPresigned(
  url: string, file: File, onProgress?: (pct: number) => void,
) {
  await axios.put(toProxiedUploadUrl(url), file, {
    headers: { 'Content-Type': file.type },
    onUploadProgress: (e) => {
      if (e.total && onProgress) onProgress(Math.round((e.loaded * 100) / e.total))
    },
  })
}

export async function completeUpload(uploadId: string, sha256?: string) {
  const { data } = await api.post(`/storage/uploads/${uploadId}/complete`, { sha256_hash: sha256 },
    { suppressErrorToast: true } as Parameters<typeof api.post>[2])
  return data
}
