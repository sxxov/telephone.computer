# 0002 · Recover at a job's boundary

**Problem.** A deferred handler that panics should not crash the server and kill every request in flight. RFC §7.4
asks for "panics recovered at the handler boundary". Connect and net/http recover calls and routes inside their own
code. The deferred ticker has no library around its handlers, so its recovery is a `recover()` in `server/deferred`
(`Ticker.call`), which `TestAPanickingHandlerFailsOnlyItsOwnWork` proves.

The catchall audit counts every `recover()` in product code. Its own message says "recover at the boundary", but it
has no list of boundaries. Meanwhile the branch carries a baseline entry for `Ticker.call`, which the gate refuses:
it lets entries arrive only with a new rule (`tools/gate/shrink.go`).

V1-14's recorder tap is the second `recover()` the plan expects, and the plan says it "needs a catch-all baseline
entry or a proposal".

**Already built (option 3, decided).** The ticker claims each job before its handler runs, committing its attempt and
backoff. A job that kills the process waits out its backoff after the restart, so it cannot crash-loop the server
(`TestWorkThatKillsTheProcessWaitsOutItsBackoff`). That holds with or without `recover()`, and covers a fatal error or
an out-of-memory kill, which `recover()` cannot catch. What is left is whether a panic also spares the process.

**Proposal.** `tools/internal/scope` gains `Recovers`, the packages that run code they did not write behind a
boundary of their own: today `server/deferred`. The catchall audit skips `recover()` in those packages but still
counts `_ = err` there. A package joins the list in a reviewed commit, with a test that its log keeps the panic's type
and frames, never its value. The `Ticker.call` entry then goes.

**Options.**
1. **The list** (proposed).
   - Adds: one slice in `scope`, a three-line skip in `catchall`, and its test case.
   - Deletes: the baseline entry.
   - Undo: delete the slice, and the entry comes back.
2. **A baseline entry per site.**
   - Adds: one line per `recover()`.
   - Needs: the gate to accept an entry for an existing rule, which it refuses by design.
3. **No `recover()`.** Drop `Ticker.call` and its entry. A panic kills the process and its requests, and the restart
   runs the next job and retries the panicked one after its backoff.
   - Deletes: about 15 lines and the panic test.
   - Undo: cheap.

**Who decides.** The chief architect decides, with the tooling engineer's rule-change proposal. The tooling engineer
owns `tools/audit` and `tools/internal/scope`. The security engineer reviews, since the frames are the only trace a
panic leaves.
