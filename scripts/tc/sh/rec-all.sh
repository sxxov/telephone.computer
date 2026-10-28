#!/usr/bin/env bash
# bun tc rec-all <name> <route-or-url> [rec.sh options…] (ported from the scratch rec-all.sh, C149): the same capture on both platforms in both looks: four recordings
# (<name>-android-light, <name>-android-dark, <name>-ios-light, <name>-ios-dark), the two platforms in parallel, each
# inside its own device slot hold (device.sh), the looks one after the other (one device cannot be both). The iOS hold
# starts the XCTest runner once for both looks. About 15 s for the four with taps and a check, against 4 x 25 s through
# load-video.sh. Options go to every capture (--secs, --tap, --expect, --still, …); a tap by text:REGEX works on both
# platforms when the label matches, a tap by fraction (0.5,0.33@1.2) always does.
#
#   bun tc rec-all chat-open chats --secs 3 --tap 0.5,0.36@1.2 --expect 'Jom makan tengah hari'
#
# Env: REC_LOOKS ("light dark"), REC_PLATFORMS ("android ios"), REC_OUT (default docs/scratch/agents/rec-out). Exit code:
# the highest of the captures' (3 = a wrong screen). Logs: <out>/<name>-<platform>.log.
set -u
[[ $# -ge 2 ]] || { sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
name="$1"; route="$2"; shift 2
out="${REC_OUT:-${TC_REC_OUT:?tc rec-all: run it through bun tc rec-all}}"; mkdir -p "$out"
looks="${REC_LOOKS:-light dark}"; platforms="${REC_PLATFORMS:-android ios}"
run_platform() { # one hold per platform: the looks in turn
  local platform="$1" look rc=0 cmd=""; shift
  for look in $looks; do
    cmd+="$(printf '%q ' "$here/rec.sh" "$platform" "$look" "$name-$platform-$look" "$route" --out "$out" "$@"); "
  done
  "$here/device.sh" "$platform" bash -c "$cmd" > "$out/$name-$platform.log" 2>&1
}
t0=$SECONDS; pids=()
for p in $platforms; do run_platform "$p" "$@" & pids+=($!); done
worst=0
for pid in ${pids[@]+"${pids[@]}"}; do wait "$pid"; rc=$?; (( rc > worst )) && worst=$rc; done
for p in $platforms; do
  grep -E '^rec: total|WRONG|^sheet:|rec.sh:' "$out/$name-$p.log" | sed "s/^/$p: /"
done
echo "rec-all: ${name} in $((SECONDS - t0)) s (exit $worst); sheets: $out/$name-<platform>-<look>-sheet.jpg"
exit "$worst"
