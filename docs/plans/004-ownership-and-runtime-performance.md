# Ownership and runtime-performance revision

Status: **implemented and verified**, 2026-09-28. Ledger: D15. C65 removes the macro toolchain. C66 keeps Bun; C67 selects strict canonical parameter intent including callbacks; C68 approves this narrow tooling slice. Product/backend feature implementation remains separate.

## Ordered implementation

1. Inspect repository and read-only Tielot reference; verify current parser/compiler compatibility. Completed before implementation.
2. Record confirmed C66–C68 decisions and this resolved file/behavior plan before code.
3. Add erased canonical globals and the minimal pinned compiler/lint dependencies; install with dependency lifecycle scripts disabled and preserve a Bun lockfile.
4. Implement one typed ESLint rule and root error-level configuration. No optional policy modes, unsafe autofix, inferred-callback exemption or name allow-list.
5. Add representative real TypeScript fixtures; exercise the rule through ESLint, compiler mutation diagnostics, and actual success/failure CLI exits under Bun.
6. Run frozen installation verification, lint, typecheck and tests. Reconcile requirements/skills/sprint status and record dated evidence and remaining limitations.

## Resolved file scope

Paths are relative to `/Users/user/Documents/projects/telephone.computer`:

```text
types/mutability.d.ts                         erased canonical global aliases
eslint.config.mjs                            strict typed rule for first-party TS/TSX
package.json / bun.lock                       pinned development-only tooling
tsconfig.json                                strict no-emit project, canonical globals
.gitignore                                   add dependency directory ignore
tooling/eslint/require-parameter-mutability.mjs focused local rule; no plugin framework
tests/lint/parameter-mutability.test.mjs       real ESLint/compiler/CLI behavior tests
tests/lint/fixtures/valid/*.ts                 compile- and lint-valid signatures
tests/lint/fixtures/invalid/*.ts               intentional lint failures, compiler-valid
tests/lint/fixtures/type-effects.ts            expected compiler rejection checks
tests/lint/fixtures/tsconfig.json              complete typed fixture project
```

The ESLint/test harness uses ordinary ESM JavaScript, as native ESLint configuration does; application source remains TypeScript. No messenger/backend package, CI provider, service, object pool or runtime helper is added. Existing ignored experiment and adjacent repositories remain unchanged.

## Dependency contract

Pin ESLint 10.11.0, `@typescript-eslint/parser` and `@typescript-eslint/utils` 8.70.1, TypeScript 6.0.2, and type-fest 5.10.0. Registry metadata and the typescript-eslint compatibility page currently require TypeScript below 6.1; do not install TypeScript 7 while suppressing its unsupported warning. These are development dependencies only. Installed Bun 1.3.9 runs the tooling; this does not pin the future production deployment to that version or prove native/provider compatibility.

Commands: `bun run lint`, `bun run typecheck`, `bun test tests/lint`, and `bun install --frozen-lockfile --ignore-scripts`. Scripts explicitly execute ESLint/TypeScript with Bun. No lifecycle script trust or global runtime update is needed.

## Canonical shape and use

`types/mutability.d.ts` independently declares the inspected Tielot semantics:

```ts
import type { ReadonlyDeep } from "type-fest";

declare const mutabilityMarker: unique symbol;
type Mark = { [mutabilityMarker]?: never };

declare global {
  type r<T> = ReadonlyDeep<T> & Mark;
  type re<T> = Readonly<T>;
  type wr<T> = T & Mark;
}
```

The optional marker is erased and is not an ownership/uniqueness brand. `wr` does not remove readonly qualifiers. There is no unsafe-conversion namespace or runtime freeze. Every future first-party TypeScript project must include this declaration.

```ts
type Window = { start: number; nested: { count: number } };
type WindowInput = r<Window>;
declare function inspect(input: WindowInput, out: wr<Window>, offset: number): void;
declare function inspectRaw(payload: unknown): void;
// Rejected: reference parameter has no declared intent.
declare function missing(input: Window): void;
```

