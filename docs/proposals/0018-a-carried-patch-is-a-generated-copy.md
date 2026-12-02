# 0018 · A carried patch builds through a generated copy of its module

**Status.** Amended by the chief architect 2026-11-15, built with it. **Author.** mautrix engineer, for the chief
architect; the tooling engineer owns `tools/cmd/generate` and `tools/internal/workspace`. **Ticket.** V2-77, the first
carried patch.

## Problem

V2-28's note carries an upstream fix "in `third_party/patches/` through a `go.mod` replace to a local patched copy".
Nothing says where the copy lives, what proves it is upstream plus the patch, or whether our checks read it. The
workspace rule names this proposal for that (`tools/internal/workspace/list.go#listed.ours`).

## Proposal

- A patch is `third_party/patches/<module>/NNNN-<slug>.patch`, its folder the module's path (a `/vN` module works): the
  pull request's text, its link or "not sent", then a unified diff from the module's root. It is the one hand-written
  thing; `scope.CarriedPatches` lists these files, for the audit's count and for the generator.
- `mise run gen` writes the copy, `third_party/gen/<module>/` (`scope.Patched`), for each module with a patch: the
  module at `core/go.mod`'s required version from Go's module cache, less its dotfiles (a nested `.gitignore` would
  untrack part of it), with each patch applied by `git apply`, which refuses fuzz, in a work folder; the old copy goes
  only once all have applied. It then fails when `core/go.mod` does not replace a patched module with its copy, or
  replaces one with a folder there that no patch makes, so a copy that outlives its last patch shows stale.
- Two checks read the copy: `check:gen`, which fails unless it is exactly upstream plus the patches, and
  `check:binaries` (T8 covers every committed byte). Vet, fmt, lint, the analyzers and the tests never load it, since
  it is outside `go.work`; `Unanalysed` and `check:links` leave it out. The diff is read in review, by the security
  engineer too (its LICENSING row).
- A patch whose pull request merged goes at the bump to the first release that holds it; the copy and the replace go
  with the module's last patch. A new module is its patches, `mise run gen`, then the replace.

## Cost

About 250 lines of tools and tests. A bump is `core/go.mod`'s require, `mise run gen`, `mise run tidy`, and commits
upstream's delta. The copies in the tree: mautrix-whatsapp's 13k Go lines now; queued behind V2-28 and V2-68,
maunium.net/go/mautrix v0.31.0 (84k Go lines, 4.2 MB) and whatsmeow (131k lines, 5.9 MB).

## Considered

- The copy generated into ignored `.build/`: every fresh worktree, IDE and `go test` fails until a task runs.
- A published fork: publishing is the owner's, and a fork drifts silently.
- `go build -overlay`: per-machine module cache paths, and every go command needs the flag.
