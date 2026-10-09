# Parameter ownership and runtime performance

> **Rebuild note (C94).** The product intent and requirement IDs here still hold. Mechanism text (reservations, pool-exhaustion errors, tickets, scratch volumes and leases, terminal resets, `/v1` routes, table and package names) is superseded by the [target architecture](../architecture/target.md) and decisions C95–C104. Where they differ, the target wins.

Authority: C100 (2026-10-09) restores the Tielot semantics. It supersedes the callback clause of C67 and the previous text of this file, which banned `wr.unsafe`. C65/C66 still apply: no macro toolchain, and Bun is the backend runtime. Reference implementation (read-only): `~/Documents/projects/tielot/src/utilities/type/mutability/{r,re,wr}.d.ts`, `src/utilities/type/abstract/Mark.ts`, and the `prefer-readonly-parameter-types` block of its `eslint.config.js`.

## Purpose

At any call site, a caller can see which arguments a function will write. That makes defensive copies unnecessary, and the compiler and lint reject unintended writes.

## Vocabulary

| Type | Meaning for callers | Enforced by |
| --- | --- | --- |
| *(unwrapped readonly type)* | The function will not write this argument | `prefer-readonly-parameter-types`: every parameter must be deeply readonly unless it is wrapped in an allowlisted type |
| `r<T>` | Read only, deeply | Type-fest `ReadonlyDeep<T> & Mark`; the compiler rejects writes inside the callee |
| `re<T>` | May write nested fields but not reassign top-level fields | `Readonly<T> & Mark`; `wr-must-write` requires at least one nested write |
| `wr<T>` | **Will write this argument**: in place, or it is a caller-owned output | `T & Mark`; allowlisted by the readonly rule, and `wr-must-write` requires an actual write, method call, `wr` hand-off or escape |
| `wr.unsafe<T>` | Mutate data you received as `r` in place, to avoid a copy | Explicit cast `x as wr.unsafe<typeof x>`, with a comment naming the copy saved; greppable and reviewed |

`Mark` is an erased optional symbol property. It keeps the alias name visible to the lint allowlist and in editor hovers at call sites. It is not an ownership brand.

## Requirements

| ID | Requirement | Evidence |
| --- | --- | --- |
| A01 | One vocabulary, declared once in `types/mutability.d.ts` | Typecheck |
| A02 | Readonly-by-default parameters for first-party TS/TSX outside `legacy/` | `prefer-readonly-parameter-types` at error, with `allow: r, re, wr, ReadonlySet/Map/Array` plus the infrastructure handles listed in plan064 P0-08. `checkParameterProperties`, `ignoreInferredTypes` and `treatMethodsAsReadonly` are on, as in Tielot. Lint fixtures in `tests/lint` |
| A03 | `wr`/`re` are honest: declared only when the function writes | `telephone/wr-must-write` with fixtures |
| A04 | No defensive copies of `r` inputs | Lint bans `structuredClone` and the JSON round-trip outside `packages/platform`. Copy only when a value is retained past an `await` the caller controls, with a comment |
| A05 | Caller-owned output (`out: wr<T>`) where a measured or obvious hot path benefits; otherwise return values | Review. Define the reset and failure semantics of the output. Never share an output across overlapping async calls |
| A06 | Engine claims name their runtime | Bun is JavaScriptCore and React Native is Hermes. V8 guidance is not evidence for either |
| A07 | Performance changes are measured on the deployed runtime | Representative workload before and after (see the `runtime-performance` skill) |

## Notes

- Callbacks: inferred callback parameters take their type from the declared signature, so `rows.map((row) => row.id)` needs no annotation. Declare intent on the signature that receives the callback.
- Infrastructure handles (database clients, transactions, sockets, requests) change internal state through methods, so readonly types say nothing useful about them. They are allowlisted and stay unwrapped.
- Types do not freeze anything at runtime. Lint and types passing is not a lifetime, allocation or benchmark claim.
