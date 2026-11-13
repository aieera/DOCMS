#!/usr/bin/env bash
# Undo scripts/tls-cutover.sh: :3000 back to plain HTTP as before.
#
#   scripts/tls-rollback.sh --dry-run   print every change, change nothing
#   scripts/tls-rollback.sh             restore, restart, verify
#
# Restores, from ~/sedoc-backups/tls-cutover-original/ (written by the first
# cut-over): the web/.env and .env keys the cut-over manages, each to its value
# from before (other keys are left alone, so later edits survive), and the
# previous sedoc-web unit. Then daemon-reload, restart sedoc-web (it rebuilds),
# recreate the containers whose environment changes back, and verify plain HTTP.
# The rollback point is then renamed *.rolled-back-<time>, so a later cut-over
# records a fresh one. The certificates in ~/sedoc-tls stay: users may have
# installed the CA, and a new cut-over reuses it.
#
# Browsers keep no trace: the redirect is sent with Cache-Control: no-store, and
# browsers ignore HSTS for an IP address.
set -euo pipefail
# shellcheck source=tls/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/tls/lib.sh"

for a in "$@"; do
  case $a in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) die "unknown argument: $a" ;;
  esac
done

step "preconditions"
((EUID != 0)) || die "run as the sedoc user, not root"
for c in docker jq curl systemctl awk; do command -v "$c" >/dev/null || die "missing command: $c"; done
[[ -f $ORIGINAL/previous-values.tsv && -f $ORIGINAL/sedoc-web.service ]] || die "no rollback point in $ORIGINAL"
[[ -f $ROOT_ENV && -f $WEB_ENV ]] || die "no .env or web/.env under $REPO"
compose_args
say "  rollback point $ORIGINAL"

step "backup"
RUN_BACKUP="$BACKUP_ROOT/tls-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
say "  $RUN_BACKUP: copies of web/.env, .env and the unit as they are now"
if ((!DRY_RUN)); then
  mkdir -p "$RUN_BACKUP"; chmod 700 "$RUN_BACKUP"
  cp -p "$UNIT" "$RUN_BACKUP/sedoc-web.service"; cp -p "$WEB_ENV" "$RUN_BACKUP/web.env"; cp -p "$ROOT_ENV" "$RUN_BACKUP/root.env"
fi

step "web/.env and .env"
use_edit_files
while IFS=$'\t' read -r which key status value; do
  file=$EDIT_ROOT_ENV; [[ $which == web ]] && file=$EDIT_WEB_ENV
  if restore_key "$file" "$key" "$status" "$value" && [[ $which == web ]]; then CHANGED_WEB=1; fi
done < "$ORIGINAL/previous-values.tsv"

step "systemd unit $UNIT"
if cmp -s "$UNIT" "$ORIGINAL/sedoc-web.service"; then
  say "  already the previous unit"
else
  diff -u "$UNIT" "$ORIGINAL/sedoc-web.service" | sed 's/^/  /' || true
  ((DRY_RUN)) || cp "$ORIGINAL/sedoc-web.service" "$UNIT"
  CHANGED_UNIT=1
fi

step "apply"
((CHANGED_UNIT)) && run systemctl --user daemon-reload
if ((CHANGED_WEB || CHANGED_UNIT)); then run systemctl --user restart --no-block sedoc-web; fi
plan_recreate
recreate "${STALE[@]}"
wait_web "http://127.0.0.1:$PORT/"

if ((DRY_RUN)); then say ""; say "dry run: nothing was changed"; exit 0; fi

step "verify"
check "http:// answers 200" "$(curl -sS -o /dev/null -w '%{http_code}' "http://$LAN_IP:$PORT/" || true)" 200
body=$(curl -sS -w '\n%{http_code}' "http://$LAN_IP:$PORT/api/v1/auth/me" || true)
check "/api/v1/auth/me: 401 from the auth service" "${body##*$'\n'} $(grep -o 'invalid credentials' <<<"${body%$'\n'*}" || true)" "401 invalid credentials"
check "no TLS on :$PORT any more" "$(curl -sS -k -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT/" 2>/dev/null || true)" 000
((FAILS)) && { say "$FAILS check(s) failed"; exit 1; }
mv "$ORIGINAL" "$ORIGINAL.rolled-back-$(date -u +%Y%m%dT%H%M%SZ)"
say "rolled back; the rollback point is kept as $ORIGINAL.rolled-back-*"
