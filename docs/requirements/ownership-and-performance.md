# Parameter ownership and runtime performance

Authority: C65 removes the macro toolchain and retains allocation-conscious design through TypeScript parameter intent, lint, caller-owned output and an engine-aware skill. C66 keeps Bun, C67 selects strict canonical wrappers including callbacks, and C68 approves the implemented lint/type tooling slice. No compiler extension, macro, object pool or unsafe conversion is part of this design.

## Parameter vocabulary

| Type | Intended meaning | Actual guarantee / limitation |
| --- | --- | --- |
| `r<T>` | Read input as deeply readonly | Type-fest `ReadonlyDeep<T>` plus the optional Tielot alias marker; no runtime freeze, unique borrow or purity proof |
| `re<T>` | Read the outer structure without reassignment | Built-in `Readonly<T>`; nested values may remain mutable, so use deliberately |
| `wr<T>` | Callee may write caller-owned state/output | `T` plus the optional alias marker; does not strip existing readonly qualifiers or grant exclusive ownership |

Use the Tielot meaning, including its shallow/deep distinction. Do not add `wr.unsafe`, conversion casts or a new runtime ownership system. Foreign methods may change internal state through a readonly-looking handle; the wrapper must match intended use, and types alone do not enforce that effect. The source audit is [here](../research/2026-09-28T00-52-03.parameter-mutability-and-engine-performance.md).

## Requirements

| ID | Requirement | Evidence needed |
| --- | --- | --- |
| A01 | One canonical parameter-mutability vocabulary across first-party TypeScript | Definitions preserve the meanings above; lint resolves canonical aliases rather than trusting names |
| A02 | Enforce canonical intent on reference parameters, including callbacks, as an error | Actual ESLint execution plus positive/negative fixtures; documentation alone is not enforcement |
| A03 | Prefer caller-owned output over fresh composite results in reusable internal computations | Concrete lifetime/call-site explanation; primitive returns remain ordinary; measured target-runtime behavior for performance claims |
| A04 | Safe reuse before fewer allocations | No sharing an output across overlapping calls; no singleton request scratch; source/output alias policy, reset and failure semantics are explicit |
| A05 | Preserve published boundaries | New object identity remains valid where required by immutable memories, React state, network/API contracts or durable ownership; do not mutate shared records to satisfy an optimization preference |
| A06 | Separate engine mechanisms from portable style | Label V8 evidence, Bun/JavaScriptCore results and Hermes device results independently |
| A07 | Bound lifetime and memory retention | Streaming/batching/backpressure, buffers and caches remain bounded; retaining raw messages to reuse allocations violates existing retention requirements |
| A08 | No obsolete deoptimization folklore | No claims that all object returns allocate/deopt, all callbacks/spread/try-finally are slow, or type aliases guarantee zero allocation |
| A09 | Compatible plain TypeScript build/lint | Select a supported compiler/parser/rule combination; no warning suppression, macro transform or publication dependency |
| A10 | Measure meaningful changes | Correctness/isolation first, then warmed and startup measurements on the deployed runtime with representative synthetic workloads and observable results |

## Out-parameter contract

Default to a caller-owned `wr<Result>` for repeatable internal composite output when it makes ownership clearer and avoids recreating equivalent scratch. Allocate once at an appropriate caller/job lifetime, not unconditionally inside each iteration. Return a primitive status or `void`. Define whether failure leaves the output unchanged or resets it; never expose half-valid previous values as new output. Reset every field that can vary between calls, retaining a stable layout where useful.

A call that crosses `await` may use an output only while that caller exclusively owns it through completion. Do not recycle early or let another callback/job mutate it concurrently. Returning a needed independently owned object, especially at an API/React/durable event boundary, remains justified. No one-line helper or extra indirection is needed solely to manufacture an out-parameter call.

Missing scalar replacement is not itself deoptimization: it can mean an allocation remains. Reuse can also retain large graphs or add aliasing that hurts optimization. Keep the convention without promising a speedup the deployed engine has not demonstrated.

## Executable enforcement

The [canonical globals](../../types/mutability.d.ts) and [typed ESLint rule](../../tooling/eslint/require-parameter-mutability.mjs) implement C67. The [root configuration](../../eslint.config.mjs) applies it at error severity to first-party TS/TSX, including declaration files. Inferred reference callbacks need explicit annotations even when their contextual signature is readonly. No autofix chooses intent, and inline configuration cannot disable the rule. No arbitrary wrapper-name allow-list or global inferred-type exception exists.

Plain primitives (including branded primitive intersections), primitive-constrained generics, null/undefined/void/never and opaque `unknown` are accepted. Unknown gives no usable mutation permission; it is not a deep-read assertion. An unconstrained generic or `T extends unknown` still needs intent because its concrete value may be a reference. Top-level `any` and an `any` intent payload are rejected; this is not a general nested-any data-model rule.

Canonical wrappers and transparent aliases/imports/re-exports/generic substitutions are accepted. Every reference branch in a union/intersection needs intent; intersecting a wrapped object with an unwrapped object does not hide that branch. Unrelated lookalike aliases and unwrapped readonly containers fail. Unresolved conditional/indexed/mapped reference types need a wrapper at the parameter boundary. Cyclic alias inspection terminates conservatively. A wrapped callable does not excuse an unannotated parameter declared inside its signature.

Coverage includes functions/arrows/callbacks, methods, constructors/parameter properties, explicit this receivers, call/construct/function/method signatures, optional/default/destructured/rest parameters. The rule follows actual canonical declaration symbols instead of trusting spelling. Generated/vendor dependencies and ignored scratch are outside source ownership; deliberate invalid/type-effect fixtures run through their dedicated harness.

Run `bun run lint`, `bun run typecheck`, and `bun test tests/lint`. Install reproducibly with `bun install --frozen-lockfile --ignore-scripts`. The exact pins and behavior matrix are in [004](../plans/004-ownership-and-runtime-performance.md), with [implementation evidence](../research/2026-09-28T02-40-39.parameter-lint-implementation-evidence.md). No CI provider is configured yet; these are executable local checks. Lint/type success is not an output-lifetime, allocation, device or production benchmark claim.
