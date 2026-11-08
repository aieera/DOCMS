// Per-tenant upload policy (migrations 000060, 000116). Admin-only
// surface — owner|admin enforced server-side. Empty arrays mean "no
// allowlist" and a null size "no limit", so the user-facing form treats
// them as the unrestricted default rather than blocking everything.
import { api } from './client'

export interface UploadPolicy {
  allowed_mime_types: string[]
  allowed_extensions: string[]
  max_file_size_bytes: number | null
}

export async function getUploadPolicy(): Promise<UploadPolicy> {
  const { data } = await api.get<UploadPolicy>('/admin/tenant/upload-policy')
  return data
}

export async function setUploadPolicy(p: UploadPolicy): Promise<UploadPolicy> {
  const { data } = await api.put<UploadPolicy>('/admin/tenant/upload-policy', p)
  return data
}
