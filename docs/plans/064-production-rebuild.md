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

| ID | Task | Deps | Exec | Status | Commit |
| --- | --- | --- | --- | --- | --- |
| P0-01 | Quarantine v1 into `legacy/` | — | haiku | todo | |
| P0-02 | Bun matches `packageManager` | — | user | todo | |
| P0-03 | Portable test temp dirs | P0-01 | haiku | todo | |
| P0-04 | Test tiers by suffix; no hand-listed tests | P0-03 | haiku | todo | |
| P0-05 | Contracts consumed from source; `parseResponse` | P0-01 | haiku | todo | |
| P0-06 | `packages/platform`: logger, errors, deadline, retry, digest | P0-01 | haiku | todo | |
| P0-07 | Lint preset, size limits, import bans, ratchet list | P0-04, P0-05, P0-06 | orch | todo | |
| P0-08 | Mutability parity with Tielot | P0-07 | orch | todo | |
| P0-09 | `telephone/wr-must-write` rule | P0-08 | haiku | todo | |
| P0-10 | `scripts/guard.ts` | P0-04, P0-07 | haiku | todo | |
| P0-11 | `knip` unused-code check | P0-07 | haiku | todo | |
| P0-12 | `bun run ci` and workflow file | P0-08…P0-11 | orch | todo | |
| P0-13 | Legacy defect fixes #5 #8 #9 #11 | P0-06 | haiku | todo | |
| P0-14 | SOP, architecture, plan, decisions, skills | — | orch | done | ab41213 |
| P1-01 | `apps/api` skeleton | P0-12 | orch | todo | |
| P1-02 | `packages/control-db` on Turso (C101) | P0-12 | orch | todo | |
| P1-02b | Turso MVCC spike and adoption gate | P1-02 | orch | todo | |
| P1-03 | Auth on control-db | P1-01, P1-02 | haiku | todo | |
| P1-04 | Groups, assignments, selection | P1-03 | haiku | todo | |
| P1-05 | `packages/tenant-db`: baseline, `TenantPool`, fleet migrator | P0-12 | orch | todo | |
| P1-06 | Tenant provisioning as a job | P1-05, P1-07 | haiku | todo | |
| P1-07 | `packages/jobs` and capabilities | P1-02 | orch | todo | |
| P1-08 | Upload locks | P1-07 | haiku | todo | |
| P1-09 | `packages/llm` gateway | P0-12 | orch | todo | |
| P1-10 | `evals/` baseline | P1-09 | orch | todo | |
| P1-11 | Two-replica e2e | P1-04, P1-08 | haiku | todo | |
| P2-01 | Fly Machines adapter and machine manager | P1-07 | orch | todo | |
| P2-02 | `apps/ingest-worker` | P2-01, P1-09 | orch | todo | |
| P2-03 | Device→worker routing | P2-02 | orch | todo | |
| P2-04 | Claim and commit protocol | P2-02, P1-05 | orch | todo | |
| P2-05 | Windowed extraction | P2-04, P1-10 | orch | todo | |
| P2-06 | Batched replyability | P2-05 | haiku | todo | |
| P2-07 | Source edits and deletes | P2-04 | orch | todo | |
| P2-08 | History import scheduling | P2-04 | orch | todo | |
| P2-09 | 50k-message load test and cost model | P2-05…P2-08 | orch | todo | |
| P3-01 | Vectors and FTS in tenant-db | P1-05, P1-09 | haiku | todo | |
| P3-02 | Owner search | P3-01 | haiku | todo | |
| P3-03 | Group fan-out search with coverage | P3-02 | orch | todo | |
| P3-04 | Speaker and subject attribution | P2-05 | orch | todo | |
| P3-05 | Cross-member sharing and memory browsing | P3-03, P3-04 | orch | todo | |
| P3-06 | Suggestion cache and outbox invalidation | P2-04 | orch | todo | |
| P3-07 | Refinement (magic wand) | P3-06 | haiku | todo | |
| P3-08 | Cutover: delete `legacy/` | P3-05, P3-06, M3 | orch | todo | |
| M0 | Notification Service Extension / foreground-service feasibility spike | — | orch | todo | |
| M1 | Native read model | P0-12 | orch | todo | |
| M2 | React Native rebuild | M1 | orch | todo | |
| M3 | Go sync service on the v2 API | M2, P2-04 | orch | todo | |
| M4 | Notifications path | M0, M3 | orch | todo | |
| M5 | Android bring-up and mobile e2e in CI | M2 | orch | todo | |
| M6 | Device data protection hardening (C102) | M2 | haiku | todo | |

## Blockers

- P0-02 needs the owner to install Bun 1.4.2 locally. The 9 failing `context-transport` tests are attributed to a 1.3.9 WebSocket listener-stop bug.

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
- `bun run test` passes and failures match the baseline: the 9 `context-transport` timeouts on Bun 1.3.9.
- `bun run build && bun run test:build` pass.

