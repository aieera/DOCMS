import { z } from 'zod'

// "Work email" is a full address ("name@company.com"): the sign-in steps check it on blur and on
// submit before they call the server, and focus the field when it fails. The value is trimmed
// first, as the browser trims a type=email input. Lives beside EmailField, not in it, so the
// component file exports only a component.
const emailSchema = z.email()

export function isWorkEmail(s: string): boolean {
  return emailSchema.safeParse(s.trim()).success
}
