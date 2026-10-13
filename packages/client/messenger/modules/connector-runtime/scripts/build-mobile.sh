#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../../../../../.." && pwd)"
go_dir="$script_dir/../go"
output="$repo_root/.build/connector"

if [[ "$(go version)" != *"go1.27.1"* ]]; then
  echo "Go 1.27.1 is required for the pinned connectors" >&2
  exit 1
fi
if [[ -z "${ANDROID_HOME:-}" || -z "${ANDROID_NDK_HOME:-}" ]]; then
  echo "ANDROID_HOME and ANDROID_NDK_HOME must point to the installed Android SDK and NDK" >&2
  exit 1
fi

# mattn/go-sqlite3 compiles FTS5, which message search needs (C105), only
# under this tag.
tags="sqlite_fts5"

mkdir -p "$output"
cd "$go_dir"
go test -tags "$tags" ./...
gomobile bind -tags "$tags" -target=ios,iossimulator -o "$output/ConnectorRuntime.xcframework" ./mobile
gomobile bind -tags "$tags" -target=android/arm64 -androidapi=24 -o "$output/ConnectorRuntime.aar" ./mobile
ln -sfn ../../../../../../.build/connector/ConnectorRuntime.xcframework "$script_dir/../ios/ConnectorRuntime.xcframework"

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
