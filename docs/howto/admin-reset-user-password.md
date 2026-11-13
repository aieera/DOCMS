# Resetting a user's password, and setting your organization's password rules

For tenant administrators (role **owner** or **admin**) and the operators who run SeDoc.

SeDoc does not email password links, so **Forgot password?** on the sign-in page says to ask
your administrator. Three tools in the admin area cover what that page cannot:

| Tool | Where | Use it when |
|---|---|---|
| **Reset password** (a reset link) | Users, the **...** menu on a user's row | A user has forgotten their password, is locked out, or you want them to replace a password someone else knows |
| **User must choose a new password at first sign-in** | Users, **Add user**, **Create with password** | You create an account with a password you chose, and the person should replace it the first time they sign in |
| **Password policy** | Admin, **Security**, **Password policy** | You want a longer minimum or fewer or more required character types for everyone |

## Which one do I use?

- **The user already has an account and cannot sign in:** send a **reset link**. They choose
  their own new password, so you never learn it.
- **You are creating an account and would rather not invite by email:** use **Create with
  password**, leave the box **User must choose a new password at first sign-in** ticked, and
  tell the person the temporary password. They sign in with it once and are made to choose
  their own before they get in. Nothing else is signed in on the way: until they choose, no
  session exists.
- **You want the user to pick the password themselves from the start:** use **Invite by
  email** instead. Invited users choose their own password and are never asked to change it
  again.

The first-sign-in change is only set when an account is created. To make an existing user
replace a password, send them a reset link.

## Send a reset link

1. Open the **Users** page (**Admin**, **Identity & access**) and open the **...** menu on the user's row.
2. Choose **Reset password**. A dialog shows the link, a **Copy link** button and the time it
   expires.
3. Copy the link and give it to the user yourself: in person, by phone, or in a message you
   trust. SeDoc does not send it. Anyone who holds the link can set that user's password
   until it expires, so do not post it in a shared channel or a ticket.
4. Click **Done**. The link is gone from the screen. If you lose it, send a new one.

The user opens the link, types a new password twice, and is sent to the sign-in page.

What the link does:

- **It is valid for 30 minutes and works once.** After that, or after it is used, the user
  sees "This reset link has expired or was already used."
- **A new link voids the old one.** Only the newest link for a user works, so send a second
  link if the first was lost or mistyped.
- **Using it signs the user out everywhere.** Every session of that user, on every device, is
  ended when they set the new password. They also start with a clean slate for sign-in
  attempts: a lockout from too many wrong passwords is cleared.
- **A password the rules refuse does not use up the link.** The user can try again until
  the 30 minutes run out.
- **It also removes any pending "must choose a new password" mark**, since the user has just
  chosen one.

The audit log records that a link was issued (who asked, for whom and until when) as
`dms.user.password_reset_issued.v1`, and the password change as
`dms.auth.password_changed.v1`. Neither event contains the link or the password.

### Who may reset whom

| You are | You may reset |
|---|---|
| **Owner** | Anyone in your organization except yourself |
| **Admin** | Members, guests, viewers and compliance officers. **Not** owners or other admins |
| Anyone else | Nobody |

Only an owner can reset an owner or an admin. Otherwise an admin could take over a more
powerful account by resetting its password. The **Reset password** action does not appear on
rows you may not use, and the server refuses it if it is sent anyway.

Nobody can reset their own password this way, so an owner who forgets theirs needs another
owner to send the link.

The action is refused with a message ("Could not create a reset link" or the server's own
reason) when the user:

- is **suspended** or otherwise not active: reactivate them first;
- has **not accepted their invitation** yet and so has no password: re-send the invitation;
- signs in through **SSO, LDAP or SCIM** and has no local password: reset it in your identity
  provider.

Each administrator may make **20 link requests an hour**. Every request counts, including
refused ones (for a suspended user, say). The hour is a fixed window that starts at the
administrator's first request, so once 20 are used the rest are refused until it ends.

## Create a user who must choose their own password

