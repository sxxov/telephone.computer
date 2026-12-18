# Licensing record

The record behind [product.md's licence obligations](../docs/product.md#licence-obligations) (L01–L07), kept for the
owner's licence route (D9, owner step O-11). The security engineer owns this file. Whoever copies, patches or bumps
upstream code adds its row in the same commit. It states facts and decides nothing, and it is not legal advice.
Evidence: [connector reuse and source disclosure](../docs/research/2026-09-27T22-28-44.connector-reuse-and-source-disclosure.md),
[connector source refresh](../docs/research/2026-09-28T06-37-15.connector-source-refresh.md).

## Why the app is GPL-family

Checked on 2026-11-22 against the licence files of the revisions `core/go.mod` pins. Re-check them on every bump.

| Component | Licence | Consequence |
| --- | --- | --- |
| `go.mau.fi/mautrix-whatsapp`, `go.mau.fi/mautrix-meta` | AGPL-3.0. `LICENSE.exceptions` lets Beeper embed them and Element ship server bundles, and no one else | Any app that embeds them is AGPL-covered. No exception reaches us (L02) |
| `go.mau.fi/libsignal`, which whatsmeow needs | GPL-3.0, a fork of RadicalApp's libsignal-protocol-go | Every WhatsApp build is GPL-covered. An exception route needs this code's copyright holders too, not only the mautrix developers |
| `go.mau.fi/whatsmeow`, `maunium.net/go/mautrix` (bridgev2) | MPL-2.0 | File-level: everyone who receives a build gets the source of the MPL files in it, our changes included (MPL-2.0 §3.2), whatever route D9 takes. See [MPL-2.0 files](#mpl-20-files-we-carry-or-change) |
| `com.android.tools:desugar_jdk_libs` at the revision `android/gradle/libs.versions.toml` pins (core library desugaring) | GPL-2.0 with the Classpath Exception, as its POM declares; checked on 2026-11-08 | Ships in every Android build: AGP dexes its backports of the Java library (`java.time` among them) into the APK. The Classpath Exception lets the app that links it keep its own terms, so it adds no GPL coverage; its own code stays GPL-2.0: its licence text and copyright notices travel with every copy (§1), and its source terms (§3) apply to it in every build we give out |

## Revisions (L01)

Each Go module's `go.mod` and `go.sum` (`replace` lines included), the workspace's `go.work` and `go.work.sum`, and
each app's dependency lock files are the record of exact revisions. This file copies no version. The release check
builds the inventory from what each build links, never from one `go.mod` alone. The apps' Go is `./core/api`, which
gomobile binds in workspace mode, where the highest version any v3 module requires wins. `mise run check:tidy` fails
when `go work sync` would make a module require another version than the workspace builds it with, so `core/go.mod`
names what the apps link (`tools/cmd/tidy/sync.go`); the listing below stays the record. The inventory is the output of
`go list -deps -f '{{with .Module}}{{.Path}} {{.Version}}{{end}}' ./core/api`. It runs from the repository root, with
the bind's `GOFLAGS`, once with `GOOS=ios` and once with `GOOS=android`. To that output it adds gomobile's bind runtime
(`golang.org/x/mobile`, at `core/go.mod`'s pin). The server's inventory is listed the same way from `./server/...`.
Until v1's cutover (V5-01), v1's [`go.mod`](../packages/client/messenger/modules/connector-runtime/go/go.mod) is the
record for the v0.x build. The Android app's other dependencies are in `android/gradle/libs.versions.toml`, checked by
`android/gradle/verification-metadata.xml`. The iOS app's go in its resolved packages once it has any.

go.mau.fi/webp vendors libwebp under `internal/libwebp-*/`. Its `COPYING` (BSD-3-Clause) and `PATENTS` join
go.mau.fi/webp's `LICENSE` among each app build's notices (L06). The inventory reads a module's own notices, and those
it vendors from another project.

## Copied and changed files (L01, L03)

One row for every file copied from upstream into this repository, or changed from upstream. A carried patch in
`third_party/patches/` counts as a changed file: its row names the patch and the files it touches. A row goes when its
file leaves the tree.

| File | Upstream path | Version | Licence |
| --- | --- | --- | --- |
| `packages/client/messenger/modules/connector-runtime/go/mobile/bridgev2_defaults.yaml` (the `bridge:` and `backfill:` sections, reindented) | `maunium.net/go/mautrix`, `bridgev2/matrix/mxmain/example-config.yaml` | v0.31.0 | MPL-2.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/`: every file of the module but its dotfiles, `LICENSE` and `LICENSE.exceptions` kept, which `mise run gen` copies | `go.mau.fi/mautrix-whatsapp`, the whole module | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/connector.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0002-fetch-the-web-version-through-bridge-settings.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/msgconv/from-whatsapp.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0005-include-the-quoted-copy-of-a-replys-target.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/msgconv/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/msgconv/urlpreview.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0006-bound-the-memory-decoding-an-image-takes.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/msgconv/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/msgconv/from-matrix.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0006-bound-the-memory-decoding-an-image-takes.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/msgconv/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/msgconv/thumbnail.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0006-bound-the-memory-decoding-an-image-takes.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/msgconv/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/backfill.go`, `client.go` and `handlewhatsapp.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0008-ask-the-phone-again-for-a-history-sync-blob-that-is-gone.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/backfill.go` and `pkg/connector/wadb/message.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0009-tell-whether-the-phone-keeps-older-history-and-count-the-buffered-messages.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/backfill.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0010-read-position-before-a-batch-with-more-unread-than-it-holds.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/handlewhatsapp.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0011-hide-the-placeholder-of-a-message-deleted-for-me.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/handlewhatsapp.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0012-bridge-mark-as-unread-from-other-devices.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/client.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0013-delete-the-device-store-when-remote-logout-fails.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/connector/login.go`, changed by `third_party/patches/go.mau.fi/mautrix-whatsapp/0014-cancel-a-login-that-never-started.patch` | `go.mau.fi/mautrix-whatsapp`, `pkg/connector/` | `core/go.mod`'s requirement | AGPL-3.0 |
| `third_party/gen/go.mau.fi/whatsmeow/`: every file of the module but its dotfiles, `LICENSE` kept, which `mise run gen` copies | `go.mau.fi/whatsmeow`, the whole module | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/keepalive.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0001-send-a-keepalive-ping-on-request.patch`; it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `keepalive.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/msgsecret.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0003-export-the-message-secret-key-derivation.patch`; it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `msgsecret.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/client.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0004-let-a-reset-retry-a-waiting-reconnect-at-once.patch` (also by `0006-read-and-write-the-reconnect-count-atomically.patch`); it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `client.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/mediaretry.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0005-ask-the-phone-to-upload-a-history-sync-blob-again.patch`; it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `mediaretry.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/connectionevents.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0006-read-and-write-the-reconnect-count-atomically.patch`; it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `connectionevents.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/go.mau.fi/whatsmeow/store/store.go`, changed by `third_party/patches/go.mau.fi/whatsmeow/0007-never-bring-a-deleted-device-back-on-a-racing-save.patch`; it keeps its Exhibit A notice | `go.mau.fi/whatsmeow`, `store/store.go` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/`: every file of the module but its dotfiles, `LICENSE` kept, which `mise run gen` copies | `maunium.net/go/mautrix`, the whole module | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/event/relations.go`, `bridgev2/networkinterface.go`, `bridgev2/portal.go` and `bridgev2/portalbackfill.go`, changed by `third_party/patches/maunium.net/go/mautrix/0001-carry-a-replys-quoted-copy-in-m-in-reply-to.patch` (`portal.go` also by `0002-redact-an-unheld-messages-deterministic-event-on-remove.patch`); each keeps its Exhibit A notice | `maunium.net/go/mautrix`, `event/` and `bridgev2/` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/bridgev2/queue.go`, changed by `third_party/patches/maunium.net/go/mautrix/0003-take-no-message-for-a-command-with-an-empty-command-prefix.patch`; it keeps its Exhibit A notice | `maunium.net/go/mautrix`, `bridgev2/` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/bridgev2/database/userportal.go`, `bridgev2/networkinterface.go`, `bridgev2/portal.go` and `bridgev2/portalbackfill.go`, changed by `third_party/patches/maunium.net/go/mautrix/0004-keep-the-read-position-from-other-devices-and-backfill.patch`; each keeps its Exhibit A notice | `maunium.net/go/mautrix`, `bridgev2/` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/bridgev2/viewlimited.go`, changed by `third_party/patches/maunium.net/go/mautrix/0005-hide-the-placeholder-of-a-disappeared-message.patch`; it keeps its Exhibit A notice | `maunium.net/go/mautrix`, `bridgev2/` | `core/go.mod`'s requirement | MPL-2.0 |
| `third_party/gen/maunium.net/go/mautrix/bridgev2/backfillqueue.go` and `bridgev2/disappear.go`, changed by `third_party/patches/maunium.net/go/mautrix/0006-keep-a-stop-that-comes-before-the-loops-start.patch` (`backfillqueue.go` also by `0007-back-off-after-an-error-without-blocking-stop.patch`); each keeps its Exhibit A notice | `maunium.net/go/mautrix`, `bridgev2/` | `core/go.mod`'s requirement | MPL-2.0 |

## MPL-2.0 files we carry or change

whatsmeow and mautrix-go are MPL-2.0. Checked on 2026-11-22 at the revisions `core/go.mod` pins: each `LICENSE` is
MPL-2.0; whatsmeow's files carry the Exhibit A notice or none (`internals.go` has none), and no file of either carries
Exhibit B ("Incompatible With Secondary Licenses"). v1 and v3 import whatsmeow as a module. The test fake server
implements the server side of its Noise handshake independently.

The licence is file-level. A file we copy from them, patch in `third_party/patches/`, or write holding some of their
code (a Modification, §1.10) gets its row above, in the same commit, and:

- stays MPL-2.0 in source form, and we add no term that limits a recipient's rights in it (§3.1);
- keeps every copyright, licence, patent and warranty notice it came with (§3.4). A file upstream ships without a
  header gets the Exhibit A notice when it leaves the directory whose `LICENSE` covered it;
- is available in source form, our changes included, to everyone who receives a build containing it, and they are told
  how to get it: by reasonable means, in a timely manner, for no more than the cost of distribution (§3.2(a)). This
  holds for the unchanged modules too, so the L01 inventory names each MPL module's exact revision.

MPL-2.0 does not reach our other files. Those that only import these modules form a Larger Work (§3.3), and with no
Exhibit B the MPL files may also be carried under the GPL-family licences the app already has. The build itself may
ship under other terms, provided they do not limit those source rights (§3.2(b)).

## Boundaries to keep (L03, L07)

- The server's build imports no GPL-family module. If it did, AGPL-3.0 §13 would oblige us to offer the server's source
  to everyone who uses it over the network. This is how the architecture already stands, so keeping it changes nothing
  (L07). `mise run check:licence` enforces it on the server's exact import graph; the forbidden modules are listed in
  `licence.Server`, in [`tools/lint/licence`](../tools/lint/licence/licence.go).

## Release check, before any external distribution

1. **L01** Generate the inventory from the lock files: revisions, the transitive graph, licences, notices and
   exceptions. Every copied or changed file has its row above.
2. **L02** No build relies on the Beeper or Element exceptions. Any grant of our own is recorded here, with its text,
   before it is used.
3. **L03** Review the combined-work boundary on the real build: what links into the app, its extensions and the
   server, never what the folders suggest.
4. **L04** The source to publish builds with placeholders. It holds no user data, sessions, unscrubbed recordings or
   production secrets. Replay recordings qualify only through the scrubber's tested guarantees (RFC §9.2).
5. **L05** No build has left the owner's own devices before this review. Review earlier if integration creates a
   network-use or recipient obligation.
6. **L06** The owner decides how recipients get the source and every dependency's notices, for example through a
   Licences screen. Nothing is published on the owner's behalf.
7. **L07** Nothing exists only to claim a licence boundary: no source-token hosting, extra backend runtime, helper
   process or mobile IPC.
