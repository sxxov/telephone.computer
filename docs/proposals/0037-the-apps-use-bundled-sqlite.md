# 0037 · The apps use bundled SQLite through mattn/go-sqlite3

**Status.** Security decision, 2026-12-08, for chief architect review. **Author.** Security engineer. **Ticket.** V2-113.

## Decision

Keep the SQLite C amalgamation in `github.com/mattn/go-sqlite3` in both mobile core bindings. One pinned engine serves
`core.sqlite` and the networks' SQLite files. `core/store.Open` depends on FTS5 and its Go index functions. It and
`core/store.OpenNetwork` configure WAL and secure deletion. Keeping the bundled engine gives both apps the same FTS5
build and on-disk behavior, including when an app update opens an existing database.

This exception covers SQLite for local storage and search. The core opens app-owned database paths and binds content
as values. SQLite still processes untrusted text, including through FTS5, in the process that holds the user's
messages, network sessions and keys. A native memory-safety bug can compromise that process. SQLite extension loading
is compiled in and disabled on a new connection. The core leaves it disabled. Loading an extension or opening a
database supplied by a contact would require a new decision.

Review fixes against the SQLite version inside the driver pin. A security fix affecting this build calls for a prompt
driver bump. Use the existing search, migration and erasure tests for bumps, including FTS tokenization and deletion
from the database and WAL. The shipping server uses `modernc.org/sqlite` with `CGO_ENABLED=0`.

## Considered

- System SQLite would tie engine features and fixes to each OS release. The core relies on FTS5, its secure-delete
  behavior and its tokenizer across already-created indexes. A system library would need that contract verified
  across both supported OS ranges.
- Moving both on-device stores to the server's Go-translated SQLite driver would remove the native library from this
  path. It would change driver-specific connection setup and require mobile evidence for upgrades of existing files,
  search and erasure, bridge compatibility and performance. Go-translated SQLite would still need upstream security
  fixes.

## Evidence

`go list -deps` for `./core/api` with `CGO_ENABLED=1`, ARM64, `sqlite_fts5` and each of gomobile's platform tags (`ios`
for device and Simulator, `android` for Android) selects two nonstandard packages with C sources. The driver at the
workspace pin, v1.14.53, includes `sqlite3-binding.c` (SQLite 3.54.1) and `sqlite3_opt_fts5.go`. `go.mau.fi/webp`
includes libwebp under [proposal 0026](0026-the-apps-link-mautrix-whatsapp-and-its-libwebp.md). This inventory covers
the Go core bindings. The platform media decoders and their OS update path are recorded in [T5](../product.md#privacy).
The Linux server dependency graph with `CGO_ENABLED=0` selects no cgo packages. V2-114 owns the automated mobile
allowlist.
