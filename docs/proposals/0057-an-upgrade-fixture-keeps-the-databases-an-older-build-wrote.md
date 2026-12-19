# 0057 · An upgrade fixture keeps the databases an older build wrote

**Status.** Accepted by the chief architect, 2026-12-18, with amendments, which this text carries. The security
engineer's decision is built (V2-586); its rulings are in `.claude/skills/record-a-replay-case/references/output.md`.
**Author.** Mautrix engineer. **Ticket.** V2-585.

## Problem
V2-585 proves that a phone keeps every chat, message, read position, timer and login across an upstream bump: a core
at the current pins opens the data directory an older build left and answers what that build answered. The only
faithful input is the two SQLite files the older build wrote, `core.sqlite` and `networks/whatsapp.sqlite`.
`tools/cmd/binaries` refuses a SQLite database unless a proposal names it in `Allowed` (RFC §12, proposal 0007), and
`Allowed` is empty.

## Proposal
- **Where a fixture sits.** A fixture is a folder `core/networks/<network>/testdata/upgrade/<pins>/`. It holds the data
  directory under `data/` and two goldens beside it. `Allowed` names each of its two databases by its path.
  - Fixtures get a folder of their own because each first-level folder of a network's testdata is a case
    (`recordings.JoinPath`), and a fixture is not one.
  - `<pins>` is the module and version that the build which wrote the fixture differs by from the bump after it, such
    as `mautrix-go-v0.33.0` or `whatsmeow-<revision>`, so two fixtures never share a name.
  - The flow copies a fixture's databases by name (`storedFiles`), never its `data/` folder whole, so the stamps
    beside them stay out of the core's data directory.
- **How it is written.** The files come only from the test's own writer, `go test ./core/flows/upgrade
  -write-fixture=<pins>`, run in a detached checkout of the commit before a bump.
  - The writer links a core to the fake WhatsApp server and serves it only the stamped `phone-sends` and
    `pairing-history` recordings, plus what the test derives from them.
  - It refuses a file with a write-ahead log or journal beside it, so every row is in the file.
  - It refuses a name whose folder already exists. A committed fixture records what an older build wrote, and
    writing it again at newer pins would erase that record, so deleting one is a deliberate step by hand.
- **What it holds.** No real account:
  - the test number 15550000001;
  - the recordings' scrubbed names and texts;
  - the keys of a companion device that exists only in the fake server (noise, identity, signed prekey and 812
    one-time prekeys), which no WhatsApp server has seen.
- **What the goldens show.** Each golden line is a path and a value. A text or bytes value shows as the first 12 hex
  digits of its digest under a new `shared/digest` domain, `StoredValue`, never as the value. That way a golden says
  whether each value read back unchanged without repeating it.
  - The digest hides nothing: an unkeyed digest of a short value is reversed by guessing. Twelve hex digits of
    `digest.StoredValue` may sit only in an upgrade fixture's goldens, beside the stamped databases that hold the
    values, in a fixture made only from stamped recordings. They are allowed because those values are reviewed test
    data, not because the digest protects them (the security engineer's ruling 5).
  - The domain is never used on a real account's value, at run time, or in a log, an error or a metric.
  - `tools/lint/reimpl` holds the domain to that place. Its `checkSum` already holds every `digest.Sum` domain to
    `shared/digest`'s constants. It also reports `digest.StoredValue` named outside the one package `lint.yml`'s
    `reimpl` settings name for it, `core/flows/upgrade`, or in a file there that is not a test. The rule lands in
    the fixture's commit, which declares the domain, so the domain is never in the tree unguarded.
- **Provenance.** The commit that adds a fixture names, in its body:
  - the commit the fixture was written at;
  - that commit's mautrix-go, mautrix-whatsapp and whatsmeow versions, and `core/store`'s newest migration.
  The first fixture's older commit did not hold the writer, so its commit also says how the writer got into that
  checkout, and that `whatsapp.sqlite`'s bridgev2 version row reads 33.
  - The fixture's databases are written only by replaying stamped recordings into the fake server, never from a real
    account. The review cannot read text inside a compressed or encrypted blob, or outside a row in runs under four
    characters, so this provenance covers them.
- **The stamp.** The sweep in `core/replay/review_test.go` holds all four files by their place.
  - `core/replay/cmd/review` shows each database row by row and stamps it over its exact bytes through
    `ApproveReviewOutput`, the approval every output takes (V2-586).
  - The fixture's commit carries all four files' stamps, written by `mise exec -- go run ./core/replay/cmd/review
    -approve -reviewer security-engineer core/networks/whatsapp/testdata/upgrade/mautrix-go-v0.33.0`, with no
    `-wal`, `-journal` or `-shm` beside a database.
- **Later bumps.** A later bump that may move a store or its JSON writes a new fixture before the bump. Earlier
  fixtures stay, since a phone may skip versions. The owner decides when one is old enough that no phone in the field
  still holds its pins.

## What changes
- Read RFC §12 ("a file the repository must hold comes by its own proposal into `tools/cmd/binaries.Allowed`, which
  starts empty") and proposal 0007's allowlist paragraph as this proposal says:
  - an upgrade fixture's two databases come in under 0057;
  - each later fixture's commit adds exactly its two paths to `Allowed`, cites 0057, and needs no proposal of its own;
  - retiring a fixture deletes its folder and its two paths in one commit, and `check:binaries` reports a path in
    `Allowed` that the tree does not hold, so no stale entry stays;
  - every other database, executable or archive still needs its own proposal.
- The RFC's text is not edited (C152).

## Cost
- **Size.** The first fixture is 725 KB of databases: `core.sqlite` 229,376 bytes and `whatsapp.sqlite` 495,616 bytes.
  Its two goldens are text. At about four store-moving bumps a year, the history grows by about 3 MB a year.
- **Allowed.** It gains two paths per fixture. Each is a decision taken by this proposal, not an old finding kept
  (proposal 0036).
- **Golden upkeep.** Some changes make the matching lines of older goldens miss: renaming or removing a field of the
  core's API, or an upstream rename of the Go field of a stored struct. That change edits those lines in every fixture
  by hand, never by writing a golden again at the current pins, and the edited goldens are stamped again.
  Re-stamping after the hand edit takes one review of the fixture folder. Only the edited goldens wait, and their
  diff must change paths alone.

## Considered
- **A SQL dump restored at test time.** It is diffable. But it is SQLite's text rebuilt by our code, not the bytes the
  older build wrote. FTS5's shadow tables and rowids need care, so a restore bug would test a file no phone holds.
- **Building the older database at test time from an older checkout.** It needs the older module graph and vendored
  upstream inside `check:test`, which is slower and breaks whenever an older commit stops building on the current
  toolchain.
- **An ignored folder filled on demand.** Nothing reviewed would be committed, and the test could not run in `check`.
- **Git LFS or a bucket outside the repository.** It adds a moving part, takes the files out of the reviewed tree and
  its sweep, and stops `check` running offline.
