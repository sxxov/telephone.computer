# Parameter intent and caller-owned results

The authoritative policy and implementation status are in [requirements](../../../../docs/requirements/ownership-and-performance.md). Do not quietly choose a looser rule than the recorded decision.

## Meaning and limits

- `r<T>`: deep readonly view through type-fest's `ReadonlyDeep<T>` plus the optional Tielot marker.
- `re<T>`: shallow `Readonly<T>` plus the marker. Use it only when the function writes nested fields but not the top level; `wr-must-write` checks that a nested write exists.
- `wr<T>`: the function **writes** this argument (in place or as caller-owned output). Lint makes every other parameter readonly, and `wr-must-write` rejects an unwritten `wr`. It does not acquire a lock or prove exclusive ownership.
- The optional unique-symbol marker preserves alias presentation. It is not a runtime token or an unforgeable brand. Do not emit a runtime symbol/property just to implement it.
- Neither alias guarantees that a method is pure. Treat effectful SDK/class methods according to their behavior; do not label a handle deeply immutable merely because its method properties are readonly.
- `wr.unsafe<T>` (C100) is the one sanctioned way to mutate data received as `r` in place to avoid a copy: `const w = x as wr.unsafe<typeof x>`, with a comment naming the copy saved. Any other cast that changes mutability is banned.

## Out parameters

Prefer a stable caller-owned result for repeated internal composite calculations. Primitive return values are ordinary and useful; a status plus output often avoids another wrapper object. Out parameters are a convention and an opportunity to reuse storage, not a proof of scalar replacement.

Design-only example, using the project's canonical mutability types:

```ts
type BatchRange = { first: number; last: number; count: number };

function inspectBatchRange(timestamps: r<number[]>, out: wr<BatchRange>): boolean {
  out.first = 0;
  out.last = 0;
  out.count = 0;
  for (const timestamp of timestamps) {
    if (out.count === 0) {
      out.first = timestamp;
      out.last = timestamp;
    } else {
      out.first = Math.min(out.first, timestamp);
      out.last = Math.max(out.last, timestamp);
    }
    out.count++;
  }
  return out.count !== 0;
}
```

Input timestamp validity is established at its actual boundary, not by repeating defensive conversions inside this loop. An empty batch resets output and returns false. A caller that reuses output must consume/copy any needed durable result before the next call; storing the same mutable object repeatedly would rewrite history. This snippet is not a measured implementation or invitation to add a single-use helper.

## Lifetime checklist at the affected boundary

1. Identify who creates, mutates, observes and releases the output.
2. Decide whether input and output may alias. Forbid it in the contract or implement the necessary ordering; never assume an annotation prevents it.
3. Define full reset and failure/cancellation semantics. Old lengths, flags and references must not leak into the next call.
4. Across an await, callback or reentrant call, the caller must retain exclusive access until completion. Per-job storage can be safe; globally shared scratch is not made safe by single-threaded JavaScript.
5. Keep worker/tenant boundaries independent. Buffer reuse does not permit one tenant to see another's bytes or delay terminal scratch destruction.
6. Preserve required immutable identity in React state, persisted memory history and cached snapshots. A justified new value at an ownership boundary is preferable to corruption.

## Lint is narrower than ownership

Enforcement (C100, Tielot parity): `@typescript-eslint/prefer-readonly-parameter-types`, with `r`, `re`, `wr`, readonly collections and infrastructure handles allowlisted, `ignoreInferredTypes` and `treatMethodsAsReadonly`. On top of that, `telephone.computer/wr-must-write`. Inferred callback parameters inherit intent from the declared signature and are not annotated. Run `bun run lint`, `bun run typecheck` and `bun test tests/lint`.

This cannot prove effect safety, exclusive borrowing or the absence of an escape. Infrastructure handles mutate through methods and are reviewed by behaviour, not wrapper.
