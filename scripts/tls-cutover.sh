#!/usr/bin/env bash
# Switch the :3000 web server to https://192.168.70.22:3000 with a local CA
# (owner decision 2026-11-08). Plain http://192.168.70.22:3000 then redirects to
# it on the same port. Kong :8080 stays plain HTTP.
#
#   scripts/tls-cutover.sh --dry-run      print every change, change nothing
#   scripts/tls-cutover.sh                make the changes, restart, verify
#   scripts/tls-cutover.sh --verify-only  only the checks at the end
#
# Run it as the sedoc user from the live checkout (/home/sedoc/DOCMS) after the
# branch with web/server/serve-https.mjs is merged there. Idempotent: a second run
# finds everything in place, restarts nothing and only verifies.
#
# What it changes, each backed up first:
#   1. ~/sedoc-tls: CA and server certificate (SANs 192.168.70.22, localhost,
#      127.0.0.1) via scripts/gen-local-tls.sh, kept when still valid. The file
#      to install on users' machines is ~/sedoc-tls/sedoc-local-ca.crt.
#   2. web/.env: SEDOC_WEB_TLS_CERT, SEDOC_WEB_TLS_KEY.
#   3. .env: SEDOC_S3_PUBLIC_BASE=https://192.168.70.22:3000 (presigned URLs, which
#      the browser would block as mixed content over http://),
#      SEDOC_ALLOWED_ORIGINS (collaboration's exact Origin list, which lacked the
#      LAN origin), SEDOC_PUBLIC_URL (no container reads it today).
#   4. ~/.config/systemd/user/sedoc-web.service from scripts/tls/sedoc-web-https.service.
# Then: daemon-reload, restart sedoc-web (it rebuilds, ~1.5 min of downtime),
# recreate only the containers whose environment changed (storage, connector,
# signature, collaboration), and verify.
#
# Backups: ~/sedoc-backups/tls-cutover-original/ holds the state before the first
# cut-over (scripts/tls-rollback.sh restores it); each run that changes something
# also copies the files it touches to ~/sedoc-backups/tls-cutover-<UTC time>/.
# Runbook: docs/runbooks/06-session-cookies-csrf.md, "HTTPS on :3000".
set -euo pipefail
# shellcheck source=tls/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/tls/lib.sh"

VERIFY_ONLY=0
for a in "$@"; do
  case $a in
    --dry-run) DRY_RUN=1 ;;
    --verify-only) VERIFY_ONLY=1 ;;
    -h|--help) sed -n '2,31p' "$0"; exit 0 ;;
    *) die "unknown argument: $a" ;;
  esac
done

CERT="$TLS_DIR/server.pem"
KEY="$TLS_DIR/server.key"
CA="$TLS_DIR/ca.pem"
CA_CRT="$TLS_DIR/sedoc-local-ca.crt"
ALLOWED_ORIGINS="$ORIGIN,https://localhost:$PORT,https://127.0.0.1:$PORT"
WEB_KEYS=("SEDOC_WEB_TLS_CERT=$CERT" "SEDOC_WEB_TLS_KEY=$KEY")
ROOT_KEYS=("SEDOC_S3_PUBLIC_BASE=$ORIGIN" "SEDOC_ALLOWED_ORIGINS=$ALLOWED_ORIGINS" "SEDOC_PUBLIC_URL=$ORIGIN")

verify() {
  step "verify ($ORIGIN)"
  [[ -s $CA ]] || die "no CA at $CA"
  local body code hdrs
  check "https / answers 200, certificate checked against the CA" \
    "$(curl -sS --cacert "$CA" -o /dev/null -w '%{http_code}' "$ORIGIN/" || true)" 200
  check "https on 127.0.0.1 (SAN) answers 200" \
    "$(curl -sS --cacert "$CA" -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT/" || true)" 200
  check "http:// redirects with 301 to the same URL on https://" \
    "$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' "http://$LAN_IP:$PORT/documents?tab=1" || true)" \
    "301 $ORIGIN/documents?tab=1"
  hdrs=$(curl -sS --cacert "$CA" -o /dev/null -D - "$ORIGIN/" || true)
  check "https sends Strict-Transport-Security" \
    "$(grep -ci '^strict-transport-security:' <<<"$hdrs" || true)" 1
  body=$(curl -sS --cacert "$CA" -w '\n%{http_code}' "$ORIGIN/api/v1/auth/me" || true)
  code=${body##*$'\n'}; body=${body%$'\n'*}
  check "/api/v1/auth/me through https: 401 from the auth service (proxy signs)" \
    "$code $(grep -o 'invalid credentials' <<<"$body" || true)" "401 invalid credentials"
  check "WebSocket upgrade on /ws through https" "$(ws_status --cacert "$CA" "$ORIGIN/ws")" 101
  # A cookie-carrying upgrade needs an allow-listed Origin (collaboration
  # answers 403 otherwise); the probe cookie is no session, so nothing opens.
  check "collaboration accepts Origin $ORIGIN" \
    "$(ws_status --cacert "$CA" -H "Origin: $ORIGIN" -H 'Cookie: dms_session=zz-tls-cutover-probe' "$ORIGIN/ws")" 101
  check "storage signs presigned URLs for $ORIGIN" "$(container_env sedoc-storage SEDOC_S3_PUBLIC_BASE || true)" "$ORIGIN"
  check "collaboration allows $ORIGIN" \
    "$(container_env sedoc-collaboration SEDOC_ALLOWED_ORIGINS | tr ',' '\n' | grep -cx "$ORIGIN" || true)" 1
  if ((FAILS)); then say "$FAILS check(s) failed. Rollback: scripts/tls-rollback.sh"; exit 1; fi
  say "all checks passed"
  say "CA for users' machines: $CA_CRT"
  say "  $(openssl x509 -in "$CA" -noout -fingerprint -sha256)"
}

