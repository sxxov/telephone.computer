# 0008 · The evals are a fifth go.work module

**Problem.** RFC §12 puts "datasets, graders, a Go runner (`mise run eval`)" in `evals/`, and lists go.work as "core,
server, shared, tools". The runner calls the server's own pipeline (`server/ingest`, `server/llm`) on the datasets, so
it builds in the workspace, in a module. V1-27's layers rule puts a package in no module it names in no layer: a new
module comes by proposal, which places it. V2-14 brings the runner, and places it here.

**Proposal.** `evals/` is a go.work module, `telephone.computer/evals`, which never ships:
- **Layer.** It imports evals, the server and shared, never the core (`tools/analyzers/layers`). Product code never
  imports it; the tools may, as they may anything.
- **Rules.** It is no product module (`scope.Products`), so the product-only rules hold it no more than they hold the
  tools. The rules every module meets do: lint and vet in each analysed build, the tests, the sizes audit, and the
  analyzers not limited to product code (layers, nodocs, nosleep, nosuppress, sensitive's reveal rule).
- **Its own go.mod**, which requires only the server and shared, so a dependency of the runner's alone never reaches
  the server's go.sum.
- **The server image** copies `evals/go.mod` and `go.sum`, as it does the core's and the tools', because a workspace
  build loads every module go.work lists; it copies no evals source. Without that line the image fails to build.
- **Paid runs.** `mise run eval` calls OpenAI with the owner's key, as authorized validation only (C92). The check and
  the gate run the runner's tests against a fake gateway and make no call.
- **RFC §12**, once decided, lists go.work as "core, server, shared, tools, evals".

**Cost.** One more module for the checks to load: about 1,000 lines and 500 of tests, which run in 0.4 s.

**Options.**
1. **A fifth module** (proposed). Undo: take it out of go.work, the layers rule, the image and the workspace tests.
2. **The runner in tools** (`tools/cmd/eval`), the datasets in `evals/`. Tools already import anything and ship
   nowhere. But the tooling engineer owns tools and the memory and AI engineer owns the evals (`docs/team.md`), the
   paid client and its key reader would sit in the checks' own module, and the runner and its datasets would part.
3. **The runner in the server module** (`server/cmd/eval`). The server's rules would hold it, but it would be product
   code that never ships, and a paid development tool would build with every server change.

**Who decides.** The chief architect. The memory and AI engineer owns `evals/`; the tooling engineer owns the layers
rule; the server engineer owns the image.
