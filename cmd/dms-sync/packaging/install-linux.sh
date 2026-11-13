#!/usr/bin/env bash
# Install the SeDoc sync agent (dms-sync) as a systemd service on Linux.
#
#   sudo ./install-linux.sh --base https://dms.example.com \
#        --workspace <workspace-uuid> --device-id <device-uuid> \
#        --dir /srv/sedoc --user alice
#
# The API key is NOT an option: it would land in shell history and the process
# list. Provide it in DMS_SYNC_KEY, or let the script prompt for it.
set -euo pipefail

BIN_PATH=/usr/local/bin/dms-sync
ENV_DIR=/etc/dms-sync
ENV_FILE=$ENV_DIR/dms-sync.env
UNIT_NAME=dms-sync.service
UNIT_PATH=/etc/systemd/system/$UNIT_NAME

die() { echo "install-linux.sh: $*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage: install-linux.sh --base URL --workspace UUID --device-id UUID --dir DIR [options]
       install-linux.sh --uninstall

Required:
  --base URL         SeDoc server address, e.g. https://dms.example.com
  --workspace UUID   workspace to mirror
  --device-id UUID   id of the device registered under Admin > Devices & sync
  --dir DIR          absolute path of the local mirror folder

Options:
  --user NAME        account the agent runs as (default: the user who ran sudo)
  --interval DUR     poll interval, e.g. 15s, 1m (default: 15s)
  --binary PATH      dms-sync executable to install (default: next to this script)
  --no-start         write the files but do not touch systemd
  --uninstall        stop and remove the service, binary and config
                     (the mirror folder is never touched)

The API key is read from the DMS_SYNC_KEY environment variable, or prompted for.
Set DESTDIR=/some/root to install under a prefix (packaging and tests).
USAGE
}

BASE="" WORKSPACE="" DEVICE_ID="" DIR="" RUN_USER="" INTERVAL="15s" BINARY=""
NO_START=0 UNINSTALL=0
ROOT="${DESTDIR:-}"

need_value() { [ $# -ge 2 ] && [ -n "${2:-}" ] || die "option $1 needs a value"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --base)       need_value "$@"; BASE=$2; shift 2 ;;
    --workspace)  need_value "$@"; WORKSPACE=$2; shift 2 ;;
    --device-id)  need_value "$@"; DEVICE_ID=$2; shift 2 ;;
    --dir)        need_value "$@"; DIR=$2; shift 2 ;;
    --user)       need_value "$@"; RUN_USER=$2; shift 2 ;;
    --interval)   need_value "$@"; INTERVAL=$2; shift 2 ;;
    --binary)     need_value "$@"; BINARY=$2; shift 2 ;;
    --no-start)   NO_START=1; shift ;;
    --uninstall)  UNINSTALL=1; shift ;;
    --key|--key=*) die "--key is not supported: set DMS_SYNC_KEY or let the script prompt (a key on the command line leaks into history and the process list)" ;;
    -h|--help)    usage; exit 0 ;;
    *)            die "unknown option: $1 (see --help)" ;;
  esac
done

require_root() {
  if [ -z "$ROOT" ] && [ "$(id -u)" -ne 0 ]; then die "run as root (use sudo)"; fi
}

# ---- uninstall --------------------------------------------------------------
if [ "$UNINSTALL" -eq 1 ]; then
  require_root
  if [ "$NO_START" -eq 0 ] && command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now "$UNIT_NAME" >/dev/null 2>&1 || true
  fi
  rm -f "$ROOT$UNIT_PATH" "$ROOT$ENV_FILE" "$ROOT$BIN_PATH"
  rmdir "$ROOT$ENV_DIR" 2>/dev/null || true
  if [ "$NO_START" -eq 0 ] && command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
  fi
  echo "dms-sync service removed. The mirror folder was left untouched."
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

[[ "$INTERVAL" =~ ^[0-9]+(ms|s|m|h)$ ]] || die "--interval must look like 15s, 1m or 1h"

