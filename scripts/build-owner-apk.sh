#!/usr/bin/env bash
set -euo pipefail

# Builds the APK for the owner's real-WhatsApp run (plan064 UI-10 part 2, C121): arm64 Release, the real Go
# connector (no fakeconnector tag), no end-to-end sign-in flag, native Google sign-in, FCM push, and
# EXPO_PUBLIC_PILOT_GRANTS=1 so a Space is created from an operator grant (scripts/grant-pilot.ts) while the
# stores have no products.
#
#   scripts/build-owner-apk.sh --env-file <.env> --secrets-dir <.secrets> --out <apk> [--min-free-gib 2.5]
#                              [--control-url <origin>] [--relay-url <origin>] [--print-config]
#
# --env-file holds EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID and EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID (public identifiers);
# --secrets-dir holds google-services.json. Values are read into this script's environment only: nothing is
# printed, copied into a tracked file or written outside the generated, ignored android/ project. By default the
# app reaches the stack through `adb reverse` (API on 8787, relay on 8790), so both URLs are loopback. For the
# staging stack (C133) pass its public origins with --control-url and --relay-url: the app takes https, or http on
# this machine only, and an origin has no path, query or credentials. --print-config checks the arguments and the
# inputs, prints the app's resolved EXPO_PUBLIC_* settings (never the client ids) and stops before any build.
#
# The build runs with a private TMPDIR (Metro's shared transform cache can serve a bundle compiled without these
# EXPO_PUBLIC values), and a watchdog kills the build when free disk drops below --min-free-gib (the host's disk
# is the binding constraint). The generated android/ project and the private TMPDIR are deleted when it ends.

usage="usage: build-owner-apk.sh --env-file <file> --secrets-dir <dir> --out <apk> [--min-free-gib <n>] [--control-url <origin>] [--relay-url <origin>] [--print-config]"
env_file=""
secrets_dir=""
out=""
min_free_gib="2.5"
control_url="http://127.0.0.1:8787"
relay_url="http://127.0.0.1:8790"
print_config=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file) env_file="${2:-}"; shift 2 ;;
    --secrets-dir) secrets_dir="${2:-}"; shift 2 ;;
    --out) out="${2:-}"; shift 2 ;;
    --min-free-gib) min_free_gib="${2:-}"; shift 2 ;;
    --control-url) control_url="${2:-}"; shift 2 ;;
    --relay-url) relay_url="${2:-}"; shift 2 ;;
    --print-config) print_config=1; shift ;;
    *) echo "$usage" >&2; exit 2 ;;
  esac
done
if [[ -z "$env_file" || -z "$secrets_dir" || ( -z "$out" && "$print_config" == 0 ) ]]; then
  echo "$usage" >&2
  exit 2
fi

# An origin the app accepts (parseControlOrigin and parseRelayOrigin): https, or http on this machine only, with no
# path, query or credentials. A trailing slash is dropped. The value is not echoed back: it is checked, not trusted.
origin_pattern='^(https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?|http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?)/?$'
check_origin() {
  if [[ ! "$2" =~ $origin_pattern ]]; then
    echo "$1 must be an https origin such as https://host (http only for localhost or 127.0.0.1), with no path, query or credentials" >&2
    exit 2
  fi
}
check_origin --control-url "$control_url"
check_origin --relay-url "$relay_url"
control_url="${control_url%/}"
relay_url="${relay_url%/}"
[[ -f "$env_file" ]] || { echo "no such env file: $env_file" >&2; exit 2; }
# The build runs from the app folder, so relative paths are made absolute here.
env_file="$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")"
[[ -d "$secrets_dir" ]] && secrets_dir="$(cd "$secrets_dir" && pwd)"
[[ -f "$secrets_dir/google-services.json" ]] || { echo "no google-services.json in $secrets_dir" >&2; exit 2; }

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
app_dir="$repo_root/packages/client/messenger"

# One value of an env file, without its quotes; empty when the key is missing. Never echoed by this script.
env_value() {
  grep -E "^$1=" "$env_file" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//" || true
}
web_client_id="$(env_value EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID)"
ios_client_id="$(env_value EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID)"
for pair in "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID:$web_client_id" "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID:$ios_client_id"; do
  if [[ -z "${pair#*:}" ]]; then
    echo "${pair%%:*} is missing from the env file" >&2
    exit 2
  fi
done

