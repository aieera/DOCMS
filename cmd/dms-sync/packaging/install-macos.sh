#!/usr/bin/env bash
# Install the SeDoc sync agent (dms-sync) as a launchd LaunchAgent on macOS.
# It starts when you log in and is restarted if it exits. Run it as yourself,
# NOT with sudo: the agent syncs into your own folder under your own account.
#
#   ./install-macos.sh --base https://dms.example.com \
#        --workspace <workspace-uuid> --device-id <device-uuid> \
#        --dir "$HOME/SeDoc"
#
# The API key is NOT an option (it would land in shell history and the process
# list). Provide it in DMS_SYNC_KEY, or let the script prompt for it.
#
# Written for macOS's stock bash 3.2: no bash-4-only features here.
set -euo pipefail

LABEL=com.sedoc.dms-sync
APP_DIR="$HOME/Library/Application Support/SeDoc"
BIN_PATH="$APP_DIR/dms-sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/SeDoc"
LOG_FILE="$LOG_DIR/dms-sync.log"

die() { echo "install-macos.sh: $*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage: install-macos.sh --base URL --workspace UUID --device-id UUID --dir DIR [options]
       install-macos.sh --uninstall

Required:
  --base URL         SeDoc server address, e.g. https://dms.example.com
  --workspace UUID   workspace to mirror
  --device-id UUID   id of the device registered under Admin > Devices & sync
  --dir DIR          absolute path of the local mirror folder

Options:
  --interval DUR     poll interval, e.g. 15s, 1m (default: 15s)
  --binary PATH      dms-sync executable to install (default: next to this script)
  --no-start         write the files but do not touch launchd
  --uninstall        stop and remove the agent and binary
                     (the mirror folder is never touched)

The API key is read from the DMS_SYNC_KEY environment variable, or prompted for.
USAGE
}

BASE="" WORKSPACE="" DEVICE_ID="" DIR="" INTERVAL="15s" BINARY=""
NO_START=0 UNINSTALL=0

need_value() { [ $# -ge 2 ] && [ -n "${2:-}" ] || die "option $1 needs a value"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --base)       need_value "$@"; BASE=$2; shift 2 ;;
    --workspace)  need_value "$@"; WORKSPACE=$2; shift 2 ;;
    --device-id)  need_value "$@"; DEVICE_ID=$2; shift 2 ;;
    --dir)        need_value "$@"; DIR=$2; shift 2 ;;
    --interval)   need_value "$@"; INTERVAL=$2; shift 2 ;;
    --binary)     need_value "$@"; BINARY=$2; shift 2 ;;
    --no-start)   NO_START=1; shift ;;
    --uninstall)  UNINSTALL=1; shift ;;
    --key|--key=*) die "--key is not supported: set DMS_SYNC_KEY or let the script prompt (a key on the command line leaks into history and the process list)" ;;
    -h|--help)    usage; exit 0 ;;
    *)            die "unknown option: $1 (see --help)" ;;
  esac
done

launchd_target() { echo "gui/$(id -u)/$LABEL"; }

# ---- uninstall --------------------------------------------------------------
if [ "$UNINSTALL" -eq 1 ]; then
  if [ "$NO_START" -eq 0 ] && command -v launchctl >/dev/null 2>&1; then
    launchctl bootout "$(launchd_target)" >/dev/null 2>&1 || true
  fi
  rm -f "$PLIST" "$BIN_PATH"
  rmdir "$APP_DIR" 2>/dev/null || true
  echo "dms-sync agent removed. The mirror folder was left untouched."
  exit 0
fi

# ---- validate everything before writing anything ----------------------------
missing=""
[ -n "$BASE" ]      || missing="$missing --base"
[ -n "$WORKSPACE" ] || missing="$missing --workspace"
[ -n "$DEVICE_ID" ] || missing="$missing --device-id"
[ -n "$DIR" ]       || missing="$missing --dir"
[ -z "$missing" ] || { usage >&2; die "missing required option(s):$missing"; }

