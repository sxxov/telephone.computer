---
name: add-recipe
description: Write or change a recipe in .claude/skills, the steps for one kind of change tied to its reference module. Use when a kind of change has no recipe, a recipe did not fit, or a reference module changed.
---

# Add or change a recipe

A recipe gets an agent from "what kind of change is this" to a correct change by pointing at the one module that
already does it right. It holds steps, not reasons: the manifesto and the RFC hold those.

## Steps
1. Find the reference module: the one place this kind of change is done right. If there is none yet, there is no
   recipe yet; build the reference first (RFC §11.4).
2. Create `.claude/skills/<name>/SKILL.md`, the name a verb phrase (`add-server-method`). Frontmatter: `name`, the
   folder's name, and `description`, one line saying when to use it, in the words an agent would search for.
   Agents choose recipes by that line.
3. Write `## Steps`: numbered, imperative, one action each, in the order you would do them.
4. Write `## Reference`: the reference module's paths and symbols, and what to copy from each.
5. Write `## Done when`: the checks that prove it, as commands or observable results.
6. Add `## Anti-patterns` only for mistakes specific to this kind of change, each with the right move.
7. Name every path, symbol, task and recipe in a code span, so the check can resolve it:
   - a path from the repository root, such as `tools/cmd/recipes/main.go`, or a glob, such as `*/store/*/NNNN_*.sql`;
   - a symbol after `#`, such as `tools/cmd/recipes/check.go#checker.checkRecipe`: in Go, a func, type, const, var,
     `Type.Method` or `Type.Field`, or a package folder before the `#`; elsewhere, a declaration or an SQL CREATE;
   - a task, such as `mise run check:recipes`, and a recipe, such as the `add-test` recipe.

   A span with `<...>` is a template, and one with a space is a command: neither is checked, nor are fenced blocks.
8. Something not built yet: list it in `agents.md` under "Not built yet" with its ticket, and the recipe may name it.
9. One kind of change per recipe. Steps stay short; depth a step needs goes in a references folder beside its SKILL.md,
   named for what it holds.

## Reference
- `tools/cmd/recipes/check.go#checker.checkRecipe`: the format, enforced.
- `tools/cmd/recipes/names.go#classify`: what counts as a name, and how each kind resolves.
- `tools/cmd/recipes/check.go#requiredSections`: the sections every recipe has.

## Done when
- `mise run check:recipes` passes.
- A change to a reference module changes its recipe in the same commit, and the check still passes.

## Anti-patterns
- "Copy the nearest file": name the reference module.
- A path in plain prose: unchecked, it rots. Put it in a code span.
- A ban without the right move: say what to do instead.
- A step that adds an entry to a list of old findings: no check keeps one. A recipe for a new rule says to fix every
  finding the rule reports in the branch that adds it, as the `add-tool-test` recipe does.
