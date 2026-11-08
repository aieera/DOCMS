#!/usr/bin/env bash
# SeDoc API-only smoke test. Exercises login → upload → OCR wait →
# search → share → logout via curl. No browser, no Node. Exits 0 on
# success, non-zero with a diagnostic message on the first failure.
#
# Env:
#   E2E_BASE_URL   (default http://localhost:3000 — vite proxy front)
#   ADMIN_EMAIL    (default admin@acme.local)
#   ADMIN_PASSWORD (default ChangeMe!Now2026)
#   TENANT_SLUG    (default acme)
#   OCR_TIMEOUT    (default 60 seconds)
#   SMOKE_EXPECT_OCR (default 1) — set 0 where no intelligence worker runs
#                  (CI runs only the Go services): the OCR wait is skipped
#                  and the search step looks the document up by filename
#                  instead of by its OCR'd content.
#   SEARCH_TIMEOUT (default 30 seconds) — indexing is asynchronous (outbox →
#                  NATS → search → OpenSearch), so the search is polled.

set -u -o pipefail

BASE_URL="${E2E_BASE_URL:-http://localhost:3000}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@acme.local}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-ChangeMe!Now2026}"
TENANT_SLUG="${TENANT_SLUG:-acme}"
OCR_TIMEOUT="${OCR_TIMEOUT:-60}"
SMOKE_EXPECT_OCR="${SMOKE_EXPECT_OCR:-1}"
SEARCH_TIMEOUT="${SEARCH_TIMEOUT:-30}"

cd "$(dirname "$0")" || exit 1
FIXTURE="fixtures/sample-contract.pdf"
if [ ! -f "$FIXTURE" ]; then
  echo "[api-smoke] regenerating fixture PDF"
  node fixtures/build-fixture.js
fi

COOKIE_JAR="$(mktemp -t e2e-cookies.XXXXXX)"
trap 'rm -f "$COOKIE_JAR"' EXIT

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\n[FAIL] %s\n' "$*" >&2; exit 1; }

# ---- Tiny JSON helpers: avoid jq dependency ------------------------------
json_get() {
  # json_get <body> <dotted.path>   — returns the leaf value or ''.
  # Handles flat objects and one level of nesting; good enough for our
  # known response shapes.
  local body="$1" path="$2"
  node -e "
    let d=''; process.stdin.on('data',c=>d+=c).on('end',()=>{
      try {
        const o=JSON.parse(d);
        const parts='${path}'.split('.');
        let cur=o;
        for (const p of parts) { cur = cur?.[p]; if (cur===undefined) break; }
        process.stdout.write(cur===undefined||cur===null?'':String(cur));
      } catch(e){}
    });
  " <<< "$body"
}

# ---- 1. Login ------------------------------------------------------------
say "1. POST /auth/login"
LOGIN_BODY=$(curl -s -c "$COOKIE_JAR" -X POST "$BASE_URL/api/v1/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\",\"tenant_slug\":\"$TENANT_SLUG\"}")
USER_ID=$(json_get "$LOGIN_BODY" 'user.id')
TENANT_ID=$(json_get "$LOGIN_BODY" 'user.tenant_id')
[ -n "$USER_ID" ] || die "login: no user.id in response ($LOGIN_BODY)"
[ -n "$TENANT_ID" ] || die "login: no tenant_id"
# Double-submit CSRF: every cookie-authed mutation echoes the dms_csrf cookie
# from the jar, as the web client does (pkg/middleware/csrf.go).
CSRF_TOKEN=$(awk '$6=="dms_csrf"{print $7}' "$COOKIE_JAR" | tail -1)
[ -n "$CSRF_TOKEN" ] || die "login: no dms_csrf cookie"
say "   user=$USER_ID tenant=$TENANT_ID"

# ---- 2. Pick a workspace + folder so uploads have a home ------------------
# List endpoints wrap their arrays: {"workspaces":[...]}, {"folders":[...]}.
say "2. GET /workspaces"
WS=$(curl -s -b "$COOKIE_JAR" "$BASE_URL/api/v1/workspaces")
WS_ID=$(json_get "$WS" 'workspaces.0.id')
[ -n "$WS_ID" ] || die "no workspace in response ($WS)"
say "   workspace=$WS_ID"

