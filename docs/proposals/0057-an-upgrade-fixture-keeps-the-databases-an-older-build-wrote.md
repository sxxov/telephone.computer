# 0057 · An upgrade fixture keeps the databases an older build wrote

**Status.** Proposed by the mautrix engineer, 2026-12-18, for the chief architect's and the security engineer's
decision. The branch that adds the first fixture names its two files in `tools/cmd/binaries.Allowed`; it merges only
once this is accepted and the security engineer has stamped the fixture. **Author.** Mautrix engineer. **Ticket.**
V2-585.

## Problem
V2-585 proves that a phone keeps every chat, message, read position, timer and login across an upstream bump: a core
at the current pins opens the data directory an older build left and answers what that build answered. The only
faithful input is the two SQLite files the older build wrote, `core.sqlite` and `networks/whatsapp.sqlite`.
`tools/cmd/binaries` refuses a SQLite database unless a proposal names it in `Allowed` (RFC §12, proposal 0007), and
`Allowed` is empty.

## Proposal
- A fixture is a folder `core/networks/whatsapp/testdata/upgrade-from-<pins>/`. It holds the data directory under
  `data/` and two goldens beside it. `Allowed` names each of the folder's two databases by its path.
- The files come only from the test's own writer, `go test ./core/flows/upgrade -write-fixture=<pins>`, run in a
  detached checkout of the commit before a bump. It links a core to the fake WhatsApp server and serves it only the
  stamped `phone-sends` and `pairing-history` recordings, plus what the test derives from them. It refuses a file
  with a write-ahead log or journal beside it, so every row is in the file.
- They hold no real account:
  - the test number 15550000001;
  - the recordings' scrubbed names and texts;
  - the keys of a companion device that exists only in the fake server (noise, identity, signed prekey and 812
    one-time prekeys), which no WhatsApp server has seen.
- The security engineer stamps each of the four files at the record-a-replay-case stamp step, as for any output made
  from recordings, and the sweep in `core/replay/review_test.go` holds them to that stamp.
- A later bump that may move a store or its JSON writes a new fixture before the bump. That commit adds the new
  fixture's two paths to `Allowed`, citing this proposal. Earlier fixtures stay, since a phone may skip versions. The
  owner decides when one is old enough that no phone in the field still holds its pins.

## Cost
- The first fixture is 725 KB of databases: `core.sqlite` 229,376 bytes and `whatsapp.sqlite` 495,616 bytes. Its two
  goldens are text.
- At about four store-moving bumps a year, the history grows by about 3 MB a year.
- `Allowed` gains two paths per fixture. Each is a decision taken by this proposal, not an old finding kept
  (proposal 0036).

## Considered
- **A SQL dump restored at test time.** It is diffable. But it is SQLite's text rebuilt by our code, not the bytes the
  older build wrote. FTS5's shadow tables and rowids need care, so a restore bug would test a file no phone holds.
- **Building the older database at test time from an older checkout.** It needs the older module graph and vendored
  upstream inside `check:test`, which is slower and breaks whenever an older commit stops building on the current
  toolchain.
- **An ignored folder filled on demand.** Nothing reviewed would be committed, and the test could not run in `check`.
