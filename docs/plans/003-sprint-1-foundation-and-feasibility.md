# Sprint 1 — Runnable foundation and feasibility

Historical foundation status: **S1-00–04 behavior has local evidence; canonical root Bun suite passes 40 tests/374 assertions across nine files. iOS 26.5 Release app build/install/launch and the C76 phone-input/cancel simulator proof pass with the user-approved, tracked ArkType patch. Debug full-app linking remains blocked on Expo dev-launcher/RN symbols. Pairing-code issuance, linked-account behavior, history/send/media, physical-device acceptance, Android Simulator and Fly worker-reset proof remain open; Android stays MVP scope and its simulator/physical proofs are deferred.** Updated 2026-09-29, Asia/Kuala_Lumpur. [001](001-implementation-sprint.md) remains the full product backlog; [004](004-ownership-and-runtime-performance.md) defines the current code-style/tooling revision, and the former macro publication gate is removed. See [current C76 phone-pairing evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md), [simulator/patch evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md), and [test refresh](../research/2026-09-28T17-51-00.sprint-validation-scope-and-root-test-refresh.md).

The status above is the historical foundation checkpoint. Current execution follows [Plan006](006-sprint-continuation-to-suggestions.md) and [the test handoff](007-current-test-handoff.md): saved WhatsApp restoration/live incoming and the retained first fake-model suggestion/draft flow have evidence, C89 closes the scoped local receipt race, and Plan046 completes its approved bounded local implementation with736 canonical passes/zero failures. The canonical runtime is the isolated Bun1.4.2 executable. S1-05/S1-06 retain their deferred release/device/Fly boundaries; these later local proofs do not close them.

## Goal and boundaries

Produce a reproducible plain TypeScript/Bun build with parameter-mutability lint, portable ArkType contracts, proven local persistence and per-chat upload-lock behavior, and an evidence-backed native connector path. End with an explicit go/no-go record for the first end-to-end slice. The whole messenger is not a single-sprint commitment.

C68 approved the narrow tooling implementation, completing S1-00 through D15. The user separately authorized beginning Sprint 1 on 2026-09-28 and approved the S1-03 adapter switch as C69. S1-01–04 have local evidence; S1-05 has a typechecked and bundled shell. Later stories retain their entry gates.

The old ordering made P01 depend on F01–F03 even though those proofs need a runnable harness. **S1-01 bootstraps only that harness first.** Then compiler, persistence and native proofs progress on their own dependencies. P01 later promotes the proven pieces into the full service/client scaffold. Unknown native capabilities do not block independent local backend work.

All initial fixtures are authored synthetic data. No provider account, model choice, payment collection, real source account, Fly deployment or physical device is needed for S1-01 through S1-04's local acceptance. The real native/cloud extensions have explicit resource gates. Test fixtures do not become a mock product backend or a production compatibility switch.

## Readiness and dependency order

| Story | Size | Entry | Exit evidence | Current state |
| --- | --- | --- | --- | --- |
| S1-00 Plain TypeScript/lint compatibility | S | C66–C68 and plan 004 | Pinned compiler/parser/types, frozen install, strict typecheck, real lint and mutation fixtures | Complete through D15; Bun 1.3.9 tooling evidence |
| S1-01 Minimal workspace and ordinary build | S | S1-00 and implementation approval | Clean locked install, strict build/typecheck/lint and runnable smoke test | Complete for local acceptance; [evidence](../research/2026-09-28T03-04-50.sprint-1-local-build-evidence.md) |
| S1-02 Contracts and ownership proof | M | S1-01 | Boundary rejection tests; safe caller-owned output behavior; overlapping request isolation; recorded Bun measurements | Complete for local acceptance; [evidence](../research/2026-09-28T03-12-17.sprint-1-contract-and-ownership-evidence.md) |
| S1-03 Persistence and receipt proof | M | S1-01/S1-02 source identities | Local migrations, rollback, deduplication and fence results against actual libSQL driver | Local persistence/writer evidence remains; hosted Turso receipt/fence proof passed in S1-06. Historical canonical results include 39/361 and 40/369; the current full result is 40/374 across nine files. Earlier directory-filter invocation failed three child-output assertions; root cause of that path behavior remains unexplained. [Writer evidence](../research/2026-09-28T11-20-29.sprint-1-tenant-writer-evidence.md), [runner history](../research/2026-09-28T11-33-34.bun-test-path-and-fd-resolution.md), [validation refresh](../research/2026-09-28T17-51-00.sprint-validation-scope-and-root-test-refresh.md), [C76 evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md) |
| S1-04 Per-chat upload lease proof | M | S1-02 and scratch schema | Races/expiry/reset/admission tests against Bun SQLite; no device role or group-key bypass | Local proof complete; [evidence](../research/2026-09-28T03-31-16.sprint-1-lease-and-driver-gate-evidence.md); root typecheck now passes |
| S1-05 Native shell and connector/license feasibility | L | S1-02 contract build; native SDK setup | iOS/Android build and Hermes contract results; pinned dependency/provisional linkage map; device capability results when access is available | Go tests/bindings, iOS connector Pod target, Android debug app, root/mobile typecheck, lint, format and canonical Bun suite pass. iOS 26.5 Release app build/install/launch passes with tracked `@ark/schema@0.56.4` patch; frozen reinstall reapplies it. Three local runtimes reject unlinked synthetic accounts after relaunch. C76 phone input/cancel is implemented and exercised on iOS Simulator without submitting a number. Pairing-code issuance/linking, source history/send/media, protected-store physical proof, Android Simulator, physical devices and C75 review remain open. S1-05/F01 remains partial. [Current evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md) |
| S1-06 Hosted persistence and fresh-worker reset proof | M | S1-03/S1-04; authorized zero-cost cloud resources | Hosted fence/vector/receipt proof and actual Fly destruction/replacement evidence | Turso hosted proof passed 1 test/16 assertions and both disposable databases were deleted; [evidence](../research/2026-09-28T12-21-33.hosted-turso-receipt-vector-proof.md). Fly Machine/volume reset is deferred by C73, so S1-06 remains partial |
| S1-07 Review and next-sprint handoff | S | Available story evidence | Passed/failed/unrun gates, recorded pins, scoped vertical-slice entry | Review updated below; first end-to-end slice remains **no-go** pending pairing-code issuance/link, history/send/media, device acceptance, Fly reset and remaining service/license gates |

