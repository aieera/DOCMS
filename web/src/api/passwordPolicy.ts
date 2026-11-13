import { SILENT } from './callOptions'
import { api } from './client'
import type { PasswordPolicy } from '@/lib/passwordPolicy'

function isPasswordPolicy(v: unknown): v is PasswordPolicy {
  if (typeof v !== 'object' || v === null) return false
  const p = v as Record<string, unknown>
  return (
    typeof p.min_length === 'number' &&
    typeof p.require_upper === 'boolean' &&
    typeof p.require_lower === 'boolean' &&
    typeof p.require_digit === 'boolean' &&
    typeof p.require_special === 'boolean'
  )
}

// The rules a new password must meet in `tenant` (a slug or the tenant id), public: the invite and
// reset pages read it before anyone is signed in. An unknown tenant is a 200 with the defaults, so a
// caller learns nothing about which tenants exist. Silent like the rest of the sign-in pages: the form
// keeps the default rules when this fails and the server stays the authority. Anything that is not a
// policy (a gateway answering with the page shell, say) is a failure too, since reading its missing
// numbers would pass or fail every password.
export async function getPublicPasswordPolicy(tenant: string): Promise<PasswordPolicy> {
  const { data } = await api.get<unknown>('/auth/password-policy', { params: { tenant }, ...SILENT })
  if (!isPasswordPolicy(data)) throw new Error('password policy: unexpected response')
  return {
    min_length: data.min_length,
    require_upper: data.require_upper,
    require_lower: data.require_lower,
    require_digit: data.require_digit,
    require_special: data.require_special,
  }
}

/** The tenant's whole policy as an administrator sees it: the rules, plus the default for forcing a change. */
export type AdminPasswordPolicy = PasswordPolicy & { require_change_on_admin_set: boolean }

// The forced-change default is the administrator's to read and set; the public endpoint never serves it.
function isAdminPasswordPolicy(v: unknown): v is AdminPasswordPolicy {
  return isPasswordPolicy(v) && typeof (v as unknown as Record<string, unknown>).require_change_on_admin_set === 'boolean'
}

// `GET /admin/password-policy` (owner and admin). Silent, like the public read: the page says a failed
// read itself, and the create-user dialog that pre-fills from it keeps its own default when it fails.
// A body that is not a policy (the SPA shell from a route nobody proxies) is a failure too.
export async function getAdminPasswordPolicy(): Promise<AdminPasswordPolicy> {
  const { data } = await api.get<unknown>('/admin/password-policy', SILENT)
  if (!isAdminPasswordPolicy(data)) throw new Error('admin password policy: unexpected response')
  return {
    min_length: data.min_length,
    require_upper: data.require_upper,
    require_lower: data.require_lower,
    require_digit: data.require_digit,
    require_special: data.require_special,
    require_change_on_admin_set: data.require_change_on_admin_set,
  }
}

// `PUT /admin/password-policy` replaces the whole policy (a length outside 8..72 is a 400 on
// `min_length`). Silent: the page shows the server's reason once, in its own toast.
export async function saveAdminPasswordPolicy(p: AdminPasswordPolicy): Promise<void> {
  await api.put(
    '/admin/password-policy',
    {
      min_length: p.min_length,
      require_upper: p.require_upper,
      require_lower: p.require_lower,
      require_digit: p.require_digit,
      require_special: p.require_special,
      require_change_on_admin_set: p.require_change_on_admin_set,
    },
    SILENT,
  )
}
