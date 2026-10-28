#!/usr/bin/env bash
# Ported from the scratch device.sh (C149); run it through `bun tc devices book <platform> -- <command>`.
# Takes a platform's device slot (the Android emulator or the iOS Simulator) for one agent at a time, so parallel UL
# cards take turns instead of fighting over the app on the device. Hold it for a capture pass, not for a whole card.
#
#   bun tc devices book <android|ios> -- <command> [args...]    run the command holding the slot
#   bun tc devices status                                       who holds each slot, since when
# The command runs with TC_BOOKED=<platform> so a nested `bun tc rec` does not book the slot a second time.
#
# A slot whose holder process died is reclaimed. Waits at most DEVICE_WAIT_S (default 1200) and then exits 75 so the
# agent can report instead of hanging.
set -u
platform="$1"; shift
[[ "$platform" == android || "$platform" == ios ]] || { echo "tc devices: platform is android or ios" >&2; exit 2; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agents="${TC_AGENTS:?device.sh: run it through bun tc devices}"
lock="$agents/.device.$platform.lock"
if [[ "${1:-}" == --status ]]; then
  if [[ -d "$lock" ]]; then cat "$lock/cmd" 2>/dev/null; else echo free; fi
  exit 0
fi
waited=0; limit="${DEVICE_WAIT_S:-1200}"
# DEVICE_PRIORITY=1 (the orchestrator's short checks) takes the slot next: it leaves a marker, and other waiters do not
# take a free slot while the marker's owner is alive and waiting.
next="$lock.next"
if [[ "${DEVICE_PRIORITY:-}" == 1 ]]; then mkdir -p "$next"; echo $$ > "$next/pid"; fi
priority_waiting() {
  [[ "${DEVICE_PRIORITY:-}" == 1 ]] && return 1
  [[ -f "$next/pid" ]] && kill -0 "$(cat "$next/pid" 2>/dev/null)" 2>/dev/null
}
until ! priority_waiting && mkdir "$lock" 2>/dev/null; do
  if [[ -f "$lock/pid" ]] && ! kill -0 "$(cat "$lock/pid" 2>/dev/null)" 2>/dev/null; then rm -rf "$lock"; continue; fi
  if (( waited >= limit )); then echo "tc devices: $platform slot busy for ${limit}s: $(cat "$lock/cmd" 2>/dev/null)" >&2; exit 75; fi
  sleep 5; waited=$((waited + 5))
done
echo $$ > "$lock/pid"
[[ "${DEVICE_PRIORITY:-}" == 1 ]] && rm -rf "$next"
echo "$(date +%H:%M:%S) $PWD $*" > "$lock/cmd"
# Maestro's iOS runs leave their xcodebuild output (about 166 MB each) in the JVM's temp directory, the user's shared
# temp folder by default: 66 of them filled the disk on 2026-10-28. Here each slot hold gets its own temp directory
# under docs/scratch/agents/tmp, removed when the hold ends.
scratch_tmp="$agents/tmp/hold-$platform-$$"
# A hold that was killed never ran its trap: its folder is swept by the next hold (175 MB each piled up, 2026-10-28).
for old in "${scratch_tmp%/*}"/hold-* "${scratch_tmp%/*}"/maestro-*; do
  [[ -d "$old" ]] || continue
  kill -0 "${old##*-}" 2> /dev/null || rm -rf -- "$old"
done
# Runs outside a hold's environment (a card's own scripts calling Homebrew's maestro) still write to the shared temp
# folder: sweep any there older than 20 minutes (no run lasts 5; UL-70's 30 reached 5 GB and filled the disk, 2026-10-28).
sweep_shared() { find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'maestro_xctestrunner_xcodebuild_output*' -mmin +20 -exec rm -rf {} + 2> /dev/null; }
sweep_shared
# Maestro keeps every run's log under ~/.maestro/tests (about 10 MB a run, 1.5 GB by 2026-10-28): each booking clears
# the runs older than two hours (owner, 2026-10-28).
find "$HOME/.maestro/tests" -maxdepth 1 -mindepth 1 -type d -mmin +120 -exec rm -rf {} + 2> /dev/null
mkdir -p "$scratch_tmp"
export MAESTRO_OPTS="-Djava.io.tmpdir=$scratch_tmp ${MAESTRO_OPTS:-}"
# rec.sh keeps the iOS XCTest runner (rec-ios-driver.sh) up between captures. A Maestro run that finds it up waits
# two minutes and fails, so a hold starts and ends with it stopped (it stops only the runner it started, by PID).
stop_rec_driver() { [[ "$platform" == ios ]] && "$here/ios-driver.sh" stop > /dev/null 2>&1; return 0; }
stop_rec_driver
trap 'stop_rec_driver; rm -rf "$lock" "$scratch_tmp"; sweep_shared' EXIT
export TC_BOOKED="${TC_BOOKED:+$TC_BOOKED,}$platform"
"$@"