## Exact rule behavior

Use TypeScript parser services, traverse parameters in the current source file, and resolve alias declaration symbols to the canonical file. Never infer permission from a type name alone. No mutation fix is offered: the author must choose deep-read, shallow-read or writable intent.

| Case | Contract |
| --- | --- |
| Scalars | Plain primitive/literal/enum/branded-primitive/null/undefined/void/never types and primitive-constrained generics pass |
| Opaque input | Plain `unknown` passes because it exposes no usable mutation permission; validation must narrow it. It is not treated as a deep-read guarantee |
| `any` | Explicit/inferred `any` and `any` wrapper payloads fail; it must not bypass classification. This rule is not a general ban on every nested any in a larger data model |
| References | Objects, arrays, tuples, callable values, class/SDK handles and unconstrained/reference-constrained generics (including `T extends unknown`) require intent |
| Wrappers | Canonical `r<T>`, `re<T>`, `wr<T>` pass when neither the parameter nor the intent payload is any |
| Aliases | Transparent aliases to wrappers and generic substitutions pass; imported/re-exported aliases resolve their actual symbols. Plain readonly types and unrelated lookalike aliases fail |
| Combinations | Optional/nullable/union/intersection forms pass only when each reference-bearing branch is protected. An unwrapped object intersected with a wrapper must still fail |
| Inference | Inferred primitive/unknown parameters pass. Inferred reference parameters require an explicit intent annotation even if their contextual signature was readonly |
| Syntax | Functions, arrows/callbacks, methods, constructors, parameter properties, explicit this receivers, function/call/construct/method signatures, destructuring, defaults and rest are covered |
| Recursive/advanced types | Unresolved conditional/indexed/mapped/reference shapes require a wrapper at the parameter boundary; do not assume inference supplies intent. Cyclic alias traversal terminates conservatively |
| Scope | First-party TS/TSX including declaration files; dependencies, ignored scratch and deliberate invalid/type-effect fixtures excluded from the ordinary lint command only. Tests explicitly lint those fixtures |

The annotation analysis follows transparent aliases and generic argument bindings; a wrapped outer reference does not excuse unannotated parameters declared inside a callable type. No inference of exclusive borrowing, purity, lifetime safety or absence of escapes is attempted.

## Required verification

- Positive and negative ESLint integration fixtures cover each alias, branch and syntax category, including spoofed r/wr names, mixed unions/intersections, any, callback inference and generics.
- Compiler tests prove nested writes fail through r, outer writes fail through re while nested writes pass, and wr preserves declared readonly properties. Verify exact diagnostics rather than ignoring a whole file.
- Actual configured CLI passes valid fixtures and exits nonzero for invalid fixtures. Root lint includes the real canonical declaration and valid fixture files.
- TypeScript checks the valid fixture project with no emitted artifacts. A frozen, script-disabled install verifies reproducibility of the dependency lock.
- Update documentation links, current decision IDs and skill metadata. Preserve historical superseded evidence visibly.

## Evidence and completion boundary

The prior skill/spec replacement passed an audit of 64 Markdown files and 120 local links; 18 skill metadata blocks parsed through Ruby safe YAML. The Python skill validator was unavailable because PyYAML is absent. Those are historical documentation results, not executable lint proof.

D15 implementation passed frozen script-disabled installation, root lint/typecheck and six real ESLint/compiler/CLI tests (192 assertions). See [dated evidence](../research/2026-09-28T02-40-39.parameter-lint-implementation-evidence.md). S1-00 is complete; broader F02 remains open. Type/lint tests do not prove application output lifetimes, production allocation behavior, native compatibility, tenant isolation or cloud service operation. No benchmark is needed for this tooling-only change, and no performance improvement is claimed. No commit, deployment, account connection or publication is included.

The final documentation audit passed 65 Markdown files, 133 local links, 20 research filenames, 18 skill metadata blocks, 68 decision IDs and two JSON sketches. Scratch and node_modules remain ignored; the title-only README is unchanged.