Sizes are relative, not calendar promises. Do not mark S1-05/S1-06 complete from a simulator or local database. The user supplied cloud tokens for careful use with no money spent (C70), allowed provisioning within verified free limits (C71), then directed Turso to proceed while Fly is punted (C73). C80 later removed Turso's application-side free-tier preflight while retaining the no-spend rule. The Turso hosted proof and exact-name cleanup are recorded; Fly's zero-cost resource and worker-reset gates remain deferred. C72 authorizes APIs inline with this plan and routes divergence to the sibling “Plan API messaging copilot” chat. Device gates remain. The user later authorized up to five GPT-6-Luna copilots and one GPT-6-Sol research buddy; the primary agent owns implementation.

## Candidate versions to prove

The macro compiler and ts-patch are removed. Select ordinary TypeScript and typed-lint versions together; a latest compiler alone is not compatibility proof. The current typescript-eslint support range requires checking before any TypeScript 7 choice. C65 does not require waiting for a macro release or preserving its compiler architecture.

Use [the prior package/environment audit, excluding superseded macro recommendations](../research/2026-09-27T22-28-43.sprint-entry-toolchain-and-prerequisites.md), not floating latest versions.

| Purpose | Candidate pin |
| --- | --- |
| Runtime/types | Bun 1.4.2; `@types/bun` 1.4.2 |
| Compiler/lint | Verified: TypeScript 6.0.2, ESLint 10.11.0, typescript-eslint parser/utils 8.70.1, type-fest 5.10.0; locked in D15 |
| Shared schemas / formatting | ArkType 2.2.5 / Prettier 3.9.9 |
| Persistence | Kysely 0.28.17; `kysely-libsql` 0.7.1 (C69 replaces incompatible `kysely-turso` 0.1.1); @libsql/client 0.15.14 |
| Mobile | Expo 57.0.25; React Native 0.86.3; React 19.2.3 |
| Later identity proof | Better Auth 1.7.6; install when the C01 adapter story needs it |

The original foundation checkpoint tested Bun1.3.9; current canonical checks use the isolated official Bun1.4.2 executable with explicit `--no-env-file`, without mutating global tools. Lock transitive versions in `bun.lock`. Resolve Expo companion modules through its coordinated version map when needed. Use the current approved compiler configuration, explicit parameter lint policy and Prettier; do not introduce an unreviewed dependency workaround or warning suppression. No broad lint framework or unrelated rule bundle is required.

The previous toolchain research is historical evidence only. No adjacent checkout is a runtime or build dependency.

## Resolved file scope

Application paths below remain proposed. D15 already added root package/lock/typecheck/lint configuration, canonical globals and `tests/lint`; extend those files rather than replacing tested tooling. Create only the part required by the active story. Preserve the existing documentation, title-only README and supplied ignored experiment.

