import { SILENT } from './callOptions'
import { api } from './client'

// -------- MFA -------------------------------------------------------------

// suppressErrorToast (client-side only): each dialog reports a failure once, inline (PF-2, PF-18).

export interface MFASetupResult {
  secret: string
  qr_code_uri: string
  recovery_codes: string[]
  warning?: string
}

export async function setupMFA() {
  const { data } = await api.post<MFASetupResult>('/auth/mfa/setup', undefined, SILENT)
  return data
}

export async function confirmMFA(totpCode: string) {
  const { data } = await api.post<{ mfa_enabled: boolean }>('/auth/mfa/confirm', { totp_code: totpCode }, SILENT)
  return data
}

export async function disableMFA(input: { totp_code?: string; recovery_code?: string }) {
  const { data } = await api.post<{ mfa_enabled: boolean }>('/auth/mfa/disable', input, SILENT)
  return data
}

// DEF-01 — rotate the recovery codes. The current authenticator code proves
// possession; only the codes change, the TOTP secret stays (never use
// setupMFA for this: re-running setup replaced the secret and locked the
// user out of their authenticator). The dialog shows errors inline, so the
// interceptor's generic toast is suppressed.
export async function regenerateRecoveryCodes(totpCode: string): Promise<string[]> {
  const { data } = await api.post<{ recovery_codes: string[] }>(
    '/auth/mfa/recovery-codes',
    { totp_code: totpCode },
    SILENT,
  )
  return data.recovery_codes ?? []
}

// -------- API keys --------------------------------------------------------

export interface APIKey {
  key_id: string
  key_prefix: string
  name: string
  scopes: string[]
  created_at: string
  last_used_at?: string | null
  expires_at?: string | null
  revoked_at?: string | null
}

export interface APIKeyIssued extends APIKey {
  api_key: string // plaintext; displayed once
  warning?: string
}

export async function listAPIKeys() {
  const { data } = await api.get<{ api_keys: APIKey[] }>('/auth/api-keys')
  return data.api_keys ?? []
}

export async function createAPIKey(input: { name: string; scopes: string[]; expires_in_days?: number }) {
  const { data } = await api.post<APIKeyIssued>('/auth/api-keys', input)
  return data
}

export async function revokeAPIKey(id: string) {
  await api.delete(`/auth/api-keys/${id}`)
}