1. Open the **Users** page (**Admin**, **Identity & access**), then click **Add user**.
2. Choose **Create with password** and fill in the email, name, role and a temporary
   password. The password must meet your [password policy](#set-the-password-rules).
3. The box **User must choose a new password at first sign-in** is ticked or not according to
   the policy's default (below). Tick or untick it for this one account.
4. Click **Create user**, and tell the person their temporary password.

At their first sign-in the person enters the temporary password and, if your organization
uses two-step verification, the second step as usual. Then the page asks them to **Choose a
new password**, showing your rules. After they do, they are signed in. Their temporary
password stops working, and any other sessions it had are ended.

Good to know:

- **The first sign-in must be in the web app.** The mobile app and the Office add-ins cannot
  show the **Choose a new password** step, so tell the person to sign in in a browser first.
- The new password cannot be the temporary one.
- The page holds the sign-in open for **10 minutes**. If it lapses, or the person gets the
  password wrong five times in a row, they see "This sign-in has expired" and sign in again
  with the temporary password. The temporary password stays valid until they succeed.
- If they close the tab halfway, nothing is lost: the next sign-in repeats two-step
  verification and then asks for the new password again.

## Set the password rules

Open **Admin**, **Security**, **Password policy**. The page applies to the whole
organization.

| Setting | Default | Notes |
|---|---|---|
| Minimum length | 12 | From 8 to 72 |
| Require an uppercase letter | On | |
| Require a lowercase letter | On | |
| Require a number | On | |
| Require a special character | On | One of `!@#$%^&*` |
| Users created with a password must choose their own at first sign-in | Off | The default for the box in **Add user**; it can be changed for each account |

Click **Save policy**. The change is recorded in the audit log
(`dms.auth.password_policy_changed.v1`).

- **Lengths are in bytes, not characters.** For English text they are the same. Most Arabic
  letters take two bytes, so 37 Arabic letters are 74 bytes and are refused. The longest
  password is **72 bytes**, and that is not configurable (it is the limit of the hashing
  method).
- **The special characters cannot be changed.**
- **The rules apply the moment a password is set:** when someone accepts an invitation, uses
  a reset link, is created with a password, or chooses a new password at first sign-in. The
  policy in force when they submit is the one that counts, even if you changed it after you
  sent the link.
- **A tighter policy affects new passwords only.** Passwords already set stay valid, nobody
  is made to change theirs, and nobody is locked out. SeDoc has no password expiry or
  history.
- The sign-in, invitation and reset pages show the rules to the person typing, and cross
  each one off as they meet it.

## For operators

- **Nothing changes on upgrade until an administrator changes it.** The default policy is the
  rule SeDoc had before (12 bytes, upper, lower, number, special), and the first-sign-in
  change is off. The one difference: the server used to accept up to 128 bytes, but only
  72 ever worked, and 73 to 128 failed with a server error. They are now refused with a
  clear message.
- **Going live** needs the migration `000135_password_policy` (it lives in
  `services/document/migrations`, the shared schema directory; run
  `make migrate-up SERVICE=document`), a rebuilt and recreated `auth` container, and a
  rebuilt web bundle. Run the migration first: the new auth service reads the column
  `users.password_must_change` on every sign-in and the policy table whenever a password is
  set, so it cannot work without them.
- **The public rules endpoint** (`GET /api/v1/auth/password-policy?tenant=`) needs no sign-in
  and answers the default rules for a tenant it does not know, so it does not reveal which
  tenants exist. It never says whether forced change is on.
- **Tokens** (the reset link and the first-sign-in change) are 256-bit, stored only as
  hashes, never logged, never put in an event, and sent with `Cache-Control: no-store`. The
  first-sign-in token never appears in a web address.
- **`/reset-password` is always available.** `/forgot-password` stays behind the
  `auth.passwordReset` capability until email delivery exists (backlog item BB-604), so
  there is still no self-service reset by email.
- **Gateway routes:** the new routes are in `deploy/gateway/routes.yaml`, both Kong files and
  `tests/contract/paths.txt`. An API client that calls them is documented in
  `docs/api/openapi.yaml` (`/admin/users/{id}/reset-link`, `/admin/password-policy`,
  `/auth/password-policy` and `/auth/password/change-required`).