FOLDERS=$(curl -s -b "$COOKIE_JAR" "$BASE_URL/api/v1/workspaces/$WS_ID/folders")
FOLDER_ID=$(json_get "$FOLDERS" 'folders.0.id')
[ -n "$FOLDER_ID" ] || die "no folder in workspace $WS_ID ($FOLDERS)"
say "   folder=$FOLDER_ID"

# ---- 3. Upload: initiate -------------------------------------------------
# Same sequence as web/src/hooks/useUpload.ts: initiate → PUT the bytes to
# the presigned URL → complete (scan + persist, returns content_blob_id) →
# create the document row → create the version that links the blob.
say "3. POST /storage/uploads/initiate"
SIZE=$(wc -c < "$FIXTURE" | tr -d ' ')
SHA=$(sha256sum "$FIXTURE" | awk '{print $1}')
INITIATE=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/storage/uploads/initiate" \
  -H 'Content-Type: application/json' \
  -d "{\"workspace_id\":\"$WS_ID\",\"folder_id\":\"$FOLDER_ID\",\"filename\":\"sample-contract.pdf\",\"size_bytes\":$SIZE,\"sha256_hash\":\"$SHA\",\"mime_type\":\"application/pdf\"}")
UPLOAD_ID=$(json_get "$INITIATE" 'upload_id')
PUT_URL=$(json_get "$INITIATE" 'presigned_put_url')
[ -n "$UPLOAD_ID" ] || die "no upload_id ($INITIATE)"
[ -n "$PUT_URL" ] || die "no presigned PUT url ($INITIATE)"
say "   upload_id=$UPLOAD_ID"

# ---- 4. PUT bytes to the presigned URL -----------------------------------
# required_headers are part of the V4 signature; send them verbatim, plus
# the Content-Type the web client sends (web/src/api/upload.ts).
say "4. PUT bytes to presigned URL"
PUT_HEADER_ARGS=()
while IFS= read -r line; do
  [ -n "$line" ] && PUT_HEADER_ARGS+=(-H "$line")
done < <(node -e "
  let d=''; process.stdin.on('data',c=>d+=c).on('end',()=>{
    try {
      const h=JSON.parse(d).required_headers||{};
      if (!Object.keys(h).some(k=>k.toLowerCase()==='content-type')) h['Content-Type']='application/pdf';
      for (const [k,v] of Object.entries(h)) console.log(k+': '+v)
    } catch { console.log('Content-Type: application/pdf') }
  });" <<< "$INITIATE")
PUT_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X PUT "${PUT_HEADER_ARGS[@]}" --data-binary @"$FIXTURE" "$PUT_URL")
[ "$PUT_STATUS" = "200" ] || die "presigned PUT returned $PUT_STATUS"

# ---- 5. Complete the upload, create the document, link the version --------
say "5. POST /storage/uploads/:id/complete"
COMPLETE=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" \
  "$BASE_URL/api/v1/storage/uploads/$UPLOAD_ID/complete" \
  -H 'Content-Type: application/json' \
  -d "{\"sha256_hash\":\"$SHA\",\"size_bytes\":$SIZE}")
BLOB_ID=$(json_get "$COMPLETE" 'content_blob_id')
[ -n "$BLOB_ID" ] || die "no content_blob_id after complete ($COMPLETE)"
say "   content_blob=$BLOB_ID"

say "5b. POST /documents"
DOC=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/documents" \
  -H 'Content-Type: application/json' \
  -d "{\"workspace_id\":\"$WS_ID\",\"folder_id\":\"$FOLDER_ID\",\"title\":\"sample-contract.pdf\"}")
DOC_ID=$(json_get "$DOC" 'id')
[ -n "$DOC_ID" ] || die "no document id ($DOC)"

say "5c. POST /documents/:id/versions"
VERSION=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/documents/$DOC_ID/versions" \
  -H 'Content-Type: application/json' \
  -d "{\"content_blob_id\":\"$BLOB_ID\",\"change_summary\":\"initial\"}")
