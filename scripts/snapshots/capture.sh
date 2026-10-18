#!/usr/bin/env bash
set -euo pipefail

# Captures every screen and state of the app on an Android device or the iOS Simulator for the design review
# (plan064 NU-18, DR-02): it sets the appearance and the text size, runs the Maestro flows in order and gathers each
# screenshot the flows take (`takeScreenshot: <screen>--<state>`) into one directory.
#
#   scripts/snapshots/capture.sh --app-id <package or bundle id of the e2e build> --appearance light|dark
#                                --text default|large --out <dir> [--platform android|ios]
#                                [--device emulator-5554 | <simulator udid>] [--flows "first-run chats ..."]
#
# The data is the fake source and the end-to-end stack only, never a real account. Before a run, on the same machine:
#   - install the end-to-end build (see .maestro/config.yaml for how it is built) on the device;
#   - start a fresh stack: `bun --no-env-file scripts/mobile-e2e-stack.ts --port <port> --root <dir>`, and on Android
#     `adb reverse tcp:<port> tcp:<port>` and the same for <port> + 2 (the Simulator reaches this machine's loopback
#     itself). The first flow signs in and uses up one of the user's two pilot grants and the last uses the other, so
#     every run starts from a fresh stack.
# On iOS (--platform ios, --device a booted Simulator's udid) the script also resets the Simulator's keychain, which
# keeps the session across Maestro's clearState, and fixes the status bar at 9:41 with full signal and battery.
# The set is written to <dir>/<screen>--<state>.png. Compare two sets with scripts/snapshots/compare.ts, and list
# a run's sets in a manifest with scripts/snapshots/manifest.ts. A flow that fails is run no second time (a driver
# that did not start gets one more try); the script goes on to the next flow and exits 1 when any flow failed.

root="$(cd "$(dirname "$0")/../.." && pwd)"
platform="android"; device=""; app_id=""; appearance=""; text=""; out=""
flows="first-run chats conversation search settings space snapshots/chat-settings snapshots/conversation-extra"
while (( $# > 0 )); do
  case "$1" in
    --app-id) app_id="$2"; shift 2 ;;
    --appearance) appearance="$2"; shift 2 ;;
    --text) text="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --device) device="$2"; shift 2 ;;
    --platform) platform="$2"; shift 2 ;;
    --flows) flows="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$app_id" && -n "$out" ]] || { echo "--app-id and --out are required" >&2; exit 2; }
[[ "$appearance" == light || "$appearance" == dark ]] || { echo "--appearance is light or dark" >&2; exit 2; }
[[ "$text" == default || "$text" == large ]] || { echo "--text is default or large" >&2; exit 2; }

[[ "$platform" == android || "$platform" == ios ]] || { echo "--platform is android or ios" >&2; exit 2; }

# The device's own settings: dark mode and the text size. Android: night mode and the font scale (1.0 is the default
# size, 1.3 the largest the settings offer). iOS: the appearance and the content size category (large is the default,
# extra-extra-extra-large the largest outside the accessibility sizes).
if [[ "$platform" == ios ]]; then
  [[ -n "$device" ]] || { echo "--device <simulator udid> is required on iOS" >&2; exit 2; }
  xcrun simctl ui "$device" appearance "$appearance"
  xcrun simctl ui "$device" content_size "$([[ "$text" == large ]] && echo extra-extra-extra-large || echo large)"
  xcrun simctl status_bar "$device" override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100
  xcrun simctl keychain "$device" reset
else
  device="${device:-emulator-5554}"
  adb -s "$device" shell cmd uimode night "$([[ "$appearance" == dark ]] && echo yes || echo no)" >/dev/null
  adb -s "$device" shell settings put system font_scale "$([[ "$text" == large ]] && echo 1.3 || echo 1.0)"
fi
mkdir -p "$out"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0
for flow in $flows; do
  name="$(basename "$flow")"
  ran=0
  for attempt in 1 2; do
    if (cd "$root/packages/client/messenger" && maestro --device "$device" test -e "APP_ID=$app_id" \
        --debug-output="$work/$name" ".maestro/$flow.yaml" >"$work/$name.log" 2>&1); then ran=1; break; fi
    # A driver that never started says nothing about the flow: one more try. Any other failure is the result.
    grep -q "was requested, but it is not connected\|driver did not start up in time" "$work/$name.log" || break
    sleep 5
  done
  if (( ran == 1 )); then echo "$flow: passed"; else echo "$flow: FAILED (see the Maestro log kept at $out/$name.log)"; cp "$work/$name.log" "$out/$name.log"; failed=1; fi
  # The screenshots a flow took before it failed are kept: they are still true captures of the screens they name.
  find "$work/$name" -path "*takeScreenshot*" -name "*.png" -exec cp {} "$out/" \; 2>/dev/null || true
done
echo "captured $(find "$out" -maxdepth 1 -name '*--*.png' | wc -l | tr -d ' ') screens into $out"
exit "$failed"
