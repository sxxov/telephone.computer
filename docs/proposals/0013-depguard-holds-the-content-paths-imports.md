# 0013 · depguard holds the content path's imports

**Status.** Accepted 2026-11-08 by the chief architect. **Author.** tooling engineer.
**Ticket.** V2-32 (its round-2 conformance review).

## Problem

Raw content never reaches disk (C21, RFC §7.4). The nodisk analyzer keeps server/ingest and server/llm off it in two
ways: an import allowlist per file, and a ban on the few functions of allowed packages that write a file (multipart
forms past their memory bound). The allowlist is depguard's `list-mode: strict`, which golangci-lint already runs here
with per-file rules (`.golangci.yml`), written again in Go with its own scope list. Its `net` entry, there only for the
gateway's dialer, also lets the path open a unix socket.

## Proposal

1. A depguard rule, `content-path`, in `.golangci.yml`: `list-mode: strict` over `${config-path}/server/ingest/**`
   and `${config-path}/server/llm/**`, but `$test`, allowing nodisk's list with `$` anchors, so `io` allows no
   `io/ioutil`. A new need is a reviewed line there, by proposal, as the file's header says of every change.
2. `TestLintRulesOnTheFixture` (tools/lint_test.go, through tools/internal/fixture/lint.go#Lint) holds it: a fixture
   under `server/llm` and `server/ingest` marks each refused import (os, io/ioutil, runtime/debug, syscall, unix, net,
   a module package not on the list) and passes the allowed ones and a test file's.
3. nodisk keeps only `writers`, the functions of allowed packages that write a file, over scope.ContentPath.
4. shared/direct gains `Dial`, the gateway's dialer settings, so the content path drops `net`.

## Cost

About 40 lines of YAML, a fixture of two packages, and nodisk's allowlist and its testdata moved there. One more
linter rule in check:lint, which already runs depguard.

## If declined

nodisk keeps the allowlist, built from scope.ContentPath, and `net` moves to shared/direct all the same.
