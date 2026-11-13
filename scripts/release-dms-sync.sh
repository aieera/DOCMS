#!/usr/bin/env bash
# Build release archives of the dms-sync agent for Linux, macOS and Windows.
#
#   scripts/release-dms-sync.sh [VERSION]        # default: git describe
#   make release-sync
#
# Output (default dist/dms-sync/<VERSION>/):
#   dms-sync_<VERSION>_linux_amd64.tar.gz   ... one archive per target, each with
#   dms-sync_<VERSION>_windows_amd64.zip        the binary, the matching service
#   SHA256SUMS                                  installer and README.md
#
# Environment:
#   TARGETS   space-separated os/arch list (default: every supported target)
#   OUT_DIR   where the archives go
#
# The agent is stdlib-only, so these are static CGO-free cross-builds that need
# only the Go toolchain; no per-OS build hosts. They are NOT code-signed.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

VERSION=${1:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}
if ! [[ "$VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]]; then
  echo "release-dms-sync.sh: unsafe version string: $VERSION" >&2
  exit 1
fi
COMMIT=${COMMIT:-$(git rev-parse --short HEAD 2>/dev/null || echo none)}
TARGETS=${TARGETS:-"linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64"}
OUT_DIR=${OUT_DIR:-dist/dms-sync/$VERSION}
mkdir -p "$OUT_DIR"
OUT_DIR=$(cd "$OUT_DIR" && pwd)

SRC=cmd/dms-sync
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

for target in $TARGETS; do
  os=${target%/*}
  arch=${target#*/}
  case "$os" in
    linux)   label=linux;   ext="";     installer=install-linux.sh ;;
    darwin)  label=macos;   ext="";     installer=install-macos.sh ;;
    windows) label=windows; ext=".exe"; installer=install-windows.ps1 ;;
    *) echo "release-dms-sync.sh: unsupported target: $target" >&2; exit 1 ;;
  esac

  name="dms-sync_${VERSION}_${label}_${arch}"
  dir="$STAGE/$name"
  mkdir -p "$dir"

  echo ">> $name"
  # GOWORK=off: this module is not part of go.work and has no dependencies, so
  # the build is hermetic.
  (cd "$SRC" && GOWORK=off CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" \
     go build -trimpath \
       -ldflags "-s -w -X main.version=$VERSION -X main.commit=$COMMIT" \
       -o "$dir/dms-sync$ext" .)

  cp "$SRC/packaging/$installer" "$dir/$installer"
  cp "$SRC/packaging/README.md" "$dir/README.md"
  chmod 0755 "$dir/dms-sync$ext"
  case "$installer" in *.sh) chmod 0755 "$dir/$installer" ;; *) chmod 0644 "$dir/$installer" ;; esac

  if [ "$os" = windows ]; then
    python3 -I - "$STAGE" "$name" "$OUT_DIR/$name.zip" <<'PY'
import os, sys, zipfile
stage, name, out = sys.argv[1:4]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(os.path.join(stage, name)):
        for f in sorted(files):
            full = os.path.join(root, f)
            z.write(full, os.path.relpath(full, stage))
PY
  else
    tar -C "$STAGE" --owner=0 --group=0 --numeric-owner -czf "$OUT_DIR/$name.tar.gz" "$name"
  fi
done

# Checksums over exactly the archives that were built (a bare glob would fail
# when, say, only tarballs exist).
(cd "$OUT_DIR" && ls -1 | grep -E '\.(tar\.gz|zip)$' | xargs sha256sum > SHA256SUMS)

echo
echo "Archives in $OUT_DIR:"
ls -1 "$OUT_DIR"
