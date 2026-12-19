#!/usr/bin/env bash
# Fetches the pinned MediaMTX release into relay/bin (not committed) and checks it against the release's own checksum file.
# Needs: curl, tar, sha256sum. The pull side uses yt-dlp and ffmpeg, which must already be installed.
set -euo pipefail
VER="${MEDIAMTX_VERSION:-v1.22.1}"
case "$(uname -m)" in x86_64) ARCH=amd64 ;; aarch64) ARCH=arm64 ;; *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;; esac
DIR="$(cd "$(dirname "$0")" && pwd)/bin"; FILE="mediamtx_${VER}_linux_${ARCH}.tar.gz"; BASE="https://github.com/bluenviron/mediamtx/releases/download/${VER}"
mkdir -p "$DIR"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/$FILE" "$BASE/$FILE"
curl -fsSL -o "$TMP/checksums.sha256" "$BASE/checksums.sha256"
(cd "$TMP" && grep -F "*$FILE" checksums.sha256 | sha256sum -c -)
tar -xzf "$TMP/$FILE" -C "$TMP" mediamtx mediamtx.yml
install -m 0755 "$TMP/mediamtx" "$DIR/mediamtx"; cp "$TMP/mediamtx.yml" "$DIR/mediamtx.reference.yml"
for t in yt-dlp ffmpeg; do command -v "$t" >/dev/null || echo "Missing: $t (install it before starting the relay)" >&2; done
echo "MediaMTX ${VER} is in $DIR"
