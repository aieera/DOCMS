import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useAppMutation } from '@/hooks/useAppMutation'
import { type ColumnDef } from '@tanstack/react-table'
import { toast } from 'sonner'
import { MoreHorizontal, Shield, Ban, KeyRound, LockKeyhole, UserCheck } from 'lucide-react'

import { DataTable } from '@/components/ui/DataTable'
import { Badge } from '@/components/ui/shadcn/badge'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { Button } from '@/components/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/shadcn/dialog'
import { LabeledSelect as Select } from '@/components/ui/shadcn/select'
import { changeUserRole, issueResetLink, resetMFA, suspendUser, reactivateUser } from '@/api/admin'
import { readErrorMessage } from '@/api/client'
import { ResetLinkDialog } from '@/components/admin/ResetLinkDialog'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'
import { formatRelativeTime } from '@/lib/formatters'

// The status pill's words, `common` keys. A status the client does not know shows as it comes.
const STATUS_LABEL: Record<string, string> = {
  active: 'identity.users.status_active',
  suspended: 'identity.users.status_suspended',
  deactivated: 'identity.users.status_deactivated',
}

const ROLE_OPTIONS = [
  { value: 'owner',              label: 'Owner — full tenant control' },
  { value: 'admin',              label: 'Admin — manage users + settings' },
  { value: 'member',             label: 'Member — read/write documents' },
  { value: 'viewer',             label: 'Viewer — read-only' },
  { value: 'compliance_officer', label: 'Compliance officer — legal hold + redaction' },
]

interface ActionState {
  user: User
  kind: 'role' | 'mfa' | 'suspend' | 'reactivate'
}

// Who may be offered "Reset password" on whose row. It mirrors the server's rule (an owner resets
// anyone but themselves; an admin only the roles below admin) so a refusal is not a click away; the
// server stays the authority and answers 403 / 409 whatever this says.
function canResetPasswordOf(caller: User | null, target: User): boolean {
  if (!caller || caller.id === target.id) return false
  if (caller.role === 'owner') return true
  return caller.role === 'admin' && target.role !== 'owner' && target.role !== 'admin'
}

// Who may be offered "Edit role" on an admin's row: an owner only, as the server rules (an admin who
// could demote another admin could then reset the "member" and promote the account back). Other rows
// keep the action; the server stays the authority there too.
function canEditRoleOf(caller: User | null, target: User): boolean {
  return target.role !== 'admin' || caller?.role === 'owner'
}

