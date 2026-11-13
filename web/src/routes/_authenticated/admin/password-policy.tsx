import { createFileRoute } from '@tanstack/react-router'
import { useId, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Info, KeyRound, LogIn } from 'lucide-react'

import { PageHeader } from '@/components/shared/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { Switch } from '@/components/ui/shadcn/switch'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/ErrorState'
import { useAppMutation } from '@/hooks/useAppMutation'
import {
  getAdminPasswordPolicy,
  saveAdminPasswordPolicy,
  type AdminPasswordPolicy,
} from '@/api/passwordPolicy'
import { MAX_PASSWORD_BYTES, PASSWORD_SPECIALS } from '@/lib/passwordPolicy'
import { routeLabelKey } from '@/lib/routeMeta'
import { useAuthStore } from '@/store/authStore'

// /admin/password-policy: the rules a new password must meet in this tenant, and the default for
// "users created with a password must choose their own at first sign-in". Backed by
// GET/PUT /api/v1/admin/password-policy (auth service; owner and admin only, PUT is a full replace).
// The server holds the bounds (a length outside 8..72 is a 400 on `min_length`); the page states them
// and refuses the same lengths first, so a Save is never sent that the server will refuse for that.
// A tightened policy applies to new passwords only; nobody is made to change an existing one.

const MIN_LENGTH = 8
const MAX_LENGTH = MAX_PASSWORD_BYTES

// The length is typed, so the form holds it as text: "", "1e1" and "10.5" must be shown and refused,
// not silently turned into a number. A whole number in the bounds is the only length there is.
interface Form {
  length: string
  upper: boolean
  lower: boolean
  digit: boolean
  special: boolean
  changeOnAdminSet: boolean
}

const toForm = (p: AdminPasswordPolicy): Form => ({
  length: String(p.min_length),
  upper: p.require_upper,
  lower: p.require_lower,
  digit: p.require_digit,
  special: p.require_special,
  changeOnAdminSet: p.require_change_on_admin_set,
})

/** The policy a form says, or null while its length is not a whole number from 8 to 72. */
function toPolicy(f: Form): AdminPasswordPolicy | null {
  const text = f.length.trim()
  if (!/^\d+$/.test(text)) return null
  const min = Number(text)
  if (min < MIN_LENGTH || min > MAX_LENGTH) return null
  return {
    min_length: min,
    require_upper: f.upper,
    require_lower: f.lower,
    require_digit: f.digit,
    require_special: f.special,
    require_change_on_admin_set: f.changeOnAdminSet,
  }
}

const samePolicy = (a: AdminPasswordPolicy, b: AdminPasswordPolicy) =>
  (Object.keys(a) as (keyof AdminPasswordPolicy)[]).every((k) => a[k] === b[k])

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string
  label: string
  hint?: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border px-3 py-2">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id}>{label}</Label>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={hint ? `${id}-hint` : undefined} />
    </div>
  )
}

function PasswordPolicyPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const uid = useId()
  const role = useAuthStore((s) => s.user?.role)
  const canManage = role === 'owner' || role === 'admin'

  const { data, isError, refetch } = useQuery({
    queryKey: ['admin-password-policy'],
    queryFn: getAdminPasswordPolicy,
    enabled: canManage,
  })

  // What the administrator has typed, until they have typed anything the form is the stored policy.
  const [edits, setEdits] = useState<Form | null>(null)
  const form = edits ?? (data ? toForm(data) : null)

  const save = useAppMutation({
    mutationFn: (p: AdminPasswordPolicy) => saveAdminPasswordPolicy(p),
    // The form follows the server again: what was typed goes, the policy just saved (a full replace,
    // so exactly what was sent) stands in until it is read back, and Save stays off meanwhile instead
    // of comparing the typed values with the policy from before the save.
    onSuccess: (_, saved) => {
      toast.success(t('adm.pwpol.saved'))
      qc.setQueryData<AdminPasswordPolicy>(['admin-password-policy'], saved)
      setEdits(null)
      void qc.invalidateQueries({ queryKey: ['admin-password-policy'] })
    },
    defaultErrorMessage: t('adm.pwpol.save_failed'),
  })

  // The page's name is the route map's (the tab and the crumb say it too), in every branch.
  const title = t(routeLabelKey('/admin/password-policy'))
  const description = t('adm.pwpol.description')
  if (!canManage) {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <Card className="p-8 text-center text-sm text-muted-foreground">{t('adm.pwpol.admin_only')}</Card>
      </div>
    )
  }
  if (!data && isError) {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <ErrorState message={t('adm.pwpol.load_failed')} onRetry={() => void refetch()} />
      </div>
    )
  }
  if (!data || form === null) {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <div className="flex justify-center py-12">
          <Spinner className="h-6 w-6" />
        </div>
      </div>
    )
  }

  const policy = toPolicy(form)
  const canSave = policy !== null && !samePolicy(policy, data)
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setEdits({ ...form, [key]: value })
  const bounds = { min: MIN_LENGTH, max: MAX_LENGTH }

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        description={description}
        actions={
          <Button size="sm" disabled={!canSave} loading={save.isPending} onClick={() => policy && save.mutate(policy)}>
            {t('adm.pwpol.save')}
          </Button>
        }
      />

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="h-4 w-4 text-primary" aria-hidden />
          {t('adm.pwpol.rules_title')}
        </h2>
        <div className="space-y-1.5">
          <Input
            type="number"
            inputMode="numeric"
            min={MIN_LENGTH}
            max={MAX_LENGTH}
            step={1}
            className="w-28"
            label={t('adm.pwpol.min_length')}
            value={form.length}
            onChange={(e) => set('length', e.target.value)}
            error={policy === null ? t('adm.pwpol.min_length_error', bounds) : undefined}
            aria-describedby={`${uid}-length-hint`}
          />
          <p id={`${uid}-length-hint`} className="text-xs text-muted-foreground">
            {t('adm.pwpol.min_length_hint', bounds)}
          </p>
        </div>
        <SwitchRow id={`${uid}-upper`} label={t('adm.pwpol.upper')} checked={form.upper} onChange={(v) => set('upper', v)} />
        <SwitchRow id={`${uid}-lower`} label={t('adm.pwpol.lower')} checked={form.lower} onChange={(v) => set('lower', v)} />
        <SwitchRow id={`${uid}-digit`} label={t('adm.pwpol.digit')} checked={form.digit} onChange={(v) => set('digit', v)} />
        <SwitchRow
          id={`${uid}-special`}
          label={t('adm.pwpol.special')}
          hint={
            <Trans
              ns="common"
              i18nKey="adm.pwpol.special_hint"
              values={{ chars: PASSWORD_SPECIALS }}
              components={[<bdi key="specials" dir="ltr" />]}
            />
          }
          checked={form.special}
          onChange={(v) => set('special', v)}
        />
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <LogIn className="h-4 w-4 text-primary" aria-hidden />
          {t('adm.pwpol.first_signin_title')}
        </h2>
        <SwitchRow
          id={`${uid}-change`}
          label={t('adm.pwpol.change_on_admin_set')}
          hint={t('adm.pwpol.change_on_admin_set_hint')}
          checked={form.changeOnAdminSet}
          onChange={(v) => set('changeOnAdminSet', v)}
        />
      </Card>

      <Card className="flex items-start gap-2 border-info/40 bg-info/5 p-3 text-xs">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
        <p className="text-muted-foreground">{t('adm.pwpol.note')}</p>
      </Card>
    </div>
  )
}

export const Route = createFileRoute('/_authenticated/admin/password-policy')({ component: PasswordPolicyPage })
