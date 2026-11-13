# Trusting the SeDoc certificate

SeDoc is at **https://192.168.70.22:3000**. Old `http://` links and bookmarks forward
there by themselves.

The certificate comes from SeDoc's own certificate authority, not a public one. Until
your device trusts it, the browser shows "Your connection is not private", or "Warning:
Potential Security Risk" in Firefox. Do this once per device.

## Before you start

You need the file `sedoc-local-ca.crt` from your administrator.

Check it is the right file. Its SHA-256 fingerprint must match the one your
administrator gave you. The fingerprint is printed by `scripts/tls-cutover.sh`, and
`openssl x509 -in sedoc-local-ca.crt -noout -fingerprint -sha256` shows it again. On
Windows, open the file and look under **Details > Thumbprint**. That is the SHA-1
fingerprint, so ask for that one if you compare on Windows.

Only install a certificate authority your organisation gave you: your device will trust
anything it signs.

## Windows 10 and 11

These steps cover Edge, Chrome and Office.

1. Double-click `sedoc-local-ca.crt`, then click **Install Certificate**.
2. Choose **Local Machine** (this needs an administrator), or **Current User** for just
   yourself. Click **Next**.
3. Choose **Place all certificates in the following store**, click **Browse**, and pick
   **Trusted Root Certification Authorities**.
4. Click **Next**, then **Finish**, and confirm the security warning.
5. Close every browser window and open https://192.168.70.22:3000 again.

From an administrator command prompt, this does the same:
`certutil -addstore -f Root sedoc-local-ca.crt`

## macOS

These steps cover Safari, Chrome and Edge.

1. Double-click `sedoc-local-ca.crt`. Keychain Access opens. Add it to the **System**
   keychain.
2. Find **SeDoc Local CA** in the System keychain and double-click it.
3. Open **Trust** and set **When using this certificate** to **Always Trust**. Close the
   window and enter your password.
4. Quit and reopen the browser.

In Terminal, this does the same:
`sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain sedoc-local-ca.crt`

## Firefox, on any computer

Firefox keeps its own list.

1. Open **Settings > Privacy & Security > Certificates > View Certificates >
   Authorities**.
2. Click **Import**, choose `sedoc-local-ca.crt`, and tick **Trust this CA to identify
   websites**.

On Windows and macOS you can instead have Firefox use the system's list: set
`security.enterprise_roots.enabled` to `true` in `about:config`.

## iPhone and iPad

1. Send yourself the file, by AirDrop or email, or download it in Safari. Tap it, then
   tap **Allow**.
2. Open **Settings**. Tap **Profile Downloaded**, or **General > VPN & Device
   Management**, then tap **Install** and enter your passcode.
3. Open **Settings > General > About > Certificate Trust Settings** and switch on
   **SeDoc Local CA**. Without this step Safari still refuses the site.

## Android

1. Copy the file to the phone.
2. Open **Settings > Security > More security settings > Encryption & credentials >
   Install a certificate > CA certificate**. The menu names vary by maker; search
   Settings for "CA certificate".
3. Confirm with **Install anyway** and pick the file.

Chrome on Android then opens SeDoc. **The SeDoc Android app does not use certificates
you install yourself.** Uploads from the app fail until a new app version is released.
Use the browser until then.

## Removing it

You can remove the certificate later:

- **Windows:** run `certmgr.msc` (or `certlm.msc` for Local Machine), open **Trusted
  Root Certification Authorities > Certificates** and delete **SeDoc Local CA**.
- **macOS:** delete it in Keychain Access.
- **iPhone and iPad:** go to **Settings > General > VPN & Device Management** and remove
  the profile.
- **Android:** go to **Encryption & credentials > User credentials**.
