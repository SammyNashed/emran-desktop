#!/usr/bin/env bash
# Repaints everything generated from the brand art: notification pictures, tray icon, app icons, ui/img/icon.svg.
# Needs google-chrome-stable, rsvg-convert, magick and node_modules (tauri icon). Run from anywhere.
set -euo pipefail
cd "$(dirname "$0")/../.."
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
OUT=src-tauri/art; mkdir -p "$OUT"
shot() { google-chrome-stable --headless=new --hide-scrollbars --allow-file-access-from-files --user-data-dir="$T/p-$1-$2" --force-device-scale-factor=2 --window-size="$3,$4" --screenshot="$T/$2-$1.png" "file://$PWD/tools/art/art.html?p=$1&w=$3&h=$4" 2>/dev/null; magick "$T/$2-$1.png" -quality 88 "$OUT/$2-$1.jpg"; }
for p in fajr sunrise dhuhr asr maghrib isha; do shot $p wide 364 180 & shot $p square 500 500 & wait; magick "$OUT/square-$p.jpg" -resize 256x256 -quality 88 "$OUT/square-$p.jpg"; done
rsvg-convert -w 64 -h 64 tools/art/tray.svg -o "$OUT/tray.png"
cp tools/art/icon.svg ui/img/icon.svg
rsvg-convert -w 1024 -h 1024 tools/art/icon.svg -o "$T/icon.png"
npx tauri icon "$T/icon.png" -o "$T/icons" >/dev/null
for f in src-tauri/icons/*; do cp "$T/icons/$(basename "$f")" "$f"; done
