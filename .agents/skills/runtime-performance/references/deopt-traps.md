# Optimization traps and counterexamples

Read the relevant row when designing or changing a path. The project policy is to minimize unnecessary allocation with simple ownership; the engine observations below explain hypotheses, not universal bans. Bun acceptance uses JavaScriptCore, and mobile acceptance uses Hermes. V8 version/tiers are not transferable proof.

## Object shape and access

**V8 mechanism:** hidden classes and inline caches specialize common shapes/accesses. Construct repeated internal records consistently; avoid incremental optional-field additions/deletions or prototype changes in a hot loop when a stable representation already fits the domain. Avoid feeding unrelated record kinds through one hot accessor merely to create a generic abstraction. [Fast properties](https://v8.dev/blog/fast-properties), [hidden classes](https://v8.dev/docs/hidden-classes)

Do not invent meaningless fields, replace a useful discriminated union with casts, pad every object, or copy every SDK result to chase one shape. Optional absence and `undefined` differ for property checks/serialization. Normalize only at a real domain boundary, with semantics preserved. Maps remain suitable for dynamic keys; object-versus-Map performance requires the actual key/workload distribution.

## Arrays and numeric values

**V8 mechanism:** element representations vary with types and holes. Prefer dense construction and valid bounds; do not use an out-of-range read as a loop sentinel. Avoid mixing unrelated strings/objects into numeric work buffers. The elements-kind article has a 2025 `fill` exception: “holey forever” is obsolete as an absolute. [Elements kinds](https://v8.dev/blog/elements-kinds)

`-0`, `NaN`, infinities and integer overflow are semantic values, not forbidden tokens. Validate domain constraints at input boundaries; never alter legitimate values merely to preserve a representation. Do not use `|0`, shifts or other lossy integer coercions on timestamps, IDs, byte counts or money. Typed arrays require a justified fixed representation/capacity and retain allocation/lifetime costs. Do not allocate oversized arrays/zero-fill buffers solely to assert they are faster.

## Escape, allocation and copying

A returned/retained/captured reference may keep an allocation observable; inlining and compiler analysis can change that. Missing allocation elimination is not necessarily a deoptimization event. Caller-owned output can reduce repeated allocation, but aliasing can also inhibit optimization or extend retention. [Historical V8 escape-analysis explanation](https://v8.dev/blog/disabling-escape-analysis), [JavaScriptCore allocation sinking and OSR](https://webkit.org/blog/10308/speculation-in-javascriptcore/)

In actual high-volume loops, inspect object spread, destructuring rest, array transforms, intermediate tuples/records and repeated parser/encoder creation for avoidable copies. Fuse work only when semantics and profiling support it. Spread has engine fast paths; callback/iterator syntax alone is not evidence of deoptimization. Prefer standard built-ins until a concrete alternative wins. [V8 spread fast paths](https://v8.dev/blog/spread-elements)

Reusing a caller output that is recreated immediately before every call often merely moves the allocation. Returning a primitive or a required independently owned result can be better. Never freeze/copy/clone every input as a substitute for understanding ownership.

## Calls, closures and abstraction

Repeatedly creating closures/bound methods that capture large request graphs can increase allocation or retention. Keep stable callbacks where their lifetime genuinely matches their owner, and release registrations on completion. Do not hoist request-dependent state into module globals or make one shared callback depend on a mutable current-request variable.

A frequently called site seeing many unrelated receivers/targets may lose specialization. Specialize by real domain responsibility when profiling shows a cost; do not duplicate whole modules or add dispatch layers preemptively. Large helpers are not guaranteed to inline; tiny helpers are not guaranteed to disappear. TypeScript interfaces, aliases and `readonly` do not dictate JIT inlining/layout.

## Async and exceptions

Awaiting/allocating promises has costs, but runtimes optimize common async patterns. Preserve correct completion, stack traces and finally cleanup. Avoid unnecessary async wrappers in proven synchronous internals; retain asynchronous APIs where I/O/cancellation requires them. Do not remove `return await` from a try/finally or error boundary without proving the changed lifetime/error semantics. [V8 async optimizations](https://v8.dev/blog/fast-async)

No blanket prohibition on `try/catch/finally`, closures, `for...of`, destructuring, classes, optional chaining or modern syntax. Exceptions remain appropriate for exceptional failures; ordinary hot-path outcomes may use primitive statuses. Never remove tenant/authorization/schema checks for throughput. Async output reuse must survive overlapping requests and reentrancy, not just a synchronous benchmark.

## Strings, JSON and binary data

Watch repeated full-string concatenation, text encoding/decoding and full-payload JSON parsing in message/media pipelines. Stream or batch where the contract permits, bound temporary buffers and reuse encoders only within safe ownership. A buffer slice/view may retain a much larger backing allocation; a deliberate copy can reduce retained memory and establish independent ownership.

V8 has optimized JSON serialization paths for supported plain data. That is not a reason to alter Bun data semantics or write a custom serializer. Getters, proxies and `toJSON` can execute user code; avoid introducing them into internal normalized records without a real need. Preserve ArkType/network contracts and measure on the deployed engine. [V8 JSON.stringify](https://v8.dev/blog/json-stringify)

## GC, retention and pooling

Low allocation counts do not imply low retained memory or better tail latency. A long-lived cache/buffer can retain object graphs; unbounded closures, listeners, maps and queues can dominate memory use. Clear ownership references and bound queues/caches according to domain requirements. [V8 GC overview](https://v8.dev/blog/trash-talk)

Do not introduce a general pool, arena or reset framework without approval and evidence. Pooling can prolong lifetime, add bookkeeping and break async/tenant isolation. This project destroys ingest scratch on terminal outcomes; recycling is not permission to retain raw content. Never force GC in production as an optimization strategy.

## Runtime-specific checks

For V8, confirm a suspected deopt with available version-specific diagnostics and a reproducible workload. Do not hard-code a megamorphic threshold or optimization-tier count as timeless truth. For JavaScriptCore, use its actual profiler/heap evidence and record OSR/allocation findings separately. Hermes release builds on phones establish frontend effects; Node benchmarks and debugger-attached development sessions do not substitute for them.
