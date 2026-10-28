# Code conventions

Linked from [AGENTS.md](../../AGENTS.md). Lint enforces most of this; this page says what the rules mean.

## Parameter mutability (C100, Tielot semantics)
- Parameters are readonly by default, enforced by `prefer-readonly-parameter-types`.
- Use `wr<T>` only when the function writes that argument; `telephone.computer/wr-must-write` checks this.
- Use `re<T>` when it writes nested fields but not the top level. `r<T>` is deeply readonly.
- Unions may carry intent per member (`r<A> | wr<B>`) or as a whole (`r<A | B>`, `wr<A | B>`); every member needs one. An
  intersection with a written part is wrapped whole in `wr`, with readonly parts kept in `r`: `wr<r<A> & { extra: number }>`.
  The readonly lint rule rejects `r<A> & wr<B>` (measured in plan064 P0-08).
- As in Tielot, `readonly T[]`, `ReadonlySet` and `ReadonlyMap` pass the lint shallowly. If the function must not write
  their elements either, use `r<…>`.
- Use `r`, `re` and `wr` directly. An alias under another name (`type Writable<T> = wr<T>`) hides the intent from the
  readonly lint rule. Type rest parameters as `readonly X[]` (for example `...items: readonly wr<T>[]`).
- `wr.unsafe<T>` is the one sanctioned way to mutate `r` data in place to avoid a copy. Use it as
  `const w = x as wr.unsafe<typeof x>` with a comment explaining the saved copy.
- At a native or library API boundary whose parameter type is mutable but which does not write the value (for example
  `fetch`'s `RequestInit`), when `wr.unsafe<typeof x>` cannot recover the mutable type (`ReadonlyDeep` over unions), assert
  to the API's declared parameter type at the call (`init as Parameters<typeof fetch>[1]`) with a comment. Use this only at
  the call into that API.
- Infrastructure handles (Kysely, libSQL client, Request, WebSocket and so on) are allowlisted and take no wrapper. Never
  put a handle inside `r<…>`: `ReadonlyDeep` walks the library's internals. Pass handles as separate unwrapped parameters,
  collect them in a `ReadonlyMap` or `readonly T[]`, and keep `r<…>` for plain data.
- Caller-owned output parameters (`out: wr<T>`) are allowed where a hot path justifies them.
- See [ownership requirements](../requirements/ownership-and-performance.md).

## Results and errors
Expected outcomes are discriminated `{ kind: … }` results. Exceptions are for the unexpected. Use `AppError` with `cause`
when rethrowing.

## Configuration
Configuration comes from one ArkType `Env` per app. `.env.example` lists every key. Secrets never go in tracked files.

## Tests
Use `tests/support/` builders, `testTmpRoot()`, `makeTempDir()` and `describeLive`. Live tests run only through
`bun run test:live`. Record every paid run (live tests, evals, cost samples) as one row in
[docs/plans/usage.md](../plans/usage.md). Use an injected clock, short leases and seeded fault injection instead of
wall-clock waits and unseeded randomness. Record latency numbers; do not gate CI on them.
