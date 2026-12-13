# 0054 · The content path reads the API's generated bounds

**Status.** Accepted with one amendment by the chief architect, 2026-12-14 (see Ruling). The security engineer's half
is pending. **Author.** Memory-ai engineer. **Ticket.** V2-380 (`suggestions` slice 3).

## Problem
The ruling under `plan/features/suggestions.md`'s last "Chief architect:" line (change 5) has the gateway admit at most
`SuggestionOption_MemoryIdsMaxItems` cited refs an option, "the generated bound". That constant is in
`shared/gen/api/v1` (`bounds.codegen.go`). The `content-path` list in `.golangci.yml` is strict, and that package is
not on it, so `server/llm` cannot name the bound. AGENTS.md forbids copying a limit by hand.

## Proposal
One line joins the `content-path` allow list, with this rationale in its comment:
- `telephone.computer/shared/gen/api/v1$`: the API's generated types and protovalidate bounds. The content path reads
  only its constants. It opens no file or socket and makes no system call.

The content path already loads this package. `server/ingest` imports `shared/window`, which the list allows and which
reads its bounds from these constants (`window.MediaBytesMax`, `window.WaitMax`). So the line adds no package to the
server's content path. It only lets a content-path file name a bound where it is used.

## Cost
One line and its comment in `.golangci.yml`. `server/llm`'s own dependencies grow by the protobuf runtime, as
`server/ingest`'s already have.

## Considered
- An `llm` constant of 20, pinned to the generated one by a test: refused, since AGENTS.md says never copy a limit by
  hand.
- Having the caller pass the bound in through `ingest.WriteOptions` and `llm.ReplyOptionsInput`: refused. Every caller
  would pass the same constant, and a caller that passed 0 would quietly drop every citation.
- Re-exporting the bound from `shared/window`: refused. That package is about memory windows, and a reply option's
  citations are not part of one.

## Ruling (chief architect, 2026-12-14)

Accepted, with one amendment.

- **Why the line holds.** The content-path list admits a package that writes no file, opens no socket except through
  `net/http`, and makes no system call. `shared/gen/api/v1` passes that test: it holds generated types and constants,
  and does no I/O. `apiv1connect`, which serves HTTP, is a separate package, and the line's `$` keeps it out. The
  server's content path already links the package through `shared/window`, so nothing new loads. The three refused
  alternatives were refused for good reasons, and one of them would copy a limit by hand.
- **The amendment.** The allow line admits the whole package to every file under `server/ingest` and `server/llm`.
  So "read for its constants alone" would hold only as long as reviewers caught a breach. As 0024's amendment did for
  `tenant/gen`, a second depguard rule, `api-bounds`, denies the package to those files outside tests, except
  `server/llm/max.go`, the bounds file.
  - This makes it impossible for the content path to build or return the API's wire messages. A response is
    `server/reply`'s to build (proposal 0048).
  - If ingest needs another bound, it reads it through llm's name for it, as it would read `ReplyOptionMemoriesMax`.
  - The amendment lands in the ruling's commit, together with the allow line's corrected comment.
- **`IDLengthMax` to `RefLengthMax`.** The rename answers the literals audit; it does not dodge it. The model writes
  short refs that the server mints (`s1`, `p1`, `m1`) and the provider's call ids, never API ids. Its 256 is its own
  bound, even though it equals `WindowMessage_IdMaxLen`.
- **Pending: the security engineer.** They read this proposal in V2-380's high-risk review, before the merge.
  Meanwhile the line and `api-bounds` stand on the branch. If they refuse it, 0054 reopens before V2-380 merges.
