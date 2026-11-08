import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Avatar } from '@/components/ui/shadcn/avatar'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'
import { useCurrentUser } from '@/hooks/useAuth'
import { can, Capable } from '@/lib/capabilities'
import { formatDate, formatDateTime, formatRelativeTime, formatShortId } from '@/lib/formatters'
import type { User } from '@/types/api'

import { SettingsCard } from './SettingsCard'
import { SettingsField } from './SettingsField'

// Keys written out, not built from the role: the extractor and a grep must find each one.
const ROLE_KEYS: Record<User['role'], string> = {
  owner: 'settings.role_owner',
  admin: 'settings.role_admin',
  member: 'settings.role_member',
  viewer: 'settings.role_viewer',
  guest: 'settings.role_guest',
  compliance_officer: 'settings.role_compliance_officer',
}

// Read-only inputs take the muted fill of a field the user cannot change. A long value ends in an
// ellipsis, not a half-drawn letter (the full text is still there to focus and scroll).
const READ_ONLY = 'bg-muted text-ellipsis text-muted-foreground'

/** A fact with no control: text on the label's line, at the label's size. */
function Fact({ children }: { children: ReactNode }) {
  return <div className="break-words text-sm leading-[14px] text-foreground">{children}</div>
}

/**
 * My settings, Profile (SP6 spec 5.3): who the account is.
 *
 * Today everything is read-only and the section registers no draft part. The photo buttons, the
 * editable name and the job title are behind `profile.avatar` and `profile.edit` (BB-606, BB-605):
 * with a key on they render their controls and nothing else, as no client function can exist
 * before its endpoint. The PR that ships the endpoint wires them into the draft.
 */
export function ProfileSection() {
  const { t } = useTranslation('common')
  const user = useCurrentUser()
  const editable = can('profile.edit')

  const name = user?.display_name ?? ''
  const email = user?.email ?? ''
  // The photo is a fallback of initials: from the name, else from the address.
  const photoName = name || email
  // A role the catalogue has no name for (one a newer server adds) shows as the server spells it.
  const roleKey: string | undefined = user ? ROLE_KEYS[user.role] : undefined

  const nameInput = {
    id: 'profile-name',
    'aria-describedby': editable ? undefined : 'profile-name-help',
    // An empty value has no direction of its own: let the placeholder and caret follow the page.
    dir: name ? ('auto' as const) : undefined,
    maxLength: 100,
  }

  return (
    <SettingsCard title={t('settings.section.profile')} lead={t('settings.profile.lead')}>
      <SettingsField label={t('settings.profile.photo')} help={t('settings.profile.photo_help')}>
        <div className="flex flex-wrap items-center gap-4">
          <Avatar src={user?.avatar_url} name={photoName} size={56} />
          <Capable cap="profile.avatar">
            {/* Controls only (deviation 8): the upload and delete calls arrive with BB-606. */}
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm">
                {t('settings.profile.upload_photo')}
              </Button>
              <Button type="button" variant="ghost" size="sm">
                {t('actions.remove')}
              </Button>
            </div>
          </Capable>
        </div>
      </SettingsField>

      <SettingsField
        label={t('settings.profile.name')}
        labelFor="profile-name"
        helpId="profile-name-help"
        help={editable ? undefined : t('settings.profile.name_help')}
      >
        {editable ? (
          // Keyed by the stored name, so a refreshed profile replaces what was typed.
          <Input key={name} {...nameInput} defaultValue={name} />
        ) : (
          <Input {...nameInput} readOnly value={name} className={READ_ONLY} />
        )}
      </SettingsField>

      <SettingsField
        label={t('settings.profile.email')}
        labelFor="profile-email"
        helpId="profile-email-help"
        help={t('settings.profile.email_help')}
      >
        {/* An address is never bidi-reordered: inside the Arabic UI "@northwind.example" would
            otherwise jump to the front. */}
        <Input
          id="profile-email"
          type="email"
          autoComplete="off"
          readOnly
          dir="ltr"
          value={email}
          aria-describedby="profile-email-help"
          className={READ_ONLY}
        />
      </SettingsField>

      <Capable cap="profile.edit">
        <SettingsField label={t('settings.profile.job_title')} labelFor="profile-job-title">
          <Input
            id="profile-job-title"
            maxLength={100}
            placeholder={t('settings.profile.job_title_placeholder')}
          />
        </SettingsField>
      </Capable>

      <SettingsField label={t('settings.role')}>
        <Fact>{roleKey ? t(roleKey) : (user?.role ?? '—')}</Fact>
      </SettingsField>

      <SettingsField label={t('settings.profile.org_id')}>
        <Fact>
          <span dir="ltr" title={user?.tenant_id} className="inline-block font-mono">
            {formatShortId('tnt', user?.tenant_id)}
          </span>
        </Fact>
      </SettingsField>

      {/* No row, rather than a dash, for a date the profile does not carry: the server always sends
          created_at, and leaves last_login_at out until the first sign-in. */}
      {user?.created_at && (
        <SettingsField label={t('settings.member_since')}>
          <Fact>{formatDate(user.created_at)}</Fact>
        </SettingsField>
      )}

      {user?.last_login_at && (
        <SettingsField label={t('settings.last_sign_in')}>
          <Fact>
            <time dateTime={user.last_login_at} title={formatDateTime(user.last_login_at)}>
              {formatRelativeTime(user.last_login_at)}
            </time>
          </Fact>
        </SettingsField>
      )}
    </SettingsCard>
  )
}