```text
telephone.computer/
  package.json
  bun.lock
  tsconfig.base.json
  tsconfig.backend.json
  types/mutability.d.ts              canonical erased r/re/wr definitions
  eslint.config.mjs                   selected error-level parameter policy
  .prettierrc.json
  .prettierignore
  .gitignore                         extend for dependencies, owned build/temp output, secrets
  packages/
    contracts/
      package.json
      tsconfig.json
      src/source.ts
      src/ingest.ts
      src/suggestions.ts
      dist/                          generated, ignored; portable JS plus declarations
    storage/
      package.json
      src/tenant.ts
      src/control.ts
      src/migrate.ts
      migrations/tenant/001-foundation.ts
      migrations/control/001-foundation.ts
    ingest/
      package.json
      src/scratch.ts
      src/chat-leases.ts
      migrations/001-chat-leases.sql
  tests/
    toolchain/ownership.test.ts
    lint/                             parameter-policy/type acceptance fixtures
    toolchain/allocation.bench.ts
    contracts/source.test.ts
    contracts/ingest.test.ts
    storage/receipts.test.ts
    storage/isolation.test.ts
    ingest/chat-leases.test.ts
    integration/turso.test.ts         added with the hosted proof; explicit invocation
    integration/fly-reset.test.ts     added with approved disposable-resource proof
  messenger/                         added in S1-05
    package.json
    app.config.ts
    tsconfig.json
    index.ts
    App.tsx                          native contract/capability proof screen
    modules/connector-runtime/       only after exact upstream/build plan is recorded
    ios/                             generated native targets; changes reproducible from config/module
    android/
  docs/research/<timestamp>.sprint-1-evidence.md
  docs/research/<timestamp>.connector-capability-and-license-map.md
  docs/plans/ledger.md
  .build/                            generated backend/test output, ignored
```

Use the agreed package names/layout from 001. Storage entrypoints own explicit typed schemas; do not add a generic repository framework or wrapper around every SDK call. There are no empty `suggest`, `memory`, `media`, `notifications`, or `control` services in this sprint; create them when their stories introduce behavior. `control.ts` here is a database schema/connection boundary, not a control HTTP service.

The reusable proof harness belongs in tracked `tests/`. Temporary raw logs/downloads and exploratory notes belong in ignored scratch. Newly authored tests do not move/copy the ignored reference experiment into source.

## S1-00 — Plain compiler and lint compatibility

Completed through [004](004-ownership-and-runtime-performance.md): Bun 1.3.9 ran the supported pinned compiler/parser/lint set, real positive/negative parameter fixtures, compiler mutation checks and CLI exit checks. Frozen script-disabled installation, root lint and typecheck passed. See [dated evidence](../research/2026-09-28T02-40-39.parameter-lint-implementation-evidence.md). No macro transform or warning suppression is involved.

**Acceptance:** strict typechecking and real parameter lint run on representative accepted/rejected fixtures, including deep/shallow readonly and writable output. The rule's actual coverage matches the chosen policy. Exact versions are locked in `bun.lock`; future upgrades must retain these checks.

## S1-01 — Minimal runnable build

1. Inspect Git state and instructions, set ledger story in progress, verify the selected Bun binary/version, and write root workspace/build settings.
2. Pin the compatible ordinary toolchain, parameter lint and ArkType dependencies. Generate the lockfile; review dependency scripts and resolved versions. No blanket trust of all dependency lifecycle scripts.
3. Build shared contracts to their own `dist/` with declarations. Give the private contracts package explicit subpath exports such as `./source` pointing to `./dist/source.js` with `./dist/source.d.ts` types. Bun and Metro consume the same portable runtime schemas. No server-only imports; erased shared type declarations may be included without runtime effects.
4. Typecheck with ordinary TypeScript and run the configured ESLint policy. Build backend artifacts using Bun's standard build/transpile path; no compiler transformation stage is required. Keep production output in `.build/backend`. Unit tests may execute ordinary TypeScript with Bun; add a built-entrypoint smoke check so test success does not substitute for deployable artifact proof.
5. Check from a clean owned build output that tests cannot accidentally use stale JS. Keep deliberately invalid type/lint fixtures outside the ordinary valid application typecheck; run them through their dedicated harness.

Illustrative root script shape; these snippets are design inputs to compile/test, not executed configuration:

```json
{
  "private": true,
  "type": "module",
  "packageManager": "bun@1.4.2",
  "workspaces": ["packages/*", "messenger"],
  "scripts": {
    "build:contracts": "tsc -p packages/contracts/tsconfig.json",
    "test:backend": "bun test tests/toolchain tests/contracts tests/storage tests/ingest"
  },
  "devDependencies": {
    "@types/bun": "1.4.2",
    "prettier": "3.9.9"
  }
}
```

