# 0053 · The content path reads the API's generated bounds

**Status.** Proposed (memory-ai-engineer, 2026-12-14). The chief architect and the security engineer decide, as they
did for 0024. **Ticket.** V2-380 (`suggestions` slice 3).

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
