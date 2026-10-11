---
name: runtime-performance
description: "Apply r/re/wr parameter mutability (Tielot semantics), avoid defensive copies, use caller-owned output on hot paths, and measure performance claims on Bun/Hermes."
---

# Runtime performance

Read [ownership requirements](../../../docs/requirements/ownership-and-performance.md) (C100) first.

## Writing signatures

- Parameters are readonly by default; lint enforces this. Choose the wrapper by what the function does to the argument:

  | The function… | Use |
  | --- | --- |
  | does not write it | `r<T>`, or an already-readonly type |
  | writes nested fields only | `re<T>` |
  | writes it, or it is caller-owned output | `wr<T>` |

  `telephone.computer/wr-must-write` rejects a `wr`/`re` that is never written.
- Do not annotate inferred callback parameters. Put intent on the signature that receives the callback.
- Infrastructure handles (Kysely, libSQL `Client`, `Request`, `WebSocket`, `AbortSignal`) are allowlisted. Do not wrap them.
- Received an `r` value and need to mutate it to avoid a copy? Use `const w = x as wr.unsafe<typeof x>` with a comment naming the copy saved. No other mutability cast is allowed.
- Do not copy `r` inputs defensively. Copy only when you retain a value past an `await` that the caller controls, and say so in a comment. `structuredClone` and the JSON round-trip are lint errors outside `packages/server/common/platform`.

## Caller-owned output

Use `out: wr<T>` for repeated composite results on a hot path, for example per-message parsing in a window or vector math. Allocate the output once per job or loop, define its reset and failure semantics, and never share it across overlapping async calls. Elsewhere, return values. See [ownership reference](references/ownership.md).

## Evidence

- Name the runtime. Bun runs on JavaScriptCore and the app on Hermes; V8 guidance is not evidence for either. See [deopt traps](references/deopt-traps.md).
- Measure before and after on a representative workload ([measurement](references/measurement.md)). Lint and types passing is not a performance claim.