# The mirror path goes into a systemd unit, where % is a specifier, $ expands
# variables and quotes/backslashes are escapes. Refuse them rather than guess.
case "$DIR" in /*) ;; *) die "--dir must be an absolute path" ;; esac
if [[ "$DIR" =~ [%\$\"\\] ]] || [[ "$DIR" == *$'\n'* ]]; then
  die "--dir must not contain % \$ \" \\ or a newline"
fi

if [ -z "$RUN_USER" ]; then RUN_USER=${SUDO_USER:-$(id -un)}; fi
[ "$RUN_USER" != root ] || die "refusing to run the agent as root: pass --user NAME"
id "$RUN_USER" >/dev/null 2>&1 || die "no such user: $RUN_USER"
RUN_GROUP=$(id -gn "$RUN_USER")

if [ -z "$BINARY" ]; then BINARY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dms-sync"; fi
[ -x "$BINARY" ] || die "dms-sync executable not found or not executable: $BINARY (use --binary)"
"$BINARY" -version >/dev/null 2>&1 || die "$BINARY does not run on this machine (wrong OS or CPU build?)"

KEY=${DMS_SYNC_KEY:-}
if [ -z "$KEY" ]; then
  if [ -t 0 ]; then
    read -r -s -p "SeDoc API key (vdms_...): " KEY; echo
  else
    die "no API key: set DMS_SYNC_KEY (e.g. sudo DMS_SYNC_KEY=vdms_... $0 ...)"
  fi
fi
[[ "$KEY" =~ ^vdms_[A-Za-z0-9]+$ ]] || die "that does not look like a SeDoc API key (expected vdms_...)"

# ---- write ------------------------------------------------------------------
require_root
install -d -m 0755 "$ROOT/usr/local/bin" "$ROOT$ENV_DIR" "$ROOT/etc/systemd/system"
install -m 0755 "$BINARY" "$ROOT$BIN_PATH"
install -d -o "$RUN_USER" -g "$RUN_GROUP" -m 0700 "$ROOT$DIR"

# Root-owned 0600: systemd reads it before dropping privileges, so the agent's
# own account does not need (or get) read access to the file.
tmp=$(mktemp "$ROOT$ENV_DIR/.env.XXXXXX")
chmod 600 "$tmp"
{
  printf 'DMS_SYNC_BASE=%s\n' "$BASE"
  printf 'DMS_SYNC_KEY=%s\n' "$KEY"
  printf 'DMS_SYNC_WORKSPACE=%s\n' "$WORKSPACE"
  printf 'DMS_SYNC_DEVICE_ID=%s\n' "$DEVICE_ID"
} >"$tmp"
mv -f "$tmp" "$ROOT$ENV_FILE"

cat >"$ROOT$UNIT_PATH" <<UNIT
[Unit]
Description=SeDoc sync agent (dms-sync)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$RUN_USER
EnvironmentFile=$ENV_FILE
ExecStart=$BIN_PATH -dir "$DIR" -interval $INTERVAL
Restart=always
RestartSec=10
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths="$DIR"

[Install]
WantedBy=multi-user.target
UNIT
chmod 644 "$ROOT$UNIT_PATH"

# ---- start ------------------------------------------------------------------
if [ "$NO_START" -eq 1 ]; then
  echo "Files written (service not started: --no-start)."
  exit 0
fi

command -v systemctl >/dev/null 2>&1 || die "systemctl not found; re-run with --no-start to only write the files"
systemctl daemon-reload
systemctl enable "$UNIT_NAME" >/dev/null
systemctl restart "$UNIT_NAME"
sleep 2
if ! systemctl is-active --quiet "$UNIT_NAME"; then
  echo "dms-sync did not stay running. Last log lines:" >&2
  journalctl -u "$UNIT_NAME" -n 20 --no-pager >&2 || true
  exit 1
fi

echo "dms-sync is running as $RUN_USER, mirroring into $DIR."
echo "  logs:       journalctl -u dms-sync -f"
echo "  remove:     sudo $0 --uninstall"
