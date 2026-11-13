import { PasswordInput } from '@/components/ui/PasswordInput'
import { copyText } from '@/lib/clipboard'
import { useId, useState } from 'react'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Copy, Plus, FileUp, Info } from 'lucide-react'

import { createUser, getUsers, inviteUser, type InviteUserResponse } from '@/api/admin'
import { getAdminPasswordPolicy } from '@/api/passwordPolicy'
import { PageHeader } from '@/components/shared/PageHeader'
import { UserTable } from '@/components/admin/UserTable'
import { BulkInviteDialog } from '@/components/admin/BulkInviteDialog'
import { Button } from '@/components/ui/shadcn/button'
import { ErrorState } from '@/components/ui/ErrorState'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog'
import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { Input } from '@/components/ui/shadcn/input'
import { Label } from '@/components/ui/label'
import { LabeledSelect as Select } from '@/components/ui/shadcn/select'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { DEFAULT_PASSWORD_POLICY, MAX_PASSWORD_BYTES } from '@/lib/passwordPolicy'

const ROLE_OPTIONS = [
  { value: 'member', label: 'Member' },
  { value: 'admin', label: 'Admin' },
  { value: 'owner', label: 'Owner' },
]

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Mode = 'invite' | 'direct'

function buildActivationURL(slug: string, token: string): string {
  return `${window.location.origin}/accept-invite?tenant=${encodeURIComponent(slug)}&token=${encodeURIComponent(token)}`
}

