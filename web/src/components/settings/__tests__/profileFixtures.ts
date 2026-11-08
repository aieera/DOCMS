// The signed-in user the Profile section tests share. Not a test file: the name keeps it out of the
// test glob, and the test files import it.
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'

export const TENANT_ID = '0192f3a4-5b6c-7d8e-9f01-23456789abcd'
export const CREATED = '2025-03-04T09:30:00Z'
export const LAST_LOGIN = new Date(Date.now() - 3 * 3_600_000).toISOString()

export const USER: User = {
  id: 'u-1',
  tenant_id: TENANT_ID,
  email: 'amina.alharbi@northwind.example',
  display_name: 'Amina Al-Harbi',
  role: 'compliance_officer',
  mfa_enabled: true,
  locale: 'en',
  created_at: CREATED,
  last_login_at: LAST_LOGIN,
}

export function signedInAs(user: User | null) {
  useAuthStore.setState({ user, isAuthenticated: user !== null })
}
