#!/usr/bin/env bash
set -euo pipefail

# Builds the Go connector runtime for the app: the iOS xcframework and the
# Android AAR (arm64 phones and the x86_64 emulator) under .build/connector.
#
#   build-mobile.sh [--platform ios|android|all] [--fake-connector | --recorder] [--skip-tests]
#
# --fake-connector builds an end-to-end binary: WhatsApp is replaced by the
# scripted fake source (go/fakeconnector, M5). Never ship it; a release build
# runs this script without the flag, which overwrites the same outputs.
# --recorder builds the recorder binary (V1-13): the real WhatsApp source with
# the tap that records its events, scrubbed, once armed (go/replay, the
# workflow in its package documentation). Never ship it either: every bound
# binary is checked after the bind, and a build without --recorder that holds
# the recorder is deleted and fails (a recorder build that does not hold it
# fails too, so the check is seen to work). Every release path (the owner's
# APK, scripts/deploy) runs this script without --recorder before its app
# build, so it replaces a recorder build's outputs and checks them.
# --skip-tests leaves out the Go tests that otherwise run first, under the build's own tags (a build of a
# tree whose Go packages are unchanged, for example the owner's run APK, scripts/build-owner-apk.sh).
#
# FAKE_SOURCE_PAIRING_DELAY (a Go duration such as 120s, with --fake-connector only) is how long the fake phone
# holds the WhatsApp link before it accepts the code (10s when unset): a capture run sets it so the pairing window
# and its slides stay up long enough to capture each one. It is linked into the fake source's build
# (mobile.fakePairingDelay), which a release build does not contain.

usage="usage: build-mobile.sh [--platform ios|android|all] [--fake-connector | --recorder] [--skip-tests]"
platform="all"
fake=""
recorder=""
run_tests="yes"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --platform)
      platform="${2:-}"
      shift 2
      ;;
    --fake-connector)
      fake="fakeconnector"
      shift
      ;;
    --recorder)
      recorder="recorder"
      shift
      ;;
    --skip-tests)
      run_tests=""
      shift
      ;;
    *)
      echo "$usage" >&2
      exit 2
      ;;
  esac
done
if [[ "$platform" != "ios" && "$platform" != "android" && "$platform" != "all" ]]; then
  echo "$usage" >&2
  exit 2
fi
if [[ -n "$fake" && -n "$recorder" ]]; then
  echo "--recorder records the real WhatsApp source; the fake connector has none" >&2
  exit 2
fi
pairing_delay="${FAKE_SOURCE_PAIRING_DELAY:-}"
if [[ -n "$pairing_delay" && -z "$fake" ]]; then
  echo "FAKE_SOURCE_PAIRING_DELAY applies only to --fake-connector builds" >&2
  exit 2
fi
if [[ -n "$pairing_delay" && ! "$pairing_delay" =~ ^[1-9][0-9]*(ms|s|m)$ ]]; then
  echo "FAKE_SOURCE_PAIRING_DELAY must be a positive Go duration such as 120s, not: $pairing_delay" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../../../../../.." && pwd)"
go_dir="$script_dir/../go"
output="$repo_root/.build/connector"

if [[ "$(go version)" != *"go1.27.1"* ]]; then
  echo "Go 1.27.1 is required for the pinned connectors" >&2
  exit 1
fi
if [[ "$platform" != "ios" && ( -z "${ANDROID_HOME:-}" || -z "${ANDROID_NDK_HOME:-}" ) ]]; then
  echo "ANDROID_HOME and ANDROID_NDK_HOME must point to the installed Android SDK and NDK" >&2
  exit 1
fi

# mattn/go-sqlite3 compiles FTS5, which message search needs (C105), only
# under this tag.
tags="sqlite_fts5"

mkdir -p "$output"
cd "$go_dir"
ldflags=""
[[ -z "$fake" ]] || tags="$tags $fake"
[[ -z "$recorder" ]] || tags="$tags $recorder"
# The whole Go suite runs under the tags the binary is built with, so an
# end-to-end build tests the fake source it links and every real source (every
# test but the fake source's own opens the real ones, whichever tags are set).
[[ -z "$run_tests" ]] || go test -tags "$tags" ./...
if [[ -n "$recorder" ]]; then
  echo "Building the recorder connector runtime: never ship it" >&2
fi
if [[ -n "$fake" ]]; then
  echo "Building the end-to-end connector runtime: WhatsApp is the fake source" >&2
  if [[ -n "$pairing_delay" ]]; then
    ldflags="-X telephone.computer/connector-runtime/mobile.fakePairingDelay=$pairing_delay"
    echo "The fake phone holds the WhatsApp link for $pairing_delay" >&2
  fi
fi

# check_recorder reads bound binaries on stdin: they hold the recorder exactly
# when this is a recorder build. A Go binary names its functions' packages in
# its symbol table, stripped or not, so the replay package's name shows
# whether it was linked.
check_recorder() {
  local count
  count="$(LC_ALL=C grep -a -c -F "telephone.computer/connector-runtime/replay." || true)"
  if [[ -z "$recorder" && "$count" != "0" ]]; then
    echo "this build holds the recorder ($count marks) without --recorder: never ship it" >&2
    return 1
  fi
  if [[ -n "$recorder" && ( -z "$count" || "$count" == "0" ) ]]; then
    echo "the recorder build holds no recorder, so the release check cannot be seen to work" >&2
    return 1
  fi
}

if [[ "$platform" != "android" ]]; then
  gomobile bind -tags "$tags" -ldflags "$ldflags" -target=ios,iossimulator -o "$output/ConnectorRuntime.xcframework" ./mobile
  binaries="$(find "$output/ConnectorRuntime.xcframework" -type f -name ConnectorRuntime)"
  if [[ -z "$binaries" ]] || ! printf '%s\n' "$binaries" | while IFS= read -r binary; do cat "$binary"; done | check_recorder; then
    rm -rf "$output/ConnectorRuntime.xcframework"
    exit 1
  fi
  ln -sfn ../../../../../../.build/connector/ConnectorRuntime.xcframework "$script_dir/../ios/ConnectorRuntime.xcframework"
fi

if [[ "$platform" != "ios" ]]; then
  gomobile bind -tags "$tags" -ldflags "$ldflags" -target=android/arm64,android/amd64 -androidapi=24 -o "$output/ConnectorRuntime.aar" ./mobile
  if ! unzip -p "$output/ConnectorRuntime.aar" 'jni/*/libgojni.so' | check_recorder; then
    rm -rf "$output/ConnectorRuntime.aar" "$output/maven"
    exit 1
  fi
  maven="$output/maven/computer/telephone/connector-runtime-go/0.1.0"
  mkdir -p "$maven"
  cp "$output/ConnectorRuntime.aar" "$maven/connector-runtime-go-0.1.0.aar"
  cat > "$maven/connector-runtime-go-0.1.0.pom" <<'POM'
<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>computer.telephone</groupId>
  <artifactId>connector-runtime-go</artifactId>
  <version>0.1.0</version>
  <packaging>aar</packaging>
</project>
POM
fi