export function UsersPage() {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => getUsers(),
  })

  const [open, setOpen] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('invite')
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState('member')
  const [password, setPassword] = useState('')
  // null until the administrator touches the box: until then it follows the tenant's default, so the
  // default that arrives late (or is saved on the policy page meanwhile) still fills it, and a choice
  // made by hand is never overwritten.
  const [mustChangeChoice, setMustChangeChoice] = useState<boolean | null>(null)
  const [issued, setIssued] = useState<InviteUserResponse | null>(null)
  const mustChangeId = useId()

  const reset = () => {
    setEmail(''); setDisplayName(''); setRole('member'); setPassword(''); setIssued(null); setMode('invite')
    setMustChangeChoice(null)
  }
  const close = () => { setOpen(false); reset() }

  // The tenant's rules, read through the policy page's own key so a save there refreshes this. Only
  // while the dialog is open. While it loads, or when it fails, the default rules and an unticked box
  // stand in and the server remains the authority on the password.
  const policyQuery = useQuery({
    queryKey: ['admin-password-policy'],
    queryFn: getAdminPasswordPolicy,
    enabled: open,
  })
  const minLength = policyQuery.data?.min_length ?? DEFAULT_PASSWORD_POLICY.min_length
  // What goes to the server: the admin's choice, else the tenant default once it is known. While it is
  // unknown (loading, or the read failed) and the box is untouched this is undefined, so the field is
  // left out and the server applies the tenant's default; sending the unticked box would override it.
  const mustChangeToSend = mustChangeChoice ?? policyQuery.data?.require_change_on_admin_set
  const mustChange = mustChangeToSend ?? false // what the box shows

  const invite = useAppMutation({
    mutationFn: () => inviteUser(email.trim(), role, displayName.trim() || email.trim()),
    onSuccess: (resp) => {
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      setIssued(resp)
      toast.success(`Invitation created for ${email.trim()}`)
    },
    onError: (err: unknown) => toast.error(messageFrom(err) ?? 'Failed to send invitation'),
  })

  const create = useAppMutation({
    mutationFn: () => createUser(email.trim(), password, displayName.trim() || email.trim(), role, mustChangeToSend),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      toast.success(`User ${email.trim()} created`)
      setOpen(false)
      reset()
    },
    onError: (err: unknown) => toast.error(messageFrom(err) ?? 'Failed to create user'),
  })

  const emailOk = EMAIL_RE.test(email.trim())
  // Bytes, as the server counts them (bcrypt refuses more than 72): a letter that takes two bytes counts twice.
  const passwordBytes = new TextEncoder().encode(password).length
  const passwordOk = passwordBytes >= minLength && passwordBytes <= MAX_PASSWORD_BYTES
  const busy = invite.isPending || create.isPending

  // QA SD-21: `required` handed refusals to the native browser bubble
  // ("Please fill out this field.") while other failures were toasts —
  // three styles in one dialog. House style is inline-under-the-field:
  // errors appear after a submit attempt, wired via the Input's error prop.
  const [submitted, setSubmitted] = useState(false)
  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setSubmitted(true)
    if (email.trim() === '' || !emailOk) return
    if (mode === 'direct' && !passwordOk) return
    if (mode === 'invite') invite.mutate()
    else create.mutate()
  }

  const users = data?.items ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        variant="section"
        title={t('identity.users.title')}
        description={t('identity.users.description')}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setBulkOpen(true)}
              aria-label={t('identity.users.bulk_invite_aria')}
              data-testid="bulk-invite"
            >
              <FileUp className="h-4 w-4" /> {t('identity.users.bulk_invite')}
            </Button>
            <Button onClick={() => setOpen(true)} aria-label={t('identity.users.add_user')} data-testid="add-user">
              <Plus className="h-4 w-4" /> {t('identity.users.add_user_btn')}
            </Button>
          </>
        }
      />

      <div className="flex items-start gap-2.5 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        <div className="space-y-1">
          <p>
            <strong className="text-foreground">&ldquo;{t('identity.users.hint_last_sign_in_term')}&rdquo;</strong>{' '}{t('identity.users.hint_last_sign_in')}
          </p>
          <p>
            {t('identity.users.hint_workspace_roles')}{' '}
            {/* text-primary here failed AA in dark (axe: 4.24:1 on this
                bg-primary/5 tinted panel, needs 4.5) — text-foreground
                plus the underline keeps it legible and still reads as
                a link without relying on the marginal primary token. */}
            <Link to="/workspaces" className="text-foreground underline underline-offset-2">{t('identity.users.members_link')}</Link>.
          </p>
        </div>
      </div>

      {/* UserTable wraps the canonical DataTable internally — its
          isLoading + empty handling now flow through the shared
          chrome (skeleton row + "No results" text). The Card wrapper
          here just gives it a single shadowed surface. On a query
          failure `data` is undefined too, so without this branch
          DataTable would render its "No users yet" empty copy on a
          fetch error — swap in ErrorState with a real retry instead. */}
      {isError ? (
        <ErrorState
          message={t('errors.users_load', "Couldn't load users")}
          onRetry={() => void refetch()}
        />
      ) : (
        <UserTable users={users} isLoading={isLoading} />
      )}

      <BulkInviteDialog open={bulkOpen} onOpenChange={setBulkOpen} />

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{issued ? 'Invitation ready' : 'Add a new user'}</DialogTitle>
            <DialogDescription>
              {issued
                ? 'Share the activation link below — the invitee uses it to set their password (valid 72h).'
                : mode === 'invite'
                  ? 'They receive a one-time link to set their own password.'
                  : 'You set their initial password directly. They can sign in immediately.'}
            </DialogDescription>
          </DialogHeader>
          {issued ? (
            <ActivationLinkPanel issued={issued} onClose={close} />
          ) : (
            <form className="space-y-4" onSubmit={onSubmit}>
              <ModeTabs mode={mode} onChange={setMode} disabled={busy} />
              <Input
                label={t('identity.users.email')}
                type="email"
                placeholder={t('identity.users.email_placeholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
                autoComplete="email"
                error={
                  email.trim() === ''
                    ? (submitted ? 'Enter an email address.' : undefined)
                    : !emailOk
                      ? 'Enter a valid email address'
                      : undefined
                }
              />
              <Input
                label={t('identity.users.display_name')}
                placeholder={t('identity.users.name_placeholder')}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
              />
              <Select label={t('identity.users.role')} value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
              {mode === 'direct' && (
                <>
                  <PasswordInput
                    label={t('identity.users.initial_password')}
                    placeholder={t('identity.users.password_placeholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    error={
                      password === ''
                        ? (submitted
                            ? t('identity.users.password_required', { min: minLength, max: MAX_PASSWORD_BYTES })
                            : undefined)
                        : passwordBytes < minLength
                          ? t('identity.users.password_too_short', { min: minLength })
                          : passwordBytes > MAX_PASSWORD_BYTES
                            ? t('identity.users.password_too_long', { max: MAX_PASSWORD_BYTES })
                            : undefined
                    }
                  />
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id={mustChangeId}
                      className="mt-0.5"
                      checked={mustChange}
                      onCheckedChange={(v) => setMustChangeChoice(v === true)}
                      disabled={busy}
                    />
                    <Label htmlFor={mustChangeId} className="font-normal leading-snug">
                      {t('identity.users.must_change_password')}
                    </Label>
                  </div>
                </>
              )}
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={close} disabled={busy}>
                  {t('identity.users.cancel')}
                </Button>
                <Button type="submit" disabled={busy} loading={busy}>
                  {mode === 'invite' ? 'Send invitation' : 'Create user'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Two-mode segmented control. Same visual language as the document
// detail tab pill.
function ModeTabs({ mode, onChange, disabled }: { mode: Mode; onChange: (m: Mode) => void; disabled: boolean }) {
  const opts: { value: Mode; label: string }[] = [
    { value: 'invite', label: 'Invite by email' },
    { value: 'direct', label: 'Create with password' },
  ]
  return (
    <div className="inline-flex w-full gap-1 rounded-md bg-muted/60 p-1 text-xs" role="tablist">
      {opts.map((o) => {
        const active = mode === o.value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex-1 rounded-sm px-3 py-1.5 transition-all',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'bg-background text-foreground shadow-xs font-medium' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function ActivationLinkPanel({ issued, onClose }: { issued: InviteUserResponse; onClose: () => void }) {
  const { t } = useTranslation('common')
  const url = buildActivationURL(issued.tenant_slug, issued.invite_token)
  const copy = async () => {
    try { await copyText(url); toast.success(t('identity.users.link_copied')) }
    catch { toast.error(t('identity.users.copy_failed')) }
  }
  return (
    <div className="space-y-4">
      <Card className="p-3">
        <p className="text-xs uppercase tracking-wider text-muted-foreground">
          Activation URL for {issued.user.email}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <code className="flex-1 truncate rounded-lg bg-muted px-2 py-1 text-xs font-mono">{url}</code>
          <Button type="button" size="sm" variant="outline" onClick={copy} aria-label={t('identity.users.copy_link')}>
            <Copy className="h-3 w-3" />
          </Button>
        </div>
      </Card>
      <p className="text-xs text-muted-foreground">
        {t('identity.users.smtp_hint')}
      </p>
      <div className="flex justify-end">
        <Button type="button" onClick={onClose}>{t('identity.users.done')}</Button>
      </div>
    </div>
  )
}

function messageFrom(err: unknown): string | undefined {
  const e = err as { response?: { data?: { message?: string } }; message?: string }
  return e?.response?.data?.message ?? e?.message
}

// Merged surface — this standalone URL redirects into the canonical
// tabbed page (/admin/identity?sub=users). The page component stays
// exported so the shell can embed it: one rendering, one URL.
export const Route = createFileRoute('/_authenticated/admin/users')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/identity', search: { sub: 'users' }, replace: true })
  },
})
