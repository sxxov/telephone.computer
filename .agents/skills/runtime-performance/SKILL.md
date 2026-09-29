---
name: runtime-performance
description: "Write and review allocation-conscious TypeScript with r/re/wr parameter intent, caller-owned output, and measured V8/JavaScriptCore/Hermes optimization guidance."
---

# Runtime performance

Use while writing first-party TypeScript, reviewing hot paths or evaluating an allocation/deoptimization claim in this project. Read [ownership/performance requirements](../../../docs/requirements/ownership-and-performance.md) and current decisions first. The former macro/compiler dependency is removed; do not restore it or its release gate.

## Code-writing defaults

- Express parameter read/write intent with canonical `r<T>` / `re<T>` / `wr<T>` intent on reference parameters, including callbacks (C67). Read [ownership](references/ownership.md) when designing signatures, callbacks, out parameters or reuse lifetimes. These are erased types, not a borrow checker.
- Prefer a caller-owned `wr<Result>` and primitive status/void over repeatedly creating composite internal results. Preserve independent identity at immutable event, React, API and persistence boundaries when required. Reset and ownership semantics must be clear at the call site.
- Keep frequently accessed records and arrays regular: consistent construction, deliberate value types, in-bounds dense iteration, bounded buffering. Read [deoptimization traps](references/deopt-traps.md) for specific mechanisms and counterexamples.
- Reuse only within a proven lifetime. No module singleton request scratch, early async reuse, generic pools, unsafe casts, broad lint suppressions or global serialization to disguise aliasing problems. Preserve per-tenant isolation and raw-data deletion.
- Keep straightforward code until profiling identifies a real cost. A new helper, wrapper or specialized implementation needs an actual reusable purpose or measured improvement; do not make the program harder to optimize by creating abstraction churn.

## Executable checks

Run `bun run lint`, `bun run typecheck`, and `bun test tests/lint`. The canonical declarations live in `types/mutability.d.ts`; the typed rule lives in `tooling/eslint/require-parameter-mutability.mjs`. Preserve strict callback coverage, canonical symbol resolution and negative fixtures when changing tooling. Read the requirements for opaque unknown, generics, aliases and any payloads. Do not wrap a parameter blindly or add inline suppressions.

## Evidence discipline

Identify the runtime before explaining a mechanism: Bun uses JavaScriptCore; the React Native client uses the selected Hermes release; Node/Chrome use V8. V8 guidance is not proof of production Bun or phone behavior. If the project changes runtimes, update this boundary from current decisions.

Allocation, GC pressure, retained heap, slow paths and deoptimization are different observations. Never claim returning an object always deoptimizes or that an out parameter guarantees stack allocation. TypeScript readonly annotations do not change runtime layouts.

For a performance change, follow [measurement](references/measurement.md): prove correctness and overlapping-call isolation, then compare representative workloads on the actual runtime. Keep engine diagnostics out of production code. No benchmark is required for every ordinary edit; quantitative performance claims require evidence.

## Review output

Explain the ownership boundary, concrete cost being addressed, target runtime/version, evidence and remaining limits. Distinguish a mandatory project convention from an optional optimization hypothesis. A type/lint pass is not lifetime safety, zero-allocation or runtime-performance proof.
