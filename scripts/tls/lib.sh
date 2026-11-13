# Shared by scripts/tls-cutover.sh and scripts/tls-rollback.sh. Source it; it
# defines settings and functions only. Prints key names and the non-secret values
# it manages, never anything else from the env files.

REPO=${SEDOC_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}
LAN_IP=${SEDOC_LAN_IP:-192.168.70.22}
PORT=${SEDOC_WEB_PORT:-3000}
INTERNAL_PORT=3443
TLS_DIR=${SEDOC_TLS_DIR:-$HOME/sedoc-tls}
BACKUP_ROOT=${SEDOC_BACKUP_ROOT:-$HOME/sedoc-backups}
ORIGINAL="$BACKUP_ROOT/tls-cutover-original"
UNIT="$HOME/.config/systemd/user/sedoc-web.service"
WEB_ENV="$REPO/web/.env"
ROOT_ENV="$REPO/.env"
ORIGIN="https://$LAN_IP:$PORT"
# Compose services whose environment the managed .env keys feed: storage signs
# with SEDOC_S3_PUBLIC_BASE; connector and signature PUT to those URLs through
# the internal rewrite (pkg/storage/presigned_client.go); collaboration checks
# SEDOC_ALLOWED_ORIGINS. Other containers also receive SEDOC_S3_PUBLIC_BASE
# through x-go-env but never read it.
SERVICES=(storage connector signature collaboration)
WATCHED_KEYS=(SEDOC_S3_PUBLIC_BASE SEDOC_ALLOWED_ORIGINS)

DRY_RUN=0
CHANGED_WEB=0
CHANGED_UNIT=0

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
run()  {
  if ((DRY_RUN)); then printf '  would run: %s\n' "$*"; else printf '  run: %s\n' "$*"; "$@"; fi
}

# env_get FILE KEY: the value of the last KEY= line (dotenv and compose both let
# the last one win). Exit status 1 when the key is not set.
env_get() {
  [[ -f $1 ]] || return 1
  KEY=$2 awk 'BEGIN { k = ENVIRON["KEY"]; f = 1 }
    index($0, k "=") == 1 { v = substr($0, length(k) + 2); f = 0 }
    END { if (!f) print v; exit f }' "$1"
}

# env_write FILE KEY VALUE|"" MODE: MODE set replaces the first KEY= line and drops
# any later ones (or appends); MODE unset drops every KEY= line. Written in place
# so the inode, owner and mode stay.
env_write() {
  local file=$1 key=$2 val=$3 mode=$4 tmp
  tmp=$(mktemp)
  KEY=$key VAL=$val MODE=$mode awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VAL"]; m = ENVIRON["MODE"]; done = 0 }
    index($0, k "=") == 1 { if (m == "set" && !done) { print k "=" v; done = 1 }; next }
    { print }
    END { if (m == "set" && !done) print k "=" v }' "$file" > "$tmp"
  cat "$tmp" > "$file"
  rm -f "$tmp"
}

# Edits go to EDIT_WEB_ENV / EDIT_ROOT_ENV: the real files, or in a dry run
# private copies, so a dry run takes the same path as a real one (and compose can
# resolve the planned .env) without touching anything. Call use_edit_files first.
use_edit_files() {
  EDIT_WEB_ENV=$WEB_ENV EDIT_ROOT_ENV=$ROOT_ENV
  if ((DRY_RUN)); then
    SHADOW=$(mktemp -d); chmod 700 "$SHADOW"
    trap 'rm -rf "$SHADOW"' EXIT
    cp "$WEB_ENV" "$SHADOW/web.env"; cp "$ROOT_ENV" "$SHADOW/root.env"
    EDIT_WEB_ENV=$SHADOW/web.env EDIT_ROOT_ENV=$SHADOW/root.env
  fi
}

label() { [[ $1 == "$EDIT_WEB_ENV" ]] && echo web/.env || echo .env; }

# set_key FILE KEY VALUE: set it, printing old -> new. Returns 0 when it changed.
set_key() {
  local file=$1 key=$2 want=$3 have
  if have=$(env_get "$file" "$key"); then
    if [[ $have == "$want" ]]; then say "  $(label "$file"): $key already $want"; return 1; fi
  else
    have='(unset)'
  fi
  say "  $(label "$file"): $key: $have -> $want"
  env_write "$file" "$key" "$want" set
  return 0
}

