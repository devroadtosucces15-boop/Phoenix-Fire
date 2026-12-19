#!/usr/bin/env bash
# Starts the watch relay on this PC only (http://127.0.0.1:8888/live/index.m3u8). It opens nothing to the internet.
# Stop it with Ctrl+C. First time: ./install.sh
set -euo pipefail
cd "$(dirname "$0")"
[ -x bin/mediamtx ] || { echo "Run ./install.sh first." >&2; exit 1; }
exec bin/mediamtx mediamtx.yml
