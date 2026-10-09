# Plan064: production rebuild

Authority: C94–C102 (2026-10-09). Design: [target architecture](../architecture/target.md). Banned patterns: [anti-patterns](../architecture/anti-patterns.md). How to work: [agents.md](../../agents.md).

This plan replaces plans 001–063 as the work queue. Those remain historical context only.

## How to use this plan

1. Pick the first task whose status is `todo` and whose `deps` are all `done`. Tasks in different tracks may run in parallel when their `files` do not overlap.
2. Do exactly what the card says. If the card is wrong or blocked, set its status to `blocked`, write one line under **Blockers** naming the fact and the options, and stop that task.
3. A task is `done` only when its **Acceptance** commands pass, `bun run ci` is green (once P0-12 lands), and a commit exists. Record the commit hash in the status table.
4. Every task must also satisfy the [definition of done](../../agents.md#definition-of-done).

Statuses: `todo`, `doing`, `blocked`, `done`. The executor is who should do it: `haiku` is a well-specified mechanical task, `orch` needs design judgement, and `user` needs the owner.

## Status

| ID     | Task                                                                  | Deps                | Exec       | Status | Commit  |
| ------ | --------------------------------------------------------------------- | ------------------- | ---------- | ------ | ------- |
| P0-01  | Quarantine v1 into `legacy/`                                          | —                   | haiku      | todo   |         |
| P0-02  | Bun matches `packageManager`                                          | —                   | user       | done   | c94bfd7 |
| P0-03  | Portable test temp dirs                                               | P0-01               | haiku      | todo   |         |
| P0-04  | Test tiers by suffix; no hand-listed tests                            | P0-03               | haiku      | todo   |         |
| P0-05  | Contracts consumed from source; `parseResponse`                       | P0-01               | haiku      | todo   |         |
| P0-06  | `packages/platform`: logger, errors, deadline, retry, digest          | P0-01               | haiku      | todo   |         |
| P0-07  | Lint preset, size limits, import bans, ratchet list                   | P0-04, P0-05, P0-06 | orch       | todo   |         |
| P0-08  | Mutability parity with Tielot                                         | P0-07               | orch       | todo   |         |
| P0-09  | `telephone/wr-must-write` rule                                        | P0-08               | haiku      | todo   |         |
| P0-10  | `scripts/guard.ts`                                                    | P0-04, P0-07        | haiku      | todo   |         |
| P0-11  | `knip` unused-code check                                              | P0-07               | haiku      | todo   |         |
| P0-12  | `bun run ci` and workflow file                                        | P0-08…P0-11         | orch       | todo   |         |
| P0-13  | Legacy defect fixes #5 #8 #9 #11                                      | P0-06               | haiku      | todo   |         |
| P0-14  | SOP, architecture, plan, decisions, skills                            | —                   | orch       | done   | ab41213 |
| P1-01  | `apps/api` skeleton                                                   | P0-12               | orch       | todo   |         |
| P1-02  | `packages/control-db` on Turso (C101)                                 | P1-01               | orch       | todo   |         |
| P1-02b | Turso MVCC spike and adoption gate                                    | P1-07, P1-08        | orch, user | todo   |         |
| P1-03  | Auth on control-db                                                    | P1-02, P1-07        | haiku      | todo   |         |
| P1-04  | Groups, assignments, selection                                        | P1-03               | haiku      | todo   |         |
| P1-05  | `packages/tenant-db`: baseline, `TenantPool`, fleet migrator          | P1-07               | orch       | todo   |         |
| P1-06  | Tenant provisioning as a job                                          | P1-04, P1-05        | haiku      | todo   |         |
| P1-07  | `packages/jobs`, capabilities, control-job runner                     | P1-02               | orch       | todo   |         |
| P1-08  | Devices and upload locks                                              | P1-03               | haiku      | todo   |         |
| P1-09  | `packages/llm` gateway                                                | P0-12               | orch       | todo   |         |
| P1-10  | `evals/` baseline                                                     | P1-09               | orch       | todo   |         |
| P1-11  | Two-replica e2e                                                       | P1-04, P1-08        | haiku      | todo   |         |
| P1-12  | API container image                                                   | P1-02               | orch       | todo   |         |
| P2-01  | Fly Machines adapter and machine manager                              | P1-07               | orch       | todo   |         |
| P2-02  | `apps/ingest-worker`                                                  | P2-01, P1-09        | orch       | todo   |         |
| P2-03  | Device→worker routing                                                 | P2-02               | orch       | todo   |         |
| P2-04  | Claim and commit protocol                                             | P2-02, P1-05        | orch       | todo   |         |
| P2-05  | Windowed extraction                                                   | P2-04, P1-10        | orch       | todo   |         |
| P2-06  | Batched replyability                                                  | P2-05               | haiku      | todo   |         |
| P2-07  | Source edits and deletes                                              | P2-04               | orch       | todo   |         |
| P2-08  | History import scheduling                                             | P2-04               | orch       | todo   |         |
| P2-09  | 50k-message load test and cost model                                  | P2-05…P2-08         | orch       | todo   |         |
| P3-01  | Vectors and FTS in tenant-db                                          | P1-05, P1-09        | haiku      | todo   |         |
| P3-02  | Owner search                                                          | P3-01               | haiku      | todo   |         |
| P3-03  | Group fan-out search with coverage                                    | P3-02               | orch       | todo   |         |
| P3-04  | Speaker and subject attribution                                       | P2-05               | orch       | todo   |         |
| P3-05  | Cross-member sharing and memory browsing                              | P3-03, P3-04        | orch       | todo   |         |
| P3-06  | Suggestion cache and outbox invalidation                              | P2-04               | orch       | todo   |         |
| P3-07  | Refinement (magic wand)                                               | P3-06               | haiku      | todo   |         |
| P3-08  | Cutover: delete `legacy/`                                             | P3-05, P3-06, M3    | orch       | todo   |         |
| M0     | Notification Service Extension / foreground-service feasibility spike | —                   | orch       | todo   |         |
| M1     | Native read model                                                     | P0-12               | orch       | todo   |         |
| M2     | React Native rebuild                                                  | M1                  | orch       | todo   |         |
| M3     | Go sync service on the v2 API                                         | M2, P2-04           | orch       | todo   |         |
| M4     | Notifications path                                                    | M0, M3              | orch       | todo   |         |
| M5     | Android bring-up and mobile e2e in CI                                 | M2                  | orch       | todo   |         |
| M6     | Device data protection hardening (C102)                               | M2                  | haiku      | todo   |         |

## Blockers

None.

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
5. Do not change messenger call sites; M2 does that.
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
    - The expo-sqlite implementation uses `telephone-local.db` with `CREATE TABLE IF NOT EXISTS composer_drafts(draft_key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)`, following the existing local-DB pattern. Versioned local migrations arrive in M2.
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
2. **Graders:** deterministic graders check the schema, citation validity and calendar correctness. An LLM-judge rubric scores suggestions.
3. **Command:** `bun run eval --task <id> [--prompt <rev>] [--model <id>]` reports score and cost. Runs are written to the ignored `evals/runs/`.
4. **Baseline:** run `generate_suggestion` once with the ported prompt (paid; C92) and record the cost in the usage ledger.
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

- A 50,000-message synthetic WhatsApp-shaped history imports end to end through fake source, fake Fly and fake LLM adapters, with worker kills injected.
- No cap is hit, and every window is committed exactly once.
- The cost model is written to `docs/research/` using the live-tier sample.

### P2-01 Fly Machines adapter and machine manager

- **Adapter:** `create` (with `auto_destroy`, restart policy `no`, image digest and env), `get`, `destroy`, `list`. The real implementation uses the Fly Machines REST API; a fake implementation is used in tests.
- **Machine manager:** a scheduler that keeps `worker_machines` in line with leased jobs and enforces `MAX_WORKER_MACHINES`.
- No real Fly calls until the owner lifts C73.

### P2-02 `apps/ingest-worker`

- **Entrypoint:** read the capability from env, `claim`, accept the device WebSocket, then run, commit and exit.
- **Device WebSocket:** carries frames for the window stream and multiplexed context-tool calls with ids, bounded concurrency and a per-job budget.
- Reuse the legacy upload-validation rules: monotonic sequences, event-id deduplication and byte caps. Use the contract schemas, not copies.
- **Image:** Dockerfile target `ingest-worker`.

### P2-03 Device→worker routing

- The API answers the device's connect request with `fly-replay: instance=<machine id>`. Locally, a fake router gives the same behaviour.
- The device authenticates with its session plus the job id. The worker verifies both through the API with one call.

### P2-04 Claim and commit

- `claim` returns the job, its lease generation and the chat's write fence.
- `commit` applies the target §5.4 batch with the commit guard and receipts, plus the control-DB effects and usage.
- **Acceptance:** a stale-fence commit is rejected; a replayed commit is a no-op; a crash between the tenant batch and the control transaction is repaired by the reaper.

### P2-05 Windowed extraction

- Prompt `extract_window`, returning 0..k memories with citations and calendar entries, given the top-k prior memories.
- Port `validate.ts`, generalised to many memories.
- Must meet the eval thresholds against the P1-10 baseline.

### P2-06 Batched replyability

- One `classify_replyability` call per window covering its incoming messages, with the window as context.
- The flag stays set once true (C47).

### P2-07 Source edits and deletes

- `source_change` jobs, porting the invalidation rules from `legacy/packages/storage/src/source-change.ts`.
- Regenerate memories for edits (C51) and only invalidate for deletes (C06).
- Cache effects go through the outbox.

### P2-08 History import scheduling

- Device-side window planning lands in M3. Server side: priorities, per-tenant round-robin, `MAX_QUEUED_JOBS`, progress and resume.

### P2-09 Load test and cost model

- Run the scenario from the phase exit.
- Record LLM calls, tokens, API calls, machine-seconds and Turso round trips per 1,000 messages.

---

## Phase 3: retrieval and suggestions

Exit:

- In a synthetic group of 50 members, each with 200 memories, a suggestion job gets eligible cross-member memories with reported coverage within a 2-second fan-out budget.
- Invalidation is targeted: one memory edit touches only the dependent cache rows.

### P3-01 Vectors and FTS

- `memory_vectors` and `memory_fts` in tenant-db.
- Embed at commit through the llm gateway.
- A backfill job for existing memories.
- Prove `vector_top_k` against the local libSQL in db-tier tests.

### P3-02 Owner search

- `searchOwnerMemories`, one SQL statement, as in target §6.2.

### P3-03 Group fan-out

- `searchGroupMemories` with a concurrency limit, per-tenant timeout, merge and coverage.
- Authorization comes from assignments only. Another member's raw chat is never a context-tool input.

### P3-04 Attribution

- `speaker_ref` and `subject_ref` are extracted and validated against the window participants.
- Prompts treat memory content as quoted data that names its speaker.

### P3-05 Cross-member sharing and browsing

- Enable group memories in suggestion context (C18).
- Members browse shared memories, with superseded ones struck through and linked to their replacement (C17, C31).

### P3-06 Suggestion cache and outbox

- Implement target §4.2 reads and §5.5 invalidation.
- One common suggestion per target across qualifying members (C42).

### P3-07 Refinement

- A `refine` job and endpoint. The result goes to the requesting device only. Send stays explicit (C13).

### P3-08 Cutover

- The mobile app uses only `/v2`.
- Delete `legacy/`, `tooling/legacy-files.json` entries and the legacy scripts.
- Update `agents.md`.

---

## Mobile track

### M0 Background feasibility spike (start immediately)

- **iOS:** build a Notification Service Extension that links the Go runtime from a shared App Group container and decrypts one synthetic event. Measure peak memory against the extension limit.
- **Android:** an FCM data message starts a foreground service (`remoteMessaging`) that opens the connector.
- **Output:** a dated research note with measurements and a go/no-go for the design in target §10.

### M1 Native read model

- `listChats`, `readTimeline`, `searchMessages` (FTS5 with unicode61 and trigram) and `getProfiles`.
- Change events with `chatKeys`.
- A WAL reader pool; drop `runtime.mu` around reads.
- One schema generating Go, TS and the bridge dispatcher.
- Go tests plus a TS contract test.

### M2 React Native rebuild

- expo-router, TanStack Query, FlashList, feature folders, the versioned local DB, `parseResponse` at every server call, and Sentry (if approved).
- Delete the sampling code (AP-22).
- Split `MessengerHome` under the size rules and remove it from `tooling/legacy-files.json`.

### M3 Go sync service

- Upload lock, window planner, durable device queue, long-lived context WebSocket and source-change detection, all against `/v2`.
- The UI shows status only.

### M4 Notifications

- `apps/notification-relay` (push-only credentials, C21), APNs and FCM, the extension from M0, and background refresh and processing tasks.
- Physical-device evidence is required.

### M5 Android and mobile e2e

- Add `android/amd64` to the gomobile targets.
- Build the xcframework and AAR in CI.
- Maestro flows for pairing against a fake connector, the chat list, the timeline, sending and suggestions, on the iOS Simulator and an Android emulator.

### M6 Device data protection (C102)

Shared:

- Warn when the device has no passcode (`LAContext` device-owner authentication; `KeyguardManager.isDeviceSecure`).
- Keep message content out of logs and crash reports.

| Platform | Hardening                                                                                                                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS      | Set `NSFileProtectionCompleteUntilFirstUserAuthentication` on the connector directory and the App Group container, so SQLite `-wal`/`-shm` files inherit it. Keychain items use `AfterFirstUnlockThisDeviceOnly`. Exclude the attachment cache from backup. |
| Android  | Keep data in credential-encrypted storage. Set `allowBackup="false"` and use `dataExtractionRules` to exclude cloud backup and device transfer.                                                                                                             |