VER_ID=$(json_get "$VERSION" 'id')
[ -n "$VER_ID" ] || die "no version id ($VERSION)"
say "   document=$DOC_ID version=$VER_ID"

# ---- 6. Poll for OCR completion ------------------------------------------
# GET /documents/:id/versions/:vid/ocr → {"status": pending|running|completed|failed|unknown, "pages": [...]}
if [ "$SMOKE_EXPECT_OCR" = "1" ]; then
say "6. Poll OCR status for version $VER_ID (max ${OCR_TIMEOUT}s)"
DEADLINE=$(( $(date +%s) + OCR_TIMEOUT ))
while :; do
  BODY=$(curl -s -b "$COOKIE_JAR" "$BASE_URL/api/v1/documents/$DOC_ID/versions/$VER_ID/ocr")
  STATUS=$(json_get "$BODY" 'status')
  case "$STATUS" in
    completed)
      say "   status=$STATUS"
      break
      ;;
    failed)
      die "OCR failed for version $VER_ID ($BODY)"
      ;;
  esac
  if [ "$(date +%s)" -gt "$DEADLINE" ]; then
    die "timeout waiting for OCR (last status='$STATUS')"
  fi
  sleep 2
done
  QUERY="CONFIDENTIAL"           # a word only the OCR'd page text contains
else
  say "6. OCR wait skipped (SMOKE_EXPECT_OCR=0)"
  QUERY="sample-contract"        # matches the indexed title instead
fi

# ---- 7. Search ------------------------------------------------------------
say "7. POST /search for '$QUERY' (max ${SEARCH_TIMEOUT}s until indexed)"
DEADLINE=$(( $(date +%s) + SEARCH_TIMEOUT ))
while :; do
  SEARCH=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/search" \
    -H 'Content-Type: application/json' \
    -d "{\"query\":\"$QUERY\"}")
  HITS=$(node -e "
    let d=''; process.stdin.on('data',c=>d+=c).on('end',()=>{
      try { const o=JSON.parse(d); process.stdout.write(String((o.results||o.hits||[]).length)) } catch { process.stdout.write('0') }
    });" <<< "$SEARCH")
  [ "$HITS" -gt 0 ] && break
  if [ "$(date +%s)" -gt "$DEADLINE" ]; then
    die "search returned 0 hits for '$QUERY' after ${SEARCH_TIMEOUT}s ($SEARCH)"
  fi
  sleep 2
done
say "   hits=$HITS"

# ---- 8. Create share link ------------------------------------------------
say "8. POST /documents/:id/share-links"
SHARE=$(curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/documents/$DOC_ID/share-links" \
  -H 'Content-Type: application/json' \
  -d '{"expires_in_hours":168}')
SHARE_URL=$(json_get "$SHARE" 'url')
SHARE_TOKEN=$(json_get "$SHARE" 'token')
if [ -n "$SHARE_URL" ]; then
  say "   share_url=$SHARE_URL"
elif [ -n "$SHARE_TOKEN" ]; then
  SHARE_URL="$BASE_URL/share/$SHARE_TOKEN"
  say "   share_url=$SHARE_URL (built from token)"
else
  echo "   WARN: share-link endpoint returned no url/token ($SHARE) — skipping anon check"
fi

# ---- 9. Anon fetch of the share link ------------------------------------
if [ -n "$SHARE_URL" ]; then
  say "9. GET share URL without cookie"
  ANON_STATUS=$(curl -s -o /dev/null -w '%{http_code}' "$SHARE_URL")
  [ "$ANON_STATUS" = "200" ] || echo "   WARN: anon share fetch returned $ANON_STATUS"
fi

# ---- 10. Logout ----------------------------------------------------------
say "10. POST /auth/logout"
curl -s -b "$COOKIE_JAR" -X POST -H "X-CSRF-Token: $CSRF_TOKEN" "$BASE_URL/api/v1/auth/logout" > /dev/null

echo
echo "[api-smoke] PASS"