This partial snippet shows the workspace fit. S1-00 supplies exact compiler/lint dependencies and commands from the selected policy; S1-01 supplies build entrypoints as they exist. Register test directories as their stories create them. The final check sequence cleans only owned generated outputs, typechecks, lints, tests, builds and smoke-checks the actual artifact. A `packageManager` field records intent; verify the actual binary rather than assuming enforcement.

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "noEmit": true,
    "types": ["bun"]
  },
  "include": ["types/**/*.d.ts", "packages/storage/**/*.ts", "packages/ingest/**/*.ts", "tests/**/*.ts"],
  "exclude": ["tests/lint/fixtures/invalid", "tests/lint/fixtures/type-effects.ts", "node_modules", ".build"]
}
```

This is the proposed backend compiler-options subset; the final compiler version and shared declaration inclusion come from S1-00. The base config specifies strict checks, a justified common JS target, unchecked-index handling and exact optional properties. Contracts/mobile have separate runtime types; backend Bun globals must not leak through the base. Include the canonical mutability declarations consistently across first-party projects; do not duplicate aliases or mute type/lint errors.

**Acceptance:** fresh locked install and checks work; invalid parameter/mutation fixtures fail as intended; production entrypoint runs; portable contracts resolve without server imports; no obsolete macro dependency/config remains; README unchanged; ignored scratch remains excluded. Capture commands, exit codes and versions.

## S1-02 — Contracts and ownership

Implement only the source references, ingest responses/upload bindings and suggestion target/state shapes needed to prove boundaries. ArkType is the runtime source of truth; TypeScript types are inferred. Contract validation is not authorization.

`packages/contracts/src/ingest.ts`, receipt shape:

```ts
import { type } from "arktype";

export const IngestReceipt = type({
  kind: "'received'",
  batchId: "string > 0",
  workerFence: "number.integer >= 0",
  reservationUntil: "string.date.iso",
}).or({
  kind: "'committed'",
  batchId: "string > 0",
  receiptId: "string > 0",
}).or({
  kind: "'reupload_required'",
  batchId: "string > 0",
}).or({
  kind: "'failed'",
  batchId: "string > 0",
  retryable: "boolean",
});

export type IngestReceipt = typeof IngestReceipt.infer;
```

Verify exact schema syntax against the pinned library. At implementation, add safe-integer/max-byte/ID bounds as named documented contract limits and reject unknown fields where intended. Do not invent numeric ordering for opaque source revision IDs. Determine tenant/device from authenticated context; never trust an envelope's claim of ownership. A received ACK does not authorize deleting a client's durable replay data.

Tests must reject malformed/oversized inputs and preserve discriminant narrowing. GroupSuggestionTarget includes group and canonical source/message revision; no tenant-owned cache key. All Chats/free filters have no server AI identity. Runtime parsing plus a valid client ID never grants group membership or owner raw-context access.

For ownership, exercise a small synchronous loop with explicit input mutability and caller-owned output, resetting every mutable field on each call. Test repeated calls, empty inputs, exceptions and overlapping async callers that each own their output until completion. Reject the idea that readonly types prove unique ownership or that a returned object necessarily deoptimizes. Do not fix unsafe ownership with global request serialization or object pools.

**Acceptance:** Bun schema/ownership tests and parameter lint/type fixtures pass; a representative warmed benchmark records runtime/hardware/workload and uncertainty. No blanket zero-allocation claim from a GC count. Hermes execution is a separate S1-05 exit; Bun success cannot close it. Apply the [runtime-performance skill](../../.agents/skills/runtime-performance/SKILL.md).

## S1-03 — Local persistence and atomic receipts

Select the **libSQL Turso engine/driver lane** described in the toolchain research. Add explicit schema types and migrations for the proof's minimal owner memories/citations/invalidation edges/active projection/processing receipts/fences. Control fixture schema holds paid membership, assignments and group cache dependencies. Do not implement unrelated auth/billing tables prematurely.

Connection shape for `packages/storage/src/tenant.ts`:

```ts
import { Kysely } from "kysely";
import { LibsqlDialect } from "kysely-libsql";

