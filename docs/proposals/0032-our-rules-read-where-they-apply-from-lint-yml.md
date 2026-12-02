# 0032: Our rules read where they apply, and what they keep, from lint.yml

**Status:** decided by the owner, 2026-11-23 (V2-141): our analyzers keep their own runner, `tools/cmd/analyze`,
rather than joining golangci-lint as module plugins, and read their scope from one file at the repository's root.

**Problem.** Where each rule of ours applies lived in Go: `tools/internal/scope`'s lists, a constant per analyzer, the
Swift rules' path regexes, and `tools/lint/kept.txt` for the names the owner keeps. A reader could not see in one place
what a rule covers or spares, and a new exception was a code change no one reads as one.

**Change.**
1. `lint.yml` borrows `.golangci.yml`'s v2 shape. `places` names the paths the rules share, each a folder or file from
   the root, or a function in it (`server/llm.encode`, `(*server/llm.Gateway).post`). Then a section per runner,
   `analyzers`, `layout`, `audit`, `swiftlint` and `accessibility`, maps each rule to its `paths` (globs: `*` within a
   name, `**` across folders, and a folder holds what is under it), its `exclude` entries (`path`, `path-except`,
   `text`, `source`), its `settings` and its `keep` (`name`, `path`). Every exclude and keep entry has a `why`; only
   the owner adds a keep entry. Old findings never go in: the owner ruled out baselines.
2. `tools/internal/scope` reads it once, strictly: a key it doesn't know, a rule its runner doesn't know, or a place
   or path that names nothing in the tree fails every run that reads it. `scope.Confine` wraps an analyzer so it reads
   only the packages its `paths` reach and drops what an `exclude` entry spares, in `analysistest` as in the check.
3. What is no rule's scope stays in code: a tool's own inputs and outputs (the generators', the baselines', the
   catalogue's), the module path `telephone.computer`, and other modules' import paths (fmt, Connect, Sentry), which
   name what a rule recognises, not where it applies. The Swift `declared` fragment's override, Swift Testing and
   import lookbehinds stay too: like the Go rule's interface methods (`tools/lint/interfaces.go`), they say whose name
   it is, not who is spared.
4. The analyzer `places` reports a constant, where its value is written, that names a path of ours in the rules'
   packages and the arch tests (`analyzers.places.paths`), so a new path goes to the file. A test's cases are its own
   data; an arch test's rule is the rest of its package, test files' included.
5. lint.yml joins custody (proposal 0028): it lists custody, and the packages that may reveal content.
6. The Kotlin rule set reads its keep entries from `android/lint/detekt/gen/kept.txt`, which `mise run gen` writes from
   lint.yml, as it writes the Swift rules into `ios/gen`; it parses no YAML.

**Not done.** `.golangci.yml`, `ios/.swiftlint.yml` and `detekt.yml` stay as they are. Each analyzer still reads its
places by name in code; a rule whose shape is a graph (the layers) keeps it in `settings`. A file an arch test checks, or
the folder of a package it imports (the catalogue's lists, the image's ignore file, each database), stays in its code
by an exclude entry of `places`, with its why.

**Revert if** a rule's scope is wrong and no one could tell from lint.yml.
