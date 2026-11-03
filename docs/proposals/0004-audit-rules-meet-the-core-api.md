# 0004 · The audit's mappers and helpers rules, against the core API's first implementation

**Status.** Accepted 2026-11-03 by the chief architect: composition is uncounted only once per message, in the
package that owns its query (main 18ef0d85). **Author.** core engineer.

## Problem

`core/store` fails `check:audit` on 10 findings: 3 `mappers` and 7 `helpers`. No honest change removes them. The
baseline only shrinks, so `core/store` cannot merge until someone decides. The fourth `mappers` finding,
`Core.Start`, went when the rule stopped counting service methods.

1. **`mappers` counts sqlc's `Queries` handle as data.** `timeline.go#anchorPosition(ctx, q *coredb.Queries,
   chatKey, anchorKey) (*coredb.TimelinePositionRow, error)` maps nothing: it reads a row through the handle.
2. **An observed query composes core API rows from store rows** (`timeline.go#timelineWindow`, `#timelineRow`).
   RFC §8.4 gives that composition to the core, and a timeline row will join reactions, quotes and receipts. No
   generator can produce that composition, yet the rule counts it like v1's copy-mappers. Moving it into closures
   would hide it from the rule without changing it, so the store keeps it in named functions.
3. **`helpers` has no harness to move to.** The add-test recipe puts a shared helper in a harness package
   (`scope.Harness`). `core/store`'s tests open a real `Store`, seed rows, and read a subscription until a deadline.
   `sqlitetest.Open(t, migrations)` returns a plain-driver `*sql.DB`, which cannot hold core.sqlite. Its FTS
   triggers call `searchtext_index`, which only `core/store`'s connections register. A plain `*sql.DB` also cannot
   serve a store that splits its writer from its WAL readers.

## Proposal

- `mappers` counts only generated types that carry data: a struct with exported fields, or an enum. sqlc's
  `Queries` has neither.
- The chief architect decides item 2. Either the core's row composition is baselined as a known shape, with one
  composer per observed row type, or the codegen plugin generates the copy part of it.
- The harness gains a core.sqlite piece: a `core/store/storetest` package in `scope.Harness` that opens a migrated
  `*store.Store` per test, seeds a chat, and observes a `Subscribe` method up to a deadline. V2-02 and V2-06 will
  need all three, and the `core/store` tests would move onto it.

## Meanwhile

`core/store` is committed on its branch with `check:audit` failing on exactly these 10 findings; every other check
passes. Nothing grows the baseline. The delivery lead chooses one:
- baseline the 10 findings, and shrink them as the harness and the rule change land;
- land the rule change and the harness first, then rebase `core/store` onto them.