Commit: `Move v1 backend and its tests into legacy`

### P0-02 Bun matches `packageManager` (owner action)

The owner installs Bun 1.4.2, the `packageManager` version:
```
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.2"
```
Then re-run `legacy/tests/ingest/context-transport.test.ts`.

If it still fails, the orchestrator adds it to `tests/quarantine.json` with an owner, a reason and an `until` date no more than 14 days out (P0-10 enforces the date).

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

   | Tier | Matches when the file… |
   | --- | --- |
   | `live` | calls OpenAI or Turso over the network, reads `OPENAI_API_KEY` or a Turso token, or its name contains `openai-`, `-synthetic` or `turso` |
   | `e2e` | spawns processes (`spawn`, `Bun.spawn`), starts servers (`Bun.serve`, TLS, WebSocket), uses `openssl`, or reads `.build/` |
   | `db` | opens SQLite or libSQL (`createClient`, `Database`, `Kysely`) |
   | `unit` | anything else |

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

| Module | Contract |
| --- | --- |
| `logger` | `createLogger({ service, sink?, strict? })` returns `{ debug, info, warn, error }(event, fields)`. `event` matches `/^[a-z]+(\.[a-z_]+)+$/`. Allowed `fields`: `requestId`, `jobId`, `tenantId`, `groupId`, `deviceId`, `machineId`, `kind`, `state`, `code`, `errorClass`, `attempt`, `count`, `bytes`, `durationMs`, `status`, `method`, `route`, `model`, `task`, `tokensIn`, `tokensOut`, `costMicros`, `schemaVersion`. Strings must match `/^[A-Za-z0-9_.:\/-]{1,128}$/`; numbers and booleans pass. In strict mode (default when `NODE_ENV === "test"`), an unknown field or bad value throws; otherwise it is dropped and `droppedFields` is added. The sink defaults to one JSON line on stdout. |
| `errors` | `errorFields(e: unknown)` returns `{ errorClass, code? }`, never the message. `class AppError extends Error { code: string }`, constructed with `{ cause }`. |
| `deadline` | `deadline(ms, parent?)` returns `AbortSignal.any([parent, AbortSignal.timeout(ms)])`. |
| `retry` | `retry(fn, { attempts, baseMs, maxMs, isRetryable, retryAfterMs?, signal })`: full-jitter exponential backoff that honours `retryAfterMs(error)` and stops on abort. |
| `digest` | `canonicalJson(value)` (sorted keys; rejects `undefined`, functions and non-finite numbers) and `digest(domain, value)` = SHA-256 hex of `domain + "\u0000" + canonicalJson(value)`. |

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
   namespace wr { type unsafe<T> = T extends r<infer U> ? U : WritableDeep<T>; }
   ```
   with the Tielot doc comment.
2. Replace `telephone/require-parameter-mutability` with `@typescript-eslint/prefer-readonly-parameter-types`:
   - `allow`:
     - `"r"`, `"re"`, `"wr"`
     - lib `ReadonlySet`, `ReadonlyMap`, `ReadonlyArray`, `AbortSignal`, `Request`, `Response`, `Headers`, `URL`, `WebSocket`
     - package `kysely`: `Kysely`, `Transaction`
     - package `@libsql/client`: `Client`
     - package `bun`: `ServerWebSocket`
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
- Two `apps/api` replicas against one control DB pass the e2e suite, including a replica killed mid-request.
- The fleet migrator upgrades 1,000 local tenant DBs with bounded concurrency and resumes after being killed.
- An eval baseline is recorded.

### P1-01 `apps/api` skeleton
- **Stack:** Hono app, two listeners (public, private) and the middleware chain from target §7, using `platform/logger`.
- **Endpoints:** `/health`, `/ready`, Prometheus-text `/metrics` on the private listener.
- **Env:** an ArkType `Env` in `src/env.ts`.
- **Container:** a `Dockerfile` with an `api` target, pinned base digest; `docker build --target api .` must pass.
- **Sentry:** add it with scrubbing of request bodies and headers, if the owner approves the dependency. Otherwise ship logger-only.
- **Acceptance:** route tests via `app.request()`, a 426 below the minimum app version, and a 500 path that logs `errorClass` with the request id.

### P1-02 `packages/control-db` (Turso, C101)
- **Stack:** Kysely with `kysely-libsql` over `@libsql/client`, and one migration list with a runner. Follow the target §5.1 rules: no triggers, no AUTOINCREMENT, TEXT UUIDv7 ids.
- **Retry:** `withWriteRetry(fn)` treats `SQLITE_BUSY` and MVCC conflict errors as retryable, using `platform/retry`.
- **Baseline:** one squashed migration for the target §5.1 tables.
- **Database:** a local file database for the db and e2e tiers, one file per test, created under `testTmpRoot()`. No Docker.
- **Query modules:** one per aggregate, each with db-tier tests.
- **Concurrency suite:** `tests/control-db/concurrency.e2e.test.ts` runs 10 processes claiming jobs and taking locks against one database file. It asserts no double lease, no lost update, and that every claim finishes within the retry budget. P1-02b reuses it.

### P1-02b Turso MVCC spike and adoption gate
- **Dialect:** write a Kysely dialect over `@tursodatabase/database` (local) and `@tursodatabase/serverless` (remote) that begins write transactions with `BEGIN CONCURRENT` after `PRAGMA journal_mode = 'mvcc'`. The adapter, compiler and introspector come from Kysely's SQLite pieces. The custom dialect is approved by C101's MVCC direction.
- **Check:** run the P1-02 baseline migration and the concurrency suite on it. Check whether the features we use work under MVCC: `RETURNING`, partial and unique indexes, CHECK constraints, `UPDATE … WHERE id = (SELECT …)`.
- **Measure:** claims per second and the conflict rate at 4, 16 and 64 writers, against libSQL.
- **Output:** a dated research note, then a go/no-go. Go means switching the control-db dialect in one place. No-go stays on libSQL, and the next check comes when Turso marks MVCC production-ready.

### P1-03 Auth
- Better Auth on control-db. Port the email and phone flows from `legacy/packages/control/src/auth.ts`.
- Sending email becomes a `send_email` job.
- `ActorContext` middleware.
- **Acceptance:** sign-up, sign-in, session rotation and sign-out e2e.

### P1-04 Groups, assignments, selection
- Port from `legacy/packages/control/src/{groups,assignments}.ts`.
- Remove the global promise queue (AP-01) and rely on constraints and CAS instead.
- Cover:
  - All Chats is local-only (C46)
  - paid groups are always created new
  - Select All includes future chats (C44); deselecting switches to an explicit list (C55)
  - assignment removal bumps the access epoch and enqueues cache invalidation

### P1-05 `packages/tenant-db`
- **Schema:** squashed baseline for the target §5.2 tables. Port the calendar CHECK constraints and the immutable memory rules from legacy migrations 001–016, but not the ingest bookkeeping.
- **`TenantPool`:** an LRU with a token cache and a version-range check, plus a fake provider for tests.
- **Fleet migrator:** a job handler with concurrency N, a canary and resume.
- **Acceptance:** an N−1 reader against N passes; 1,000 file-backed tenants migrate in a test.

### P1-06 Provisioning as a job
- Port `legacy/packages/control/src/provisioning.ts`, the resumable saga with provider receipts, onto `packages/jobs`.
- Paid-group creation enqueues provisioning for any member tenant that lacks a database.

### P1-07 `packages/jobs`
- The API from target §5.1: enqueue (idempotent), claim with `SKIP LOCKED`, heartbeat, complete, fail (retryable or final), reap expired leases, and requeue with backoff.
- Capability tokens: an HMAC over (job id, fence, expiry). Port the HMAC and timing-safe comparison from `legacy/packages/control/src/ingest-worker-credentials.ts`.
- **Acceptance:** db-tier concurrency tests with 10 claimers and no double lease; e2e with the reaper after `kill -9`.

### P1-08 Upload locks
- A renewable per-(tenant, chat) lock with a generation number.
- Acquire and steal semantics follow `docs/requirements/devices-and-chat-leases.md`.

### P1-09 `packages/llm`
- The gateway from target §6.1. Port the request and response schemas and strict output parsing from `legacy/packages/{memory,suggest}/src/openai-*.ts`, keeping one copy.
- Move embeddings, transcription and vision out of `legacy/tests/integration`.
- Inject a fake transport in unit tests. Real calls are live-tier only.

### P1-10 `evals/`
- Datasets with at least 30 cases per language for extraction and 30 for suggestions, all synthetic, including code-switching and injection cases.
- Graders and `bun run eval` as in target §6.3.
- Record the baseline scores and cost in `evals/baselines/`.

### P1-11 Two-replica e2e
- Start two API processes on one control DB file and drive auth, groups, jobs and locks through both, alternating between them.
- Kill one replica mid-request, then assert no lost or duplicated job and no stuck lock.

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
- `claim` returns the fence and the job.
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

| Platform | Hardening |
| --- | --- |
| iOS | Set `NSFileProtectionCompleteUntilFirstUserAuthentication` on the connector directory and the App Group container, so SQLite `-wal`/`-shm` files inherit it. Keychain items use `AfterFirstUnlockThisDeviceOnly`. Exclude the attachment cache from backup. |
| Android | Keep data in credential-encrypted storage. Set `allowBackup="false"` and use `dataExtractionRules` to exclude cloud backup and device transfer. |
