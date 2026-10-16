#!/usr/bin/env bash
set -euo pipefail

# Builds the Go connector runtime for the app: the iOS xcframework and the
# Android AAR (arm64 phones and the x86_64 emulator) under .build/connector.
#
#   build-mobile.sh [--platform ios|android|all] [--fake-connector] [--skip-tests]
#
# --fake-connector builds an end-to-end binary: WhatsApp is replaced by the
# scripted fake source (go/fakeconnector, M5). Never ship it; a release build
# runs this script without the flag, which overwrites the same outputs.
# --skip-tests leaves out the Go tests that otherwise run first (a build of a tree whose Go packages are
# unchanged, for example the owner's run APK, scripts/build-owner-apk.sh).

usage="usage: build-mobile.sh [--platform ios|android|all] [--fake-connector] [--skip-tests]"
platform="all"
fake=""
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
[[ -z "$run_tests" ]] || go test -tags "$tags" ./...
if [[ -n "$fake" ]]; then
  tags="$tags $fake"
  [[ -z "$run_tests" ]] || go test -tags "$tags" -run '^TestFakeConnector' ./fakeconnector ./mobile
  echo "Building the end-to-end connector runtime: WhatsApp is the fake source" >&2
fi

if [[ "$platform" != "android" ]]; then
  gomobile bind -tags "$tags" -target=ios,iossimulator -o "$output/ConnectorRuntime.xcframework" ./mobile
  ln -sfn ../../../../../../.build/connector/ConnectorRuntime.xcframework "$script_dir/../ios/ConnectorRuntime.xcframework"
fi

if [[ "$platform" != "ios" ]]; then
  gomobile bind -tags "$tags" -target=android/arm64,android/amd64 -androidapi=24 -o "$output/ConnectorRuntime.aar" ./mobile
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
