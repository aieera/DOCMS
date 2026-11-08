import { Check, X } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'

import { cn } from '@/lib/cn'
import { evaluatePasswordPolicy, type PolicyRule } from '@/lib/passwordPolicy'

// What a new password must be, ticked off as it is typed. The rules are `lib/passwordPolicy.ts`, the
// client's copy of what the server takes; the mark is drawn for sight and said in words for a screen
// reader, so a rule never rests on colour alone. The fields point their aria-describedby at `id`.
const RULES: readonly PolicyRule[] = ['length', 'upper', 'lower', 'digit', 'special', 'match']

export interface PasswordPolicyListProps {
  password: string
  confirm: string
  id?: string
}

export function PasswordPolicyList({ password, confirm, id }: PasswordPolicyListProps) {
  const { t } = useTranslation('auth')
  const met = evaluatePasswordPolicy(password, confirm)
  return (
    <ul id={id} className="flex flex-col gap-1.5 text-xs leading-4">
      {RULES.map((rule) => (
        <li
          key={rule}
          className={cn('flex items-center gap-2', met[rule] ? 'text-foreground' : 'text-muted-foreground')}
        >
          <span
            aria-hidden="true"
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
              met[rule] ? 'bg-chart-2/15' : 'bg-muted',
            )}
          >
            {met[rule] ? <Check className="h-3 w-3 text-chart-2" /> : <X className="h-3 w-3 text-muted-foreground" />}
          </span>
          <span className="sr-only">{t(met[rule] ? 'policy.met' : 'policy.unmet')}</span>
          <span>
            {rule === 'special' ? (
              <Trans i18nKey="auth:policy.special" components={[<bdi key="specials" dir="ltr" />]} />
            ) : (
              t(`policy.${rule}`)
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}
