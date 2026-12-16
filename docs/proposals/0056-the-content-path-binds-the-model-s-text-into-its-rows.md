# 0056 · The content path binds the model's text into its rows

**Status.** Accepted with changes 2026-12-16 by the chief architect
(`docs/scratch/review/memory-sensitive-write/chief-architect.ruling.md` in the main checkout); the security engineer's
verdict on its branch decides custody: the security engineer accepted its custody 2026-12-16
(`docs/scratch/review/memory-sensitive-write/t3-sensitive-memory-write-path.verdict` in the main checkout).
**Author.** Memory-ai engineer. **Ticket.** V2-549, from V2-347's security review
(`docs/scratch/review/memory-text-reply/t3-memory-text-reply.verdict`, line 16) and the PROPOSE at
`server/llm/reply.go:38` in `docs/scratch/review/memory-search-loop/t3-memory-search-loop.verdict`.

## Problem
A memory's text and a reply option's text are what the model writes. Today each is a plain `string` from where the
gateway decodes the answer to the row that keeps it: `llm.ExtractMemory.Content`, `ingest.Memory.Content`,
`llm.ReplyOption.Text`, `ingest.WrittenOption.Text` and `suggest.Option.Text`. A `%+v`, a log line or an error's text
can print them (C21, RFC §7), and only review stops it: the sentinel tests of V2-549 print the sentinel from all four
values on main.

V2-549 makes each a `sensitive.Text` from the decode to the bind. The bind reveals it, and only the content path may
reveal a Text (`lint.yml`'s content-path), never `server/chats` or `server/suggest`, whose code writes the rows. So
the bind is a function in `server/ingest` that takes the queries handle, as `ingest.MatchMemories` does (proposal
0024). Two depguard rules forbid it: `tenant-queries` confines `tenant/gen` to `match.go` ("a second use is a new
proposal"), and `server/suggest/gen` is not on the content-path allow list.

## Proposal
- `server/ingest/add.go` holds two functions, each a consumer in `lint.yml`'s `encoders`:
  - `AddMemory(ctx, db *tenantdb.Queries, row tenantdb.AddMemoryParams, content sensitive.Text) error` reveals the
    content into the row's one string parameter and calls `AddMemory`;
  - `AddOption(ctx, db *suggestdb.Queries, row suggestdb.AddOptionParams, text sensitive.Text) error` does the same
    for `AddOption`.
  Each calls only its one writing query, on a handle its caller passes (a transaction `server/chats` or
  `server/suggest` opened), and returns only `sensitive.WrapErr` of its error. Neither calls `New`.
- `.golangci.yml`: `add.go` joins `match.go` as `tenant-queries`' exception, and `tenant-queries` fences
  `server/llm/**` as well as `server/ingest/**`; `telephone.computer/server/suggest/gen$` joins the content-path allow
  list; and a `suggest-queries` rule says the suggestion cache's queries are `server/suggest`'s: it fences every
  non-test file but `server/suggest/**` and `add.go`, since every cache write goes through Put's conditional write
  (RFC §7.6) and `add.go` binds the one insert Put decided. The lint fixture's marks show both rules fire.
- `suggestion_options.text` reads as a `sensitive.Text` (sqlc override), and `AddOption` binds
  `CAST(@text AS TEXT)`, as `memories.content` already does. No schema changes.

The content path still opens nothing: it imports no store, database or `database/sql`, and writes only through a
handle passed in. Proposal 0024 recorded the architecture ruling's "server/ingest imports no store" as excluding
suggest. That means `server/suggest`, the cache's logic (Put's conditional write, its epochs and in-flight marks, its
`authz` grant), which ingest still does not import; `suggest/gen` is generated SQL over a `DBTX`, like `tenant/gen`.
This is not a reading alone: through `suggest/gen`, ingest now reaches control.db, which V2-19b named. That reach is a
named exception of the kind 0024 made for `tenant/gen`, held by three bounds: a handle its caller passes, one query,
one file.

RFC §7.4 holds: only `server/ingest` and `server/llm` unwrap content, and nothing touches disk. Its hardening option
(a child in `ingest` mode with no file access, returning derived results over a pipe) costs one more thing to say: the
memories and options are already the derived results the child returns, so under it the binds run in the parent,
which links `server/ingest`'s `add.go` to write them, as Space search's file reads stay in the parent. The Text crosses
the pipe either way; the bind adds no read of a file to the child. The security engineer decides how they are bound
when the option is built, as §7.4 already says of the MATCH step.

## Cost
Two lines in `lint.yml`'s encoders and their why; an allow line, a wider `tenant-queries` and a new `suggest-queries`
in `.golangci.yml`, with the fixture marks that prove them; one override in `sqlc.yaml`; two functions of three lines
each.

## Considered
- A callback or an interface that ingest calls with the revealed string: refused, as 0024 refused it. The string
  would sit in `server/chats` or `server/suggest`'s code.
- A `Value` method on `sensitive.Text`: refused. `driver.Valuer` would hand the text to any caller.
- The bind in `server/store/tenant` or `server/suggest`, listed as content-path: refused. It would add a third
  package that reveals content (§7.4).
- Leaving `suggest.Option` a string and wrapping only in ingest: refused. The PROPOSE names all three types, and a
  `%+v` of an `Entry` would still print an option.
