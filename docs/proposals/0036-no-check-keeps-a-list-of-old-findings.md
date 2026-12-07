# 0036 · No check keeps a list of old findings

**Status.** Decided by the owner, 2026-11-23; built in V2-145, which closes gate GS. **Author.** Tooling engineer.

## Problem

The RFC is locked (C152), and its passages below hold a list of old findings that only shrinks:

- §10.3, the rule ladder: "Only a fix over ~300 lines gets a shrink-only baseline
  (`tools/baselines/<rule>.txt`), where a stale entry fails."
- §11.5, the audit: "Each metric has a shrink-only baseline, and a stale entry fails."
- §0's summary, §10.2's table of tasks, §11.1 and §12's layout name the shrink-only audit and the baselines' folder.

The owner ruled on 2026-11-23 that such a list risks going stale and must not be the source of truth: a rule lands with
its fixes in the same change. Proposal 0029's rules blocked "outside a shrink-only baseline"; every GS ticket since
fixed what its rule found, so every list was empty.

## Decision

- No check keeps a list of old findings. Every check (the analyzers, the audit, the iOS accessibility audit, the
  arch tests of `tools/lint/layout`) fails on any finding it makes.
- A new rule fixes every finding it reports in the branch that adds it. A fix too large for one branch is a reason to
  split the rule, or to narrow it by proposal, never to list what it finds.
- A deliberate exception is a keep in its rule's section of `lint.yml`, with its why (proposal 0032), and only the owner
  adds one.
- The audit's metrics are rules like any other: `mise run audit` fails on any finding. Its `-diff` (how each metric
  moved) has nothing left to compare, so a reviewer runs `mise run audit` and reads its findings, which a green branch
  has none of.

## What changes

- Gone: `tools/baselines` (the files and their format), the gate's "baselines only shrink" step, and the `-shrink`,
  `-yes`, `-diff` and `-base` flags of `tools/cmd/analyze`, `tools/cmd/audit` and `tools/cmd/accessibility`.
- Read the RFC's passages above as this proposal says: §10.3's "lands with its retroactive fix" stands with no
  exception; §11.5's audit fails on any finding; `tools/` holds no baselines.
- Proposal 0029's "Each one blocks outside a shrink-only baseline" now reads "Each one blocks: no list of old findings
  holds one back".
- Unchanged, since they are other things: `evals/baselines` (score floors for prompts), the `0001_baseline.sql`
  migrations, v1's `eslint-suppressions.json`, and §5.3's carried-patch count, which the audit prints and does not judge.
