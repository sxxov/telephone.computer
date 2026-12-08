# What a core schema message may hold

`mise run gen` refuses a message the apps' types cannot say (`tools/cmd/codegen/codegen.go#checkMessage`):
- A oneof is the only member of its message, and each of its cases is a message nested in it. A row with a oneof and
  other fields wraps the oneof in a message of its own.
- `optional` goes only on a message or a timestamp: one that may be absent is `optional`, as `last_activity_at` in
  `schema/core/v1/inbox.proto`, which the apps read as absent.
- No map, no repeated scalar (repeat a message), and no `google.protobuf` type but `Timestamp`.
- No field named `description` or `debugDescription`, which Swift's printers use
  (`tools/cmd/codegen/codegen.go#printers`).

What gen accepts but the apps' builds do not: a message field added to an existing request is `optional`, so the
apps' calls of its default constructor (Swift's `StartRequest()`) still build.

## An observed method
It answers `bool snapshot = 1; repeated <Row> rows = 2; repeated RowChange changes = 3;`, with rows that start with
`string key = 1` (`tools/cmd/codegen/codegen.go#findObservedRow`). A stream of one state answers one keyed row, as
`ObserveSetupResponse` does in `schema/core/v1/setup.proto`.

## A server enum the apps read
It joins `buf.gen.apps.yaml`: its file in the input paths, its full name in both plugins' types. Never the core
template's inputs, which would give Go a second descriptor tree of it.