if ((VERIFY_ONLY)); then verify; exit 0; fi

step "preconditions"
((EUID != 0)) || die "run as the sedoc user, not root (systemctl --user, file ownership)"
for c in openssl node docker jq curl systemctl awk; do command -v "$c" >/dev/null || die "missing command: $c"; done
[[ -f $ROOT_ENV ]] || die "no $ROOT_ENV: run this from the live checkout"
[[ -f $WEB_ENV ]] || die "no $WEB_ENV"
for f in web/server/serve-https.mjs web/server/tlsFront.mjs scripts/tls/sedoc-web-https.service scripts/gen-local-tls.sh; do
  [[ -f $REPO/$f ]] || die "missing $REPO/$f: merge the TLS branch into this checkout first"
done
ip -4 -o addr show | grep -qw "$LAN_IP" || die "$LAN_IP is not an address of this host"
# The env files are rewritten in place and the restart rebuilds the app; a full
# disk (it has happened on this box) would leave both half-written.
(($(df -Pk "$REPO" | awk 'NR == 2 { print $4 }') > 1048576)) || die "less than 1 GB free on the disk holding $REPO"
systemctl --user cat sedoc-web >/dev/null 2>&1 || die "no sedoc-web user unit"
if ss -ltnH "sport = :$INTERNAL_PORT" | grep -q .; then
  pid=$(systemctl --user show -p MainPID --value sedoc-web)
  ss -ltnpH "sport = :$INTERNAL_PORT" | grep -q "pid=$pid," || die "port $INTERNAL_PORT is taken by another process"
fi
compose_args
say "  checkout $REPO, compose: ${COMPOSE[*]}"

# 1. Certificates
step "certificate in $TLS_DIR"
cert_ok() {
  [[ -s $CA && -s $CERT && -s $KEY ]] || return 1
  openssl verify -CAfile "$CA" "$CERT" >/dev/null 2>&1 || return 1
  openssl x509 -in "$CERT" -noout -checkend 2592000 >/dev/null || return 1
  local sans want
  sans=$(openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null)
  for want in "IP Address:$LAN_IP" "IP Address:127.0.0.1" "DNS:localhost"; do [[ $sans == *"$want"* ]] || return 1; done
  [[ $(openssl x509 -in "$CERT" -noout -pubkey) == "$(openssl pkey -in "$KEY" -pubout 2>/dev/null)" ]]
}
if cert_ok; then
  say "  keep the certificate: valid until $(openssl x509 -in "$CERT" -noout -enddate | cut -d= -f2), SANs present"
else
  [[ -s $TLS_DIR/ca.key ]] && say "  the CA in $TLS_DIR is kept; a new server certificate is issued" \
                           || say "  a new CA and server certificate are made"
  if ((DRY_RUN)); then
    say "  would run: SEDOC_TLS_DIR=$TLS_DIR SEDOC_TLS_LAN_IP=$LAN_IP $REPO/scripts/gen-local-tls.sh"
  else
    SEDOC_TLS_DIR=$TLS_DIR SEDOC_TLS_LAN_IP=$LAN_IP "$REPO/scripts/gen-local-tls.sh" | sed 's/^/  /'
    cert_ok || die "the new certificate does not check out"
  fi
  # The server reads the pair at start: a renewed certificate needs a restart.
  CHANGED_WEB=1
fi
if ! cmp -s "$CA" "$CA_CRT" 2>/dev/null; then
  say "  $CA_CRT: copy of ca.pem under the name Windows, Android and iOS open directly"
  ((DRY_RUN)) || install -m 644 "$CA" "$CA_CRT"
