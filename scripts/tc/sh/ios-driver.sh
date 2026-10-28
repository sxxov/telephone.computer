#!/usr/bin/env bash
# ios-driver.sh <start|stop|status|extract|call>: keeps Maestro's iOS XCTest runner (the HTTP server on :22087 that does
# taps, swipes and view-hierarchy reads) running between captures, so rec taps cost ~0.1 s instead of the ~9 s
# Maestro spends starting the runner for every `maestro test` (measured 2026-10-28). Ported from the scratch
# rec-ios-driver.sh (C149). Maestro itself reuses a runner that is already up, so `maestro --no-reinstall-driver test …`
# also skips its startup while this runs.
#
#   ios-driver.sh start    start it (no-op when it answers); extracts the runner first when it is missing; prints "up in N s"
#   ios-driver.sh stop     stop the one this script started (by its recorded PID, never by pattern)
#   ios-driver.sh status   up | down
#   ios-driver.sh extract  copy the runner out of the installed Maestro's maestro-ios-driver.jar into TC_DRIVER_DIR
#                          (a git-ignored folder under docs/scratch; never committed). Runs on first use.
#   ios-driver.sh call <path> [json]   POST json (default {}) to the runner and print the response
#
# Run inside the device slot (bun tc devices book ios …). The runner is the Simulator's own, so it belongs to the slot holder:
# stop it when the capture pass ends unless the next pass follows at once.
# Env (set by bun tc): TC_AGENTS, TC_DRIVER_DIR, TC_IOS_UDID, TC_IOS_DRIVER_PORT.
set -u
agents="${TC_AGENTS:?ios-driver.sh: run it through bun tc}"
dir="${TC_DRIVER_DIR:?}"
udid="${TC_IOS_UDID:?}"
port="${TC_IOS_DRIVER_PORT:?}"
mkdir -p "$agents/rec-tool"
pidfile="$agents/rec-tool/driver.pid"
log="$agents/rec-tool/driver.log"
runner="$dir/Debug-iphonesimulator/maestro-driver-iosUITests-Runner.app"
alive() { curl -sf -m 2 "http://127.0.0.1:$port/status" > /dev/null 2>&1; }
extract() {
  local maestro lib jar tmp
  maestro="$(command -v maestro)" || { echo "ios-driver: Maestro is not installed (brew install maestro), so there is no iOS runner to extract" >&2; return 1; }
  lib="$(dirname "$(readlink -f "$maestro")")/../lib"
  jar="$lib/maestro-ios-driver.jar"
  [[ -f "$jar" ]] || { echo "ios-driver: $jar not found (the Maestro install changed; look for maestro-ios-driver.jar)" >&2; return 1; }
  tmp="$(mktemp -d)"
  unzip -q "$jar" 'driver-iPhoneSimulator/*' -d "$tmp" || { rm -rf "$tmp"; echo "ios-driver: could not read $jar" >&2; return 1; }
  rm -rf "$dir"; mkdir -p "$dir/Debug-iphonesimulator"
  local zips="$tmp/driver-iPhoneSimulator/Debug-iphonesimulator"
  unzip -q "$zips/maestro-driver-iosUITests-Runner.zip" -d "$dir/Debug-iphonesimulator" \
    && unzip -q "$zips/maestro-driver-ios.zip" -d "$dir/Debug-iphonesimulator" \
    && cp "$tmp/driver-iPhoneSimulator/maestro-driver-ios-config.xctestrun" "$dir/" \
    || { rm -rf "$tmp" "$dir"; echo "ios-driver: unpacking the runner failed" >&2; return 1; }
  rm -rf "$tmp"
  echo "extracted the iOS runner from $jar into $dir"
}
case "${1:-}" in
  status) alive && echo up || echo down;;
  extract) extract;;
  call) shift; curl -s -m "${CALL_TIMEOUT:-20}" -X POST -H 'Content-Type: application/json' -d "${2:-{\}}" "http://127.0.0.1:$port/$1";;
  stop)
    if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2> /dev/null; then kill "$(cat "$pidfile")"; echo stopped; else echo "not started by this script"; fi
    rm -f "$pidfile";;
  start)
    if alive; then echo "up already"; exit 0; fi
    if [[ ! -d "$runner" ]]; then extract >&2 || exit 1; fi
    t0=$SECONDS
    nohup xcodebuild test-without-building -xctestrun "$dir/maestro-driver-ios-config.xctestrun" -destination "id=$udid" > "$log" 2>&1 &
    echo $! > "$pidfile"
    for _ in $(seq 1 200); do
      alive && { echo "up in $((SECONDS - t0)) s"; exit 0; }
      kill -0 "$(cat "$pidfile")" 2> /dev/null || { echo "ios-driver: xcodebuild exited, see $log" >&2; exit 1; }
      sleep 0.25
    done
    echo "ios-driver: not up after 50 s, see $log" >&2; exit 1;;
  *) sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2;;
esac
