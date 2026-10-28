#!/usr/bin/env bash
# Runs a memory-heavy command (typecheck, typecheck:mobile, lint, knip, Gradle, xcodebuild, pod install, the gate)
# in one of HEAVY_SLOTS shared slots across all agents (default 2), so the Mac never runs more of them at once.
# Refuses to start under HEAVY_MIN_GIB free disk (default 4; the owner allowed 2.5 for APK packaging on 2026-10-19).
# Usage: heavy.sh <command> [args...]
set -u
base="${TC_AGENTS:?heavy.sh: run it through bun tc}/.heavy.lock"
slots="${HEAVY_SLOTS:-1}"
lock=""
until [[ -n "$lock" ]]; do
  for i in $(seq 1 "$slots"); do
    candidate="$base.$i"
    if mkdir "$candidate" 2>/dev/null; then lock="$candidate"; break; fi
    if [[ -f "$candidate/pid" ]] && ! kill -0 "$(cat "$candidate/pid" 2>/dev/null)" 2>/dev/null; then rm -rf "$candidate"; fi
  done
  [[ -n "$lock" ]] || sleep 5
done
echo $$ > "$lock/pid"
echo "$(date +%H:%M:%S) $PWD $*" > "$lock/cmd"
trap 'rm -rf "$lock"' EXIT
min_gib="${HEAVY_MIN_GIB:-4}"
free_kib=$(df -k /System/Volumes/Data | awk 'NR == 2 { print $4 }')
min_kib=$(awk -v g="$min_gib" 'BEGIN { printf "%d", g * 1024 * 1024 }')
if (( free_kib < min_kib )); then echo "heavy.sh: under $min_gib GiB free disk; not starting: $*" >&2; exit 75; fi
"$@"