fi

# Plan the file changes first, so the backups hold the files as they were.
mkunit() {
  sed -e "s#^WorkingDirectory=.*#WorkingDirectory=$REPO/web#" \
      -e "s#^Environment=SEDOC_WEB_PUBLIC_HOST=.*#Environment=SEDOC_WEB_PUBLIC_HOST=$LAN_IP:$PORT#" \
      -e "s#^Environment=SEDOC_WEB_PORT=.*#Environment=SEDOC_WEB_PORT=$PORT#" \
      "$REPO/scripts/tls/sedoc-web-https.service"
}
NEW_UNIT=$(mkunit)
needs_change() { local file=$1 kv; shift; for kv in "$@"; do [[ $(env_get "$file" "${kv%%=*}" || echo '(unset)') == "${kv#*=}" ]] || return 0; done; return 1; }
UNIT_DIFFERS=0; [[ $(cat "$UNIT") == "$NEW_UNIT" ]] || UNIT_DIFFERS=1
ANY=0
needs_change "$WEB_ENV" "${WEB_KEYS[@]}" && ANY=1
needs_change "$ROOT_ENV" "${ROOT_KEYS[@]}" && ANY=1
((UNIT_DIFFERS)) && ANY=1

step "backups"
if [[ ! -d $ORIGINAL ]]; then
  say "  $ORIGINAL: the state before the first cut-over, for scripts/tls-rollback.sh"
  if ((!DRY_RUN)); then
    mkdir -p "$ORIGINAL"; chmod 700 "$ORIGINAL"
    cp -p "$UNIT" "$ORIGINAL/sedoc-web.service"
    cp -p "$WEB_ENV" "$ORIGINAL/web.env"; cp -p "$ROOT_ENV" "$ORIGINAL/root.env"
    {
      for kv in "${WEB_KEYS[@]}"; do k=${kv%%=*}; if v=$(env_get "$WEB_ENV" "$k"); then printf 'web\t%s\tset\t%s\n' "$k" "$v"; else printf 'web\t%s\tunset\t\n' "$k"; fi; done
      for kv in "${ROOT_KEYS[@]}"; do k=${kv%%=*}; if v=$(env_get "$ROOT_ENV" "$k"); then printf 'root\t%s\tset\t%s\n' "$k" "$v"; else printf 'root\t%s\tunset\t\n' "$k"; fi; done
    } > "$ORIGINAL/previous-values.tsv"
  fi
else
  say "  $ORIGINAL exists (an earlier cut-over); kept as the rollback point"
fi
if ((ANY)); then
  RUN_BACKUP="$BACKUP_ROOT/tls-cutover-$(date -u +%Y%m%dT%H%M%SZ)"
  say "  $RUN_BACKUP: this run's copies of web/.env, .env and the unit"
  if ((!DRY_RUN)); then
    mkdir -p "$RUN_BACKUP"; chmod 700 "$RUN_BACKUP"
    cp -p "$UNIT" "$RUN_BACKUP/sedoc-web.service"; cp -p "$WEB_ENV" "$RUN_BACKUP/web.env"; cp -p "$ROOT_ENV" "$RUN_BACKUP/root.env"
  fi
else
  say "  nothing to change, no backup needed"
fi

# 2 and 3. Env files
step "web/.env and .env"
use_edit_files
for kv in "${WEB_KEYS[@]}"; do set_key "$EDIT_WEB_ENV" "${kv%%=*}" "${kv#*=}" && CHANGED_WEB=1 || true; done
for kv in "${ROOT_KEYS[@]}"; do set_key "$EDIT_ROOT_ENV" "${kv%%=*}" "${kv#*=}" || true; done

# 4. Unit
step "systemd unit $UNIT"
if ((UNIT_DIFFERS)); then
  diff -u "$UNIT" <(printf '%s\n' "$NEW_UNIT") | sed 's/^/  /' || true
  ((DRY_RUN)) || printf '%s\n' "$NEW_UNIT" > "$UNIT"
  CHANGED_UNIT=1
else
  say "  already installed"
fi

step "apply"
((CHANGED_UNIT)) && run systemctl --user daemon-reload
if ((CHANGED_WEB || CHANGED_UNIT)) || ! systemctl --user is-active --quiet sedoc-web; then
  # --no-block: the rebuild runs while the containers are recreated, so both
  # changes land in the same ~1.5 min window.
  run systemctl --user restart --no-block sedoc-web
else
  say "  sedoc-web already runs this configuration"
fi
plan_recreate
recreate "${STALE[@]}"
wait_web "https://127.0.0.1:$PORT/" --cacert "$CA"

if ((DRY_RUN)); then say ""; say "dry run: nothing was changed"; exit 0; fi
verify
