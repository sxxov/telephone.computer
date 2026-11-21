# 0024 · The content path imports searchtext and the tenant queries, for Space search's one MATCH step

**Status.** Accepted 2026-11-21, with conditions: the chief architect amended it (a `tenant-queries` depguard rule
confines tenant/gen to match.go; `docs/scratch/review-2026-11-21/0024.architecture.decision`), and the security engineer
accepted it with conditions (`docs/scratch/review-2026-11-21/0024.security.decision`). **Author.** Memory-ai engineer.
**Ticket.** V2-19 slice (b), after `docs/scratch/review-2026-11-21/V2-19b.{security,architecture}.ruling`.

## Problem
Both rulings put `ingest.MatchMemories(ctx, db *tenantdb.Queries, words sensitive.Text, chats string, limit int64)
([]tenantdb.MatchingMemoriesRow, error)` in server/ingest. Its body calls `searchtext.ParseQuery` and
`db.MatchingMemories`. The `content-path` list in `.golangci.yml` is strict: "a new need is a line here, by proposal".
Neither ruling added the line, so `mise run check` fails depguard on those two imports in `server/ingest/match.go`.

## Proposal
Two lines join the `content-path` allow list, each with this rationale in its comment:
- `telephone.computer/shared/searchtext$`: pure string functions (IndexText, ParseQuery) with no I/O. C105's owner.
- `telephone.computer/server/store/tenant/gen$`: sqlc's generated queries. They open nothing themselves and run only
  on the `DBTX` the caller hands to `tenantdb.New`. MatchMemories calls one reading query, `MatchingMemories`, on a
  transaction server/search opened. This is the first content-path import that reaches a database, and only through a
  handle passed in. Its transitive `database/sql` is what the §7.4 hardening option later replaces with the pipe (the
  architecture ruling: "proxies one call").

The architecture ruling's "server/ingest imports no store" is read as server/store, sqltx, authz and suggest. tenantdb
is in the ruled signature itself. The `sensitive` analyzer is unchanged: MatchMemories is in scope.Encoders, and its
four testdata cases hold the leaks around it.

## Cost
Two lines and their comments in `.golangci.yml`. No code beyond what the rulings already decided.

## Considered
- MatchMemories over ingest's own params, row and interface types, adapted to tenantdb in server/search: refused.
  The adapter would receive the MATCH expression as a plain string outside the content path, which the security
  ruling forbids ("no string ... that could carry the words back out").
- A callback argument: refused for the same reason.
- Moving MatchMemories into server/store/tenant: refused. It would make a third package that reveals content (§7.4).