// UserTable renders the admin user list and wires the dropdown
// actions (Edit role, Reset MFA, Suspend) into real backend calls.
// Previously the dropdown items had no onSelect handlers — clicking
// any of them closed the menu silently.
export function UserTable({ users, isLoading }: { users: User[]; isLoading?: boolean }) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  // Single-slot action state — only one dialog open at a time.
  const [action, setAction] = useState<ActionState | null>(null)
  const [pendingRole, setPendingRole] = useState<string>('member')
  const caller = useAuthStore((s) => s.user)

  const close = () => setAction(null)

  const roleMut = useAppMutation({
    mutationFn: ({ id, role }: { id: string; role: string }) => changeUserRole(id, role),
    onSuccess: (_, vars) => {
      toast.success(`Role updated to ${vars.role}`)
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      close()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not change role'),
  })
  const mfaMut = useAppMutation({
    mutationFn: (id: string) => resetMFA(id),
    onSuccess: () => {
      toast.success(t('identity.users.mfa_reset_toast'))
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      close()
    },
    onError: (e: Error) => toast.error(e.message || 'Could not reset MFA'),
  })
  const suspendMut = useAppMutation({
    mutationFn: (id: string) => suspendUser(id),
    onSuccess: () => {
      toast.success(t('identity.users.suspended_toast'))
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      close()
    },
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? 'Could not suspend user'),
  })
  const reactivateMut = useAppMutation({
    mutationFn: (id: string) => reactivateUser(id),
    onSuccess: () => {
      toast.success(t('identity.users.reactivated_toast'))
      qc.invalidateQueries({ queryKey: ['admin', 'users'] })
      close()
    },
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? 'Could not reactivate user'),
  })

  // The reset link is held by this mutation alone (its result and the user it was asked for); closing
  // the dialog resets it, and `gcTime: 0` lets the client forget the result at once, so a closed
  // dialog leaves no token behind. Issuing changes nothing until the link is used: no confirm step.
  const resetLinkMut = useAppMutation({
    mutationFn: (u: User) => issueResetLink(u.id),
    gcTime: 0,
    // The request is silent (api/admin.ts), so this is the one message for any failure.
    onError: (e: unknown) => toast.error(readErrorMessage(e) ?? t('identity.users.reset_link_failed')),
  })
  const issued = resetLinkMut.isSuccess
    ? { email: resetLinkMut.variables.email, ...resetLinkMut.data }
    : null

  const columns: ColumnDef<User, unknown>[] = [
    {
      accessorKey: 'display_name',
      header: t('identity.users.col_user'),
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Avatar name={row.original.display_name} size="sm" />
          <div>
            <p className="text-sm font-medium">{row.original.display_name}</p>
            <p className="text-xs text-muted-foreground">{row.original.email}</p>
          </div>
        </div>
      ),
    },
    {
      accessorKey: 'role',
      header: t('identity.users.col_role'),
      cell: ({ row }) => {
        const r: string = row.original.role
        // Distinct color per privilege tier so an admin row reads
        // differently at a glance from a member row. Owner gets the
        // strongest accent; member stays neutral so the dominant
        // case doesn't shout.
        const cls =
          r === 'owner'
            ? 'border-violet-500/40 bg-violet-500/15 text-violet-700 dark:text-violet-300'
            : r === 'admin'
              ? 'border-purple-500/40 bg-purple-500/10 text-purple-700 dark:text-purple-300'
              : r === 'compliance_officer'
                ? 'border-warning/40 bg-warning/10 text-warning-strong'
                : r === 'viewer' || r === 'guest'
                  ? 'border-border bg-muted text-muted-foreground'
                  : 'border-border bg-card text-foreground'
        return (
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${cls}`}>
            {r}
          </span>
        )
      },
    },
    {
      accessorKey: 'status',
      header: t('identity.users.col_status'),
      cell: ({ row }) => {
        const s = row.original.status ?? 'active'
        // An invited account that has never signed in is neither a
        // success nor a problem — the green "active" tone overstated it.
        const neverLoggedIn = !row.original.last_login_at && s === 'active'
        const cls =
          neverLoggedIn
            ? 'border-border bg-muted text-muted-foreground'
            : s === 'active'
              ? 'border-success/40 bg-success/10 text-success'
              : s === 'suspended'
                // text-destructive fails AA in dark against any
                // destructive-tinted bg (axe: 3.29:1, needs 4.5) — the
                // token was never verified as plain label text, only
                // as white-on-solid-fill. text-foreground carries the
                // label; the red border/tint still reads as a warning.
                ? 'border-destructive/40 bg-destructive/10 text-foreground'
                : 'border-border bg-muted text-muted-foreground'
        const label = neverLoggedIn
          ? t('identity.users.status_never_signed_in')
          : STATUS_LABEL[s] ? t(STATUS_LABEL[s]) : s
        // No `capitalize`: the words come from the catalogue in sentence case ("Never signed in").
        return (
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
            {label}
          </span>
        )
      },
    },
    {
      accessorKey: 'mfa_enabled',
      header: t('identity.users.col_mfa'),
      cell: ({ row }) => (
        <Badge variant={row.original.mfa_enabled ? 'active' : 'draft'}>
          {row.original.mfa_enabled ? 'Enabled' : 'Off'}
        </Badge>
      ),
    },
    {
      accessorKey: 'last_login_at',
      header: t('identity.users.col_last_sign_in'),
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">
          {row.original.last_login_at ? formatRelativeTime(row.original.last_login_at) : t('identity.users.never')}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const u = row.original
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Actions for ${u.email}`} data-testid={`user-actions-${u.id}`}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canEditRoleOf(caller, u) && (
                <DropdownMenuItem
                  onSelect={() => { setPendingRole(u.role); setAction({ user: u, kind: 'role' }) }}
                  data-testid={`edit-role-${u.id}`}
                >
                  <Shield className="h-4 w-4" />
                  {t('identity.users.edit_role')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => setAction({ user: u, kind: 'mfa' })}
                data-testid={`reset-mfa-${u.id}`}
              >
                <KeyRound className="h-4 w-4" />
                Reset MFA
              </DropdownMenuItem>
              {canResetPasswordOf(caller, u) && (
                <DropdownMenuItem
                  onSelect={() => resetLinkMut.mutate(u)}
                  disabled={resetLinkMut.isPending}
                  data-testid={`reset-password-${u.id}`}
                >
                  <LockKeyhole className="h-4 w-4" />
                  {t('identity.users.reset_password')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {u.status === 'suspended' ? (
                <DropdownMenuItem
                  onSelect={() => setAction({ user: u, kind: 'reactivate' })}
                  data-testid={`reactivate-${u.id}`}
                >
                  <UserCheck className="h-4 w-4" />
                  Reactivate
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setAction({ user: u, kind: 'suspend' })}
                  data-testid={`suspend-${u.id}`}
                >
                  <Ban className="h-4 w-4" />
                  {t('identity.users.suspend')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  return (
    <>
      <DataTable
        columns={columns}
        data={users}
        isLoading={isLoading}
        emptyState={t('identity.users.empty_table')}
      />

      <Dialog open={action?.kind === 'role'} onOpenChange={(o) => { if (!o) close() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change role for {action?.user.email}</DialogTitle>
            <DialogDescription>
              {t('identity.users.owner_note')}
            </DialogDescription>
          </DialogHeader>
          <Select
            label={t('identity.users.new_role')}
            value={pendingRole}
            onValueChange={setPendingRole}
            options={ROLE_OPTIONS}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={close} disabled={roleMut.isPending}>{t('identity.users.cancel')}</Button>
            <Button
              onClick={() => action && roleMut.mutate({ id: action.user.id, role: pendingRole })}
              loading={roleMut.isPending}
              data-testid="change-role-confirm"
            >
              {t('identity.users.update_role')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={action?.kind === 'mfa'}
        onOpenChange={(o) => { if (!o) close() }}
        title={action ? `Reset MFA for ${action.user.email}?` : 'Reset MFA'}
        description={t('identity.users.reset_mfa_desc')}
        confirmLabel={t('identity.users.reset_mfa')}
        loading={mfaMut.isPending}
        onConfirm={() => action && mfaMut.mutate(action.user.id)}
      />

      <ConfirmDialog
        open={action?.kind === 'suspend'}
        onOpenChange={(o) => { if (!o) close() }}
        title={action ? `Suspend ${action.user.email}?` : 'Suspend user'}
        description={t('identity.users.suspend_desc')}
        confirmLabel={t('identity.users.suspend_confirm')}
        destructive
        loading={suspendMut.isPending}
        onConfirm={() => action && suspendMut.mutate(action.user.id)}
      />

      <ConfirmDialog
        open={action?.kind === 'reactivate'}
        onOpenChange={(o) => { if (!o) close() }}
        title={action ? `Reactivate ${action.user.email}?` : 'Reactivate user'}
        description={t('identity.users.reactivate_desc')}
        confirmLabel={t('identity.users.reactivate')}
        loading={reactivateMut.isPending}
        onConfirm={() => action && reactivateMut.mutate(action.user.id)}
      />

      <ResetLinkDialog issued={issued} onClose={resetLinkMut.reset} />
    </>
  )
}
