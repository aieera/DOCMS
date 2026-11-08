// Which tenant the sign-in form starts on: the link, then this device's last sign-in, then the
// deployment's default, then nothing. The slug is the only thing sign-in keeps in storage.
import { tenantHint } from './tenantHint'

export const LAST_TENANT_KEY = 'sedoc.lastTenant'

export type TenantSource = 'query' | 'last' | 'default' | 'none'

export function getLastTenant(): string | null {
  try {
    return tenantHint(localStorage.getItem(LAST_TENANT_KEY)) ?? null
  } catch {
    return null // storage refused (a private window, a blocked site): the form simply starts empty
  }
}

export function setLastTenant(slug: string): void {
  // The server trims a slug (user_repo.go:79), so `acme ` signs in. Store what a later read accepts,
  // and never let a bad value replace a good one.
  const valid = tenantHint(slug.trim())
  if (!valid) return
  try {
    localStorage.setItem(LAST_TENANT_KEY, valid)
  } catch {
    // Same: it is a convenience, and the sign-in has already succeeded.
  }
}

export function resolveInitialTenant(
  query: unknown,
  configured: string | undefined = import.meta.env.VITE_DEFAULT_TENANT,
): { slug: string; source: TenantSource } {
  const fromLink = tenantHint(query)
  if (fromLink) return { slug: fromLink, source: 'query' }
  const last = getLastTenant()
  if (last) return { slug: last, source: 'last' }
  const fromConfig = tenantHint(configured)
  if (fromConfig) return { slug: fromConfig, source: 'default' }
  return { slug: '', source: 'none' }
}
