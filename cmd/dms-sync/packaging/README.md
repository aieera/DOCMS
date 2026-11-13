# SeDoc sync agent (dms-sync)

`dms-sync` keeps a folder on this computer in step with a SeDoc workspace.
It checks the server every 15 seconds. New and changed documents are downloaded,
and a document you edit locally is uploaded as a new version, so nothing is
overwritten and the history is kept. If the same file changed in both places,
SeDoc keeps its copy and saves yours beside it as `name (conflicted copy - ...)`.

It runs quietly in the background and starts again by itself after a restart.

## Before you install (a SeDoc administrator does this once per computer)

1. **Create an API key** in SeDoc under *Admin → API keys* with the scopes
   `documents:read`, `documents:write` and `upload`. Copy the key (`vdms_...`);
   it is shown once. Create it while signed in as the person who will own this
   computer's sync, because the server only accepts a device from its owner.
2. **Register the computer** under *Admin → Devices & sync*. Name it, pick its
   operating system, and press *Register device*. The row opens and shows the
   **Device ID** and a ready-to-paste command. You need the Device ID below.
3. Note the **workspace ID** you want mirrored (shown in the command when the
   device is pinned to a workspace).

You will need: the SeDoc address (for example `https://dms.example.com`), the
workspace ID, the device ID, the API key, and the folder to mirror into.

## Install

Pick your system. Every installer asks for the API key (it is never typed on the
command line); to avoid the question, set `DMS_SYNC_KEY` first.

### Linux (systemd)

```
sudo ./install-linux.sh --base https://dms.example.com \
     --workspace WORKSPACE-ID --device-id DEVICE-ID \
     --dir /srv/sedoc --user alice
```

Logs: `journalctl -u dms-sync -f`. Remove: `sudo ./install-linux.sh --uninstall`.

### macOS

Run as yourself, **not** with `sudo`. Use the `arm64` download on Apple silicon
and `amd64` on Intel Macs.

```
./install-macos.sh --base https://dms.example.com \
     --workspace WORKSPACE-ID --device-id DEVICE-ID \
     --dir "$HOME/SeDoc"
```

Logs: `tail -f ~/Library/Logs/SeDoc/dms-sync.log`. Remove: `./install-macos.sh --uninstall`.

### Windows

Open **PowerShell** (not as administrator) in the unzipped folder:

```
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 `
     -Base https://dms.example.com `
     -Workspace WORKSPACE-ID -DeviceId DEVICE-ID `
     -Dir C:\Users\you\SeDoc
```

It registers a task that starts when you sign in. Use the `amd64` download on
Intel/AMD PCs and `arm64` on ARM PCs. Log: `%LOCALAPPDATA%\SeDoc\dms-sync.log`.
Remove: `powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Uninstall`.

## Check that it works

Within about a minute the mirror folder fills with the workspace's documents, and
*Admin → Devices & sync* shows the device's **Last seen** time and a **Sync
position**. Run `dms-sync -version` to see which build is installed.

## What it does not do yet

- **New files** you create in the folder are not uploaded; only edits to
  documents that already exist in SeDoc are. Add new documents through SeDoc.
- **Deleting a file** locally does not delete the document in SeDoc.
- **Folder choice:** a device mirrors the folders selected for it on the *Devices
  & sync* page (all of the workspace if none are selected). After changing the
  selection, the agent notices on its next check and re-scans. Files from folders
  you de-select stay on disk; the agent never deletes your files for that.

## Security notes

- Synced files are ordinary files on this disk. Turn on full-disk encryption
  (BitLocker, FileVault, LUKS) on any computer that holds sensitive documents.
- The API key is kept in a file only the installing user can read
  (Linux: `/etc/dms-sync/dms-sync.env`, root only; macOS: the LaunchAgent file,
  mode 600; Windows: `%LOCALAPPDATA%\SeDoc\dms-sync.env`, your account only).
- If the computer is lost: in SeDoc, **revoke the API key** (this is what cuts
  off access) and revoke the device. Files already on the disk stay there, which
  is why disk encryption matters.
- The program is not code-signed. macOS Gatekeeper and Windows SmartScreen may
  warn on first run; the installers clear the "downloaded from the internet"
  flag for the file you are installing.
- Check a download against `SHA256SUMS` from the same release before installing.