BASE=${BASE%/}
[[ "$BASE" =~ ^https?://[^[:space:]]+$ ]] || die "--base must start with http:// or https://"

uuid_re='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
[[ "$WORKSPACE" =~ $uuid_re ]] || die "--workspace must be a UUID"
[[ "$DEVICE_ID" =~ $uuid_re ]] || die "--device-id must be a UUID"

interval_re='^[0-9]+(ms|s|m|h)$'
[[ "$INTERVAL" =~ $interval_re ]] || die "--interval must look like 15s, 1m or 1h"

case "$DIR" in /*) ;; *) die "--dir must be an absolute path" ;; esac
newline=$'\n'
case "$DIR" in *"$newline"*) die "--dir must not contain a newline" ;; esac

if [ -z "$BINARY" ]; then BINARY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dms-sync"; fi
[ -f "$BINARY" ] || die "dms-sync executable not found: $BINARY (use --binary)"
# A downloaded, unsigned binary carries a quarantine flag that makes Gatekeeper
# refuse to run it. It is the user's own installer, so clear the flag first.
if command -v xattr >/dev/null 2>&1; then xattr -d com.apple.quarantine "$BINARY" 2>/dev/null || true; fi
[ -x "$BINARY" ] || chmod +x "$BINARY"
"$BINARY" -version >/dev/null 2>&1 || die "$BINARY does not run on this Mac (wrong CPU build? use the arm64 build on Apple silicon, amd64 on Intel)"

KEY=${DMS_SYNC_KEY:-}
if [ -z "$KEY" ]; then
  if [ -t 0 ]; then
    read -r -s -p "SeDoc API key (vdms_...): " KEY; echo
  else
    die "no API key: set DMS_SYNC_KEY (e.g. DMS_SYNC_KEY=vdms_... $0 ...)"
  fi
fi
key_re='^vdms_[A-Za-z0-9]+$'
[[ "$KEY" =~ $key_re ]] || die "that does not look like a SeDoc API key (expected vdms_...)"

if [ "$NO_START" -eq 0 ]; then
  [ "$(uname -s)" = Darwin ] || die "this installer is for macOS (on Linux use install-linux.sh)"
  [ "$(id -u)" -ne 0 ] || die "do not run this with sudo: the agent runs as your own user"
fi

# ---- write ------------------------------------------------------------------
xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

mkdir -p "$APP_DIR" "$HOME/Library/LaunchAgents" "$LOG_DIR" "$DIR"
chmod 700 "$DIR"
install -m 0755 "$BINARY" "$BIN_PATH"

tmp=$(mktemp "$HOME/Library/LaunchAgents/.dms-sync.XXXXXX")
chmod 600 "$tmp"
cat >"$tmp" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$BIN_PATH")</string>
    <string>-dir</string>
    <string>$(xml_escape "$DIR")</string>
    <string>-interval</string>
    <string>$(xml_escape "$INTERVAL")</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>DMS_SYNC_BASE</key>
    <string>$(xml_escape "$BASE")</string>
    <key>DMS_SYNC_KEY</key>
    <string>$(xml_escape "$KEY")</string>
    <key>DMS_SYNC_WORKSPACE</key>
    <string>$(xml_escape "$WORKSPACE")</string>
    <key>DMS_SYNC_DEVICE_ID</key>
    <string>$(xml_escape "$DEVICE_ID")</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>$(xml_escape "$LOG_FILE")</string>
  <key>StandardErrorPath</key>
  <string>$(xml_escape "$LOG_FILE")</string>
</dict>
</plist>
PLIST
mv -f "$tmp" "$PLIST"
chmod 600 "$PLIST"

# ---- start ------------------------------------------------------------------
if [ "$NO_START" -eq 1 ]; then
  echo "Files written (agent not started: --no-start)."
  exit 0
fi

uid=$(id -u)
launchctl bootout "$(launchd_target)" >/dev/null 2>&1 || true   # replace a running copy
launchctl bootstrap "gui/$uid" "$PLIST"
launchctl kickstart -k "$(launchd_target)"

echo "dms-sync is running and will start at every login, mirroring into $DIR."
echo "  logs:       tail -f \"$LOG_FILE\""
echo "  remove:     $0 --uninstall"