# restore_key FILE KEY STATUS VALUE: STATUS set|unset, as recorded before the cut-over.
restore_key() {
  local file=$1 key=$2 status=$3 want=$4 have
  if have=$(env_get "$file" "$key"); then :; else have='(unset)'; fi
  if [[ $status == unset ]]; then
    [[ $have == '(unset)' ]] && { say "  $(label "$file"): $key already unset"; return 1; }
    say "  $(label "$file"): $key: $have -> (unset)"
    env_write "$file" "$key" "" unset
  else
    [[ $have == "$want" ]] && { say "  $(label "$file"): $key already $want"; return 1; }
    say "  $(label "$file"): $key: $have -> $want"
    env_write "$file" "$key" "$want" set
  fi
  return 0
}

# The compose project as the running stack was started (labels on storage).
compose_args() {
  local c=sedoc-storage project workdir files f
  project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c") || die "cannot inspect $c"
  workdir=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c")
  files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$c")
  [[ $workdir == "$REPO" ]] || die "the stack runs from $workdir, not $REPO"
  COMPOSE=(docker compose -p "$project" --project-directory "$workdir")
  IFS=',' read -r -a f <<<"$files"
  for x in "${f[@]}"; do COMPOSE+=(-f "$x"); done
}

# container_env CONTAINER KEY: the value the running container has.
container_env() {
  docker inspect "$1" --format '{{range .Config.Env}}{{println .}}{{end}}' |
    KEY=$2 awk 'BEGIN { k = ENVIRON["KEY"]; f = 1 } index($0, k "=") == 1 { print substr($0, length(k) + 2); f = 0 } END { exit f }'
}

# stale_services: the SERVICES whose running value of a WATCHED_KEY differs from
# what compose resolves from the edited .env, compose defaults included.
stale_services() {
  local cfg s k want have out=()
  cfg=$(mktemp); chmod 600 "$cfg"
  "${COMPOSE[@]}" --env-file "$EDIT_ROOT_ENV" config --format json > "$cfg" || { rm -f "$cfg"; die "docker compose config failed"; }
  for s in "${SERVICES[@]}"; do
    for k in "${WATCHED_KEYS[@]}"; do
      want=$(jq -r --arg s "$s" --arg k "$k" '.services[$s].environment[$k] // empty' "$cfg")
      [[ -z $want ]] && continue
      have=$(container_env "sedoc-$s" "$k" || true)
      if [[ $have != "$want" ]]; then out+=("$s"); say "  $s: $k is '$have', becomes '$want'" >&2; break; fi
    done
  done
  rm -f "$cfg"
  printf '%s\n' "${out[@]}"
}

# Refuse to recreate onto an image the running container was not started from:
# another session may have built one that is not meant to go live yet.
check_images() {
  local s c img
  for s in "$@"; do
    c=sedoc-$s
    img=$(docker inspect -f '{{.Config.Image}}' "$c")
    [[ $(docker inspect -f '{{.Image}}' "$c") == "$(docker image inspect -f '{{.Id}}' "$img")" ]] ||
      die "$c runs an older image than the local tag $img; recreating would deploy the newer build. Roll it out first, or recreate by hand."
  done
}

recreate() {
  (($# == 0)) && { say "  no container needs recreating"; return; }
  check_images "$@"
  run "${COMPOSE[@]}" up -d --no-deps --no-build "$@"
  ((DRY_RUN)) && return
  local s i
  for s in "$@"; do
    for ((i = 0; i < 60; i++)); do
      [[ $(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}healthy{{end}}' "sedoc-$s") == healthy ]] && break
      sleep 2
    done
    say "  sedoc-$s: $(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}running{{end}}' "sedoc-$s")"
  done
}

# plan_recreate: STALE=(services to recreate). Not a process substitution, so a
# failure in stale_services stops the script instead of reading as "none".
plan_recreate() {
  local out
  out=$(stale_services)
  STALE=()
  [[ -n $out ]] && mapfile -t STALE <<<"$out"
  return 0
}

# wait_web URL: until sedoc-web is active and URL answers, up to the unit's 900 s.
wait_web() {
  local url=$1 curl_opts=("${@:2}") i
  ((DRY_RUN)) && { say "  would wait for $url"; return; }
  for ((i = 0; i < 180; i++)); do
    if systemctl --user is-failed --quiet sedoc-web; then
      journalctl --user -u sedoc-web -n 30 --no-pager >&2
      die "sedoc-web failed to start (journal above)"
    fi
    if [[ $(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${curl_opts[@]}" "$url" 2>/dev/null) == 200 ]]; then
      say "  $url answers after $((i * 5)) s"; return
    fi
    sleep 5
  done
  die "$url did not answer within 900 s"
}

FAILS=0
check() {
  local name=$1 got=$2 want=$3
  if [[ $got == $want ]]; then say "  PASS $name"; else say "  FAIL $name: got '$got', want '$want'"; FAILS=$((FAILS + 1)); fi
}

ws_status() {
  curl -sS --http1.1 -o /dev/null -w '%{http_code}' --max-time 4 \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "$@" 2>/dev/null || true
}
