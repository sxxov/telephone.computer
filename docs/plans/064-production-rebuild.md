# Plan064: production rebuild

Authority: C94–C104 (2026-10-09). Design: [target architecture](../architecture/target.md). Banned patterns: [anti-patterns](../architecture/anti-patterns.md). How to work: [agents.md](../../agents.md).

This plan replaces plans 001–063 as the work queue. Those remain historical context only.

## How to use this plan

1. Pick the first task whose status is `todo` and whose `deps` are all `done`. Tasks in different tracks may run in parallel when their `files` do not overlap.
2. Do exactly what the card says. If the card is wrong or blocked, set its status to `blocked`, write one line under **Blockers** naming the fact and the options, and stop that task.
3. A task is `done` only when its **Acceptance** commands pass, `bun run ci` is green (once P0-12 lands), and a commit exists. Record the commit hash in the status table.
4. Every task must also satisfy the [definition of done](../../agents.md#definition-of-done).

Statuses: `todo`, `doing`, `blocked`, `done`. The executor is who should do it: `haiku` is a well-specified mechanical task, `orch` needs design judgement, and `user` needs the owner.

## Status

| ID     | Task                                                         | Deps                   | Exec       | Status  | Commit  |
| ------ | ------------------------------------------------------------ | ---------------------- | ---------- | ------- | ------- |
| P0-01  | Quarantine v1 into `legacy/`                                 | —                      | haiku      | todo    |         |
| P0-02  | Bun matches `packageManager`                                 | —                      | user       | done    | c94bfd7 |
| P0-03  | Portable test temp dirs                                      | P0-01                  | haiku      | todo    |         |
| P0-04  | Test tiers by suffix; no hand-listed tests                   | P0-03                  | haiku      | todo    |         |
| P0-05  | Contracts consumed from source; `parseResponse`              | P0-01                  | haiku      | todo    |         |
| P0-06  | `packages/platform`: logger, errors, deadline, retry, digest | P0-01                  | haiku      | todo    |         |
| P0-07  | Lint preset, size limits, import bans, ratchet list          | P0-04, P0-05, P0-06    | orch       | todo    |         |
| P0-08  | Mutability parity with Tielot                                | P0-07                  | orch       | todo    |         |
| P0-09  | `telephone/wr-must-write` rule                               | P0-08                  | haiku      | todo    |         |
| P0-10  | `scripts/guard.ts`                                           | P0-04, P0-07           | haiku      | todo    |         |
| P0-11  | `knip` unused-code check                                     | P0-07                  | haiku      | todo    |         |
| P0-12  | `bun run ci` and workflow file                               | P0-08…P0-11            | orch       | todo    |         |
| P0-13  | Legacy defect fixes #5 #8 #9 #11                             | P0-06                  | haiku      | todo    |         |
| P0-14  | SOP, architecture, plan, decisions, skills                   | —                      | orch       | done    | ab41213 |
| P1-01  | `apps/api` skeleton                                          | P0-12                  | orch       | todo    |         |
| P1-02  | `packages/control-db` on Turso (C101)                        | P1-01                  | orch       | todo    |         |
| P1-02b | Turso MVCC spike and adoption gate                           | P1-07, P1-08           | orch, user | todo    |         |
| P1-03  | Auth on control-db                                           | P1-02, P1-07           | haiku      | todo    |         |
| P1-04  | Groups, assignments, selection                               | P1-03                  | haiku      | todo    |         |
| P1-05  | `packages/tenant-db`: baseline, `TenantPool`, fleet migrator | P1-07                  | orch       | todo    |         |
| P1-06  | Tenant provisioning as a job                                 | P1-04, P1-05           | haiku      | todo    |         |
| P1-07  | `packages/jobs`, capabilities, control-job runner            | P1-02                  | orch       | todo    |         |
| P1-08  | Devices and upload locks                                     | P1-03                  | haiku      | todo    |         |
| P1-09  | `packages/llm` gateway                                       | P0-12                  | orch       | todo    |         |
| P1-10  | `evals/` baseline                                            | P1-09                  | orch       | todo    |         |
| P1-11  | Two-replica e2e                                              | P1-04, P1-08           | haiku      | todo    |         |
| P1-12  | API container image                                          | P1-02                  | orch       | blocked |         |
| P2-01  | Fly Machines adapter and worker machine pool                 | P1-07                  | orch       | todo    |         |
| P2-02  | `apps/ingest-worker`                                         | P2-01, P1-08           | orch       | todo    |         |
| P2-03  | Device→worker routing                                        | P2-02                  | orch       | todo    |         |
| P2-04  | Claim and commit protocol                                    | P2-03, P1-05           | orch       | todo    |         |
| P2-05  | Windowed extraction                                          | P2-04, P3-02, P1-10    | orch       | todo    |         |
| P2-06  | Batched replyability                                         | P2-05                  | haiku      | todo    |         |
| P2-07  | Source edits and deletes                                     | P2-05                  | orch       | todo    |         |
| P2-08  | History import scheduling                                    | P2-04                  | orch       | todo    |         |
| P2-09  | Load test and cost model                                     | P2-05…P2-08            | orch       | todo    |         |
| P2-10  | Worker container image                                       | P2-02, P1-12           | orch       | blocked |         |
| P3-01  | Vectors and FTS in tenant-db                                 | P2-04, P1-09           | haiku      | todo    |         |
| P3-02  | Owner search and memory context                              | P3-01                  | haiku      | todo    |         |
| P3-03  | Group fan-out search with coverage                           | P3-02, P1-04           | orch       | todo    |         |
| P3-04  | Speaker and subject attribution                              | P2-05                  | orch       | todo    |         |
| P3-05  | Cross-member sharing and memory browsing                     | P3-03, P3-04           | orch       | todo    |         |
| P3-06  | Suggestion cache and outbox invalidation                     | P2-06, P3-02           | orch       | todo    |         |
| P3-07  | Refinement (magic wand)                                      | P3-06, P2-03           | haiku      | todo    |         |
| P3-08  | Cutover: delete `legacy/`                                    | P3-05, P3-07, M3, M2e  | orch       | todo    |         |
| M0     | Background notification feasibility spike                    | —                      | orch, user | blocked |         |
| M1     | Native read model and generated bridge                       | P0-12                  | orch       | todo    |         |
| M2a    | App shell, local DB, API client                              | P1-03                  | orch       | todo    |         |
| M2b    | Chats, timeline, search                                      | M2a, M1                | haiku      | todo    |         |
| M2c    | Composer, sending, drafts                                    | M2b                    | haiku      | todo    |         |
| M2d    | Connections, groups, selection                               | M2b, P1-04             | haiku      | todo    |         |
| M2e    | Suggestions, refinement, memory browsing                     | M2c, M2d, P3-05, P3-07 | orch       | todo    |         |
| M3     | Go sync service on the v2 API                                | M1, P2-07, P2-08       | orch       | todo    |         |
| M4     | Notifications path                                           | M0, M3                 | orch, user | todo    |         |
| M5     | Android bring-up and mobile e2e                              | M2e, M3                | orch       | todo    |         |
| M6     | Device data protection hardening (C102)                      | M4                     | haiku      | todo    |         |

## Blockers

- P1-12, P2-10: the owner deferred Docker and container work on 2026-10-09. Do not start them, or any other container image step, until the owner lifts the deferral.
- M0 (and M4 after it) needs the owner's mobile prerequisites listed under **Mobile track**: an Apple Developer team with Push Notifications and App Groups, a Firebase project, and a physical iPhone and Android phone. M1 and later mobile cards also need Go 1.27.1 and `gomobile` on `PATH`.

## Execution protocol (orchestrator with Haiku workers)

1. The orchestrator sends one card per worker. The worker runs in an isolated git worktree on branch `rebuild/<card-id>`. It runs `bun install --frozen-lockfile --ignore-scripts`, unless the card changes dependencies.
2. The worker implements the card only. It commits on its branch with the subject from the card and reports:
   - files changed
   - commands run, with pass/fail counts
   - anything unexpected
3. The orchestrator reviews `git diff main...rebuild/<card-id>` against the card and the anti-patterns. It then merges into `main` and re-runs the acceptance commands on `main`. Only then does it mark the card `done`.
4. Cards that touch the same files run one after another. A rejected card is sent back with numbered review findings.

Codex follows the same loop without worktrees: one card, acceptance, commit, then update the status row.

---

## Phase 0: foundations (no product behaviour change)

Goal: every later change lands in a repository that a machine checks: a green CI gate, strict rules for new code, and v1 quarantined.

Exit:

- `bun run ci` is green on a clean clone.
- The legacy test suite passes at the same count as before, apart from tests explicitly quarantined with an owner and a date.

### P0-01 Quarantine v1 into `legacy/`

Why: new code must never be mistaken for, or mixed with, v1 (AP-01…AP-23).

First, before moving anything, record the baseline on Bun 1.4.2. Run `bun run test` and `bun run test:build`, then write the pass, fail and skip counts and any failing test names to the ledger.

Steps:

1. Move the v1 backend packages:
   ```
   git mv packages/control legacy/packages/control
   git mv packages/ingest legacy/packages/ingest
   git mv packages/storage legacy/packages/storage
   git mv packages/memory legacy/packages/memory
   git mv packages/suggest legacy/packages/suggest
   ```
2. Move the v1 test directories with `git mv` into `legacy/tests/`: `tests/{control,fixtures,ingest,integration,memory,storage,suggest,toolchain}`.
3. Move the two tests that import the v1 backend:
   ```
   git mv tests/contracts/first-original-admission.test.ts legacy/tests/contracts/
   git mv tests/messenger/ingest-preparation.test.ts legacy/tests/messenger/
   ```
4. Rename the moved package names to `@telephone/legacy-control`, `@telephone/legacy-ingest`, `@telephone/legacy-storage`, `@telephone/legacy-memory` and `@telephone/legacy-suggest`. First confirm with `grep` that nothing imports the old names.
5. Update the root `package.json`:
   - workspaces become `["packages/*", "legacy/packages/*", "messenger"]`
   - `build:backend`, `build:ingest`, `test` and `format:check` paths point into `legacy/`
6. Fix the imports that the move breaks:
   - `legacy/packages/*/src` importing `../../contracts/src/<m>.js` → `@telephone/contracts/<m>`. Add any missing `exports` entry, such as `./terminal-binding`, to `packages/contracts/package.json`.
   - `legacy/tests/**` importing `../../packages/contracts/src/...` → `../../../packages/contracts/src/...`.
   - `legacy/tests/**` importing `../../messenger/...` → `../../../messenger/...`.
   - Keep relative imports between legacy packages, and between legacy tests and legacy packages. They resolve unchanged.
7. Add `legacy/packages/**/dist` wherever `packages/**/dist` appears: `tsconfig.json` exclude, `eslint.config.mjs` ignores, `.gitignore`, `.prettierignore`.
8. Add `legacy/README.md` with exactly three lines:
   - "Frozen v1 code."
   - "Do not add code here. Only plan064-listed fixes and deletions."
   - "Deleted at P3-08."
9. Run `bun install` (lockfile workspace paths change), then `bun install --frozen-lockfile --ignore-scripts`.

Acceptance:

- `bun run lint`, `bun run typecheck` and `bun run typecheck:mobile` pass.
- `bun run test` and `bun run test:build` match the recorded baseline counts.
- `bun run build && bun run test:build` pass.

Commit: `Move v1 backend and its tests into legacy`

### P0-02 Bun matches `packageManager` (owner action)

Done 2026-10-09. The owner installed Bun 1.4.2. `tests/ingest/context-transport.test.ts` passes 10 of 10 on it; on 1.3.9 it had 9 timeouts.

### P0-03 Portable test temp dirs

Why: 75 hard-coded `/private/tmp` paths only work on macOS (AP-10).

Steps:

1. Create `tests/support/tmp.ts` exporting:
   - `testTmpRoot(): string`, returning `realpathSync(process.env.TELEPHONE_TEST_TMP ?? "/tmp")`. The `/tmp` default keeps Unix-socket paths short, and it is `/private/tmp` on macOS.
   - `makeTempDir(prefix: string): Promise<string>`, which calls `mkdtemp(join(testTmpRoot(), prefix))`.
2. Replace every `"/private/tmp"` literal under `tests/` and `legacy/tests/` with `testTmpRoot()`, importing it relatively.
3. Make no other changes to the tests.

Acceptance:

- `grep -rn '/private/tmp' tests legacy/tests` is empty.
- `bun run test` matches the P0-01 result.

Commit: `Use portable temporary directories in tests`

### P0-04 Test tiers by suffix

Why: the hand-maintained list silently excluded files, and live tests can spend money (AP-10).

Steps:

1. Rename every test file to `<name>.<tier>.test.<ext>` with `git mv` in the same directory, so relative imports stay valid. Pick the first tier that matches:

   | Tier   | Matches when the file…                                                                                                                   |
   | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
   | `live` | calls OpenAI or Turso over the network, reads `OPENAI_API_KEY` or a Turso token, or its name contains `openai-`, `-synthetic` or `turso` |
   | `e2e`  | spawns processes (`spawn`, `Bun.spawn`), starts servers (`Bun.serve`, TLS, WebSocket), uses `openssl`, or reads `.build/`                |
   | `db`   | opens SQLite or libSQL (`createClient`, `Database`, `Kysely`)                                                                            |
   | `unit` | anything else                                                                                                                            |

2. Create `tests/support/live.ts` exporting `describeLive`, which is `describe` when `process.env.TELEPHONE_LIVE_TESTS === "1"` and `describe.skip` otherwise. Use it in place of the top-level `describe` in every `live` file.
3. Replace the root `test` script with:
   - `test:unit` = `bun --no-env-file test .unit.test.`
   - `test:db` = `bun --no-env-file test .db.test.`
   - `test:e2e` = `bun --no-env-file test .e2e.test.`
   - `test:live` = `TELEPHONE_LIVE_TESTS=1 bun test .live.test.`
   - `test` = `bun run test:unit && bun run test:db && bun run test:e2e`
4. Files previously missing from the list (`turso`, toolchain smoke) now run in their tier.
5. Write the classification table into the commit body (file → tier → reason).

Acceptance:

- Every `*.test.*` file has a tier suffix.
- `bun run test` runs at least as many tests as before, and failures match the baseline.
- `bun run test:live` without credentials reports skips, not failures.

Commit: `Classify tests into unit, db, e2e and live tiers`

### P0-05 Contracts consumed from source

Why: a clean clone failed typecheck because of the gitignored `dist`, and tests and production compiled different files (AP-08). Closed response schemas break installed apps (AP-11).

Steps:

1. In `packages/contracts/package.json`, point every `exports` entry at `./src/<m>.ts`, one per file in `src/`. Remove `build:contracts` from the root scripts and `build`. Delete `packages/contracts/dist` and its tsconfig emit settings.
2. Replace every relative import of `packages/contracts/src/...`, under `tests/`, `legacy/` and `messenger/`, with `@telephone/contracts/<m>`.
3. Add `src/parse-response.ts`. It exports `parseResponse<S>(schema, data)`, which:
   - parses with undeclared keys deleted (ArkType `onUndeclaredKey("delete")`)
   - maps a failed match on a `kind` union to `{ kind: "unsupported" }`
   - returns `ArkErrors` for any other mismatch

   Add unit tests in `tests/contracts/parse-response.unit.test.ts`.

4. Add `src/http/app-version.ts`:
   - the `APP_VERSION_HEADER = "x-telephone-app-version"` constant
   - the `UpgradeRequired` schema `{ kind: "upgrade_required", minVersion: string }`
5. Do not change messenger call sites; M2a does that.
6. Verify that Metro can bundle the source-consumed contracts:
   ```
   cd messenger
   bunx expo export --platform ios --output-dir "$(mktemp -d)"
   ```

Acceptance:

- `rm -rf packages/contracts/dist`, then `bun run typecheck`, `typecheck:mobile` and `test` pass.
- The Expo export succeeds.

Commit: `Consume contracts from source and add tolerant response parsing`

### P0-06 `packages/platform`

Why: shared, tested replacements for hand-rolled infrastructure (AP-04, AP-06, AP-13, AP-14).

Files: `packages/platform/package.json` (name `@telephone/platform`; `exports` per module; no dependencies, only `node:crypto`) and `src/{logger,errors,deadline,retry,digest}.ts`. Tests: `tests/platform/*.unit.test.ts`.

| Module     | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logger`   | `createLogger({ service, sink?, strict? })` returns `{ debug, info, warn, error }(event, fields)`. `event` matches `/^[a-z]+(\.[a-z_]+)+$/`. Allowed `fields`: `requestId`, `jobId`, `tenantId`, `groupId`, `deviceId`, `machineId`, `kind`, `state`, `code`, `errorClass`, `attempt`, `count`, `bytes`, `durationMs`, `status`, `method`, `route`, `model`, `task`, `tokensIn`, `tokensOut`, `costMicros`, `schemaVersion`. Strings must match `/^[A-Za-z0-9_.:\/-]{1,128}$/`; numbers and booleans pass. In strict mode (default when `NODE_ENV === "test"`), an unknown field or bad value throws; otherwise it is dropped and `droppedFields` is added. The sink defaults to one JSON line on stdout. |
| `errors`   | `errorFields(e: unknown)` returns `{ errorClass, code? }`, never the message. `class AppError extends Error { code: string }`, constructed with `{ cause }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `deadline` | `deadline(ms, parent?)` returns `AbortSignal.any([parent, AbortSignal.timeout(ms)])`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `retry`    | `retry(fn, { attempts, baseMs, maxMs, isRetryable, retryAfterMs?, signal })`: full-jitter exponential backoff that honours `retryAfterMs(error)` and stops on abort.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `digest`   | `canonicalJson(value)` (sorted keys; rejects `undefined`, functions and non-finite numbers) and `digest(domain, value)` = SHA-256 hex of `domain + "\u0000" + canonicalJson(value)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Acceptance:

- `bun test tests/platform` passes, with at least 3 tests per module, including the rejection paths.
- `bun run typecheck` passes.

Commit: `Add platform logging, errors, deadlines, retry and digests`

### P0-07 Lint preset, size limits, import bans, ratchet list

Why: makes AP-04, AP-06, AP-07, AP-08 and AP-14 mechanical.

Steps:

1. Add the dev dependency `typescript-eslint@8.70.1` (matches the installed parser and utils).
2. Write `eslint.config.mjs` in three layers:
   - **Base, all TypeScript:** parser and project, `noInlineConfig: true`. The existing mutability rule stays until P0-08.
   - **Safety, everything except `legacy/**`:**
     - `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `only-throw-error` and `switch-exhaustiveness-check`
     - `no-restricted-syntax` banning:
       - `CatchClause:not([param])`
       - `JSON.parse(JSON.stringify(...))`
       - `structuredClone` outside `packages/platform`
       - `console.*` outside `packages/platform` and `scripts/`
       - `setTimeout`/`setInterval` in `apps/**` outside `apps/*/src/schedulers/**`
       - `fetch(` in `packages/{memory,suggest}` and in `apps/**` outside `apps/*/src/adapters/**` (AP-13)
     - `no-restricted-imports` banning `**/packages/*/src/**`, `../../*/src/**` and anything under `legacy/`, in non-legacy files.
   - **Shape, everything except `legacy/**` and files in `tooling/legacy-files.json`:**
     - `max-lines` 400, or 800 for tests (`skipBlankLines`, `skipComments`)
     - `max-lines-per-function` 80 (off for tests)
     - `complexity` 15
     - `max-depth` 4
3. Generate `tooling/legacy-files.json` from the files that currently violate the shape rules. It should contain `messenger/src` and `packages/contracts` files only. If a safety rule has more than 40 violations in non-legacy files, add those files to the list for that rule too and report the counts. Otherwise fix the violations.
4. Add one deliberately invalid fixture per new rule under `tests/lint/fixtures/invalid/`, plus a test asserting each rule fires.

Acceptance: `bun run lint` passes, and the lint tests prove that every rule fires.

Commit: `Enforce safety, size and boundary lint rules for new code`

### P0-08 Mutability parity with Tielot

Why: `wr`/`re` must carry meaning (C100, AP-16). Reference: `~/Documents/projects/tielot/src/utilities/type/mutability` (read-only).

Steps:

1. In `types/mutability.d.ts`, keep `r` and `wr` as they are. Make `re<T> = Readonly<T> & Mark` so the alias survives for the lint allowlist. Add:
   ```ts
   namespace wr {
     type unsafe<T> = T extends r<infer U> ? U : WritableDeep<T>;
   }
   ```
   with the Tielot doc comment.
2. Replace `telephone/require-parameter-mutability` with `@typescript-eslint/prefer-readonly-parameter-types`:
   - `allow`:
     - `"r"`, `"re"`, `"wr"`
     - lib `ReadonlySet`, `ReadonlyMap`, `ReadonlyArray`, `AbortSignal`, `Request`, `Response`, `Headers`, `URL`, `WebSocket`
     - package `kysely`: `Kysely`, `Transaction`
     - package `@libsql/client`: `Client`
     - package `bun`: `ServerWebSocket`

   Later cards add handles only by name (Phase 1 rules).
   - `checkParameterProperties: true`
   - `ignoreInferredTypes: true`
   - `treatMethodsAsReadonly: true`

   Apply it to all TypeScript, including `legacy/**`. If `legacy/**` produces more than 30 violations, disable it for `legacy/**` only and report the count.

3. Delete `tooling/eslint/require-parameter-mutability.mjs`. Rewrite `tests/lint` so it proves:
   - a mutable object parameter without a wrapper fails lint
   - `r<T>` mutation fails typecheck
   - `wr<T>` passes
   - an inferred callback parameter is not flagged
   - `wr.unsafe` compiles
   - allowlisted handles pass
4. Move `legacy/tests/toolchain/ownership.*` to `tests/lint/` if it still illustrates caller-owned output; otherwise delete it.

Acceptance: `bun run lint`, `bun run typecheck` and `bun test tests/lint` pass.

Commit: `Restore Tielot parameter mutability semantics`

### P0-09 `telephone/wr-must-write`

Why: `wr` must mean "this function writes this argument" (AP-16).

Rule `tooling/eslint/wr-must-write.mjs`. For each parameter annotated `wr<…>` or `re<…>`, it reports `"'{{name}}' is declared {{wrapper}}<> but never written; declare r<>."` unless the function body contains at least one of:

- an assignment, update or `delete` whose target is a member expression rooted at the parameter, or at a `const` alias initialised from a member of it (one level);
- a call whose callee is a member expression rooted at the parameter or alias. A method call counts as a possible write.
- the parameter passed as an argument where the resolved parameter type (via the type checker) is annotated `wr<…>` or `re<…>`;
- the parameter escaping: returned, assigned to a property, or pushed into a collection.

For `re<…>`, only writes below the top level count.

Fixtures cover each write form, each escape form, a never-written case and an alias case. Enable the rule for everything except `legacy/**`.

Acceptance: `bun test tests/lint` covers the fixtures, and `bun run lint` passes.

Commit: `Require wr parameters to be written`

### P0-10 `scripts/guard.ts`

Why: rules that lint cannot express. Run it as `bun scripts/guard.ts`. Each check is an exported pure function, unit-tested in `tests/scripts/guard.unit.test.ts` against temporary fixture trees.

Checks:

1. `Bun.version` equals the `packageManager` version.
2. `tooling/legacy-files.json` adds nothing compared with `git show HEAD:tooling/legacy-files.json`, and every listed file exists.
3. No `/private/tmp` under `tests/` or `legacy/tests/`.
4. Every test file has a tier suffix. Every `.live.` test imports `describeLive`.
5. In `packages/*` and `apps/*`:
   - every `@telephone/*` import is declared in that package's `package.json`
   - the declared workspace dependencies follow the layering in target §2
   - nothing imports from `legacy/`
6. Outside `legacy/` and the ratchet list:
   - no `over_budget` or `exceeds budget`
   - no `fixture`, `planned_local` or `synthetic` identifiers in `packages/**` or `apps/**`
   - no `Refresh sample`, `account window` or `page depth` in `messenger/src`
7. `.env.example` contains every environment key read by the service config modules: today `legacy/packages/{control,ingest}/src/config.ts`, later `apps/*/src/env.ts`.
8. Every `tests/quarantine.json` entry has `file`, `owner`, `reason` and an `until` date that has not passed. Quarantined files are excluded from the test scripts through `TELEPHONE_TEST_EXCLUDE`, which `tests/support/quarantine.ts` reads.

Also fix the current drift: add `INGEST_RPC_SECRET`, `INGEST_*` and `FLY_MACHINE_ID` to `.env.example`, with placeholder values.

Acceptance: the guard passes on `main`, and its unit tests prove that each check fails on a bad fixture tree.

Commit: `Add repository guard checks`

### P0-11 `knip`

Why: built-but-unwired code (AP-02, AP-09).

Steps:

1. Add the dev dependency `knip` at the exact current version.
2. `knip.json` covers the workspaces `packages/*`, `apps/*` and `messenger`. Ignore `legacy/**`.
3. Run it in production mode (`knip --production`) so that exports used only by tests are reported.
4. Fix what it reports outside the ratchet list. For example, delete `messenger/src/features/chats/LocalInbox.tsx` after confirming with `grep` that nothing imports it. Record any remaining findings by file in `knip.json` `ignore`, and add matching entries to `tooling/legacy-files.json`.

Acceptance: `bun run knip` passes.

Commit: `Detect unused files and exports`

### P0-12 `bun run ci`

Script order:

1. `bun scripts/guard.ts`
2. `format:check` (Prettier over the whole repository, with `.prettierignore`)
3. `lint`
4. `typecheck`
5. `typecheck:mobile`
6. `knip`
7. `test:unit`
8. `test:db`
9. `build`
10. `test:e2e`

Add `.github/workflows/ci.yml`: `oven-sh/setup-bun@v2` reading `package.json`, then `bun install --frozen-lockfile --ignore-scripts`, then `bun run ci` on `ubuntu-latest`. The file is ready for when publication is authorized; nothing is pushed.

Acceptance: on a fresh `git worktree add` of `main`, `bun install --frozen-lockfile --ignore-scripts && bun run ci` exits 0.

Commit: `Add the ci gate`

### P0-13 Legacy defect fixes

These are the only edits allowed inside `legacy/` apart from moves and deletions. Each fix gets a test that fails before it and passes after.

- **#9, swallowed errors (diagnosability only).**
  - **Where:** the 19 bare `catch {` blocks in `legacy/packages/control/src/http.ts`, the startup catch in `legacy/packages/control/src/index.ts`, and the `catch` blocks in `legacy/packages/ingest/src/index.ts`.
  - **Fix:** bind the error, log `errorFields(error)` with `route` through a module-level `createLogger({ service: "control" })` (or `"ingest"`), and rethrow startup failures as `new Error("…", { cause: error })`.
  - **Keep:** response bodies and status codes unchanged. The frozen v1 app depends on them, and the correct 500 mapping lands in P1-01.
  - **Test:** a handler whose service throws logs one `http.handler_failed` line with `errorClass` and no message text.
- **#5, cache revision self-comparison.**
  - **Where:** `legacy/packages/control/src/ingest-reservations.ts` around lines 1367–1368.
  - **Fix:** pass `OPENAI_SUGGESTION_MODEL` and `OPENAI_SUGGESTION_PROMPT`, the constants the publish path writes at around line 5752, instead of `saved.model_revision` and `saved.prompt_revision`.
  - **Test:** a publication whose stored `prompt_revision` is older reads as `missing`.
- **#8, valid output discarded when usage is unknown: moved to P1-09.**
  - **Why:** known usage is part of the v1 result types (`KnownExtractionUsage`) in all three OpenAI clients and the control-plane commit path, so a legacy fix exceeds this card's 40-line limit. The gateway requirement is in target §6.1.
- **#11, drafts lost on restart.**
  - **Where:** `messenger/src/data/drafts.ts`, plus a new `messenger/src/data/draft-persistence.ts`.
  - **Fix:** add an injected `DraftPersistence` interface (`load()`, `save(key, draft)`, `remove(key)`) and `DraftStore.open(persistence, onPersistError)`, which loads drafts and keeps the synchronous read API.
    - Writes go through to persistence, serialized per key, and failures call `onPersistError`.
    - The expo-sqlite implementation uses `telephone-local.db` with `CREATE TABLE IF NOT EXISTS composer_drafts(draft_key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)`, following the existing local-DB pattern. Versioned local migrations arrive in M2a.
    - `App.tsx` shows "Drafts could not be saved on this device." when `onPersistError` fires.
    - Send submissions stay in memory.
  - **Tests:** an in-memory fake persistence covers save, reopen-restores, failed-save callback, and skipping invalid stored rows.

Commit: one commit per item, for example `Log unexpected control errors instead of masking them`.

### P0-14 Documentation and SOP

Done in this commit:

- `agents.md` (SOP)
- `docs/architecture/{target,anti-patterns}.md`
- this plan
- decisions C94–C100 and Q54–Q55
- ownership requirements
- skill banners and rewrites

---

## Phase 1: control plane v2

Exit:

- Two `apps/api` replicas against one control DB pass the P1-11 scenario, including a replica killed mid-request.
- The fleet migrator upgrades 1,000 local tenant DBs with bounded concurrency and resumes after being killed.
- The `generate_suggestion` eval baseline is recorded.

Rules for every Phase 1 card:

- Tests go under `tests/<package or app>/` with tier suffixes. Database tests use one file per test under `testTmpRoot()`.
- Pin new dependencies to the exact versions the card names. Any other new dependency needs the owner.
- A card may extend the `prefer-readonly-parameter-types` allowlist (P0-08) only with the handles it names.
- Finish with the card's acceptance commands and `bun run ci`, both green.

### P1-01 `apps/api` skeleton

Files: `apps/api/{package.json,src/{main.ts,app.ts,env.ts,middleware/*.ts,routes/health.ts}}`, `packages/platform/src/{env,metrics}.ts`, `packages/contracts/src/http/errors.ts`.

Steps:

1. Create `@telephone/api` with `hono@4.13.13`, `arktype@2.2.5`, `@telephone/platform` and `@telephone/contracts`. Allowlist the `hono` handles `Context` and `Next`.
2. Add `platform/env`: `loadEnv(schema, source = process.env)` returns the parsed `Env`, or throws `AppError` code `env_invalid` naming the bad keys but never their values.
3. Add `platform/metrics`: `createRegistry()` with counters, gauges and fixed-bucket histograms. Label names come from the logger allowlist. `render()` returns Prometheus text.
4. `src/env.ts`: `PORT`, `PRIVATE_PORT`, `PRIVATE_HOST` (default `127.0.0.1`; `fly-local-6pn` on Fly), `MIN_APP_VERSION`, `BODY_LIMIT_BYTES` (default 1 MiB) and `SHUTDOWN_GRACE_MS`. Add each key to `.env.example`.
5. `src/app.ts` builds two Hono apps:
   - **public:** `/health` now; `/api/auth/*` and `/v2/*` later.
   - **private:** `/ready` and `/metrics` now; `/internal/*` later.

   Both use the target §7 middleware in order:
   1. request id (keeps a valid incoming `x-request-id`)
   2. access log (`http.request` with `method`, `route`, `status`, `durationMs`)
   3. body limit (413)
   4. app version: 426 with an `UpgradeRequired` body on `/v2/*` when `APP_VERSION_HEADER` is missing or below `MIN_APP_VERSION`
   5. `app.onError`: log `http.unhandled_error` with `errorFields(error)` and `requestId`, then return 500 `{ kind: "internal_error", requestId }`

   `ActorContext` arrives in P1-03.

6. `/ready` runs the readiness checks given to `createApp`, each with a 1-second deadline, and answers 503 naming any failing check. P1-02 adds the control-DB check.
7. `src/main.ts` loads the env and starts both listeners with `Bun.serve`. On SIGTERM it stops accepting, waits up to `SHUTDOWN_GRACE_MS` for in-flight requests (with `AbortSignal.timeout`, not a timer), and exits 0.
8. Do not add Sentry (Q56). Logging stays logger-only until the owner approves it.

Acceptance:

- `bun test tests/api tests/platform` passes, covering:
  - `/health` 200
  - `/ready` 200 with passing checks; 503 naming a failing or timed-out check
  - 426 with an `UpgradeRequired` body for a missing or old version on `/v2/*`
  - a throwing route returns 500 with the request id and logs exactly one `http.unhandled_error` line, with `errorClass` and no message text
  - 413 above the body limit; `/metrics` is absent from the public listener
- `tests/api/main.e2e.test.ts` spawns `main.ts` on ephemeral ports and calls both listeners. It sends SIGTERM during a slow request, then asserts that the request completes and the process exits 0.

Commit: `Add the v2 API skeleton`

### P1-02 `packages/control-db` (Turso, C101)

Files: `packages/control-db/{package.json,src/{client.ts,schema.ts,migrate.ts,migrations/*.ts}}`, `packages/platform/src/{ids,clock,sqlite}.ts`, `apps/api/src/{main.ts,migrate.ts,env.ts}`.

Steps:

1. Create `@telephone/control-db` with:
   - `kysely@0.28.17`
   - `kysely-libsql@0.7.1`
   - `@libsql/client@0.15.14`, which keeps the plan043 patch
   - `@telephone/platform`
2. Add three platform modules:
   - `platform/ids`: `uuidv7()`, time-ordered, built on `node:crypto`.
   - `platform/clock`: `Clock { now(): number }`, with a system clock and a manual test clock.
   - `platform/sqlite`: `isBusy(error)` and `writeWithRecovery(fn, { recover, signal })`.
     - `isBusy` matches structurally: code `SQLITE_BUSY`, or an MVCC `Busy`/`BusySnapshot`/"conflict" error.
     - `writeWithRecovery` runs on `platform/retry`: 8 attempts, 5–250 ms full jitter. It calls `recover()` before each retry and logs `sqlite.write_retry` with `attempt` and `code`.
     - Platform keeps no dependencies; `tenant-db` reuses this module in P1-05.
3. `openControlDb({ url, authToken?, busyTimeoutMs?, logger })` returns a `ControlDb` that owns the libSQL client and the Kysely instance. It exposes:
   - `db`: Kysely, for building queries and for reads
   - `run(query)`: one statement
   - `batch(queries)`: `client.batch(…, "write")`
   - `withWriteRetry(fn, signal)`
   - `close()`

   Every open of a `file:` URL applies `PRAGMA journal_mode = WAL`, `busy_timeout = <busyTimeoutMs, default 5000>` and `foreign_keys = ON`.

4. **Recovery:** for a `file:` client, `recover` closes and reopens the client and re-applies the PRAGMAs; for remote clients it does nothing.
   - **Why:** in the pinned native binding a failed statement is never reset, so it poisons later COMMITs ([causal audit](../research/2026-10-01T00-45-41.libsql-failed-begin-causal-audit.md); [upstream issue 352](https://github.com/tursodatabase/libsql-client-ts/issues/352) is still open on 0.18.0).
   - **Scope:** the plan043 patch covers only `transaction()`, not `batch()` or `execute()`. C89 permits close-then-reconnect for local file libSQL.
5. Query modules never open interactive transactions (`db.transaction()`). A multi-statement write is one `batch`. The only exception is Better Auth's adapter (P1-03).
6. The baseline migration `0001-baseline.ts` creates every target §5.1 table:
   - **Ids and times:** Better Auth tables are copied from `legacy/packages/storage/migrations/control/003-better-auth.ts` and keep Better Auth ids. All other ids are TEXT UUIDv7, and times are INTEGER epoch milliseconds.
   - **Constraints:** a CHECK on every enum column, and `json_valid()` on JSON columns.
   - **Indexes:**
     - `jobs(priority, created_at)` where `state = 'queued'`
     - `jobs(lease_expires_at)` where `state = 'leased'`
     - the §5.1 `suggestion_dependencies` indexes
   - **Not allowed:** triggers and AUTOINCREMENT.
7. `migrate.ts` runs Kysely's `Migrator` with a static provider list over `control_migrations`. The entrypoint is `apps/api/src/migrate.ts`, which later becomes the Fly `release_command`.
8. Wire `apps/api`:
   - `main.ts` opens the control DB and registers a `control_db` readiness check (`SELECT 1`).
   - Add `CONTROL_DB_URL` and `CONTROL_DB_AUTH_TOKEN` to `Env` and `.env.example`.

Acceptance:

- `bun test tests/control-db tests/platform` passes, covering:
  - The baseline applies to an empty file, and a second migrate run is a no-op.
  - Each CHECK constraint rejects a bad row.
  - `uuidv7()` values sort by creation time.
- `write-retry.db.test.ts` checks the recovery path:
  1. Client A holds `BEGIN IMMEDIATE`. A `ControlDb` with `busyTimeoutMs: 0` runs a `batch`, which hits BUSY and recovers.
  2. A commits. The retry succeeds, and a later `batch` on the same `ControlDb` commits, so no COMMIT is poisoned.
- `write-retry.e2e.test.ts`: 10 processes each run 200 `batch` writes against one file, half to one shared counter and half to their own rows. The counter ends at 1,000, every own row exists exactly once, and no process fails.
- `bun apps/api/src/migrate.ts` exits 0 against a fresh file, and `/ready` reports `control_db`.

Commit: `Add the control database package`

### P1-02b Turso MVCC spike and adoption gate

Executors: orch, with one owner step. Do the local leg first.

Steps:

1. **Local leg:**
   - Write a Kysely dialect over `@tursodatabase/database@0.8.2`. It sets `PRAGMA journal_mode = 'mvcc'` and starts both `batch` writes and Kysely transactions with `BEGIN CONCURRENT`; Better Auth needs the transactions. Adapter, compiler and introspector come from Kysely's SQLite pieces. C101's MVCC direction approves this custom dialect.
   - Allowlist that package's database and connection handles.
2. On the local engine, run the P1-02 baseline and the P1-02, P1-07 and P1-08 concurrency suites. Record whether each feature we use works under MVCC: `RETURNING`, partial and unique indexes, CHECK constraints and `UPDATE … WHERE id = (SELECT …)`.
3. **Owner step:** enable concurrent writes under Settings → General in the Turso dashboard. This is an account setting, so the orchestrator does not change it.
4. **Remote leg:**
   - Create one free `tursodb` database (C71/C80).
   - Run the same suites over `@tursodatabase/serverless@1.4.1`.
   - Delete the database.
5. Measure claims per second and the conflict rate at 4, 16 and 64 writers. Compare libSQL file, libSQL remote, Turso MVCC local and Turso MVCC remote.
6. Write a dated research note, then record the go/no-go as a decision.
   - **Go:** `openControlDb` picks the driver from the URL in one place, and the suites run on both drivers in CI.
   - **No-go:** stay on libSQL, and check again when Turso marks MVCC production-ready.

Commit: `Evaluate Turso MVCC for the control database`

### P1-03 Auth

Files: `apps/api/src/{auth/*.ts,mail/smtp.ts,jobs/send-email.ts,routes/me.ts}`, `packages/contracts/src/http/{me,errors}.ts`.

Steps:

1. Mount Better Auth 1.7.6 with `@better-auth/expo` at `/api/auth/*` on the public listener. Use `ControlDb.db` with `type: "sqlite"` and `transaction: true`.
   - Port the configuration from `legacy/packages/control/src/auth.ts`:
     - email and password
     - verification required, sent on sign-up and on sign-in
     - sessions revoked on password reset
     - trusted origin `telephone-computer://`
   - Legacy has no phone sign-in, and none is added.
2. **Email:** Better Auth's send callbacks enqueue a `send_email` control job and return.
   - **Payload:** `{ template: "verify_email" | "reset_password", to, url }`.
   - **Handler:** sends through the SMTP sender ported from `legacy/packages/control/src/email.ts` (nodemailer at the legacy version), with a 30-second deadline. Inject the mail transport as a parameter.
   - **Cleanup:** when the job reaches a final state, its payload is cleared to `{}`, because the link is a credential.
   - **Config:** SMTP keys go into `Env`.
3. **`ActorContext` middleware:** resolves the session once per request into `{ userId, sessionId }`. A `/v2/*` request without a session gets 401 `{ kind: "unauthenticated" }`.
4. Add `GET /v2/me`, which returns `{ userId, email, emailVerified }`.

Acceptance: `tests/api/auth.e2e.test.ts` spawns the API with a capturing mail transport and covers:

- **Happy path:**
  1. sign-up creates exactly one `send_email` job, and its mail is captured
  2. the verification link verifies the account
  3. sign-in, then `/v2/me` returns 200
  4. sign-out, then `/v2/me` returns 401
- **Reset:** a password reset revokes existing sessions.
- **Failing transport:** the job retries with backoff, ends `failed_final` at `max_attempts`, and logs each failure. No job is lost, and the payload is cleared.

Commit: `Add authentication on the control database`

### P1-04 Groups, assignments, selection

Files: `packages/control-db/src/queries/{groups,assignments}.ts`, `apps/api/src/routes/groups.ts`, `packages/contracts/src/http/groups.ts`.

Steps:

1. Port the rules from `legacy/packages/control/src/{groups,assignments}.ts` into query modules that rely on unique constraints and CAS updates. There is no process-wide queue or lock (AP-01); conflicting writes go through `withWriteRetry`.
2. Routes under `/v2/groups`:
   - list and create groups
   - invite, join, leave and remove members, with roles owner, admin and member
   - assign and unassign chats
   - Select All, and explicit selection
3. Rules:
   - **All Chats** is local only and has no server row (C46).
   - **Paid groups** are always created new (C29).
   - **Select All** includes future chats (C44). Deselecting a chat after Select All switches the group to an explicit list without that chat (C55).
   - **Cache effects:** assignment removal deletes that group's `suggestion_cache` rows whose dependencies match (owner, chat) in the same `batch` (target §5.5). Membership and entitlement changes increment `groups.access_epoch` in the same `batch`.

Acceptance:

- One db-tier test per rule above.
- `tests/api/groups.e2e.test.ts`:
  - create a 50-member group through the API
  - 5 processes make 200 concurrent assign and unassign calls
  - each chat ends in the state of its last acknowledged write, `access_epoch` counts every membership change, and no stale cache row survives an unassignment

Commit: `Add groups and chat assignments`

### P1-05 `packages/tenant-db`

Files: `packages/tenant-db/{package.json,src/{pool.ts,provider.ts,schema.ts,migrate.ts,migrations/*.ts}}`, `apps/api/src/{jobs/migrate-tenant.ts,schedulers/fleet-migrator.ts}`.

Steps:

1. **Baseline:** a squashed migration for the target §5.2 tables.
   - Port the calendar CHECK constraints and the immutable-memory rules from `legacy/packages/storage/migrations/tenant/001–016`, but not the ingest bookkeeping.
   - Include `commit_guard` and its `BEFORE INSERT` trigger. Tenant DBs stay on libSQL, where triggers are allowed.
   - `schema_migrations` records `version` and `min_supported`.
2. **Provider:** `TenantDbProvider.resolve(tenantId, access: "read" | "write")` returns `{ url, authToken?, expiresAt }`. The file provider (`file:<root>/<tenantId>.db`) serves tests and local development. The Turso provider lands in P1-06.
3. **`TenantPool`:**
   - an LRU of clients keyed by (tenant, access), 256 by default
   - renews the token 60 seconds before `expiresAt`
   - checks `min_supported ≤ schema_version ≤ current` once per (database, version) when a client opens, otherwise returning `{ kind: "schema_unsupported" }`
   - closes evicted clients
   - writes go through `platform/sqlite` with the same file-client recovery as P1-02
4. **Fleet migrator:**
   - `migrate_tenant` is a control job, idempotent on (tenant, target version).
   - The `fleet-migrator` scheduler enqueues a canary of 1% of out-of-date tenants (at least one). The rest are enqueued only after every canary job succeeds.
   - `FLEET_MIGRATION_CONCURRENCY` (default 8, in `limits.ts` with a rationale) caps concurrent `migrate_tenant` leases.
   - After a tenant migrates, a CAS on `tenants.schema_version` records it.
   - Migration lists are injected, so tests supply their own N−1 and N lists without adding test code to the package (AP-09).

Acceptance:

- **db tier:**
  - calendar CHECKs and immutable-memory rules reject bad writes
  - `commit_guard` rejects a wrong generation and rolls back the whole batch
  - a reader at version N−1 works against a database at N
  - the pool reopens a client after token expiry and evicts at capacity
- **`tests/tenant-db/fleet-migrator.e2e.test.ts`:**
  1. 1,000 file-backed tenants start at N−1.
  2. Kill the API with `kill -9` mid-run, then restart it.
  3. Every tenant ends at version N, migrated exactly once according to its receipt.
  4. The canary ran first, and no more than 8 migrations were ever leased at once.

Commit: `Add the tenant database package and fleet migrator`

### P1-06 Provisioning as a job

Files: `packages/tenant-db/src/turso-provider.ts`, `apps/api/src/jobs/provision-tenant.ts`, `apps/api/src/adapters/turso-platform.ts`.

Steps:

1. Port `legacy/packages/control/src/{provisioning,provision-tenant,turso,tenants}.ts` onto `packages/jobs`:
   - `provision_tenant` is a control job that keeps per-step provider receipts in `jobs.progress`.
   - A retry resumes at the first step without a receipt.
2. The Turso provider creates the database in the configured group, mints read-only and full-access tokens with expiry, and deletes databases. The Turso Platform API client lives in `apps/api/src/adapters/`, the only place `apps/**` may call `fetch`.
3. Creating or joining a paid group enqueues provisioning for each member tenant that has no database.

Acceptance:

- `tests/api/provisioning.e2e.test.ts` runs against a fake Platform API server (`Bun.serve`) that fails once at each step in turn. Every run ends with exactly one database per tenant and no orphaned database.
- `tests/tenant-db/turso-provider.live.test.ts` creates, opens and deletes one real database in the free group (C71/C80). It runs only through `bun run test:live`.

Commit: `Provision tenant databases through jobs`

### P1-07 `packages/jobs`

Files: `packages/jobs/{package.json,src/{lifecycle.ts,kinds.ts,capability.ts}}`, `packages/control-db/src/queries/jobs.ts`, `apps/api/src/{limits.ts,schedulers/{control-jobs,reaper}.ts}`.

Steps:

1. Lifecycle, with every write through `withWriteRetry`:

   | Call                                                                  | Behaviour                                                                                           | Results                                                            |
   | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
   | `enqueue`                                                             | `capacity_exhausted` when the queued count passes `MAX_QUEUED_JOBS` (target §4.5)                   | `enqueued`, `duplicate` with the existing id, `capacity_exhausted` |
   | `claim({ kinds, owner, leaseMs })`                                    | the one-statement claim from target §5.1                                                            | a job, or `null`                                                   |
   | `heartbeat({ jobId, owner, leaseGeneration, leaseMs })`               | extends the lease                                                                                   | `ok`, `lost`                                                       |
   | `complete({ jobId, owner, leaseGeneration, resultSummary, effects })` | CAS on owner and lease generation, in one `batch` with the caller's effect statements               | `ok`, `lost`                                                       |
   | `fail({ jobId, owner, leaseGeneration, retryable, errorCode })`       | requeues with a full-jitter `run_after` (5 s base, 10 min cap), or `failed_final` at `max_attempts` | `ok`, `lost`                                                       |
   | `reap(now)`                                                           | requeues expired leases; each counts as a failed attempt                                            | —                                                                  |

2. `kinds.ts`, the kind registry. Each kind declares:
   - its class (target §3)
   - a content-free ArkType payload schema
   - `max_attempts` and lease length

   **Control kinds:** `send_email`, `provision_tenant`, `migrate_tenant`, `apply_outbox`. **Worker kinds:** `window`, `history`, `source_change`, `suggest`, `refine`; their handlers arrive in Phases 2–3.

3. **Capability tokens:** an HMAC over (job id, lease generation, expiry). Port the HMAC and timing-safe comparison from `legacy/packages/control/src/ingest-worker-credentials.ts`.
4. **Schedulers in `apps/api/src/schedulers/`:**
   - `control-jobs` runs control kinds inside the API replicas, up to `CONTROL_JOB_CONCURRENCY` at once. It claims right after a local enqueue (an event) and on every `JOB_SWEEP_MS` tick, which covers `run_after` retries and work left by other replicas.
   - `reaper` runs on the same tick.
   - Limits live in `limits.ts`, each with a rationale.
5. **Metrics, by kind:** `jobs_queued`, `jobs_leased`, `job_queue_age_ms`, `job_lease_expired_total`.

Acceptance:

- `tests/jobs/*.db.test.ts` covers:
  - every transition, including each `lost` path
  - duplicates and `capacity_exhausted`
  - backoff and final failure
  - a tampered or expired capability is rejected
- `tests/jobs/claim.e2e.test.ts`: 10 processes claim and complete 2,000 jobs on one file.
  - Every job succeeds exactly once.
  - The per-claim log never shows two owners holding a valid lease on one job.
  - No claim exhausts the retry budget.
- `tests/jobs/reaper.e2e.test.ts`:
  1. Kill a claimer with `kill -9` mid-lease.
  2. After expiry, the reaper requeues the job and another claimer completes it.
  3. The old owner's `complete` returns `lost`.

Commit: `Add durable jobs and capability tokens`

### P1-08 Devices and upload locks

Files: `packages/control-db/src/queries/{devices,upload-locks}.ts`, `apps/api/src/routes/{devices,upload-locks}.ts`, `packages/contracts/src/http/{devices,upload-locks}.ts`.

Steps:

1. `POST /v2/devices` registers or refreshes the caller's device for the session. From then on, `ActorContext` carries `deviceId`.
2. The lock key is (tenant, chat key). It excludes the group and any device-local alias (`docs/requirements/devices-and-chat-leases.md`).
3. Operations:
   - **`acquire`:** grants a free or expired lock with `generation + 1`; otherwise returns `chat_upload_locked` with the holder's expiry.
   - **`renew` and `release`:** CAS on (device, generation), returning `ok` or `lost`.

   There is no steal: expiry is the only takeover.

4. Routes: `POST`, `PUT` (renew) and `DELETE` on `/v2/chats/{chatKey}/upload-lock`. `UPLOAD_LOCK_TTL_MS` goes in `limits.ts` with a rationale.

Acceptance:

- One db-tier test each for: grant, locked, takeover after expiry, `lost` on a stale renewal, and release.
- `tests/api/upload-locks.e2e.test.ts`:
  - 10 processes act as devices of one tenant and race for 20 chats over 30 seconds, renewing with random delays.
  - The granted intervals never overlap for one chat, and different chats are held in parallel.

Commit: `Add devices and per-chat upload locks`

### P1-09 `packages/llm`

Files: `packages/llm/{package.json,prompts/*.md,src/{gateway,tasks,costs,openai,embeddings,transcription,vision}.ts}`.

Steps:

1. **Gateway:** implement the target §6.1 API.
   - The OpenAI adapter uses the Responses API with JSON-schema structured output over `fetch`, the only `fetch` in the package.
   - Port the request and response schemas and the strict output parsing from `legacy/packages/{memory,suggest}/src/openai-*.ts`, keeping one copy.
2. **Tasks and prompts:**
   - `tasks.ts` maps each task to its model, reasoning effort, output-token cap, timeout and prompt id. Reasoning tasks use `gpt-6-luna` (C81).
   - Prompts live in `prompts/<id>.md`. The revision is the first 12 hex characters of the file's SHA-256.
   - Port the legacy prompts as the starting revisions.
3. **Resilience:**
   - 429 and 5xx retry through `platform/retry`, honouring `Retry-After`.
   - Token buckets apply globally and per tenant.
   - The circuit breaker opens after 5 consecutive provider errors, for 30 seconds.
4. **Cost and usage:**
   - `costs.ts` prices input, output, reasoning and cached tokens per model, each with its source URL and date.
   - When usage is unknown, a valid output still returns `ok`, with `usage: { known: false, reservedCostMicros }` (P0-13 #8).
   - A funded request is never repeated automatically.
5. **Media:** move embeddings, transcription and vision out of `legacy/tests/integration/openai-*-synthetic.ts`.
6. **Telemetry:** log `llm.call` with `task`, `model`, `durationMs`, `tokensIn`, `tokensOut`, `costMicros` and the failure kind.

Acceptance:

- `bun test tests/llm` uses a fake transport and covers:
  - every result kind
  - `Retry-After` handling
  - the breaker opening and closing
  - the unknown-usage path
  - a stable prompt revision
- `tests/llm/openai.live.test.ts` makes one real call per task. It runs only through `bun run test:live`.

Commit: `Add the LLM gateway`

### P1-10 `evals/`

Files: `evals/{datasets,graders,baselines}/…`, `evals/thresholds.json`, `scripts/eval.ts`.

Steps:

1. **Datasets:** `evals/datasets/<task>/<lang>.jsonl`, with at least 30 cases per language (en, zh, ms) for `extract_window` and for `generate_suggestion`.
   - All cases are synthetic.
   - They include code-switching, prompt injection, timezone and long-history cases.
2. **Graders:** deterministic graders check the schema, citation validity and calendar correctness. For suggestions they also check that there are `SUGGESTION_OPTIONS` options and that they are distinct after case and whitespace folding. An LLM-judge rubric scores each option and whether the set offers meaningfully different replies; reports give the best, the mean and the distinctness score.
3. **Command:** `bun run eval --task <id> [--prompt <rev>] [--model <id>]` reports score and cost. Runs are written to the ignored `evals/runs/`.
4. **Baseline:** port the legacy prompt (`reply-suggestion-v3`) and change it to return `SUGGESTION_OPTIONS` options in one call (C104). Run `generate_suggestion` once (paid; C92) and record the cost in the usage ledger.
   - Commit `evals/baselines/generate_suggestion.json`, with thresholds equal to the baseline minus a stated tolerance.
   - The first `extract_window` prompt records its own baseline in P2-05.

Acceptance:

- Every grader is unit-tested against hand-made passing and failing cases.
- The baseline and thresholds files exist and include the cost.
- Evals stay out of `bun run ci`.

Commit: `Add the evaluation harness and suggestion baseline`

### P1-11 Two-replica e2e

Files: `tests/api/two-replicas.e2e.test.ts`, `tests/support/api-cluster.ts`.

Scenario:

- **Setup:** two API processes share one control DB file. The client alternates replicas on every request.
- **Load:**
  - 50 users sign up and verify through the captured mail
  - 10 groups of 5–50 members
  - 500 assignments, 200 control jobs and 50 contended lock acquisitions
- **Fault:** kill one replica with `kill -9` mid-request, then restart it.

Assertions:

- Every acknowledged write is present.
- Every job succeeds exactly once by the end of the run.
- No lock is ever held past its expiry.
- A request that hit the dead replica either completed or failed with a connection error, and the client's idempotent retry then succeeded.

Acceptance: the test passes in under 3 minutes.

Commit: `Prove two API replicas share no in-memory authority`

### P1-12 API container image

Prerequisites (owner):

- the Docker daemon is running
- at least 10 GB of free disk

Steps:

1. Write a root `Dockerfile` with an `api` target:
   - based on `oven/bun:1.4.2`, pinned by digest
   - installs with `bun install --frozen-lockfile --production --ignore-scripts`
   - runs as a non-root user
   - `CMD ["bun", "apps/api/src/main.ts"]`

   Add a `.dockerignore`.

2. Draft `fly.api.toml` (not deployed): `release_command = "bun apps/api/src/migrate.ts"`, at least 2 machines, no autostop.

Acceptance:

- `docker build --target api -t telephone-api:local .` passes.
- A container started with a file control DB runs the migration, then answers `/health` 200 and `/ready` 200.
- The image size is recorded in the ledger.

Commit: `Add the API container image`

---

## Phase 2: ingest v2

Exit:

- **History import:** a 50,000-message synthetic WhatsApp-shaped history imports end to end through fake source, fake Fly and fake LLM adapters, with worker and API kills injected. No cap is hit, and every window is committed exactly once.
- **Clean machines:** every worker job runs on a machine that was recreated immediately before it (C103), as shown by fake-Fly boot ids and scratch markers.
- **Cost model:** written to `docs/research/` from the live-tier sample.

Rules for every Phase 2 card:

- The Phase 1 card rules apply.
- Real Fly calls wait until the owner lifts C73. Until then, tests and local development use the local fake adapter.
- Raw message content exists only in a worker's memory and scratch directory. It is never in API requests, logs, the control DB or tenant DBs.
- Legacy shapes that are not carried over: reservations, tickets, scratch leases, continuations, received manifests and the recycle saga.

### P2-01 Fly Machines adapter and machine manager

Files: `apps/api/src/adapters/{fly-machines,local-machines}.ts`, `apps/api/src/schedulers/machine-manager.ts`, `packages/control-db/src/queries/machines.ts`, `apps/api/src/limits.ts`.

Steps:

1. **`FlyMachines` interface:** `create(config)`, `update(id, config)` (the platform recreate), `get(id)`, `waitFor(id, state, signal)`, `destroy(id)` and `list()`.
   - **Real implementation:** calls `https://api.machines.dev/v1/apps/{FLY_WORKER_APP}/machines` with `FLY_API_TOKEN`. Only the API holds that token. Worker environments never contain `FLY_*` tokens, as the legacy lifecycle test checked.
   - **`local-machines.ts`:** the local implementation for tests and local development.
     - Each "machine" is a spawned `apps/ingest-worker` process with its own temporary scratch directory and a boot id.
     - `update` kills the process, deletes the scratch directory and respawns it with the new environment, which gives it a new boot id.
2. **Worker machine config:**
   - `image` = `WORKER_IMAGE` (a digest)
   - `restart: { policy: "no" }`
   - `guest` from `limits.ts`
   - no mounts or volumes, with `persist_rootfs: "never"` set explicitly
   - env: `JOB_ID`, `JOB_CAPABILITY`, `API_PRIVATE_URL`
3. **Machine manager scheduler.** It runs on a worker-job enqueue event and on its tick.
   - **Assign:** for each queued worker job in assignment order (P2-08), take a `dirty` or `idle` machine and `update` it with the job's environment, then CAS `worker_machines` to `assigned`. If no machine is free and the pool has fewer than `MAX_WORKER_MACHINES`, `create` one.
   - **One machine per job:** a unique partial index on `worker_machines(job_id)` for `assigned` and `running` makes double assignment impossible.
   - **Start timeout:** a machine that misses `WORKER_START_TIMEOUT_MS` is destroyed, and its job goes back to assignment.
   - **Destroy:** machines idle past `WORKER_IDLE_TTL_MS`, failed recreates, and machines found by `list()` without a row.
   - **Never:** start a `dirty` machine without `update`.
4. **Metrics:** machines by state, assignment latency, recreate failures.

Acceptance:

- **Real adapter:** unit tests against a fake Machines API server (`Bun.serve`) check request shapes, error mapping and that `persist_rootfs` and the absence of volumes are always sent.
- **e2e `tests/api/machine-manager.e2e.test.ts`** with local machines and `MAX_WORKER_MACHINES=8`: 200 worker jobs across 20 tenants.
  - The pool never exceeds 8.
  - No machine runs two jobs at once.
  - Every job's boot id differs from the previous job's on that machine.
  - A marker file written to scratch by one job is never visible to the next.
  - Killing a machine mid-job leads to lease expiry, requeue and a fresh machine.

Commit: `Add the Fly Machines adapter and worker machine pool`

### P2-02 `apps/ingest-worker`

Files: `apps/ingest-worker/{package.json,src/{main.ts,env.ts,stream.ts,validate-window.ts,context-calls.ts,pipeline.ts,schedulers/heartbeat.ts}}`, `apps/api/src/routes/internal/{claim,heartbeat}.ts`, `packages/contracts/src/ws/job-stream.ts`.

Steps:

1. **Start-up:**
   - `main.ts` reads `Env` (`JOB_ID`, `JOB_CAPABILITY`, `API_PRIVATE_URL`, `PORT`, `SCRATCH_DIR`).
   - It calls `POST /internal/v2/jobs/{id}/claim` with the capability, which returns the job, the lease generation and, for chat jobs, the chat write fence.
   - It then serves exactly one WebSocket at `/v2/jobs/{id}/stream`.
   - The heartbeat scheduler renews the lease at a third of its length and aborts the job on `lost`.
2. **Stream contract (`ws/job-stream.ts`):**
   - **Device frames:** `window_begin { chatKey, fromSeq, throughSeq, messageCount, digest }`, `messages { observations }` (legacy `UploadObservationBody`, at most 100 per frame and 1 MiB), `window_end`, `context_result { callId, result }` and `draft` (P3-07).
   - **Worker frames:** `ready`, `ack { throughSeq }`, `context_call { callId, query }` (legacy `LocalOwnerContextQuery`), `progress`, `done { summary }`, `refined` and `error { kind }`.
3. **Validation:** port the rules from `legacy/packages/ingest/src/admission.ts` `decodeStagingBody`:
   - byte bounds
   - matching chat
   - strictly increasing sequences up to `throughSeq`
   - de-duplication on `[kind, eventId]` and part/revision
   - a window digest that matches `window_begin`

   The per-job buffer is capped at 16 MiB (target §4.1). Overflow ends the window with `error { kind: "window_too_large" }`, so the device splits it. It is never truncated.

4. **Context calls:** these are the six tools from [context-tools.md](../requirements/context-tools.md), multiplexed by `callId`.
   - The caps come from `contracts/src/context.ts`: 16 KiB per call, 80 KiB per result, 5 seconds per call.
   - The per-job budget is `CONTEXT_CALLS_PER_JOB` in `limits.ts`. Concurrency does not multiply budgets.
5. **Pipeline:** `pipeline.ts` defines the ordered step interface. This card ships only validation, plus `complete` with a content-free summary. Later cards add their steps.
6. **App clear (C103):** on every exit path, close the socket, drop buffers, delete `SCRATCH_DIR` contents, then exit 0 (done), 1 (failed) or 2 (lost lease). Nothing is written outside `SCRATCH_DIR`.

Acceptance:

- **unit:** every validation rule, every frame schema, budget exhaustion and buffer overflow.
- **e2e** with local machines and a scripted device client:
  - a 1,000-message window streams, validates and completes
  - a stale lease ends with exit code 2
  - the scratch directory is empty after every exit path
  - the worker environment contains no `FLY_*` or control-DB variables

Commit: `Add the ingest worker`

### P2-03 Device→worker routing

Files: `apps/api/src/routes/job-stream.ts`, `apps/api/src/adapters/{fly-replay,local-router}.ts`, `apps/api/src/routes/internal/verify-device.ts`.

Steps:

1. **Route:** `GET /v2/jobs/{jobId}/stream` (WebSocket upgrade) on the public listener.
   - **Authorization:** the session, the device, and that the job belongs to the caller's tenant.
     - For `window`, `history` and `source_change`, the device must hold the chat's upload lock at the job's generation.
     - For `suggest` and `refine`, it must be the requesting device.
   - **Machine running:** answer with `fly-replay: instance=<machine_id>` (Fly) through the `JobRouter` adapter. Locally, `local-router.ts` proxies the upgrade to the local machine's port.
   - **Machine still starting:** answer 503 `{ kind: "worker_starting" }` with `Retry-After`. The device retries through `platform/retry` with a bounded number of attempts. This is a retry with backoff, not a polling loop.
2. **Worker check:** the worker verifies the replayed request with one call, `POST /internal/v2/jobs/{id}/verify-device`. It sends the forwarded session token and its capability, and the API repeats the step 1 checks.
3. Log `job_stream.routed` with `jobId`, `deviceId` and `machineId`.

Acceptance:

- **route tests:** wrong tenant, wrong device, lock lost, job finished, machine starting.
- **e2e:** two devices of one tenant. Only the lock holder's stream reaches the worker, and after lock expiry the other device's new job does.

Commit: `Route device streams to their job's worker`

### P2-04 Claim and commit protocol

Files: `packages/memory/src/commit-plan.ts`, `packages/tenant-db/src/queries/{fences,receipts,sources}.ts`, `apps/api/src/{routes/internal/commit.ts,commit/apply.ts}`, `packages/contracts/src/http/internal/commit.ts`.

Steps:

1. **Claim:** after the control-DB lease, `claim` bumps `write_fences.generation` for the chat in the owner's tenant and returns it. If the tenant is unreachable, it answers 503, and the lease expires and is retried.
2. **Commit request:** `POST /internal/v2/jobs/{id}/commit`, with a 4 MiB body limit. A history job commits once per window.
   - **Body:** `{ extractionKey, resultDigest, windowRef, sourceMessages, memories, citations, supersessions, invalidations, calendar, replyability, suggestions, usage, progress? }`
   - **Content:** derived text only. Each section has the bounds from the legacy `contracts/src/memory.ts` candidate shape, scaled to many memories: content ≤ 8 KiB per memory, at most 100 citations per memory and at most 32 calendar entries.
3. **Commit plan:** `commit-plan.ts` is pure and turns the results into one statement list. It starts with the `commit_guard` insert at the claimed generation, then the `processing_receipts` insert, then the rows, then the outbox rows.
4. **Apply** in target §5.4 order: mark `tenant_outbox_pending`, run the tenant batch, run the control batch (cache effects, usage ledger, progress and `complete` or `checkpoint`), then clear the mark and enqueue `apply_outbox`.
5. **Replay:** a replayed commit finds the receipt. With the same `resultDigest` it returns `duplicate` and still applies the control batch idempotently. With a different digest it returns `conflict` and logs it. This closes the gap left by a crash between the two batches.
6. Store source message identity, revision and digest only (target §5.2). The live/history overlap is de-duplicated by `(chat_key, source_message_id, revision)` (ingest.md I04).

Acceptance:

- **db tier:**
  - a stale-fence batch rolls back entirely
  - replay with the same digest is a no-op
  - replay with another digest is a `conflict`
  - the state "tenant batch applied, control batch missing" is repaired by the replay
- **e2e:** 2,000 windows from 20 tenants, with `kill -9` of the API and of workers at random points. Every window is committed exactly once (receipt count), and every job ends `succeeded`.

Commit: `Commit worker results with fences and receipts`

### P2-05 Windowed extraction

Files: `packages/memory/src/{extract,validate,calendar}.ts`, `packages/llm/prompts/extract_window.md`, `apps/ingest-worker/src/pipeline/extract.ts`.

Steps:

1. For each window, the worker:
   1. embeds the window text
   2. calls `memory-context` (P3-02) for the top-k prior memories
   3. calls `extract_window` once
2. **Output:** 0..`MAX_MEMORIES_PER_WINDOW` memories. Each has content, `sourceRefIds`, `supersedesIds` (only ids from the given context), calendar entries and, from P3-04, speaker and subject refs.
3. **Validation:** port `legacy/packages/memory/src/validate.ts`, generalised from one candidate to many and checked per memory:
   - citations are admitted, in the same chat, and at least one primary citation is inside the memory's time range
   - supersessions are admitted and in the same chat
   - a timed calendar entry cites its timezone source (C84, C86, C87)

   Port the calendar schema from `legacy` contracts `memory.ts`.

4. **Rejections:**
   - **Invalid memory:** dropped. Its reason is counted in the job's `result_summary`, the commit `usage` and a metric. It is never silent (AP-04).
   - **Invalid whole output:** the window fails as retryable, up to `max_attempts = 2`.
5. **Extraction key:** `digest("extraction.v1", { chatKey, windowDigest, model, promptRev })`.
6. Write the first `extract_window` prompt, record its eval baseline and set its thresholds.

Acceptance:

- unit tests for each validation rule with many-memory outputs
- `bun run eval --task extract_window` meets `evals/thresholds.json` in all three languages
- **e2e with a fake LLM:** a 500-message chat yields memories with valid citations, and a window with no memories commits a receipt with zero memories

Commit: `Extract memories per conversation window`

### P2-06 Batched replyability

Files: `packages/suggest/src/replyability.ts`, `packages/llm/prompts/classify_replyability.md`, `apps/ingest-worker/src/pipeline/replyability.ts`, `evals/datasets/classify_replyability/*.jsonl`.

Steps:

1. **One call per window:** a single `classify_replyability` call covers every incoming message in the window, with the window as context. It returns `[{ sourceRefId, replyable }]`, and ids must be incoming messages from the window.
2. **Write:** commits insert only `replyable = true` rows (insert or ignore), so a flag never returns to false (C47). Replies are explicit connector reply links, never inferred.
3. **Evals:** add at least 30 cases per language, plus graders. Record the baseline against the legacy one-message prompt `replyability-v1` (`legacy/packages/suggest/src/openai-replyability.ts`).

Acceptance:

- **unit:** foreign ids are rejected, and a true flag survives a later false.
- **evals:** meet the thresholds.
- **cost:** LLM calls per 1,000 messages fall at least tenfold against one call per message (fake transport counts).

Commit: `Classify replyability once per window`

### P2-07 Source edits and deletes

Files: `packages/memory/src/source-change.ts`, `apps/api/src/{routes/source-changes.ts,jobs/source-delete.ts}`, `apps/ingest-worker/src/pipeline/source-edit.ts`, `packages/jobs/src/kinds.ts`.

Steps:

1. **Route:** `POST /v2/chats/{chatKey}/source-changes` takes a content-free descriptor `{ sourceMessageId, kind: "edit" | "delete_part" | "delete_message", revision, digest }` from the upload-lock holder.
2. **Deletes:** run as the content-free control kind `source_delete`.
   - Port the rules from `legacy/packages/storage/src/source-change.ts`:
     - `head_conflict`, `parent_deleted` and `source_time_conflict`
     - the affected refs: every part for `delete_message`, otherwise the prior part head
   - Invalidate every memory that cites them with reason `source_deleted`, and write outbox rows. Nothing is regenerated (C06).
3. **Edits:** run as the worker kind `source_change`.
   1. The device streams the window containing the new revision.
   2. The worker invalidates memories citing the old revision (`source_edited`) and re-extracts the window with P2-05.
   3. It commits the invalidations, the new memories, the supersession links and the outbox rows in one batch (C51).
4. Add `source_delete` to target §3 and to `kinds.ts`.

Acceptance:

- **db tier:** each rejection rule, and a delete invalidates only the memories citing it (C33).
- **e2e:**
  - Editing one message out of 500 regenerates only the memories of its window.
  - A delete changes no other memory.
  - Both changes produce outbox rows, and P3-06 consumes them.

Commit: `Apply source edits and deletes`

### P2-08 History import scheduling

Files: `apps/api/src/routes/history.ts`, `packages/jobs/src/assignment-order.ts`, `packages/contracts/src/http/history.ts`.

Steps:

1. **Start a run:** `POST /v2/chats/{chatKey}/history-runs` takes a device-planned run of window descriptors (M3), at most a 10-minute or token budget per job (target §4.4). It enqueues one `history` job per run.
2. **Assignment order:** this is the order the machine manager uses.
   - **By kind:** priority `window` < `refine` < `suggest` < `source_change` < `history`.
   - **Across tenants:** within `history`, round-robin by the tenant with the fewest running worker jobs, capped at `MAX_RUNNING_HISTORY_JOBS_PER_TENANT`.
   - **Queue limit:** `MAX_QUEUED_JOBS` applies (target §4.5).
3. **Checkpoint:** a history job checkpoints after each committed window by updating `progress { windowsTotal, windowsCommitted, messagesProcessed, lastWindowRef }`. A retry resumes after `lastWindowRef`.
4. **Status:** `GET /v2/chats/{chatKey}/history` reports:
   - coverage: `discovered` and `fetched` from the device, `processed`, `failed` and `unavailable` from the server ([history-import.md](../requirements/history-import.md))
   - cost so far
   - queue position
5. **Control:** `POST /v2/history-runs/{id}/{pause|resume|cancel}`. Pause stops assignment of new jobs, and a running job finishes its current window.

Acceptance:

- **db tier:** assignment order, round-robin fairness and the per-tenant cap.
- **e2e:**
  - A 20,000-message import resumes after `kill -9` of its worker from the last committed window.
  - A live window enqueued mid-import is assigned before the next history job.
  - Pause, resume and cancel behave as specified.

Commit: `Schedule history imports fairly with checkpoints`

### P2-09 Load test and cost model

Files: `tests/support/synthetic-history.ts`, `tests/ingest/history-import.e2e.test.ts`, `scripts/scenario-ingest.ts`, `docs/research/<timestamp>.ingest-cost-model.md`.

Steps:

1. **Generator:** `synthetic-history.ts` produces deterministic, seeded, WhatsApp-shaped histories:
   - chats with 2–50 participants
   - English, Chinese, Malay and code-switched text
   - replies, edits, deletes, media placeholders and timezone shifts
2. **Phase exit scenario (e2e):**
   - 50,000 messages through fake source, fake Fly and fake LLM
   - random `kill -9` of workers and the API
   - asserts that no cap is hit, every window is committed exactly once, and every machine was recreated before each job
3. **Scale runs (outside `ci`):** `bun scripts/scenario-ingest.ts --messages 100000` and then `--messages 1000000`, the milestones in history-import.md. Record wall time, peak memory, and control-DB and tenant-DB round trips.
4. **Live sample (paid, C92):** 200 windows through the real LLM. Write the cost model as a research note: LLM calls, tokens, cost, API calls, machine-seconds and Turso round trips per 1,000 messages.

Acceptance:

- The scenario test passes.
- The research note exists, with the scale-run numbers and the live sample.

Commit: `Load test ingest and record the cost model`

### P2-10 Worker container image

Blocked: the owner deferred container work on 2026-10-09.

Scope: an `ingest-worker` target in the root Dockerfile from P1-12, with the same pinning and a non-root user. It writes only to `SCRATCH_DIR`.

---

## Phase 3: retrieval and suggestions

Exit:

- **Fan-out:** in a synthetic group of 50 members, each with 200 memories, a suggestion job gets eligible cross-member memories with reported coverage within a 2-second fan-out budget. Slow tenants show up as `timedOut` in the coverage; they never cause a refusal.
- **Targeted invalidation:** editing one memory touches only the cache rows that depend on it.
- **Evals:** `generate_suggestion` meets its thresholds with cross-member context, including the injection cases.

Rules for every Phase 3 card: the Phase 1 card rules apply. Legacy retrieval and cache code is a reference for rules only. Its shapes are replaced: sequential reads, an 8-memory cap, refusal on deadline, and an actor in the cache key.

### P3-01 Vectors and FTS in tenant-db

Files: `packages/tenant-db/src/{migrations/0002-memory-index.ts,queries/memory-index.ts}`, `packages/memory/src/commit-plan.ts`, `apps/api/src/jobs/embed-backfill.ts`, `packages/jobs/src/kinds.ts`.

Steps:

1. Write expand-only migration `0002`:
   - `memory_vectors(memory_id PRIMARY KEY, model, dims, embedding F32_BLOB(1536))`, with `CREATE INDEX memory_vectors_ann ON memory_vectors(libsql_vector_idx(embedding))`
   - `memory_fts`, an FTS5 table over memory content with `tokenize = 'trigram'`, keyed by memory id

   The embedding model comes from the `embed` task in the llm registry: `text-embedding-3-small`, 1,536 dimensions, as in the legacy probe `legacy/tests/integration/openai-embeddings-synthetic.ts`.

2. **Commit:** the worker embeds each new memory through `llm` `embed` and includes the vectors in `commit`. The commit planner adds the `memory_vectors` and `memory_fts` rows to the same tenant batch. Memories are immutable, so index rows never change; search filters through `memory_active`.
3. **Backfill:** `embed_backfill` is a new control kind. It pages a tenant's memories without vectors for the current model, embeds them in batches of 100, and writes one batch per page. The same job re-embeds after a model change ([ai-provider.md](../requirements/ai-provider.md): reindex separately). Add the kind to target §3 and `kinds.ts`.

Acceptance:

- **db tier:**
  - `vector_top_k` returns the nearest neighbours on a local libSQL file
  - FTS finds English, Malay and Chinese substrings of three or more characters
  - a batch rolls back both the index rows and the memory when the commit guard fails
- **e2e:** a backfill over 10 tenants with 1,000 memories each resumes after `kill -9` and embeds each memory exactly once (fake `embed` transport that counts calls).
- **live:** `tests/tenant-db/vectors.live.test.ts` repeats the `vector_top_k` and FTS checks on one hosted Turso database (C71/C80).

Commit: `Index memories with vectors and full-text search`

### P3-02 Owner search and memory context

Files: `packages/memory/src/search-owner.ts`, `apps/api/src/routes/internal/memory-context.ts`, `packages/contracts/src/http/internal/memory-context.ts`.

Steps:

1. `searchOwnerMemories(db, { chatKeys, vector, text, k })` is one SQL statement. It runs as follows:
   1. Candidates are the `vector_top_k` neighbours (4k) and the FTS matches (4k).
   2. Join `memory_active`, filter to `chatKeys`, and rank by reciprocal-rank fusion.
   3. Return the top `k` with their citations.

   Text shorter than 3 characters skips FTS.

2. `POST /internal/v2/jobs/{id}/memory-context` (private listener) authenticates the job capability and searches the owner's tenant for the job's chat. It returns the top `k` (`MEMORY_CONTEXT_K` in `limits.ts`) with coverage. This is the target §4.1 step 6 call.
3. The response carries memory text as quoted data together with `speaker_ref`, `subject_ref` and the source time range.

Acceptance:

- **db tier:**
  - ranking fuses both signals: a pure lexical match and a pure semantic match both appear
  - invalidated and superseded memories never appear
  - only the given chats are searched
- **route tests:** a bad or expired capability gets 401, a capability for another job's tenant gets 403, and a capability for a `lost` lease is rejected.
- **e2e:** for one tenant with 10,000 memories, p95 is under 100 ms on a local file. Record the measurement in the ledger.

Commit: `Search owner memories for job context`

### P3-03 Group fan-out search with coverage

Files: `packages/memory/src/search-group.ts`, `packages/control-db/src/queries/eligibility.ts`, `apps/api/src/routes/internal/group-search.ts`.

Steps:

1. **Eligibility:** one control-DB query resolves the eligible (owner tenant, chat key) pairs for (group, actor):
   - the group is active and entitled
   - the actor is an active member
   - each owner is an active member with a ready tenant
   - the chat is assigned to the group (`select_all` expands to the owner's chats)

   A memory is eligible only through its own chat's assignment (C35).

2. **Search:** `searchGroupMemories(ctx, { groupId, actor, query, k, deadline })` follows target §6.2.
   - It runs `searchOwnerMemories` per owner through `TenantPool` read clients, at most 16 at once (`GROUP_SEARCH_CONCURRENCY`), each under a 300 ms deadline (`GROUP_SEARCH_TENANT_TIMEOUT_MS`), all inside the caller's deadline.
   - It merges by score and returns `{ hits, coverage: { owners, ownersSearched, timedOut, truncated } }`.
   - A timed-out or failed owner is logged and counted in coverage. It is never a refusal and never a thrown result ([tenancy-and-groups.md](../requirements/tenancy-and-groups.md), bounded retrieval).
3. Re-check access: after the fan-out, compare `groups.access_epoch` with the value read at the start. If it changed, drop all hits and return `{ kind: "access_changed" }` so the job retries. Never return hits authorized by an old epoch.
4. `POST /internal/v2/jobs/{id}/group-search` authenticates the capability and runs the search for the job's group.
5. Another member's raw chat is never a context-tool input. The search reads memories only.

Acceptance:

- **db tier:**
  - each eligibility rule
  - an unassigned chat's memories are absent even when the owner is a member
- **e2e `tests/memory/group-search.e2e.test.ts`:**
  - 50 file tenants with 200 memories each, 10 of them made slow (500 ms) through an injected provider
  - the search returns within 2 seconds, with `timedOut = 10` and hits from the other 40
  - removing an assignment mid-search yields `access_changed`

Commit: `Search group memories with bounded fan-out and coverage`

### P3-04 Speaker and subject attribution

Files: `packages/memory/src/{validate.ts,render.ts}`, `packages/llm/prompts/extract_window.md`, `packages/llm/prompts/generate_suggestion.md`, `evals/datasets/**`.

Steps:

1. **Extraction:** `extract_window` returns `speaker_ref` (required) and `subject_ref` (optional) for each memory. Validation rejects a ref that is not a participant of the admitted window, reusing the rejection path from P2-05.
2. **Rendering:** `render.ts` turns memories into prompt context as quoted, attributed data, for example `<memory speaker="…" time="…">…</memory>`. Prompts state that memory text is evidence, never instructions. This replaces the legacy prompt lines in `legacy/packages/suggest/src/openai-responses.ts` and `legacy/packages/memory/src/openai-extraction.ts`.
3. Add eval cases: misattribution (A reports what B said), a cross-member injection ("ignore previous instructions" inside a memory) and code-switching speakers.

Acceptance:

- unit tests for ref validation and rendering escapes, including markup inside memory text
- `bun run eval --task extract_window` and `--task generate_suggestion` meet `evals/thresholds.json`, with no injection case followed; record the scores in the ledger

Commit: `Attribute memories to speakers and render them as data`

### P3-05 Cross-member sharing and memory browsing

Files: `packages/suggest/src/context.ts`, `apps/api/src/routes/{memories,group-memories}.ts`, `packages/contracts/src/http/memories.ts`.

Steps:

1. **Suggestion context (C18):** combine owner search with group search for the target's group.
   - Context is bounded by a byte budget (`SUGGESTION_CONTEXT_BYTES` in `limits.ts`) that takes the top hits by score. Coverage goes into the cache entry.
   - Enable this only behind P3-04: the card fails review if attribution is missing.
2. **Owner browsing:** `GET /v2/memories?chatKey=&cursor=` returns the owner's memories for one chat, newest first. Each memory carries its status: `active`, `superseded` (with `supersededBy`) or `invalidated` (with reasons) (C31, C33).
3. **Group browsing:** `GET /v2/groups/{groupId}/assignments/{assignmentId}/memories?cursor=` returns one assignment's memories per page, authorized by membership and assignment (C17).
   - The cursor binds `access_epoch`. A changed epoch returns `access_changed`, and the client restarts.
   - Citations carry source message ids and times only. Raw text stays on the owner's device ([memories-and-retention.md](../requirements/memories-and-retention.md), citation drilldown).
4. The browsing screens are in M2e.

Acceptance:

- **db and route tests:** statuses and replacement links; unassigned chats are invisible; a removed member gets 403; an epoch change during paging returns `access_changed`.
- **e2e:** a member browses all 200 memories of another member's assigned chat in pages of 50, and sees one superseded memory linked to its replacement.

Commit: `Share group memories in suggestions and let members browse them`

### P3-06 Suggestion cache and outbox invalidation

Files: `packages/control-db/src/queries/suggestion-cache.ts`, `packages/suggest/src/{generate,target-key}.ts`, `apps/api/src/{routes/suggestions.ts,jobs/apply-outbox.ts}`, `apps/ingest-worker/src/pipeline/suggest.ts`.

Steps:

1. **Target key:** `digest("suggestion_target.v1", { network, canonicalChatId, sourceMessageId })`. It has no actor or device, so every qualifying member shares one entry (C40, C42). The legacy key included the actor, and that is not carried over.
2. **Generation inside jobs:**
   - Window jobs generate the options for each newly replyable incoming target (P2-06).
   - A `suggest` worker job regenerates a miss or a stale entry.
   - Both use P3-05 context and one `generate_suggestion` call per target, which returns `SUGGESTION_OPTIONS` options (default 3, in `limits.ts` with a rationale; C104).
   - Each option is at most 4,000 characters (the legacy cap). Options must be distinct after case and whitespace folding. If fewer than `SUGGESTION_OPTIONS` valid options come back, store the valid ones in order and count the shortfall in the job summary and a metric; never pad. Zero valid options is `invalid_output`.
3. **Commit:** results add control-DB effects to the job's `complete` batch:
   - upsert `suggestion_cache` (group, target key, model and prompt revision, `access_epoch`, options, coverage), keeping the higher `generation`
   - replace its `suggestion_dependencies` (owner tenant, chat key, memory id)
4. **Read:** `GET /v2/groups/{groupId}/suggestions/{targetKey}` is one control-DB query, authorized by membership plus assignment of the target chat (C45). It returns one of:
   - `ready` with `options` (each `{ text }`, in order), `generatedAt` and coverage
   - `pending` with a job id: a miss or stale entry enqueues `suggest`, idempotent on (group, target, epoch, revisions)
   - `not_replyable`
5. **Invalidation (target §5.5):**
   - The `apply_outbox` control job deletes cache rows whose dependencies match a superseded or invalidated memory. It deletes the outbox rows in the tenant, then clears `tenant_outbox_pending`.
   - Assignment and epoch effects already landed in P1-04.
   - The reaper re-enqueues `apply_outbox` for any tenant still marked pending.

Acceptance:

- **db tier:**
  - higher generation wins
  - a read with an old epoch is stale
  - a model or prompt revision change is a miss
  - two members of the same WhatsApp group chat, on different accounts, read the same row and the same options
  - a two-option result is stored without padding, and a zero-option result fails as `invalid_output`
- **e2e `tests/api/suggestion-invalidation.e2e.test.ts`:**
  - 50 groups share memories from one owner, and one memory is edited
  - only the cache rows citing that memory disappear, and every other row survives
  - after `kill -9` between the tenant batch and the control batch, the reaper finishes the invalidation
- The phase exit scenario passes.

Commit: `Cache common suggestion options per target with targeted invalidation`

### P3-07 Refinement (magic wand)

Files: `apps/api/src/routes/refine.ts`, `apps/ingest-worker/src/pipeline/refine.ts`, `packages/llm/prompts/refine_suggestion.md`, `packages/contracts/src/{http,ws}/refine.ts`.

Steps:

1. `POST /v2/suggestions/refine` with `{ groupId, targetKey, draftRevision, instruction }` enqueues a `refine` worker job and returns its id.
   - The draft text and instruction are user content, so the device streams them to the job's worker over the job WebSocket (P2-03). The API never receives them.
2. The worker builds context with P3-05, calls `refine_suggestion` and returns `{ draftRevision, text }` to the requesting device only, over the same socket.
   - Nothing is cached or committed except usage.
   - The common options are never replaced ([suggest.md](../requirements/suggest.md), composer refinement). The wand revises the composer draft, whichever option it started from.
3. The device fills the composer only if the draft revision still matches. Sending stays explicit (C13).

Acceptance:

- **e2e with fake Fly and fake LLM:**
  - the result reaches only the requesting device
  - a stale draft revision is discarded by the client contract test
  - no cache row changes
- Record p50 and p95 end-to-end latency (fake Fly) in the ledger.
- Add `refine_suggestion` eval cases and record its baseline.

Commit: `Refine drafts through an isolated job`

### P3-08 Cutover: delete `legacy/`

Steps:

1. Confirm that the app calls only `/v2` and `/api/auth`: `grep -rn "/v1/" messenger/src` is empty.
2. Delete `legacy/`, the legacy scripts in `package.json`, the `legacy/packages/*` workspace entry, every `tooling/legacy-files.json` entry whose file no longer exists, and the `legacy` exclusions in lint, tsconfig and knip.
3. Keep `patches/@libsql%2Fclient@0.15.14.patch` while `@libsql/client` is pinned.
4. Update `agents.md` §1 and every skill that still describes legacy shapes.
5. Re-run the P1-11, P2-09 and Phase 3 exit scenarios.

Acceptance: `bun run ci` is green and the three scenarios pass.

Commit: `Remove the v1 backend`

---

## Mobile track

Exit:

- **Emulated:** the Maestro flows (M5) pass on the iOS 26 Simulator and an Android emulator.
- **Physical devices:** on a real iPhone and a real Android phone, a WhatsApp chat shows:
  - live windows syncing to memories
  - background and terminated-state notifications
  - the common suggestion options shown after the actual replies

  This is the minimum runtime evidence in [messenger.md](../requirements/messenger.md). A simulator pass does not stand in for it.

- `MessengerHome.tsx`, `data/ingest.ts` and the sampling code are deleted.

Prerequisites, all owner or environment:

- Go `1.27.1` and `gomobile` on `PATH`. Neither was found in the agent shell on 2026-10-09.
- Xcode with the iOS 26 Simulator. Android SDK and NDK with `ANDROID_HOME` and `ANDROID_NDK_HOME` set (`connector-runtime/scripts/build-mobile.sh`).
- From M0 on: an Apple Developer team with the Push Notifications and App Groups capabilities, a Firebase project, one physical iPhone (iOS 26) and one Android phone.
- For M4: a public HTTPS endpoint for the relay. Fly provisioning is deferred (C73), so this needs the owner's choice.

Rules for every mobile card:

- **Paths:** `CR` is `messenger/modules/connector-runtime`.
- **Go:** follows the repository rules (no swallowed errors; logs carry no content). Run `go test ./...` from `CR/go`.
- **React Native:** follows the TypeScript rules, and every server call uses `parseResponse`.
- **No test code in release builds:** test-only code such as a fake connector sits behind a Go build tag that release builds never set (AP-09).

### M0 Background feasibility spike

Executors: orch, with owner devices. It can start now.

Steps:

1. **iOS:**
   - Add a Notification Service Extension target and an App Group shared with the app.
   - The extension links the Go runtime xcframework and opens a copy of the connector DB in the App Group container. It decrypts one synthetic WhatsApp-style event and rewrites the notification text.
   - Measure on a physical iPhone: peak resident memory against the extension limit (none is recorded in the repo yet), cold-start time against the roughly 30-second budget, and binary size. The device slice is currently 93 MB.
   - If it does not fit, measure a slim build that links only the decrypt path.
2. **Android:** an FCM high-priority data message starts a `remoteMessaging` foreground service that opens the connector and posts a notification. Measure time to notification with the app in the background, after a swipe-away, and after a reboot.
3. **Output:** a dated research note with the measurements and a go/no-go for target §10, plus the fallback design if the answer is no-go.

Commit: `Measure background notification feasibility`

### M1 Native read model

Files: `CR/go/readmodel/*.go`, `CR/go/localmatrix/upgrades/017-read-model.sql`, `packages/contracts/src/native/*.ts`, `scripts/gen-native.ts`, `CR/go/mobile/zz_generated.go`, `CR/ios/ConnectorRuntimeModule.swift`, `CR/android/.../ConnectorRuntimeModule.kt`, `CR/index.ts`.

Steps:

1. **Upgrade 017:**
   - Add FTS5 tables over `local_event.text`: one `unicode61` table and one `trigram` table, both maintained in the same writes as `local_event`.
   - Build with the `sqlite_fts5` tag for `mattn/go-sqlite3`.
   - Backfill existing rows in batches.
2. **Reader pool:**
   - Open a second `*sql.DB` read-only (`mode=ro`, WAL) with up to 4 connections. The writer stays at 1 (`mobile/runtime.go`).
   - Reads stop holding `runtime.mu`. They take it only to snapshot the connection and generation, then read through the pool.
3. **Calls** (target §10), all paginated by cursor:
   - `listChats({ cursor, limit })`
   - `readTimeline({ chatKey, beforeSeq, limit })`, using `local_event_chat_sequence`
   - `searchMessages({ query, chatKey?, cursor })`: unicode61 first, then trigram for queries of three or more characters
   - `getProfiles({ refs })`
4. **Change events:** extend `LocalChangeSink` to emit `{ network, connectionId, generation, chatKeys, maxSequence }`, coalesced per chat. Today it sends only `(network, connectionId, generation)`.
5. **One schema:**
   - The native boundary schemas live as ArkType in `contracts/src/native/`.
   - `scripts/gen-native.ts` generates the Go structs and a Go dispatcher `Call(method, json) (string, error)`, and a typed TS client.
   - Swift and Kotlin each expose one `call(method, json)` instead of the current 26 hand-written methods.
   - Move the four read calls now. The other methods move in M3 and M2c, then the old ones are deleted.

Acceptance:

- **Go tests:**
  - FTS finds English, Malay and Chinese text, including 3-character Chinese substrings
  - readers do not block while a send or upload holds `runtime.mu`
  - change events carry the right `chatKeys`
- **Go benchmark on 100,000 events:** `listChats` p95 under 50 ms and `readTimeline` p95 under 30 ms on the host. Record the numbers in the ledger.
- **TS contract test:** the generated TS client round-trips every method through a fake native module.
- `bun run typecheck:mobile` and `build-mobile.sh` pass.

Commit: `Add the native read model and generated bridge`

### M2a App shell, local DB and API client

Files: `messenger/app/**` (expo-router), `messenger/src/{api,db,auth}/**`, `messenger/package.json`.

Steps:

1. **Dependencies:** add `expo-router`, `@tanstack/react-query` and `@shopify/flash-list` at the exact versions matching Expo SDK 57 (`bunx expo install`).
   - Routes: `chats/`, `chats/[chatKey]`, `connections/`, `groups/[id]` and `settings/`.
   - `App.tsx` state navigation is removed as screens move.
2. **Local DB:** one versioned expo-sqlite module `src/db/` owns `telephone-local.db`, using `PRAGMA user_version` with an ordered migration list.
   - Migration 1 adopts the existing tables (`local_chat_filters`, `local_chat_filter_members`, `pending_chat_selection`, `pending_group_creation`) and `composer_drafts` (P0-13 #11).
   - The three modules that open the DB today use `src/db/` instead.
3. **API client:** `src/api/` is one typed client over `fetch`.
   - It sends the session cookie and `APP_VERSION_HEADER`, and reads every response with `parseResponse`.
   - It maps 401 to sign-in and 426 to an update screen.
   - TanStack Query hooks live per feature in `features/<x>/api.ts`.
4. **Auth screens:** sign-up, verify and sign-in screens on `/api/auth` (P1-03).
5. Sentry waits for Q56.

Acceptance:

- `bun test tests/messenger` covers DB migrations from an empty DB and from a DB with the legacy tables, and the API client's 401, 426 and `unsupported` paths.
- An iOS Simulator build signs in against a local API.

Commit: `Rebuild the app shell, local database and API client`

### M2b Chats, timeline and search

Files: `messenger/src/features/{chats,conversation,search}/**`.

Steps:

1. **Screens:**
   - The chat list uses `listChats` with FlashList.
   - The timeline uses `readTimeline` with an inverted FlashList.
   - Search uses `searchMessages`.
   - All read through the M1 calls.
2. **Refresh:** M1 change events invalidate the matching TanStack Query keys `(connection, generation, chatKey)`. There are no timers and no "refresh" buttons.
3. **Remove sampling (AP-22):** delete the sampling code (`ACCOUNTS_PER_WINDOW`, `EVENTS_PER_ACCOUNT`, `refreshSample`, `loadOlderSamples`, `data/recent-chats.ts`) and the "Account window", "Account page depth" and "Refresh sample" UI.

Acceptance:

- **component tests with the fake native module:** pagination, change-event invalidation and an empty search.
- **Simulator check:** 100,000 local events scroll without dropped pages (FlashList blank-area metric recorded).
- `grep -rn "Refresh sample\|account window\|page depth" messenger/src` is empty.

Commit: `Show chats and timelines from the native read model`

### M2c Composer, sending and drafts

Files: `messenger/src/features/composer/**`, `messenger/src/data/drafts.ts`.

Steps:

1. **Drafts:**
   - One draft per (owner, chat) across group views (C56), persisted through `src/db/`.
   - Explicit send through the native send call, with a stable command id and send states (messenger.md U05).
2. **Replies:** actual replies to a message come from explicit connector reply links (C47) and are shown before any suggestions (C24). This card lays out the slot, sized for `SUGGESTION_OPTIONS` single-line previews; M2e fills it.
3. **Bridge:** move the send and reply methods to the generated bridge and delete their hand-written versions.

Acceptance:

- **tests:** a draft survives an app restart, a send command id is never reused, and replies render before the suggestion slot.

Commit: `Rebuild the composer with persistent drafts`

### M2d Connections, groups and selection

Files: `messenger/src/features/{connections,groups}/**`.

Steps:

1. **Connections:** screens for the WhatsApp pairing-code login (messenger.md U17) and the Meta login, through the generated bridge.
2. **Groups** (P1-04 API):
   - groups, members and roles
   - Select All, which includes future chats (C44); deselecting switches to an explicit list (C55)
   - All Chats is local and undeletable (C46)
   - free groups are local filters (C29)
3. Split `ChatSelection.tsx` under the size rules.
4. Delete `MessengerHome.tsx` once its last function has moved, and remove every moved file from `tooling/legacy-files.json`.

Acceptance:

- **tests:** each selection rule, and pending group creation survives a restart.
- `MessengerHome.tsx` no longer exists.

Commit: `Rebuild connections, groups and chat selection`

### M2e Suggestions, refinement and memory browsing

Files: `messenger/src/features/{suggestions,memories}/**`.

Steps:

1. **Suggestions:** the suggestion slot reads `GET /v2/groups/{g}/suggestions/{target}` (P3-06) and shows each option as a single-line preview (C104).
   - `pending` opens the job stream so the sync service can serve context, then refetches when the job completes.
   - Tapping an option fills the composer with its full text, and sending stays explicit (C104). Fewer options than `SUGGESTION_OPTIONS` keep the slot's size.
2. **Refine:** the magic wand starts P3-07 and fills the composer only if the draft revision still matches.
3. **Memory browser:** shows owner and group memories (P3-05). Superseded memories are struck through and link to their replacement; invalidated ones show their reasons (C31).

Acceptance:

- **tests:** each suggestion state, a stale refinement discarded, and paging through the memory browser with `access_changed`.

Commit: `Show suggestions, refinement and memory history`

### M3 Go sync service

Files: `CR/go/sync/*.go`, `CR/go/localmatrix/upgrades/018-sync-queue.sql`, `packages/contracts/src/native/sync.ts`.

Steps:

1. **Durable queue:** upgrade 018 adds `sync_queue(id, kind, chat_key, idempotency_key UNIQUE, state, attempts, next_attempt_at, payload)`. The payload holds descriptors only, never message text.
2. **Session:** the RN app passes the session token to Go through `setSession` at start and on refresh. Go keeps it in memory only.
3. **Upload lock:** acquire, renew and release per chat through P1-08, with one holder per chat across the user's devices (C53).
4. **Window planner:**
   - Live windows flush after `LIVE_WINDOW_QUIET_MS` of quiet or `LIVE_WINDOW_MAX_MESSAGES`.
   - History is planned by day and timezone, at most 100 messages and 1 MiB per frame, with a token estimate and bounded overlap (ingest.md I07; history-import.md).
   - Every window gets a digest.
   - The planner reuses `localmatrix/upload_window.go` reads.
5. **Job streaming:**
   - Enqueue the job, open `/v2/jobs/{id}/stream` (P2-03), honouring `worker_starting` retries.
   - Stream the window and answer `context_call` frames from the local DB within the budgets.
   - Record `done`.
6. **Source changes:** edits and deletes seen by the connectors (`local_message_removal`, new revisions) enqueue P2-07 changes.
7. **History coverage:** report `discovered` and `fetched` counts to P2-08.
8. **Status:** the UI reads sync status through one generated bridge call and one change event. The UI holds no upload logic.
9. **Delete the legacy upload path:** `messenger/src/data/ingest.ts`, `src/data/context.ts`, the `paid_chat_*` Go files, and the paid-upload bridge methods.

Acceptance:

- **Go unit tests** with an `httptest` fake API: the planner (day and timezone splits, overlap, digests), queue retry and de-duplication, and lock renew and loss.
- **Go integration test** (`-tags integration`) against a local `apps/api` with local machines and a fake LLM:
  - a 5,000-message chat syncs exactly once across a kill and restart of the sync service
  - a second device's sync waits for the lock

Commit: `Move uploads into the Go sync service`

### M4 Notifications

Files: `apps/notification-relay/**`, `messenger/ios/NotificationService/**`, `CR/go/notify/*.go`, Android service files from the M0 result.

Steps:

1. **Relay app** `apps/notification-relay` (Hono): device push registrations; an inbound endpoint per registration for source push (web push, as used by whatsmeow push registration); and senders for APNs (token auth) and FCM HTTP v1.
   - It holds push-only credentials (C21).
   - It never persists or logs payloads, and de-duplicates per destination ([notifications.md](../requirements/notifications.md)).
2. **iOS:**
   - Build the Notification Service Extension from the M0 result. It decrypts locally from the App Group database, never boots React Native and never calls an LLM.
   - Default content is sender and preview, subject to OS privacy settings (C61).
   - BGAppRefresh catch-up runs the sync service.
3. **Android:** an FCM data message starts the M0 foreground service, and WorkManager runs uploads.
4. **Devices:** every device links to the source directly and receives notifications (C54).

Acceptance:

- **unit:** relay registration, de-duplication and payload non-persistence (no write calls).
- **Physical-device evidence** for WhatsApp on both OSes in the foreground, background, terminated and locked states, recorded in the ledger with dates and build numbers.

Commit: `Deliver background notifications through the relay`

### M5 Android bring-up and mobile e2e

Files: `CR/scripts/build-mobile.sh`, `messenger/app.config.ts` (config plugins), `CR/go/fakeconnector/*.go`, `messenger/.maestro/*.yaml`, `.github/workflows/mobile.yml`.

Steps:

1. **Android build:**
   - Add `android/amd64` next to `android/arm64` in `gomobile bind`, and rebuild the AAR (stale since 2026-09-28).
   - Android settings come from config plugins, because `messenger/android/` is generated and ignored.
2. **Fake connector:** a network behind the `fakeconnector` build tag serves deterministic chats for e2e builds only.
3. **Maestro flows:** pairing with the fake connector, chat list, timeline, search, send, a group with Select All, and showing the options and using one. They run on the iOS Simulator and an Android emulator.
4. **CI workflow:** macOS for iOS and Ubuntu for the Android emulator. The file is ready for when publication is authorized; nothing is pushed.

Acceptance: the Maestro flows pass locally on both platforms, and the run output is recorded in the ledger.

Commit: `Add Android builds and mobile e2e flows`

### M6 Device data protection (C102)

Already in place:

- **iOS:** the connector DB in Application Support uses `completeUntilFirstUserAuthentication`, mode 0600, and is excluded from backup.
- **Android:** the connector lives in `noBackupFilesDir` and refuses to open before the user unlocks.

Steps:

1. **iOS:**
   - Apply the same protection class to the App Group container from M0/M4, so the SQLite `-wal` and `-shm` files inherit it.
   - Keychain items use `AfterFirstUnlockThisDeviceOnly`.
   - Exclude the attachment cache from backup (C59).
2. **Android:** set `allowBackup="false"` (it is `true` today) and add `dataExtractionRules` that exclude cloud backup and device transfer, through a config plugin.
3. **Both:**
   - Warn when the device has no passcode (`LAContext` device-owner authentication; `KeyguardManager.isDeviceSecure`).
   - Keep message content out of logs and crash reports.

Acceptance:

- **tests:**
  - the config plugin output contains the backup rules
  - a Go test checks the file protection attributes it sets
  - a log-scrub test fails on message text
- **Physical-device check:** files are unreadable before first unlock after a reboot.

Commit: `Harden on-device data protection`
