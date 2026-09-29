# Performance and ownership evidence

Use this workflow for a concrete allocation/performance change, not as a reason to benchmark every style edit.

1. Record the runtime/version, engine, OS/CPU, build mode, fixture size and hypothesis. Compare the baseline to the proposed change with the same semantics and workload; run Bun for backend claims and the selected Hermes release on phones for UI claims.
2. Prove results and lifetime behavior first: empty/repeated/error paths, output aliasing, cancellation, reentrancy and overlapping tenants/jobs. A benchmark that returns the right answer once cannot establish safe reuse.
3. Measure cold/startup separately from warmed steady state. Consume results so work cannot disappear as dead code; vary realistic inputs, repeat runs, report spread and avoid constant-foldable toys. Include large histories, bounded batch sizes and realistic concurrency for this application.
4. Track elapsed time/throughput plus p50/p95/p99 or distribution as appropriate, peak/retained heap, RSS/external buffers and GC effects. A heap delta after GC measures retention, not cumulative allocation. No-GC observations do not prove zero allocations.
5. Keep setup, fixture loading, logging and profiler overhead out of the timed operation or report them separately. Profile a representative path before micro-optimizing it. Compare end-to-end latency so a small loop win cannot hide more copying/serialization elsewhere.
6. Report actual allocation evidence when available. Distinguish source-level object creation, optimized-away allocations, observed heap growth, collector events and deoptimization/OSR exits. Do not claim one metric establishes the others.
7. Preserve failing or neutral results. Prefer simpler code when a proposed complication provides no demonstrated benefit; the agreed parameter/output conventions still guide new code.

## Runtime tools and limits

- Bun's debugger/profiler and `bun:jsc` APIs operate on JavaScriptCore. Check current available APIs before running them. [Debugger](https://bun.com/docs/runtime/debugger), [JSC APIs](https://bun.com/reference/bun/jsc)
- Bun can write a V8-compatible heap snapshot format; that does **not** mean Bun uses V8 or that its heap statistics prove V8 behavior. [Snapshot API](https://bun.sh/reference/bun/generateHeapSnapshot), [heap-stat semantics](https://bun.sh/reference/bun/jsc/HeapStats)
- When V8 is actually the target, inspect its available diagnostic flags for that version before using trace options. Keep engine intrinsics, forced optimization and debug flags out of shipped source. Diagnostics can perturb results; confirm ordinary execution too.
- For Hermes, use the selected React Native version's profiling guidance and a release build. Record whether the debugger/profiler was attached and whether results cover startup, JS work, native layout or rendering. [Hermes](https://reactnative.dev/docs/hermes)

Profiles/heap snapshots may contain credentials and message text. Use synthetic fixtures; keep temporary evidence under ignored `docs/scratch`, without committing raw dumps. Store only a redacted reproducible summary with citations in timestamped research. Report what was statically checked, measured locally, measured on devices or left unverified.