# The app's settings. No end-to-end sign-in, no Sentry: the app signs in with Google and reports nothing off the
# device. Exported before any build step, so --print-config shows exactly what the build will see.
unset EXPO_PUBLIC_E2E_SIGN_IN EXPO_PUBLIC_E2E_SIGN_IN_URL EXPO_PUBLIC_SENTRY_DSN_MESSENGER
unset EXPO_PUBLIC_STORE_SLOTS
export EXPO_PUBLIC_CONTROL_URL="$control_url"
export EXPO_PUBLIC_RELAY_URL="$relay_url"
export EXPO_PUBLIC_PILOT_GRANTS=1
export EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID="$web_client_id"
export EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID="$ios_client_id"
export TELEPHONE_GOOGLE_SERVICES_JSON="$secrets_dir/google-services.json"

if [[ "$print_config" == 1 ]]; then
  for key in EXPO_PUBLIC_CONTROL_URL EXPO_PUBLIC_RELAY_URL EXPO_PUBLIC_PILOT_GRANTS EXPO_PUBLIC_E2E_SIGN_IN EXPO_PUBLIC_SENTRY_DSN_MESSENGER; do
    echo "$key=${!key-}"
  done
  exit 0
fi

free_kib() { df -k /System/Volumes/Data 2>/dev/null | awk 'NR == 2 { print $4 }'; }
min_free_kib="$(awk -v gib="$min_free_gib" 'BEGIN { printf "%d", gib * 1024 * 1024 }')"
if (( "$(free_kib)" < min_free_kib )); then
  echo "free disk is already below $min_free_gib GiB; free some space first" >&2
  exit 1
fi

# Stops this script's own children (the connector, Metro, Gradle and the JVM it forks), not other builds.
kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    [[ "$child" == "${watchdog_pid:-0}" ]] || kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}
self=$$
tripped="$(mktemp -t owner-apk-watchdog)"
rm -f "$tripped"
(
  # The watchdog's own pid: macOS ships bash 3.2, which has no BASHPID, and $$ is the parent's pid here.
  watchdog_self="$(sh -c 'echo "$PPID"')"
  while sleep 5; do
    if (( "$(free_kib)" < min_free_kib )); then
      echo "watchdog: free disk is below $min_free_gib GiB; stopping the build" >&2
      : > "$tripped"
      for child in $(pgrep -P "$self" 2>/dev/null || true); do
        [[ "$child" == "$watchdog_self" ]] || kill_tree "$child"
      done
      exit 0
    fi
  done
) &
watchdog_pid=$!
disown "$watchdog_pid"

private_tmp="$(mktemp -d)"
cleanup() {
  kill "$watchdog_pid" 2>/dev/null || true
  rm -rf "$private_tmp" "$app_dir/android" "$app_dir/.expo"
}
trap cleanup EXIT

# Old build outputs first: a previous generated project and Expo cache.
rm -rf "$app_dir/android" "$app_dir/.expo"

export TMPDIR="$private_tmp"
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/27.1.12297006}"
export GOTOOLCHAIN=local GOPROXY=off GOFLAGS=-mod=readonly
export NODE_ENV=production

echo "1/3 the Go connector runtime (real WhatsApp, no fake source)" >&2
"$repo_root/packages/client/messenger/modules/connector-runtime/scripts/build-mobile.sh" --platform android --skip-tests

echo "2/3 expo prebuild (android)" >&2
cd "$app_dir"
bunx expo prebuild --platform android --no-install >/dev/null

echo "3/3 gradle assembleRelease (arm64-v8a)" >&2
cd "$app_dir/android"
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon --console=plain >"$private_tmp/gradle.log" 2>&1 || {
  if [[ -e "$tripped" ]]; then
    echo "the build was stopped by the disk watchdog" >&2
  else
    echo "gradle failed; the last lines of its log:" >&2
    tail -n 40 "$private_tmp/gradle.log" >&2
  fi
  exit 1
}

# The APK must not hold the connector's recorder (V1-13). build-mobile.sh checked the AAR it bound; this checks
# what is installed: the replay package's name is in the Go library's symbol table whenever it is linked.
apk="$app_dir/android/app/build/outputs/apk/release/app-release.apk"
libraries="$(unzip -Z1 "$apk" | grep -c '^lib/.*/libgojni\.so$' || true)"
marks="$(unzip -p "$apk" 'lib/*/libgojni.so' | LC_ALL=C grep -a -c -F 'telephone.computer/connector-runtime/replay.' || true)"
if [[ -z "$libraries" || "$libraries" == "0" || "$marks" != "0" ]]; then
  echo "the APK holds the connector's recorder, or no connector to check ($libraries libraries, $marks marks)" >&2
  exit 1
fi

mkdir -p "$(dirname "$out")"
cp "$apk" "$out"
echo "built $out ($(du -h "$out" | cut -f1))" >&2
