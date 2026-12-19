# 0059 · v1 leaves the tree before cutover

**Status.** Accepted by the owner in session, 2026-12-19. **Author.** Delivery lead. **Tickets.** V5-03.

## Problem

RFC §13 deletes v1 (`packages/`, `tests/`, `scripts/`, `tooling/`, `patches/`, the Bun workspace and the TS configs) in
Phase 5, after the new apps replace v0.x on the owner's phone (V5-01). That waits on G5 and production, so v1 would
stay on `main` for weeks: about 3,150 of the tree's 7,980 files, a second toolchain (Bun, ESLint, knip) and a second
Go workspace that the analyzers still walk.

The reason to keep it was that v1 shipped. It does not. The owner, 2026-12-19: "nothing ships v1 or v2. it was all
WIP". Staging v2 is already retired (V5-02), so the v1 server has nowhere to run, and the v0.x build on the owner's
phone takes no more changes. Keeping v1 in the tree breaks rule 9 of §2.2 ("delete as soon as replaced. No legacy
exemptions, frozen files or spikes left in the tree") for no benefit.

## Proposal

- **The archive.** The local branch `archive/react-native-stack` points at the last `main` commit that holds v1. Its
  name says what it holds, not a version: "v1" also names WhatsApp's first release (D6). Old v1 code is read with
  `git show archive/react-native-stack:<path>`. The tag `archive/2026-11` stays for the plans and docs Phase 0
  removed.
- **The deletion.** V5-03 runs now, without V5-01. It deletes `packages/`, `tests/`, `scripts/`, `tooling/`,
  `patches/`, `deploy/` (v2's Fly runbooks and configs; v3's server deploys from `server/fly.toml`), `.github/`
  (CI, deploy and mobile workflows for v1 alone), `evals/graders/`, `types/`, the Bun workspace and lockfile, the
  ESLint, Prettier, knip and TS configs, the root `Dockerfile` and the root `.env.example` (v3's is
  `server/config/gen/.env.example`).
- **v3's hooks into v1 go first,** so each commit passes `mise run check`:
  - `check:analyzers-v1`, `tools/cmd/analyze -v1` and `rules.V1`;
  - the tap rule's v1 import path in `lint.yml`, `tools/lint/tap` and its fixture;
  - `packages/go.work` in `tools/cmd/tidy` and its tests.
- **The evals fold in.** `thresholds.added.json` folds into `thresholds.json`, since only v1's eval checks kept them
  apart. `refine_suggestion`'s dataset, baseline and thresholds go, since only v1's TypeScript graded it (SU-3
  removed the wand).
- **RFC §13.** Phase 5 keeps shipping on the existing bundle ids; its deletion line moves to "done before cutover".
- **Plans.** `plan/features/*` keep their `packages/...` paths as references. They now name files on the archive
  branch, which AGENTS.md says once.

## What it costs

V1-14 and V1-16 need a v1 build. Both are in progress and wait on O-9. Their builds come from the archive branch, or
the owner drops them. That is the owner's call, and this proposal does not make it.