// TenantSchema is the explicit table map defined by this package.
const db = new Kysely<TenantSchema>({
  dialect: new LibsqlDialect({ url: trustedUrl }),
});
```

`url` comes from trusted routing/test setup; a client-supplied tenant/database URL cannot choose the connection. Close handles explicitly. Local tests use disposable file databases inside owned test storage and never production credentials. Actual production token handling belongs to the service/provisioning story.

Prove one tenant transaction can conditionally confirm its current worker fence, insert immutable derived records and citation/invalidation edges, update active projections, and insert a unique commit receipt. Race duplicate jobs on separate connections. Reject old fences and old source revisions. A client retry after a lost ACK returns the durable result without another extraction attribution. Fail midway and verify full rollback.

Use two tenant DBs and two paid groups to verify intended schema separation and queries: memories stay owner-held; caches are group-owned; current membership plus assignment gates eligible reads; no cross-group cache union; removing an assignment invalidates dependent cached results. These are synthetic repository-query proofs, not proof of the later HTTP authentication boundary.

**Acceptance:** migrations run on empty DB and are repeatable through the migration ledger; FKs prevent orphan citation/invalidation references; rollback/dedup/fencing tests pass on the actual selected driver. Do not assert cross-database atomicity. Remote vectors/transactions and online access-epoch races remain in F03 and downstream service stories.

## S1-04 — Per-chat lease and admission

Implement the [two-level ownership contract](../requirements/devices-and-chat-leases.md) without a network server yet. The worker's scratch SQLite is the atomic authority for lease acquisition, renewal and admission. Functions are direct typed domain operations over that connection; safe out parameters apply where useful, never shared async state.

Persist one row per tenant/canonical chat in the current reservation, including authenticated device/session binding, lease ID/generation, worker fence and server expiry. The same owner/chat appearing through different groups or connection aliases still contends on one row. SQLite transaction/conditional update plus row-count checks must admit one holder. Expiry is a passed-in server time for deterministic domain tests; devices cannot choose it in production.

Test two racing devices, distinct chats, stale renewal, expired/reacquired lease, delayed chunk, wrong device/tenant/fence, old-generation context reply and worker reset. Distinguish `chat_upload_locked` from pool exhaustion. Confirm valid accepted jobs can finish after upload lease loss if the worker fence/source authorization remain valid; lease loss only stops further raw admission. Sending/reading/notifications are unaffected.

**Acceptance:** a single valid uploader per owner/chat under every interleaving tested; no extra worker allocated for a busy chat; new worker fence rejects all old tokens; bounded lease expiry has no permanent writer role. This proves local admission logic, not Fly routing or secure WSS transport.

## S1-05 — Native path and license scope

**C76 correction, 2026-09-29:** WhatsApp device-code pairing is primary and renders in ordinary React Native UI. The dedicated native QR isolation/presentation machinery has been removed. The current iOS Simulator proof reaches the international-phone input prompt and cancels without submitting a number; it does not prove pairing-code issuance or account linking. Earlier QR results remain historical and do not satisfy phone-code acceptance.

Start with the Expo development-build shell, native React Native components and the same compiled contracts. Do not use Expo Go as evidence for custom connector/NSE behavior. Build both phone platforms; verify ArkType parsing in their actual Hermes runtime with release settings before changing any JIT-related behavior. Record the framework-generated Android floor and then test the selected connector stack to choose the product minimum.

Follow the [license requirements](../requirements/connector-licensing.md). C74 stops the direct `whatsmeow` route and selects on-device evaluation of `mautrix/whatsapp` plus the separate Messenger and Instagram bridges in `mautrix/meta`. These are Go Matrix bridges, not ready-made Expo mobile modules. The approved plan 005 implementation now imports the pinned modules; the current package graph and mechanical notice-file findings are in the [dated inventory](../research/2026-09-28T17-17-00.mautrix-native-dependency-build-evidence.md). Beeper's named AGPL exceptions do not apply to this product. C75 keeps testing internal and places the exact corresponding-source/notice delivery review before release distribution; stop earlier if the actual integration creates an applicable obligation. Do not change source-session custody or add a hosted Matrix service to make a build pass.

**Current evidence:** `go test ./...`, iOS gomobile bind, iOS connector Pod target, Android `:app:assembleDebug`, TypeScript lint/typecheck/mobile typecheck/format, canonical root Bun suite (40 tests/374 assertions across nine files), `bun test tests/lint` (6 tests/192 assertions), build and built backend smoke (1 test/4 assertions) pass per implementation-owner report. The iOS 26.5 Release app builds, installs and launches on simulator `E3B3901E-53F6-4523-BD8F-3720FE30AD52`. The user-approved persistent patch `patches/@ark%2Fschema@0.56.4.patch` is declared in `package.json` and `bun.lock`; frozen script-disabled install and clean transitive-package reapplication checks pass. With the tracked patch, all three local runtimes reject unlinked synthetic accounts after relaunch. The implemented C76 phone flow also starts locally, reaches the international-number prompt, and cancels without submitting a number; a separate Go test starts the pinned phone flow, observes `phone_number_required`, and cancels. These prove local initiation/input/cancellation only, not code issuance or source account login. Debug app linking remains blocked on `expo-dev-launcher` RN symbols. No history/send/media, physical-device protected-file, background/relay, distribution or Android Simulator proof is claimed. Android and physical-device validation remain deferred; Android remains MVP. Backend multipart migration/source-stable revision provenance and C75 source/notice review remain open. S1-05/F01 is partial; S1-07 first-slice decision remains no-go. [Current C76 evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md), [simulator/patch evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md), [prior Debug link evidence](../research/2026-09-28T18-00-02.ios-simulator-link-failure.md).

With authorized internal test access, prove login, text/file send and receive, history cursor, local key custody, reconnect and multi-device behavior separately for WhatsApp, Instagram and Messenger. The tracked ArkType patch now lets the Release simulator open all three local runtimes and reject unlinked synthetic accounts after restart, but no source account was linked and no network behavior was exercised. Debug app linking still fails. Defer Android Simulator and physical-device testing on both platforms to later sprints; these remain required before device acceptance. Keep OS lifecycle and notification-delivery limits explicit.

**Acceptance:** exact versions/licenses/build graph; both native builds; Hermes contracts; real-device evidence for every claimed capability; explicit unproven rows for the rest. Keep a provisional linkage/source map during integration and resolve the exact disclosure/source-notice package before the first external distribution under C75. No repository is published by this sprint.

### Stopped direct `whatsmeow` binding spike

C74 stops the previously proposed scratch-only `whatsmeow`/`gomobile` facade probe. That specific probe was never authored or run; the current Go toolchain, selected connector graph and generated bindings belong to the later approved Mautrix plan. Its [research](../research/2026-09-28T13-29-27.whatsapp-mobile-bind-decision-gate.md) and [source refresh](../research/2026-09-28T13-41-15.connector-source-refresh-v2609.md) remain historical evidence, not an active approval request. Do not create `docs/scratch/2026-09-28.whatsapp-facade-spike/` or use its pins as the selected bridge revisions.

### Approved implementation — `mautrix` mobile adapter

Read-only inspection pinned [WhatsApp v26.09, Meta v26.09 and `mautrix/go` v0.31.0](../research/2026-09-28T15-32-31.mautrix-v2609-mobile-seam-audit.md). The three upstream connector packages implement `bridgev2.NetworkConnector` and require a `bridgev2.Bridge` with database, command processor and `MatrixConnector`/`MatrixAPI` implementations. Their standalone `mxmain` binaries are service entrypoints. A direct `gomobile` bind of those executables is not an on-device messenger integration.

The method/custody map and [file-level implementation plan](005-mautrix-mobile-adapter.md) completed the planning gate. The user's 2026-09-28 “lgtm” approved this Go/native implementation, which is now in progress. Approval is not build or device evidence.

1. Complete and review the pinned `MatrixConnector`/`MatrixAPI` mappings to the owner-local conversation store, media cache and typed source contract. Test durable IDs, event order, history/backfill, read/send/echo and login behavior. Do not fill interface methods with no-op stubs to satisfy compilation.
2. Prove that the in-process Matrix-side adapter preserves C21/C54 custody without a homeserver or helper process. Map bridge SQLite/session material, protected storage, lifecycle and extension access. Keep the current 49-module notice/native inventory provisional until exact source, copied/modified files and platform packaging are reviewed.
3. Current Go tests and both gomobile binds pass; the iOS connector-module Pod target compiles, and Android `:app:assembleDebug` passes. iOS 26.5 Release build/install/launch passes with the tracked ArkType patch and frozen reinstall reapplication. Three local connector runtimes reject unlinked synthetic identities after app relaunch. The C76 phone flow starts, reaches the number prompt and cancels without submitting a number; the local Go test also observes `phone_number_required` and cancels. Root Bun passes 40/374 across nine files; required lint tests pass 6/192. Debug full-app link remains blocked on Expo dev-launcher RN symbols. Do not infer code issuance, linked-account behavior, history/send/media, physical protected-file security or Debug success from these local proofs. Pairing-code issuance, account linking, and broader source behavior remain open. [Current C76 evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md), [prior simulator/patch evidence](../research/2026-09-28T18-53-22.ios-release-arktype-hermes-gate.md). Earlier directory-filter child-output failures remain historical; the underlying cause is unknown.
4. Exercise the selected bridge path on both phone platforms with internal accounts/devices, then record per-network capability gaps. Keep external distribution closed until C75's exact source/notice review; stop sooner if a pre-release trigger is identified. Fly remains punted under C73.

If the in-process adapter proves disproportionate or requires a helper process, hosted source sessions, changed key custody or an unsupported workaround, stop and present the concrete alternatives: a separately approved Matrix architecture, a narrower protocol-library route, or leaving F01 blocked. Do not silently change C21/L07 or pretend the full bridge works as a mobile SDK.

## S1-06 — Hosted proof, once resources are authorized

Do not provision resources merely because this document lists the step. C80 removed Turso's application-side free-tier preflight and permits Turso use as needed while retaining C70's no-spend boundary; prefer local tests. Read-only inventory found an undeployed Fly app with no Machines/volumes under a paid-plan organization flag, and a healthy Turso group with no visible databases. The user revised the Turso group token to include `db:mint-token`, then directed Turso proof to proceed while punting Fly (C73). A 4 MB capped disposable Turso database, one-day SQL token and synthetic hosted proof passed; both sequential test databases were deleted and verified absent. The organization plan/overage view still returns 403, and immediate usage telemetry showed zero despite actual writes, so this is not account-billing proof. [Initial inventory](../research/2026-09-28T11-01-21.hosted-zero-spend-inventory.md), [credential refresh](../research/2026-09-28T11-41-20.revised-turso-credential-gate.md), [hosted execution](../research/2026-09-28T12-21-33.hosted-turso-receipt-vector-proof.md). Fly's exact zero-cost pool slot and cleanup scope remain unverified and deferred.

Run the local receipt/fence cases against hosted Turso with two concurrent clients, plus filtered vector results that exclude invalid/superseded records. Verify stale-owner writes fail after fencing advances. Record actual transaction behavior rather than inferring it from SQLite success.

Create one approved disposable Fly worker/volume slot. Verify a tenant reserves the entire clean slot, exhaustion returns an error, and raw fixture content remains only in owned scratch. Success, fatal failure and simulated crash all follow the same destroy-instance/destroy-volume/recreate path. Disable raw snapshot retention. Confirm both new resource IDs and empty storage before making the slot available; a failed destroy or replacement leaves it unavailable. Reset must invalidate all chat leases. No other tenant is admitted to residual storage and no automatic pool expansion is introduced.

**Acceptance:** recorded hosted transaction/vector outcomes; actual Machine/volume lifecycle IDs; crash/timeout cases and no-raw-retention checks. Mocks/local files do not pass this gate. F03 is only complete once both local and hosted evidence satisfy its requirements.

## S1-07 — Review, handoff and next sprint

Update the ledger and dated evidence with commands, exact versions, reproducible fixture identities and pass/fail/unrun status. Promote only proven choices into 001 and the relevant requirements. Retain failures and uncertainty. Recheck local links, schema examples, ignored files and Git status; no commit is implied.

The local milestone is done when S1-01–04 pass and S1-05/06 have accurate remaining gates. Full feasibility is done only when required device/cloud evidence also passes. P01 can then extend that foundation with needed service entrypoints and CI; no second scaffold/rewrite should be necessary.

The following sprint targets the first WhatsApp end-to-end slice: identity/test entitlements and new paid group → selected owner chat → exclusive ingest → cited tenant memory → authorized group retrieval/cache → stable inline reply → composer refinement/explicit send, with source-native notifications. It needs F04 provider evaluation/policy before real-message inference. Final pricing/live collection, public OSS launch polish, tablets and optional TikTok do not block the local foundation.

## Stop conditions and decisions

No further product questionnaire is needed for this scope. The former publication dependency is removed; reuse the completed targeted ownership/lint tooling when beginning approved product work. Ask a focused question only if evidence requires a changed requirement: unsafe output ownership, incompatible database transactions, source credentials leaving the device, unavailable native background delivery, broader licensing scope before distribution, or another out-of-convention design.

### Active gates after local implementation

| Gate | Observation | Next authorized step |
| --- | --- | --- |
| S1-03 same-process writer | C69 adapter passes the two-process race, but `Promise.all` writes on even one shared Kysely handle return `SQLITE_BUSY`; a handle alone is not a mutex. The initial `busy_timeout=250` is retained for the first local transaction but does not persist after the client's native connection changes. | C72 approved the planned `TenantWriter`. Local same-process, failure, close and independent-owner checks pass; [evidence](../research/2026-09-28T11-20-29.sprint-1-tenant-writer-evidence.md). Hosted Turso and future service ownership still need proof. |
| S1-05 native/device | Historical Android arm64 debug/release APKs and iOS 26.5 shell proofs remain historical. Current iOS 26.5 Release app build/install/launch, tracked ArkType patch, frozen reapplication check, and three-network zero-account local startup/rejection after relaunch pass. Debug link remains blocked on Expo dev-launcher/RN symbols. Source behavior and physical protected-file proof remain unverified. Android Emulator 36.6.11 (~1.1 GB), AVDs and system images are absent. | Current validation is iOS Simulator-only. ArkType patch approval/reproducibility gate is closed; resolve Debug link separately. Defer Android Simulator and physical-device proofs to later sprints. Android remains MVP; other native/account/network gates remain open. |
| S1-05 connector build, notices and devices | Go tests/bindings, connector Pod target and Android debug app pass. iOS 26.5 Release build/install/launch and three-runtime unlinked-account/relaunch checks pass. C76 phone flow reaches number prompt and cancels without submission; local Go flow reaches `phone_number_required` and cancels. Root tests 40/374; lint tests 6/192. Debug full-app link remains blocked on RN symbols. Pairing-code issuance/link, history/send/media, physical protected-store proof remain unproven. [Current evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md) | Keep S1-05/F01 partial. Pairing-code issuance/link, history/send/media, source/notice review, physical storage and Debug gates remain open. Defer Android Simulator and physical-device proofs to later sprints. Keep backend multipart migration and source-stable revision provenance open. |
| S1-06 hosted and cost | C73 punts Fly. The two-client Turso hosted receipt/fence/rollback/revision/vector test passed 16 assertions on a capped disposable database; both sequential test databases were deleted and verified absent. Turso's organization plan/overage view remains inaccessible and immediate usage telemetry is not billing proof. [Hosted evidence](../research/2026-09-28T12-21-33.hosted-turso-receipt-vector-proof.md) | Keep Fly Machine/volume creation and fresh-worker reset unrun until a later user direction and verified zero-cost slot. Do not claim account billing, production token custody, or full S1-06 completion from the Turso proof. |

### Approved writer implementation — C72

The measured same-process `SQLITE_BUSY` result rules out relying on one Kysely handle per tenant. Recommend a single writer object **per tenant database instance per process**. Keep the approved `kysely-libsql` driver, Kysely migrations and transaction bodies. This object owns only the in-process write order; database constraints and the worker fence remain authoritative across processes. Do not add a retry flag, broad repository framework or global cross-tenant queue.

The user approved this file-level plan as part of C72. The implemented local sequence is:

1. In `packages/storage/src/tenant.ts`, wrap the existing `commitMemory` and `invalidateSource` transaction bodies in a `TenantWriter` bound to one `Kysely<TenantSchema>` instance. Its private promise tail orders those two methods, preserves each caller's result/error, advances after a failure and rejects new calls once closing starts. Keep migrations before writer admission. The core code shape is:

   ```ts
   #tail: Promise<void> = Promise.resolve();

   #enqueue<T>(operation: r<() => Promise<T>>): Promise<T> {
     if (this.#closing) {
       return Promise.reject(new Error("Tenant writer is closed"));
     }
     const result = this.#tail.then(operation);
     this.#tail = result.then(() => undefined, () => undefined);
     return result;
   }
   ```

   `commitMemory` and `invalidateSource` become methods that enter this one lane; their private transaction functions retain the current fence, source-revision, citation and receipt logic. Closing drains the tail and then destroys the handle. No tenant ID is accepted from a client to choose this object.
2. In `tests/storage/receipts.test.ts`, add same-process `Promise.all` cases for the same and distinct job keys, a failed transaction followed by a successful one, a queued invalidation and close. Keep the existing two-process race. In `tests/storage/isolation.test.ts`, verify independent owner writers make progress without a shared queue. Do not modify `migrations/` or shared HTTP contracts for this change.
3. Run strict lint/typecheck/format, the direct storage tests, full suite and repeated two-process race. Record the repository-cwd runner behavior separately. Update the dated evidence and ledger only after the queue's measured outcomes are known. Hosted Turso and multi-Machine contention remain S1-06 gates.

The scoped owner API now has explicit C72 authorization and [local evidence](../research/2026-09-28T11-20-29.sprint-1-tenant-writer-evidence.md). The sibling “Plan AI messaging copilot” chat reviewed the duplicate-wrapper concern and recommended retaining the documented one-writer-per-owned-handle convention for S1: a registry for one Kysely object would not prevent separate handles or raw-handle bypass, while the future service must create and reuse one writer for each tenant handle and own its shutdown. No current call site constructs duplicate wrappers. Broader APIs or a change from this plan still go to that sibling chat under C72.

Historical S1-07 review: S1-01–04 local behavior and C72 writer evidence remain. Current root `bun run test` passes 40 tests/374 assertions across nine files; `bun test tests/lint` passes 6/192; lint, typecheck, format, backend build and mobile typecheck pass. Mautrix Go tests/bindings, iOS connector Pod target, Android debug build, iOS 26.5 Release build/install/launch and frozen/reproducible ArkType patch pass per reported evidence. The iOS Simulator phone flow reaches the international-number prompt and cancels without submission; the local Go flow reaches `phone_number_required` and cancels. Pairing-code issuance, linking, history/send/media, Debug link, physical protected-file/device acceptance, backend multipart/revision provenance and source/notice gates remain open; Android Simulator is deferred and Android remains MVP. Fly worker reset is explicitly deferred by C73. First end-to-end slice: **no go**. [C76 evidence](../research/2026-09-29T01-54-50.whatsapp-phone-pairing-simulator-evidence.md).

Current S1-07 handoff: the approved local continuation through Plan046 is complete (736 tests/8,966 assertions/93files, zero failures; required static/build/affected-Go gates and built smoke2/28 pass). The saved-source first fake suggestion/draft and disposable two-member ALL/ACK/historical recovery are distinct proofs. The older retained obligation, fresh paired-Simulator ALL and deferred product/device/Fly/release gates remain open. See [handoff007](007-current-test-handoff.md).

This document remains the reviewed implementation plan under [agents.md](../../agents.md). The user authorized beginning Sprint 1 on 2026-09-28. [The ledger](ledger.md) records each local story's state and the device/cloud gates selected for later work.
