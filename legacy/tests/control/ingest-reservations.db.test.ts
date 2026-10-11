import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  CreatePaidGroupResult,
  IngestResource,
  IssueContextTicket,
  IssueContextTicketResult,
  IssueIngestTicket,
  ingestResourceKey,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLinkResult,
  ReserveIngest,
} from "@telephone/contracts/control";
import {
  CloseContext,
  ContextCallAuthorization,
  ContextCallIdentity,
  ContextCallSettlement,
  ContextClosed,
  ContextSocketAuthority,
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_RESULT_BYTES,
} from "@telephone/contracts/context";
import {
  MAX_OBSERVED_STEP_BYTES,
  LookupIngestTerminal,
  ObservedWorkStep,
  ReadCommonSuggestion,
  SealedObservedWork,
} from "@telephone/contracts/observed-work";
import { canonicalChatKey, SourceNetwork } from "@telephone/contracts/source";
import {
  IngestActivation,
  AdmitSavedUploadContinuation,
  AdmitFirstOriginal,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  OriginalMemberResult,
  RecordReceivedManifest,
  ClaimAdmittedContinuation,
  ContinueAdmittedBatch,
  IngestSocketGrant,
  type RecordReceivedManifest as RecordReceivedManifestValue,
  StageAdmission,
  StageDeclaration,
  type StageAdmission as StageAdmissionValue,
  type StageDeclaration as StageDeclarationValue,
} from "@telephone/contracts/ingest";
import {
  IngestLifecycleOperation,
  type IngestReplacementCandidate,
} from "@telephone/contracts/ingest-lifecycle";
import {
  Migrator,
  sql,
  type Kysely,
  type KyselyPlugin,
  type Migration,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type Transaction,
  type TransactionBuilder,
} from "kysely";

import {
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import {
  IngestRecycleManager,
  type IngestWorkerLifecycle,
} from "../../packages/control/src/recycle.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import {
  IngestReservationService,
  type IngestOwnerOpener,
} from "../../packages/control/src/ingest-reservations.js";
import { firstOriginalIdentity } from "../../packages/storage/src/source-original-identity.js";
import { commitConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import { settleSourceCacheBarrier } from "../../packages/suggest/src/source-invalidation.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "../../packages/control/src/ingest-worker-credentials.js";
import {
  TENANT_SCHEMA_VERSION,
  claimTenantProvisioning,
  hasCurrentTenantManifest,
  recordTenantProvisioningCreateDispatched,
  recordTenantProvisioningReceipt,
} from "../../packages/control/src/tenants.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import type {
  TursoDatabase,
  TursoProvider,
} from "../../packages/control/src/turso.js";
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../../packages/storage/migrations/tenant/007-processing-outcomes.js";
import { tenantSourceTimePrecisionMigration } from "../../packages/storage/migrations/tenant/008-source-time-precision.js";
import { tenantSourceChangeRejectionsMigration } from "../../packages/storage/migrations/tenant/009-source-change-rejections.js";
import { tenantIngestFenceClaimsMigration } from "../../packages/storage/migrations/tenant/010-ingest-fence-claims.js";
import { tenantReceivedManifestsMigration } from "../../packages/storage/migrations/tenant/011-received-manifests.js";
import { tenantSourceRevisionClaimsMigration } from "../../packages/storage/migrations/tenant/012-source-revision-claims.js";
import { tenantObservedWorkMigration } from "../../packages/storage/migrations/tenant/013-observed-work-receipts.js";
import { tenantObservedContextProofsMigration } from "../../packages/storage/migrations/tenant/014-observed-snapshot-context-proofs.js";
import { tenantIngestFenceTerminalsMigration } from "../../packages/storage/migrations/tenant/015-ingest-fence-terminals.js";
import { tenantAdmittedUploadContinuationsMigration } from "../../packages/storage/migrations/tenant/016-admitted-upload-continuations.js";

// A named, one-slot test inventory. It is inserted only by this fixture; no
// application endpoint can seed product inventory.
const resource = IngestResource.assert({
  slotId: "fixture-slot",
  workerId: "fixture-worker",
  machineId: "fixture-machine",
  volumeId: "fixture-volume",
  resourceGeneration: 1,
});
const rpcSecret = "synthetic-ingest-rpc-secret-with-sufficient-length";
const tursoConfig = {
  organization: "ingest-fixture-org",
  group: "default",
  managementToken: "synthetic-provider-token",
};
const syntheticWorkerOrigin = "https://worker-fixture.example.test";
const fixtureHostname = "ingest-fixture.turso.io";
const fixtureDatabaseId = "provider-fixture-db";
const fixtureSlotCredential = deriveIngestWorkerCredential(rpcSecret, resource);

interface AcceptedScope {
  actorId: string;
  assignmentEpoch: number;
  assignmentId: string;
  chat: { network: "whatsapp"; accountId: string; conversationId: string };
  connectionGeneration: string;
  cookie: string;
  groupId: string;
  registrationId: string;
  reservationInput: ReturnType<typeof ReserveIngest.assert>;
  ruleRevision: number;
  sessionId: string;
  sourceLinkId: string;
}

interface ReservationFixture {
  authOrigin: string;
  control: Kysely<ControlSchema>;
  directory: string;
  handle(request: r<Request>): Promise<Response>;
  owner: Kysely<TenantSchema>;
  ownerDestroyCount(): number;
  ownerQueriesAfterDestroy(): number;
  terminalCommitAcknowledgementFailures(): number;
  providerCounts: { create: number; inspect: number; mint: number };
  reopenHandle(): Promise<(request: r<Request>) => Promise<Response>>;
  scopes: AcceptedScope[];
  service: IngestReservationService;
  signInOwner(): Promise<string>;
  signInForeign(): Promise<string>;
}

interface FixtureOptions {
  seedSlot?: boolean;
  ownerPlugin?: KyselyPlugin;
  controlPlugin?: KyselyPlugin;
  afterProviderInspect?: (db: wr<Kysely<ControlSchema>>) => Promise<void>;
  afterOwnerOpen?: (db: wr<Kysely<ControlSchema>>) => Promise<void>;
  throwAfterTerminalCommitAcknowledgement?: boolean;
  transactionFailureTrace?: (
    database: "control" | "owner",
    error: unknown,
    invocationStack: string,
  ) => void;
  transactionStartGate?: (
    database: "control" | "owner",
    invocationStack: string,
  ) => Promise<void>;
}

function traceTransactionFailures<DB>(
  input: re<{
    database: Kysely<DB>;
    label: "control" | "owner";
    trace: r<NonNullable<FixtureOptions["transactionFailureTrace"]>>;
    beforeExecute?: FixtureOptions["transactionStartGate"];
  }>,
): Kysely<DB> {
  const { database, label, trace, beforeExecute } = input;
  return new Proxy(database, {
    get(target: r<Kysely<DB>>, property: r<PropertyKey>) {
      if (property !== "transaction") {
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return () => {
        const invocationStack =
          new Error("Kysely transaction invocation").stack ?? "";
        const builder: TransactionBuilder<DB> = target.transaction();
        return new Proxy(builder, {
          get(
            builderTarget: r<TransactionBuilder<DB>>,
            builderProperty: r<PropertyKey>,
          ) {
            if (builderProperty !== "execute") {
              const value: unknown = Reflect.get(
                builderTarget,
                builderProperty,
                builderTarget,
              );
              return typeof value === "function"
                ? value.bind(builderTarget)
                : value;
            }
            return <T>(
              callback: r<(trx: wr<Transaction<DB>>) => Promise<T>>,
            ): Promise<T> => {
              const execute = () =>
                builderTarget.execute(callback).catch((error: unknown) => {
                  trace(label, error, invocationStack);
                  throw error;
                });
              return beforeExecute === undefined
                ? execute()
                : beforeExecute(label, invocationStack).then(execute);
            };
          },
        });
      };
    },
  });
}

const controls: Kysely<ControlSchema>[] = [];
const owners: Kysely<TenantSchema>[] = [];
const services: IngestReservationService[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const service of services) await service.close();
  for (const db of owners) await db.destroy();
  for (const db of controls) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  services.length = 0;
  owners.length = 0;
  controls.length = 0;
  directories.length = 0;
});

async function fixture(
  options: r<FixtureOptions> = {},
): Promise<ReservationFixture> {
  const directory = await makeTempDir("telephone-ingest-reservations-");
  directories.push(directory);
  const control = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controls.push(control);
  await migrateControl(control);

  const emails: AuthEmail[] = [];
  const authOrigin = "http://localhost:8080";
  const auth = createControlAuth(
    control,
    authOrigin,
    crypto.randomUUID().replaceAll("-", ""),
    async (email: r<AuthEmail>) => {
      emails.push(email);
    },
  );
  const groups = new GroupService(control);
  let service: IngestReservationService | undefined;
  const providerCounts = { create: 0, inspect: 0, mint: 0 };
  let ownerDestroyCount = 0;
  let ownerQueriesAfterDestroy = 0;
  let terminalCommitAcknowledgementFailures = 0;
  const provider: TursoProvider = {
    async inspect(name: string): Promise<TursoDatabase | null> {
      providerCounts.inspect++;
      await options.afterProviderInspect?.(control);
      return {
        id: fixtureDatabaseId,
        hostname: fixtureHostname,
        name,
        group: tursoConfig.group,
      };
    },
    async create(): Promise<never> {
      providerCounts.create++;
      throw new Error("Provider create is outside this fixture");
    },
    async mint(): Promise<string> {
      providerCounts.mint++;
      return "synthetic-owner-sql-token";
    },
  };
  let ownerDatabase: Kysely<TenantSchema> | undefined;
  const open: IngestOwnerOpener = async (
    database: r<TursoDatabase>,
    token: string,
  ): Promise<Kysely<TenantSchema>> => {
    if (
      database.hostname !== fixtureHostname ||
      token !== "synthetic-owner-sql-token" ||
      ownerDatabase === undefined
    )
      throw new Error("Fixture owner database identity mismatch");
    const serviceDatabase = await openTenantDatabase(
      `file:${join(directory, `${database.name}.db`)}`,
      token,
    );
    let ownerDatabaseDestroyed = false;
    const ownerPlugin: KyselyPlugin = {
      transformQuery(args: re<PluginTransformQueryArgs>) {
        if (ownerDatabaseDestroyed) ownerQueriesAfterDestroy++;
        return args.node;
      },
      async transformResult(args: re<PluginTransformResultArgs>) {
        return args.result;
      },
    };
    const openedDatabase =
      options.ownerPlugin === undefined
        ? serviceDatabase
        : serviceDatabase.withPlugin(options.ownerPlugin);
    const ownerWithLifecyclePlugin = openedDatabase.withPlugin(ownerPlugin);
    const returnedDatabase =
      options.transactionFailureTrace === undefined
        ? ownerWithLifecyclePlugin
        : traceTransactionFailures({
            database: ownerWithLifecyclePlugin,
            label: "owner",
            trace: options.transactionFailureTrace,
            beforeExecute: options.transactionStartGate,
          });
    const faultInjectedDatabase = new Proxy(returnedDatabase, {
      get(target: r<Kysely<TenantSchema>>, property: r<PropertyKey>) {
        if (property !== "transaction") {
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        }
        return () => {
          const transaction = target.transaction();
          return new Proxy(transaction, {
            get(
              transactionTarget: r<typeof transaction>,
              transactionProperty: r<PropertyKey>,
            ) {
              const value: unknown = Reflect.get(
                transactionTarget,
                transactionProperty,
                transactionTarget,
              );
              if (
                transactionProperty !== "execute" ||
                typeof value !== "function"
              )
                return typeof value === "function"
                  ? value.bind(transactionTarget)
                  : value;
              return async <T>(
                callback: r<(trx: wr<Transaction<TenantSchema>>) => Promise<T>>,
              ): Promise<T> => {
                const result = await transaction.execute(callback);
                if (
                  options.throwAfterTerminalCommitAcknowledgement === true &&
                  terminalCommitAcknowledgementFailures === 0
                ) {
                  const terminal = await target
                    .selectFrom("ingest_fence_terminals")
                    .select("reservation_id")
                    .executeTakeFirst();
                  if (terminal !== undefined) {
                    terminalCommitAcknowledgementFailures++;
                    throw new Error(
                      "Fixture lost terminal COMMIT acknowledgement",
                    );
                  }
                }
                return result;
              };
            },
          });
        };
      },
    });
    const monitoredDatabase = new Proxy(faultInjectedDatabase, {
      get(target: r<Kysely<TenantSchema>>, property: r<PropertyKey>) {
        if (property === "destroy")
          return async (): Promise<void> => {
            ownerDestroyCount++;
            ownerDatabaseDestroyed = true;
            await target.destroy();
          };
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    owners.push(monitoredDatabase);
    await options.afterOwnerOpen?.(control);
    return monitoredDatabase;
  };
  const workerRequest = async (
    url: r<string>,
    init: re<RequestInit>,
  ): Promise<Response> => {
    if (
      url !== `${syntheticWorkerOrigin}/internal/activate` ||
      init.method !== "POST"
    )
      throw new Error("Unexpected fixture worker request");
    const authorization = new Headers(init.headers).get("Authorization");
    const body = JSON.parse(String(init.body)) as {
      reservationId: string;
      workerFence: number;
    };
    const activation = await service!.checkActivation(
      authorization?.replace(/^Bearer /, "") ?? "",
      body.reservationId,
      body.workerFence,
    );
    const parsed = IngestActivation.assert(activation);
    return Response.json({
      kind: "activated",
      reservationId: parsed.reservationId,
      tenantId: parsed.tenantId,
      workerFence: parsed.workerFence,
      reservationUntil: parsed.reservationUntil,
      resource: parsed.resource,
      receiptId: "fixture-activation-receipt",
    });
  };
  const serviceControl =
    options.controlPlugin === undefined
      ? control
      : control.withPlugin(options.controlPlugin);
  service = new IngestReservationService(
    options.transactionFailureTrace === undefined
      ? serviceControl
      : traceTransactionFailures({
          database: serviceControl,
          label: "control",
          trace: options.transactionFailureTrace,
          beforeExecute: options.transactionStartGate,
        }),
    provider,
    tursoConfig,
    rpcSecret,
    open,
    workerRequest,
    authOrigin,
  );
  services.push(service);
  const handle = createControlHandler(auth, control, groups, service);

  const signUp = async (email: string): Promise<void> => {
    const response = await handle(
      new Request(`${authOrigin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Ingest Test",
          email,
          password: "long-ingest-test-password-123",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const verification = emails.at(-1)?.url;
    if (verification === undefined) throw new Error("Verification URL missing");
    expect((await handle(new Request(verification))).status).toBe(302);
  };
  const signIn = async (email: string): Promise<string> => {
    const response = await handle(
      new Request(`${authOrigin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "long-ingest-test-password-123",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) throw new Error("Session cookie missing");
    return cookie;
  };
  const ownerEmail = "owner@ingest-test.example";
  await signUp(ownerEmail);
  const firstCookie = await signIn(ownerEmail);
  const firstSession = await auth.api.getSession({
    headers: new Headers({ cookie: firstCookie }),
  });
  if (firstSession === null) throw new Error("Owner session missing");
  const actorId = firstSession.user.id;

  await control
    .insertInto("pilot_creation_grants")
    .values({
      id: `pilot-${crypto.randomUUID()}`,
      tenant_id: actorId,
      issued_at: new Date().toISOString(),
      consumed_group_id: null,
    })
    .execute();
  const groupResponse = await handle(
    new Request(`${authOrigin}/v1/groups`, {
      method: "POST",
      headers: { cookie: firstCookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `group-${crypto.randomUUID()}`,
        name: "Fixture group",
      }),
    }),
  );
  expect(groupResponse.status).toBe(201);
  const created = CreatePaidGroupResult.assert(await groupResponse.json());
  if (created.kind !== "created")
    throw new Error("Fixture paid group was not created");

  const claimTime = new Date().toISOString();
  const claim = await claimTenantProvisioning(
    control,
    actorId,
    created.tenantOperationId,
    1,
    tursoConfig.organization,
    tursoConfig.group,
    crypto.randomUUID(),
    claimTime,
  );
  if (claim.kind !== "claimed") throw new Error("Fixture tenant claim missing");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    control,
    claim.claim,
    claimTime,
  );
  if (dispatched.kind !== "updated")
    throw new Error("Fixture provisioning dispatch failed");
  const providerReceipt = await recordTenantProvisioningReceipt(
    control,
    dispatched.claim,
    {
      databaseId: fixtureDatabaseId,
      databaseName: claim.claim.databaseName,
      hostname: fixtureHostname,
      organizationId: tursoConfig.organization,
      groupName: tursoConfig.group,
    },
    claimTime,
  );
  if (providerReceipt.kind !== "updated")
    throw new Error("Fixture provider receipt missing");
  ownerDatabase = await openTenantDatabase(
    `file:${join(directory, `${claim.claim.databaseName}.db`)}`,
  );
  owners.push(ownerDatabase);
  await migrateTenant(ownerDatabase);
  await claimTenantIdentity(ownerDatabase, actorId, claim.claim.databaseName);
  expect(
    await groups.confirmTenantReady(ownerDatabase, providerReceipt.claim),
  ).toMatchObject({ kind: "activated" });

  const chats = [
    {
      network: "whatsapp" as const,
      accountId: "wa-account-fixture",
      conversationId: "chat-first",
    },
    {
      network: "whatsapp" as const,
      accountId: "wa-account-fixture",
      conversationId: "chat-second",
    },
  ];
  const bindResponse = await handle(
    new Request(`${authOrigin}/v1/me/chat-bindings`, {
      method: "POST",
      headers: { cookie: firstCookie, "content-type": "application/json" },
      body: JSON.stringify({ chats }),
    }),
  );
  expect(bindResponse.status).toBe(200);
  const selectionResponse = await handle(
    new Request(`${authOrigin}/v1/groups/${created.groupId}/selection`, {
      method: "PATCH",
      headers: { cookie: firstCookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `selection-${crypto.randomUUID()}`,
        expectedRevision: 0,
        add: chats,
      }),
    }),
  );
  expect(selectionResponse.status).toBe(200);

  const currentScope = await control
    .selectFrom("paid_groups")
    .innerJoin(
      "chat_selection_rules",
      "chat_selection_rules.group_id",
      "paid_groups.id",
    )
    .select([
      "paid_groups.access_revision as accessRevision",
      "chat_selection_rules.revision as ruleRevision",
    ])
    .where("paid_groups.id", "=", created.groupId)
    .executeTakeFirstOrThrow();

  const scopes: AcceptedScope[] = [];
  for (let index = 0; index < 2; index++) {
    const cookie = index === 0 ? firstCookie : await signIn(ownerEmail);
    const session = await auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    if (session === null) throw new Error("Second owner session missing");
    const deviceResponse = await handle(
      new Request(`${authOrigin}/v1/ingest/devices`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          installationId: `installation-${index}-${crypto.randomUUID()}`,
        }),
      }),
    );
    expect(deviceResponse.status).toBe(200);
    const device = RegisterIngestDeviceResult.assert(
      await deviceResponse.json(),
    );
    if (device.kind !== "registered")
      throw new Error("Fixture device registration failed");
    const chat = chats[index];
    if (chat === undefined) throw new Error("Fixture chat missing");
    const linkResponse = await handle(
      new Request(`${authOrigin}/v1/ingest/source-links`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          registrationId: device.registrationId,
          localConnectionId: `${index + 1}`.repeat(48),
          linkEpoch: `${index + 3}`.repeat(48),
          groupId: created.groupId,
          chat,
          expectedAccessRevision: currentScope.accessRevision,
          expectedRuleRevision: currentScope.ruleRevision,
        }),
      }),
    );
    expect(linkResponse.status).toBe(200);
    const link = RegisterIngestSourceLinkResult.assert(
      await linkResponse.json(),
    );
    if (link.kind !== "registered")
      throw new Error("Fixture source link failed");
    scopes.push({
      actorId,
      assignmentEpoch: link.assignmentEpoch,
      assignmentId: link.assignmentId,
      chat,
      connectionGeneration: link.localConnectionId,
      cookie,
      groupId: created.groupId,
      registrationId: device.registrationId,
      reservationInput: ReserveIngest.assert({
        operationId: `reserve-${index}-${crypto.randomUUID()}`,
        registrationId: device.registrationId,
        sourceLinkId: link.sourceLinkId,
        groupId: created.groupId,
        chat,
        connectionGeneration: link.localConnectionId,
        expectedAccessRevision: link.accessRevision,
        expectedRuleRevision: link.ruleRevision,
        assignmentId: link.assignmentId,
        assignmentEpoch: link.assignmentEpoch,
      }),
      ruleRevision: link.ruleRevision,
      sessionId: session.session.id,
      sourceLinkId: link.sourceLinkId,
    });
  }

  if (options.seedSlot === true) {
    await control
      .insertInto("ingest_worker_slots")
      .values({
        id: resource.slotId,
        worker_id: resource.workerId,
        machine_id: resource.machineId,
        volume_id: resource.volumeId,
        resource_generation: resource.resourceGeneration,
        worker_origin: syntheticWorkerOrigin,
        wss_path: "/ingest",
        lifecycle_authority_id: "fixture-lifecycle-authority",
        clean_receipt_id: "fixture-clean-resource-receipt",
        verified_at: new Date().toISOString(),
        credential_digest: ingestWorkerCredentialDigest(fixtureSlotCredential),
        state: "available",
      })
      .execute();
  }
  return {
    authOrigin,
    control,
    directory,
    handle,
    owner: ownerDatabase,
    ownerDestroyCount: () => ownerDestroyCount,
    ownerQueriesAfterDestroy: () => ownerQueriesAfterDestroy,
    terminalCommitAcknowledgementFailures: () =>
      terminalCommitAcknowledgementFailures,
    providerCounts,
    scopes,
    service,
    async reopenHandle(): Promise<(request: r<Request>) => Promise<Response>> {
      const reopened = new IngestReservationService(
        control,
        provider,
        tursoConfig,
        rpcSecret,
        open,
        workerRequest,
        authOrigin,
      );
      services.push(reopened);
      return createControlHandler(auth, control, groups, reopened);
    },
    async signInOwner(): Promise<string> {
      return signIn(ownerEmail);
    },
    async signInForeign(): Promise<string> {
      const email = `foreign-${crypto.randomUUID()}@example.test`;
      await signUp(email);
      return signIn(email);
    },
  };
}

function reserveBody(
  scope: r<AcceptedScope>,
  operationId = scope.reservationInput.operationId,
) {
  return ReserveIngest.assert({ ...scope.reservationInput, operationId });
}

async function postJSON(
  app: r<ReservationFixture>,
  path: string,
  body: unknown,
  options: r<{ cookie?: string; credential?: string }> = {},
): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  if (options.cookie !== undefined) headers.set("cookie", options.cookie);
  if (options.credential !== undefined)
    headers.set("authorization", `Bearer ${options.credential}`);
  return app.handle(
    new Request(`${app.authOrigin}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
}

function issueBody(
  scope: r<AcceptedScope>,
  reservationId: string,
  operationId = scope.reservationInput.operationId,
) {
  return IssueIngestTicket.assert({
    ...reserveBody(scope, operationId),
    reservationId,
  });
}

function issueContextBody(
  scope: r<AcceptedScope>,
  reservationId: string,
  operationId = scope.reservationInput.operationId,
) {
  return IssueContextTicket.assert({
    ...issueBody(scope, reservationId, operationId),
    purpose: "context_read",
  });
}

function stageDeclaration(
  operationId: string,
  batchId: string,
  observationCount = 1,
): StageDeclarationValue {
  return StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId,
    batchId,
    leaseId: "lease-fixture",
    leaseGeneration: 1,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "2",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "2",
    encoderVersion: 1,
    bodySha256: "b".repeat(64),
    bodyBytes: 42,
    observationCount,
  });
}

function receivedManifest(
  claimId: string,
  grant: r<StageAdmissionValue["grant"]>,
  declaration: r<StageDeclarationValue>,
  eventId = `event-${crypto.randomUUID()}`,
): RecordReceivedManifestValue {
  return RecordReceivedManifest.assert({
    claimId,
    grant,
    declaration,
    members: Array.from(
      { length: declaration.observationCount },
      (_, index) => {
        const timestamp = `2026-10-02T02:00:${String(index).padStart(2, "0")}.123456789Z`;
        return {
          sequence:
            declaration.observationCount === 1
              ? declaration.subsetThrough
              : String(index + 1),
          eventId: index === 0 ? eventId : `${eventId}-${index + 1}`,
          observedAt: timestamp,
          kind: "message" as const,
          source: {
            chat: { ...grant.scope.chat },
            messageId:
              declaration.observationCount === 1
                ? "source-message-fixture"
                : `source-message-fixture-${index + 1}`,
            partId: "",
          },
          sourceTimestamp: timestamp,
          originalMessageAt: timestamp,
        };
      },
    ),
  });
}

function receivedAttemptGate(): {
  entered: Promise<void>;
  plugin: KyselyPlugin;
  release(): void;
  arm(): void;
} {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  let armed = false;
  const gatedWrites = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        armed &&
        JSON.stringify(args.node).includes("received_stage_attempts")
      )
        gatedWrites.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedWrites.delete(args.queryId)) {
        armed = false;
        resolveEntered?.();
        await gate;
      }
      return args.result;
    },
  };
  return {
    entered,
    plugin,
    arm() {
      armed = true;
    },
    release() {
      releaseGate?.();
    },
  };
}

function sourceProposalGate(tableName = "source_admission_proposals"): {
  entered: Promise<void>;
  plugin: KyselyPlugin;
  release(): void;
  arm(): void;
} {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  let armed = false;
  const gatedWrites = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (armed && JSON.stringify(args.node).includes(tableName))
        gatedWrites.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedWrites.delete(args.queryId)) {
        armed = false;
        resolveEntered?.();
        await gate;
      }
      return args.result;
    },
  };
  return {
    entered,
    plugin,
    arm() {
      armed = true;
    },
    release() {
      releaseGate?.();
    },
  };
}

function sourceSettlementGate(): {
  entered: Promise<void>;
  plugin: KyselyPlugin;
  release(): void;
  arm(): void;
} {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  let armed = false;
  const gatedWrites = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        armed &&
        args.node.kind === "UpdateQueryNode" &&
        JSON.stringify(args.node).includes("source_cache_barriers")
      )
        gatedWrites.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedWrites.delete(args.queryId)) {
        armed = false;
        resolveEntered?.();
        await gate;
      }
      return args.result;
    },
  };
  return {
    entered,
    plugin,
    arm() {
      armed = true;
    },
    release() {
      releaseGate?.();
    },
  };
}

function contextResultGate(tableName: string): {
  entered: Promise<void>;
  plugin: KyselyPlugin;
  release(): void;
  arm(): void;
} {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  let armed = false;
  const gatedQueries = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (armed && JSON.stringify(args.node).includes(tableName))
        gatedQueries.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedQueries.delete(args.queryId)) {
        armed = false;
        resolveEntered?.();
        await gate;
      }
      return args.result;
    },
  };
  return {
    entered,
    plugin,
    arm() {
      armed = true;
    },
    release() {
      releaseGate?.();
    },
  };
}

function controlMutationGate(
  tableName: string,
  kind: string,
): {
  entered: Promise<void>;
  plugin: KyselyPlugin;
  release(): void;
  arm(): void;
} {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  let armed = false;
  const gatedQueries = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        armed &&
        args.node.kind === kind &&
        JSON.stringify(args.node).includes(tableName)
      )
        gatedQueries.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedQueries.delete(args.queryId)) {
        armed = false;
        resolveEntered?.();
        await gate;
      }
      return args.result;
    },
  };
  return {
    entered,
    plugin,
    arm() {
      armed = true;
    },
    release() {
      releaseGate?.();
    },
  };
}

function controlMutationBusyOnce(
  tableName: string,
  kind: string,
): {
  plugin: KyselyPlugin;
  count(): number;
  arm(): void;
} {
  let armed = false;
  let count = 0;
  const failingQueries = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        armed &&
        args.node.kind === kind &&
        JSON.stringify(args.node).includes(tableName)
      ) {
        armed = false;
        count++;
        failingQueries.add(args.queryId);
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (failingQueries.delete(args.queryId))
        throw Object.assign(new Error("synthetic busy after callback entry"), {
          code: "SQLITE_BUSY" as const,
        });
      return args.result;
    },
  };
  return {
    plugin,
    count: () => count,
    arm() {
      armed = true;
    },
  };
}

function continuationBindTransactionStartGate(): {
  firstEntered: Promise<void>;
  secondEntered: Promise<void>;
  beforeExecute: NonNullable<FixtureOptions["transactionStartGate"]>;
  releaseFirst(): void;
  releaseSecond(): void;
} {
  const firstEntered = Promise.withResolvers<void>();
  const secondEntered = Promise.withResolvers<void>();
  const firstGate = Promise.withResolvers<void>();
  const secondGate = Promise.withResolvers<void>();
  let bindTransactions = 0;
  return {
    firstEntered: firstEntered.promise,
    secondEntered: secondEntered.promise,
    beforeExecute: async (database, invocationStack) => {
      if (
        database !== "control" ||
        !invocationStack.includes("admitSavedUploadContinuation") ||
        invocationStack.includes("#continuationGrant")
      )
        return;
      if (bindTransactions === 0) {
        bindTransactions++;
        firstEntered.resolve();
        await firstGate.promise;
      } else if (bindTransactions === 1) {
        bindTransactions++;
        secondEntered.resolve();
        await secondGate.promise;
      }
    },
    releaseFirst() {
      firstGate.resolve();
    },
    releaseSecond() {
      secondGate.resolve();
    },
  };
}

async function waitForNextTurn(): Promise<void> {
  await new Promise<void>((resolve: r<() => void>) => setTimeout(resolve, 0));
}

async function pauseFor(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve: r<() => void>) =>
    setTimeout(resolve, milliseconds),
  );
}

function firstOriginalInput(
  manifest: r<RecordReceivedManifestValue>,
  memberIndex = 0,
) {
  return AdmitFirstOriginal.assert({
    reservationId: manifest.grant.reservationId,
    grantId: manifest.grant.grantId,
    socketId: manifest.grant.socketId,
    claimId: manifest.claimId,
    batchId: manifest.declaration.batchId,
    memberIndex,
    digestVersion: 1,
    semanticDigest: "c".repeat(64),
  });
}

async function observedWorkBasis(
  app: r<ReservationFixture>,
  scope: r<AcceptedScope>,
) {
  const declaration = stageDeclaration(
    `observed-op-${crypto.randomUUID()}`,
    `observed-batch-${crypto.randomUUID()}`,
  );
  const manifest = await admittedManifest(app, scope, declaration);
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, manifest),
  ).toMatchObject({ kind: "recorded" });
  const admitted = await app.service.admitFirstOriginal(
    fixtureSlotCredential,
    firstOriginalInput(manifest),
  );
  expect(admitted).toMatchObject({ kind: "historical_admitted" });

  const issued = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, manifest.grant.reservationId),
    { cookie: scope.cookie },
  );
  expect(issued.status).toBe(200);
  const ticket = IssueContextTicketResult.assert(await issued.json());
  if (ticket.kind !== "ticket") throw new Error("Context ticket missing");
  const redeemed = await redeemContext(app, ticket.ticket);
  expect(redeemed.status).toBe(200);
  const initialAuthority = ContextSocketAuthority.assert(redeemed.body);
  const authorizedSocket = await authorizeContextSocket(
    app,
    initialAuthority.grant,
  );
  expect(authorizedSocket.status).toBe(200);
  const authority = ContextSocketAuthority.assert(authorizedSocket.body);
  const authorizedCall = await authorizeContextCall(
    app,
    authority.grant,
    crypto.randomUUID(),
    MAX_CONTEXT_CALL_BYTES,
  );
  expect(authorizedCall.status).toBe(200);
  const call = ContextCallAuthorization.assert(authorizedCall.body);
  const settled = await recheckContextCall(app, call);
  expect(settled.status).toBe(200);
  expect(ContextCallSettlement.assert(settled.body).kind).toBe(
    "context_settled",
  );

  return { manifest, authority, call };
}

function observedWorkRequest(
  manifest: r<RecordReceivedManifestValue>,
  authority: r<ContextSocketAuthority>,
  call: r<ContextCallAuthorization>,
) {
  const member = manifest.members[0];
  if (member?.kind !== "message")
    throw new Error("Expected an admitted ordinary message");
  return {
    reservationId: manifest.grant.reservationId,
    grantId: manifest.grant.grantId,
    socketId: manifest.grant.socketId,
    claimId: manifest.claimId,
    batchId: manifest.declaration.batchId,
    memberIndex: 0,
    digestVersion: 1 as const,
    semanticDigest: "c".repeat(64),
    context: {
      grantId: authority.grant.grantId,
      socketId: authority.grant.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
      requestDigest: "e".repeat(64),
      resultDigest: "f".repeat(64),
    },
  };
}

async function observedWorkPost(
  app: r<ReservationFixture>,
  body: r<Record<string, unknown>>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  expect(Buffer.byteLength(JSON.stringify(body), "utf8")).toBeLessThanOrEqual(
    MAX_OBSERVED_STEP_BYTES,
  );
  const response = await postJSON(app, "/internal/ingest/observed-work", body, {
    credential: fixtureSlotCredential,
  });
  const result = {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
  expect(
    Buffer.byteLength(JSON.stringify(result.body), "utf8"),
  ).toBeLessThanOrEqual(body.kind === "prior_heads" ? 256 * 1024 : 4096);
  return result;
}

async function observedReplyableWork(
  app: r<ReservationFixture>,
  replyable = true,
) {
  const basis = await observedWorkBasis(app, app.scopes[0]!);
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  const sealed = SealedObservedWork.assert(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...base,
          kind: "seal",
          eligibleMemberIndices: [0],
        }),
      )
    ).body,
  );
  const work = {
    reservationId: base.reservationId,
    grantId: base.grantId,
    socketId: base.socketId,
    claimId: base.claimId,
    batchId: base.batchId,
    memberIndex: base.memberIndex,
    digestVersion: base.digestVersion,
    semanticDigest: sealed.semanticDigest,
    workKey: sealed.workKey,
  };
  const extractionDigest = "4".repeat(64);
  const extraction = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "reserve_extraction",
      inputDigest: extractionDigest,
      deadlineAt: new Date(Date.now() + 19_000).toISOString(),
    }),
  );
  expect(extraction.body.kind).toBe("reserved");
  const extractionAttemptId = String(extraction.body.attemptId);
  expect(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...work,
          kind: "settle_extraction",
          attemptId: extractionAttemptId,
          inputDigest: extractionDigest,
          resultKind: "no_candidate",
          usage: {
            kind: "known",
            inputTokens: 2,
            outputTokens: 0,
            totalTokens: 2,
          },
        }),
      )
    ).body.kind,
  ).toBe("settled");
  const extractionCommit = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "commit_extraction",
      attemptId: extractionAttemptId,
      inputDigest: extractionDigest,
      candidate: null,
    }),
  );
  expect(extractionCommit.body.kind).toBe("committed");

  const classificationDigest = "5".repeat(64);
  const classificationRevision = "replyability-revision-fixture";
  const classification = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "reserve_classification",
      classificationRevision,
      inputDigest: classificationDigest,
      deadlineAt: new Date(Date.now() + 19_000).toISOString(),
    }),
  );
  expect(classification.body.kind).toBe("reserved");
  const classificationAttemptId = String(classification.body.attemptId);
  expect(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...work,
          kind: "settle_classification",
          attemptId: classificationAttemptId,
          inputDigest: classificationDigest,
          resultKind: "ready",
          usage: {
            kind: "known",
            inputTokens: 2,
            outputTokens: 1,
            totalTokens: 3,
          },
        }),
      )
    ).body.kind,
  ).toBe("settled");
  const classified = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "commit_classification",
      attemptId: classificationAttemptId,
      inputDigest: classificationDigest,
      classificationRevision,
      replyable,
    }),
  );
  expect(classified.body).toMatchObject({
    kind: "classified",
    effectiveReplyable: replyable,
  });
  return { basis, work, classificationReceiptId: classified.body.receiptId };
}

function continuationReplacementLifecycle(): IngestWorkerLifecycle {
  const candidateResource = IngestResource.assert({
    ...resource,
    workerId: "continuation-successor-worker",
    machineId: "continuation-successor-machine",
    volumeId: "continuation-successor-volume",
    resourceGeneration: resource.resourceGeneration + 1,
  });
  const candidate: IngestReplacementCandidate = {
    resource: candidateResource,
    workerOrigin: syntheticWorkerOrigin,
    wssPath: "/ingest",
    credentialDigest: ingestWorkerCredentialDigest(
      deriveIngestWorkerCredential(rpcSecret, candidateResource),
    ),
    creationReceiptId: "continuation-successor-create-receipt",
  };
  const verificationDigest = createHash("sha256")
    .update("continuation-successor-clean-verification")
    .digest("hex");
  let oldDestroyed = false;
  const identity = (operation: r<IngestLifecycleOperation>) => ({
    replacementId: operation.replacementId,
    candidateOperationId: operation.candidateOperationId,
    oldResource: operation.old.resource,
  });
  return {
    authorityId: "fixture-lifecycle-authority",
    async inspectOld(operation: r<IngestLifecycleOperation>) {
      return oldDestroyed
        ? {
            ...identity(operation),
            kind: "absent" as const,
            destructionReceiptId: "continuation-old-destruction-receipt",
            verificationDigest,
            verifiedAt: new Date().toISOString(),
          }
        : { ...identity(operation), kind: "present" as const };
    },
    async destroyOld(operation: r<IngestLifecycleOperation>) {
      oldDestroyed = true;
      return { ...identity(operation), kind: "acknowledged" as const };
    },
    async inspectCandidate(operation: r<IngestLifecycleOperation>) {
      return { ...identity(operation), kind: "not_dispatched" as const };
    },
    async createCandidate(operation: r<IngestLifecycleOperation>) {
      return {
        ...identity(operation),
        kind: "candidate" as const,
        candidate,
      };
    },
    async verifyCandidate(
      operation: r<IngestLifecycleOperation>,
      verifiedCandidate: r<IngestReplacementCandidate>,
    ) {
      return {
        ...identity(operation),
        kind: "verified" as const,
        candidate: verifiedCandidate,
        cleanReceiptId: "continuation-successor-clean-receipt",
        verificationDigest,
        verifiedAt: new Date().toISOString(),
      };
    },
  };
}

async function admittedContinuationScenario(app: wr<ReservationFixture>) {
  const scope = app.scopes[0]!;
  const known = await observedReplyableWork(app);
  const original = known.basis.manifest;
  const originalReservationId = original.grant.reservationId;
  const recycleManager = new IngestRecycleManager(
    app.control,
    app.service,
    continuationReplacementLifecycle(),
    rpcSecret,
  );
  const replacement = await app.service.requestReplacement(
    {
      reservationId: originalReservationId,
      tenantId: scope.actorId,
      resource: original.grant.resource,
      workerFence: original.grant.workerFence,
    },
    "fatal",
  );
  if (replacement.kind !== "requested")
    throw new Error("Original reservation replacement was not requested");
  expect(
    await recycleManager.runReplacement(replacement.replacementId),
  ).toEqual({ kind: "complete" });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .where("id", "=", originalReservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "retired" });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["phase", "candidate_clean_receipt_id"])
      .where("id", "=", replacement.replacementId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    phase: "complete",
    candidate_clean_receipt_id: "continuation-successor-clean-receipt",
  });

  const freshOperationId = `continuation-reserve-${crypto.randomUUID()}`;
  const fresh = await reserve(app, scope, freshOperationId);
  expect(fresh.status).toBe(200);
  if (fresh.body.kind !== "reserved")
    throw new Error("Fresh continuation reservation was not authorized");
  const reservationId = String(fresh.body.reservationId);
  const freshResource = IngestResource.assert(fresh.body.resource);
  const credential = deriveIngestWorkerCredential(rpcSecret, freshResource);
  const ticket = await issueTicket(app, scope, reservationId, freshOperationId);
  expect(ticket.status).toBe(200);
  const socket = await redeem(app, String(ticket.body.ticket), credential);
  expect(socket.status).toBe(200);
  const grant = IngestSocketGrant.assert(socket.body);
  const operationId = `continue-${crypto.randomUUID()}`;
  const claim = await app.service.claimAdmittedContinuation(
    scope.actorId,
    scope.sessionId,
    ClaimAdmittedContinuation.assert({
      version: 1,
      operationId,
      batchId: original.declaration.batchId,
      windowId: original.declaration.windowId,
      windowIdentityDigest: original.declaration.windowIdentityDigest,
      bodySha256: original.declaration.bodySha256,
      reservationId,
    }),
  );
  if (claim.kind !== "claimed")
    throw new Error(`Known admitted continuation claim failed: ${claim.kind}`);
  expect(claim.workerFence).toBeGreaterThan(original.grant.workerFence);
  const frame = ContinueAdmittedBatch.assert({
    version: 1,
    kind: "continue_admitted_batch",
    operationId,
    continuationId: claim.continuationId,
    batchId: original.declaration.batchId,
    bodySha256: original.declaration.bodySha256,
    leaseId: original.declaration.leaseId,
    leaseGeneration: original.declaration.leaseGeneration,
  });
  const bind = (leaseRemainingMs = 30_000) =>
    AdmitSavedUploadContinuation.assert({
      kind: "bind_saved_upload",
      grantId: grant.grantId,
      socketId: grant.socketId,
      frame,
      leaseRemainingMs,
    });
  return {
    app,
    bind,
    claim,
    credential,
    freshOperationId,
    grant,
    original,
    reservationId,
    scope,
  };
}

async function finalizeObservedSuggestion(
  app: r<ReservationFixture>,
  replyable = true,
) {
  const prepared = await observedReplyableWork(app, replyable);
  const { basis, work, classificationReceiptId } = prepared;
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  const inputDigest = "c".repeat(64);
  const reserveRequest = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    inputDigest,
    deadlineAt: new Date(Date.now() + 19_000).toISOString(),
  });
  const reserved = await observedWorkPost(app, reserveRequest);
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  if (replyable) {
    expect(
      (
        await observedWorkPost(
          app,
          ObservedWorkStep.assert({
            ...work,
            kind: "settle_suggestion",
            attemptId,
            inputDigest,
            resultKind: "ready",
            usage: {
              kind: "known",
              inputTokens: 2,
              outputTokens: 1,
              totalTokens: 3,
            },
          }),
        )
      ).body.kind,
    ).toBe("settled");
  }
  const finalize = ObservedWorkStep.assert({
    ...work,
    kind: "finalize",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    attemptId,
    inputDigest,
    text: replyable ? "A saved, synthetic group suggestion." : null,
  });
  const completed = await observedWorkPost(app, finalize);
  expect(completed.body.kind).toBe("committed");
  const lookupRow = await app.control
    .selectFrom("batch_terminal_acceptances")
    .selectAll()
    .where("owner_tenant_id", "=", basis.manifest.grant.scope.actorId)
    .where("batch_id", "=", work.batchId)
    .executeTakeFirstOrThrow();
  const received = await app.owner
    .selectFrom("received_batches")
    .select(["window_id", "window_identity_digest", "body_sha256"])
    .where("tenant_id", "=", basis.manifest.grant.scope.actorId)
    .where("batch_id", "=", work.batchId)
    .executeTakeFirstOrThrow();
  const lookup = LookupIngestTerminal.assert({
    registrationId: lookupRow.registration_id,
    sourceLinkId: lookupRow.source_link_id,
    ownerConnectionId: lookupRow.owner_connection_id,
    localConnectionId: lookupRow.local_connection_id,
    connectionGeneration: lookupRow.connection_generation,
    linkEpoch: lookupRow.link_epoch,
    batchId: work.batchId,
    windowId: received.window_id,
    windowIdentityDigest: received.window_identity_digest,
    bodySha256: received.body_sha256,
  });
  const sourceLink = await app.control
    .selectFrom("device_source_links")
    .select("owner_connection_id")
    .where("id", "=", basis.manifest.grant.scope.sourceLinkId)
    .executeTakeFirstOrThrow();
  const source = await app.owner
    .selectFrom("source_refs")
    .select([
      "message_id",
      "part_id",
      "revision_id",
      "network",
      "account_id",
      "realm_id",
      "conversation_id",
    ])
    .where("connection_id", "=", sourceLink.owner_connection_id)
    .where(
      "conversation_id",
      "=",
      basis.manifest.grant.scope.chat.conversationId,
    )
    .executeTakeFirstOrThrow();
  const suggestionRead = ReadCommonSuggestion.assert({
    groupId: basis.manifest.grant.scope.groupId,
    ownerConnectionId: sourceLink.owner_connection_id,
    source: {
      chat: {
        network: source.network,
        accountId: source.account_id,
        conversationId: source.conversation_id,
        ...(source.realm_id === null ? {} : { realmId: source.realm_id }),
      },
      messageId: source.message_id,
      ...(source.part_id === null ? {} : { partId: source.part_id }),
      ...(source.revision_id === null
        ? {}
        : { revisionId: source.revision_id }),
    },
  });
  return {
    basis,
    completed,
    lookup,
    suggestionRead,
    attemptId,
  };
}

async function reserve(
  app: r<ReservationFixture>,
  scope: r<AcceptedScope>,
  operationId?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/v1/ingest/reservations",
    reserveBody(scope, operationId),
    { cookie: scope.cookie },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function issueTicket(
  app: r<ReservationFixture>,
  scope: r<AcceptedScope>,
  reservationId: string,
  operationId?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/v1/ingest/tickets",
    issueBody(scope, reservationId, operationId),
    { cookie: scope.cookie },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function redeem(
  app: r<ReservationFixture>,
  ticket: string,
  credential = fixtureSlotCredential,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/redeem",
    { ticket },
    { credential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function redeemContext(
  app: r<ReservationFixture>,
  ticket: string,
  credential = fixtureSlotCredential,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/context-redeem",
    { ticket },
    { credential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function authorizeContextSocket(
  app: r<ReservationFixture>,
  grant: r<Record<string, unknown>>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/context-socket",
    { grantId: grant.grantId, socketId: grant.socketId },
    { credential: fixtureSlotCredential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function authorizeContextCall(
  app: r<ReservationFixture>,
  grant: r<Record<string, unknown>>,
  callId = crypto.randomUUID(),
  requestEnvelopeBytes = 1024,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/context-call",
    {
      grantId: grant.grantId,
      socketId: grant.socketId,
      callId,
      requestEnvelopeBytes,
    },
    { credential: fixtureSlotCredential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function checkContextCall(
  app: r<ReservationFixture>,
  scope: r<AcceptedScope>,
  identity: r<Record<string, unknown>>,
  cookie = scope.cookie,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(app, "/v1/ingest/context-check", identity, {
    cookie,
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function recheckContextCall(
  app: r<ReservationFixture>,
  call: r<Record<string, unknown>>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/context-recheck",
    {
      grantId: call.grantId,
      socketId: call.socketId,
      callId: call.callId,
      ordinal: call.ordinal,
    },
    { credential: fixtureSlotCredential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function closeContext(
  app: r<ReservationFixture>,
  body: r<Record<string, unknown>>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(app, "/internal/ingest/context-close", body, {
    credential: fixtureSlotCredential,
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function authorizeStage(
  app: r<ReservationFixture>,
  grant: r<Record<string, unknown>>,
  declaration: r<StageDeclarationValue>,
  leaseRemainingMs = 30_000,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await postJSON(
    app,
    "/internal/ingest/stage",
    {
      grantId: grant.grantId,
      socketId: grant.socketId,
      declaration,
      leaseRemainingMs,
    },
    { credential: fixtureSlotCredential },
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

async function admittedManifest(
  app: r<ReservationFixture>,
  scope: r<AcceptedScope>,
  declaration: r<StageDeclarationValue>,
): Promise<RecordReceivedManifestValue> {
  const reserved = await reserve(app, scope);
  expect(reserved).toMatchObject({ status: 200 });
  const reservationId = String(reserved.body.reservationId);
  const ticket = await issueTicket(app, scope, reservationId);
  expect(ticket.status).toBe(200);
  const socket = await redeem(app, String(ticket.body.ticket));
  expect(socket.status).toBe(200);
  const admission = await authorizeStage(app, socket.body, declaration);
  expect(admission.status).toBe(200);
  const staged = StageAdmission.assert(admission.body);
  return receivedManifest(staged.claimId, staged.grant, declaration);
}

test("empty inventory and registry schema 10 stop before provider calls or fence claims", async () => {
  const app = await fixture();
  const empty = await reserve(app, app.scopes[0]!);
  expect(empty.status).toBe(503);
  expect(empty.body.kind).toBe("ingest_pool_exhausted");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 0, mint: 0 });
  expect(
    (
      await app.owner
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst()
    )?.generation,
  ).toBe(0);

  await app.control
    .updateTable("tenants")
    .set({ schema_version: 10 })
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();
  const registry10 = await reserve(
    app,
    app.scopes[0]!,
    `registry-nine-${crypto.randomUUID()}`,
  );
  expect(registry10.status).toBe(403);
  expect(registry10.body.kind).toBe("not_authorized");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 0, mint: 0 });
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    (
      await app.owner
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst()
    )?.generation,
  ).toBe(0);
});

test("physical owner schema 10 is denied before allocation or fence advancement", async () => {
  const app = await fixture();
  const migration = await new Migrator({
    db: app.owner,
    provider: {
      async getMigrations() {
        return tenantMigrations;
      },
    },
  }).migrateDown();
  if (migration.error !== undefined) throw migration.error;
  await app.control
    .updateTable("tenants")
    .set({ schema_version: TENANT_SCHEMA_VERSION })
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();
  await app.control
    .insertInto("ingest_worker_slots")
    .values({
      id: resource.slotId,
      worker_id: resource.workerId,
      machine_id: resource.machineId,
      volume_id: resource.volumeId,
      resource_generation: resource.resourceGeneration,
      worker_origin: syntheticWorkerOrigin,
      wss_path: "/ingest",
      lifecycle_authority_id: "fixture-lifecycle-authority",
      clean_receipt_id: "fixture-clean-resource-receipt",
      verified_at: new Date().toISOString(),
      credential_digest: ingestWorkerCredentialDigest(fixtureSlotCredential),
      state: "available",
    })
    .execute();
  const denied = await reserve(app, app.scopes[0]!);
  expect(denied.status).toBe(409);
  expect(denied.body.kind).toBe("reservation_unavailable");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 1, mint: 1 });
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("available");
  expect(
    (
      await app.owner
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst()
    )?.generation,
  ).toBe(0);
});

test("tenant fence exhaustion is checked before reserving the only slot", async () => {
  const app = await fixture({ seedSlot: true });
  await app.owner
    .updateTable("worker_fence")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where("id", "=", 1)
    .execute();

  const denied = await reserve(app, app.scopes[0]!);

  expect(denied.status).toBe(409);
  expect(denied.body.kind).toBe("reservation_unavailable");
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "available" });
  expect(
    await app.owner
      .selectFrom("worker_fence")
      .select("generation")
      .where("id", "=", 1)
      .executeTakeFirstOrThrow(),
  ).toEqual({ generation: Number.MAX_SAFE_INTEGER });
});

test("physical schema 12 rejects a received table with changed constraints and restores from its migration", async () => {
  const app = await fixture({ seedSlot: true });
  const definition = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type='table' AND name='received_batches'`.execute(app.owner);
  const original = definition.rows[0]?.sql;
  if (original === undefined)
    throw new Error("Migration-defined received_batches table is missing");
  const changed = original.replace(
    "CHECK(length(batch_id) BETWEEN 1 AND 256)",
    "CHECK(length(batch_id) BETWEEN 1 AND 255)",
  );
  if (changed === original)
    throw new Error("Expected to change a received_batches constraint");
  await sql`DROP TABLE received_batches`.execute(app.owner);
  await sql.raw(changed).execute(app.owner);

  expect(await hasCurrentTenantManifest(app.owner)).toBe(false);
  const denied = await reserve(app, app.scopes[0]!);
  expect(denied.status).toBe(409);
  expect(denied.body.kind).toBe("reservation_unavailable");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 1, mint: 1 });
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    (await app.owner.selectFrom("worker_fence").selectAll().execute())[0]
      ?.generation,
  ).toBe(0);

  const restoreDown = tenantReceivedManifestsMigration.down;
  if (restoreDown === undefined)
    throw new Error("Received manifest migration down step is missing");
  await restoreDown(app.owner);
  await tenantReceivedManifestsMigration.up(app.owner);
  expect(await hasCurrentTenantManifest(app.owner)).toBe(true);
});

test("a verified slot change during provider inspection prevents allocation and owner fencing", async () => {
  const app = await fixture({
    seedSlot: true,
    async afterProviderInspect(db: wr<Kysely<ControlSchema>>): Promise<void> {
      await db
        .updateTable("ingest_worker_slots")
        .set({ worker_id: "replacement-worker-during-inspect" })
        .where("id", "=", resource.slotId)
        .execute();
    },
  });

  const denied = await reserve(app, app.scopes[0]!);
  expect(denied.status).toBe(409);
  expect(denied.body.kind).toBe("reservation_unavailable");
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    (
      await app.owner
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst()
    )?.generation,
  ).toBe(0);
});

test("a changed committed provider receipt during owner open prevents allocation and fencing", async () => {
  const app = await fixture({
    seedSlot: true,
    async afterOwnerOpen(db: wr<Kysely<ControlSchema>>): Promise<void> {
      await db
        .updateTable("tenant_operations")
        .set({ provision_provider_database_id: "different-provider-database" })
        .where("tenant_id", "=", app.scopes[0]!.actorId)
        .execute();
    },
  });

  const denied = await reserve(app, app.scopes[0]!);
  expect(denied.status).toBe(409);
  expect(denied.body.kind).toBe("reservation_unavailable");
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
  expect(
    (
      await app.owner
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst()
    )?.generation,
  ).toBe(0);
});

test("startup reconciliation quarantines persisted occupied reservations and keeps available inventory", async () => {
  const app = await fixture({ seedSlot: true });
  const reservationId = crypto.randomUUID();
  const availableResource = IngestResource.assert({
    slotId: "fixture-available-slot",
    workerId: "fixture-available-worker",
    machineId: "fixture-available-machine",
    volumeId: "fixture-available-volume",
    resourceGeneration: 1,
  });
  const availableCredential = deriveIngestWorkerCredential(
    rpcSecret,
    availableResource,
  );
  await app.control
    .insertInto("ingest_worker_slots")
    .values({
      id: availableResource.slotId,
      worker_id: availableResource.workerId,
      machine_id: availableResource.machineId,
      volume_id: availableResource.volumeId,
      resource_generation: availableResource.resourceGeneration,
      worker_origin: syntheticWorkerOrigin,
      wss_path: "/ingest",
      lifecycle_authority_id: "fixture-lifecycle-authority",
      clean_receipt_id: "fixture-clean-available-resource-receipt",
      verified_at: new Date().toISOString(),
      credential_digest: ingestWorkerCredentialDigest(availableCredential),
      state: "available",
    })
    .execute();
  await app.control
    .updateTable("ingest_worker_slots")
    .set({ state: "active" })
    .where("id", "=", resource.slotId)
    .execute();
  await app.control
    .insertInto("ingest_reservations")
    .values({
      id: reservationId,
      tenant_id: app.scopes[0]!.actorId,
      slot_id: resource.slotId,
      resource_payload: ingestResourceKey(resource),
      state: "active" as const,
      worker_fence: 1,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      activation_receipt: "persisted-activation-receipt",
    })
    .execute();
  const tenant = await app.control
    .selectFrom("tenants")
    .select("database_name")
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .executeTakeFirstOrThrow();
  await app.owner
    .insertInto("ingest_fence_claims")
    .values({
      reservation_id: reservationId,
      tenant_id: app.scopes[0]!.actorId,
      database_name: tenant.database_name,
      resource_payload: ingestResourceKey(resource),
      generation: 1,
      recorded_at: new Date().toISOString(),
    })
    .execute();
  await app.owner
    .updateTable("worker_fence")
    .set({ generation: 1 })
    .where("id", "=", 1)
    .execute();

  await app.service.reconcilePersistedReservations();

  expect(
    (
      await app.control
        .selectFrom("ingest_reservations")
        .select("state")
        .where("id", "=", reservationId)
        .executeTakeFirst()
    )?.state,
  ).toBe("quarantined");
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select(["reservation_id", "reason", "phase"])
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toEqual([
    { reservation_id: reservationId, reason: "startup", phase: "destroying" },
  ]);
  expect(
    await app.owner
      .selectFrom("ingest_fence_terminals")
      .select(["reservation_id", "generation"])
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toEqual([{ reservation_id: reservationId, generation: 1 }]);
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", availableResource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("available");
  expect(
    (
      await app.control
        .selectFrom("ingest_worker_slots")
        .select("state")
        .where("id", "=", resource.slotId)
        .executeTakeFirst()
    )?.state,
  ).toBe("replacing");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 2, mint: 2 });
});

test("verified finite slot joins real sessions and scoped devices, bounds ticket/socket claims, and linearizes revocation", async () => {
  const app = await fixture({ seedSlot: true });
  const firstScope = app.scopes[0]!;
  const secondScope = app.scopes[1]!;
  const first = await reserve(app, firstScope);
  expect(first.status).toBe(200);
  expect(first.body.kind).toBe("reserved");
  expect(first.body.resource).toEqual(resource);
  expect(first.body.workerURL).toBe("wss://worker-fixture.example.test/ingest");
  expect(first.body).not.toHaveProperty("ticket");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 1, mint: 1 });
  const reservationId = String(first.body.reservationId);
  const reservationUntil = String(first.body.reservationUntil);

  const replay = await reserve(app, firstScope);
  expect(replay).toEqual(first);
  const joined = await reserve(app, secondScope);
  expect(joined.status).toBe(200);
  expect(joined.body.reservationId).toBe(reservationId);
  expect(joined.body.reservationUntil).toBe(reservationUntil);
  expect(joined.body.scope).toMatchObject({
    actorId: secondScope.actorId,
    sessionId: secondScope.sessionId,
    registrationId: secondScope.registrationId,
    sourceLinkId: secondScope.sourceLinkId,
    chat: secondScope.chat,
    assignmentId: secondScope.assignmentId,
  });
  const requests = await app.control
    .selectFrom("ingest_reservation_requests")
    .select([
      "operation_id",
      "request_payload",
      "scope_payload",
      "reservation_id",
    ])
    .where("reservation_id", "=", reservationId)
    .orderBy("operation_id")
    .execute();
  expect(requests).toHaveLength(2);
  expect(
    requests
      .map((row: r<(typeof requests)[number]>) => row.operation_id)
      .sort(),
  ).toEqual(
    [
      firstScope.reservationInput.operationId,
      secondScope.reservationInput.operationId,
    ].sort(),
  );
  expect(
    requests.every(
      (row: r<(typeof requests)[number]>) =>
        row.reservation_id === reservationId &&
        row.request_payload.length > 0 &&
        row.scope_payload.length > 0,
    ),
  ).toBe(true);
  for (const scope of [firstScope, secondScope]) {
    const stored = requests.find(
      (row: r<(typeof requests)[number]>) =>
        row.operation_id === scope.reservationInput.operationId,
    );
    if (stored === undefined)
      throw new Error("Reservation request row missing");
    expect(stored.request_payload).toBe(
      JSON.stringify([
        scope.sessionId,
        scope.registrationId,
        scope.sourceLinkId,
        scope.groupId,
        canonicalChatKey(scope.chat),
        scope.connectionGeneration,
        scope.reservationInput.expectedAccessRevision,
        scope.ruleRevision,
        scope.assignmentId,
        scope.assignmentEpoch,
      ]),
    );
    const responseScope =
      scope === firstScope ? first.body.scope : joined.body.scope;
    expect(stored.scope_payload).toBe(JSON.stringify(responseScope));
  }
  const changedReplay = await reserve(
    app,
    secondScope,
    firstScope.reservationInput.operationId,
  );
  expect(changedReplay.status).toBe(409);
  expect(changedReplay.body.kind).toBe("operation_conflict");
  expect(
    await app.control
      .selectFrom("ingest_reservation_requests")
      .select([
        "operation_id",
        "request_payload",
        "scope_payload",
        "reservation_id",
      ])
      .where("reservation_id", "=", reservationId)
      .orderBy("operation_id")
      .execute(),
  ).toEqual(requests);

  const wrongActorCookie = await app.signInForeign();
  const wrongActorTicket = await postJSON(
    app,
    "/v1/ingest/tickets",
    issueBody(firstScope, reservationId),
    { cookie: wrongActorCookie },
  );
  expect(wrongActorTicket.status).toBe(409);
  expect(((await wrongActorTicket.json()) as { kind: string }).kind).toBe(
    "reservation_unavailable",
  );
  const wrongDeviceRequest = IssueIngestTicket.assert({
    ...firstScope.reservationInput,
    registrationId: secondScope.registrationId,
    reservationId,
  });
  const wrongDeviceTicket = await postJSON(
    app,
    "/v1/ingest/tickets",
    wrongDeviceRequest,
    { cookie: firstScope.cookie },
  );
  expect(wrongDeviceTicket.status).toBe(403);
  expect(((await wrongDeviceTicket.json()) as { kind: string }).kind).toBe(
    "not_authorized",
  );

  const issued: Array<{ grantId: string; ticket: string }> = [];
  for (let index = 0; index < 8; index++) {
    const ticket = await issueTicket(app, firstScope, reservationId);
    expect(ticket.status).toBe(200);
    expect(ticket.body.kind).toBe("ticket");
    issued.push({
      grantId: String(ticket.body.grantId),
      ticket: String(ticket.body.ticket),
    });
  }
  const ninth = await issueTicket(app, firstScope, reservationId);
  expect(ninth.status).toBe(409);
  expect(ninth.body.kind).toBe("attempts_exhausted");
  expect(
    issued.every((item: r<{ grantId: string; ticket: string }>) =>
      /^[0-9a-f]{64}$/.test(item.ticket),
    ),
  ).toBe(true);
  const storedTickets = await app.control
    .selectFrom("ingest_tickets")
    .select(["id", "ticket_digest"])
    .execute();
  expect(
    storedTickets.every((row: r<(typeof storedTickets)[number]>) =>
      issued.some(
        (item: r<{ grantId: string; ticket: string }>) =>
          item.grantId === row.id &&
          ingestWorkerCredentialDigest(item.ticket) === row.ticket_digest &&
          item.ticket !== row.ticket_digest,
      ),
    ),
  ).toBe(true);

  const redeemed: Array<Record<string, unknown>> = [];
  for (const item of issued.slice(0, 4)) {
    const socket = await redeem(app, item.ticket);
    expect(socket.status).toBe(200);
    redeemed.push(socket.body);
  }
  const spent = await redeem(app, issued[0]!.ticket);
  expect(spent.status).toBe(403);
  const fifthSocket = await redeem(app, issued[4]!.ticket);
  expect(fifthSocket.status).toBe(403);
  expect(fifthSocket.body.kind).toBe("attempts_exhausted");
  await app.control
    .updateTable("ingest_tickets")
    .set({ socket_expires_at: new Date(0).toISOString() })
    .where("reservation_id", "=", reservationId)
    .where("socket_id", "is not", null)
    .execute();
  const freedSocket = await redeem(app, issued[4]!.ticket);
  expect(freedSocket.status).toBe(200);
  const storedDeadline = await app.control
    .selectFrom("ingest_reservations")
    .select("expires_at")
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  expect(storedDeadline.expires_at).toBe(reservationUntil);

  const admittedSocket = freedSocket.body;
  const declaration = stageDeclaration(
    `stage-${crypto.randomUUID()}`,
    `batch-${crypto.randomUUID()}`,
  );
  const admission = await authorizeStage(app, admittedSocket, declaration);
  expect(admission.status).toBe(200);
  expect(StageAdmission.assert(admission.body)).toMatchObject({
    declaration,
    grant: {
      grantId: admittedSocket.grantId,
      socketId: admittedSocket.socketId,
    },
  });
  const exactAdmissionReplay = await authorizeStage(
    app,
    admittedSocket,
    declaration,
    23,
  );
  expect(exactAdmissionReplay.status).toBe(200);
  expect(exactAdmissionReplay.body.claimId).toBe(admission.body.claimId);
  expect(
    StageAdmission.assert(exactAdmissionReplay.body).remainingMs,
  ).toBeLessThanOrEqual(23);
  const changedDeclaration = await authorizeStage(app, admittedSocket, {
    ...declaration,
    bodySha256: "c".repeat(64),
  });
  expect(changedDeclaration.status).toBe(403);
  expect(changedDeclaration.body.kind).toBe("operation_conflict");
  const claimRow = await app.control
    .selectFrom("ingest_stage_admissions")
    .selectAll()
    .where("id", "=", String(admission.body.claimId))
    .executeTakeFirstOrThrow();
  expect(JSON.parse(claimRow.declaration_payload)).toEqual(declaration);
  expect(JSON.parse(claimRow.grant_payload)).toMatchObject({
    grantId: admittedSocket.grantId,
    socketId: admittedSocket.socketId,
    resource,
  });
  expect(
    Date.parse(claimRow.expires_at) - Date.parse(claimRow.issued_at),
  ).toBeLessThanOrEqual(5000);

  await app.control
    .updateTable("ingest_stage_admissions")
    .set({ expires_at: new Date(0).toISOString() })
    .where("id", "=", String(admission.body.claimId))
    .execute();
  const expiredClaimReplay = await authorizeStage(
    app,
    admittedSocket,
    declaration,
  );
  expect(expiredClaimReplay.status).toBe(403);
  expect(expiredClaimReplay.body.kind).toBe("reservation_unavailable");

  const preRevocationSocket = await redeem(app, issued[6]!.ticket);
  expect(preRevocationSocket.status).toBe(200);
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", firstScope.groupId)
    .where("tenant_id", "=", firstScope.actorId)
    .execute();
  const revokedBeforeClaim = await authorizeStage(
    app,
    preRevocationSocket.body,
    stageDeclaration("stage-before-revoke", "batch-before-revoke"),
  );
  expect(revokedBeforeClaim.status).toBe(403);
  expect(revokedBeforeClaim.body.kind).toBe("not_authorized");
  expect(
    await app.control
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("operation_id", "=", "stage-before-revoke")
      .execute(),
  ).toEqual([]);
  // This claim committed before revocation remains immutable; no assertion here
  // treats the separate scratch DB as part of this control transaction.
  expect(
    await app.control
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("id", "=", String(admission.body.claimId))
      .execute(),
  ).toHaveLength(1);

  const falseResource = { ...resource, volumeId: "wrong-volume" };
  const falseCredential = deriveIngestWorkerCredential(
    rpcSecret,
    falseResource,
  );
  const falseWorker = await postJSON(
    app,
    "/internal/ingest/socket",
    {
      grantId: admittedSocket.grantId,
      socketId: admittedSocket.socketId,
    },
    { credential: falseCredential },
  );
  expect(falseWorker.status).toBe(403);
  expect(((await falseWorker.json()) as { kind: string }).kind).toBe(
    "reservation_unavailable",
  );
});

test("admitted continuation claims require the owner’s active reservation and known original batch", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  if (reserved.body.kind !== "reserved")
    throw new Error("Fixture reservation was not active");
  const reservationId = String(reserved.body.reservationId);
  const proposed = ClaimAdmittedContinuation.assert({
    version: 1,
    operationId: "continuation-operation-without-original",
    batchId: "missing-original-batch",
    windowId: "1",
    windowIdentityDigest: "a".repeat(64),
    bodySha256: "b".repeat(64),
    reservationId,
  });
  const before = await app.control
    .selectFrom("admitted_upload_continuations")
    .selectAll()
    .execute();

  const wrongActor = await app.service.claimAdmittedContinuation(
    "foreign-actor",
    scope.sessionId,
    proposed,
  );
  expect(wrongActor).toEqual({ kind: "reservation_unavailable" });

  const missingOriginal = await app.service.claimAdmittedContinuation(
    scope.actorId,
    scope.sessionId,
    proposed,
  );
  expect(missingOriginal).toEqual({ kind: "pending_original" });

  await app.control
    .updateTable("ingest_reservations")
    .set({ state: "quarantined" })
    .where("id", "=", reservationId)
    .execute();
  const inactiveReservation = await app.service.claimAdmittedContinuation(
    scope.actorId,
    scope.sessionId,
    proposed,
  );
  expect(inactiveReservation).toEqual({ kind: "reservation_unavailable" });
  expect(
    await app.control
      .selectFrom("admitted_upload_continuations")
      .selectAll()
      .execute(),
  ).toEqual(before);
});

test("known continuation binding keeps its first capability and refuses a durable socket after restart", async () => {
  let stage = "scenario setup";
  const transactionFailures: string[] = [];
  const app = await fixture({
    seedSlot: true,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${stage}: ${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  const first = await app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(1200),
  );
  expect(first.kind).toBe("continuation_ready");
  if (first.kind !== "continuation_ready")
    throw new Error("Fresh continuation socket was not bound");

  const socketBefore = await app.control
    .selectFrom("admitted_upload_continuation_sockets")
    .selectAll()
    .where("continuation_id", "=", scenario.claim.continuationId)
    .executeTakeFirstOrThrow();
  const tenantSocketBefore = await app.owner
    .selectFrom("received_batch_continuation_sockets")
    .selectAll()
    .where("continuation_id", "=", scenario.claim.continuationId)
    .executeTakeFirstOrThrow();

  const duplicateBind = await app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  expect(duplicateBind).toEqual(first);

  stage = "concurrent duplicate binds";
  const concurrentDuplicates = await Promise.allSettled([
    app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
    app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
  ]);
  expect(
    transactionFailures.every((failure) =>
      failure.startsWith("concurrent duplicate binds: control:"),
    ),
  ).toBe(true);
  const rejectedDuplicate = concurrentDuplicates.find(
    (result: r<(typeof concurrentDuplicates)[number]>) =>
      result.status === "rejected",
  );
  const concurrentKinds = concurrentDuplicates.map(
    (result: r<(typeof concurrentDuplicates)[number]>) =>
      result.status === "fulfilled" ? result.value.kind : result.status,
  );
  expect(concurrentKinds).toHaveLength(2);
  expect(
    concurrentDuplicates.every(
      (result: r<(typeof concurrentDuplicates)[number]>) =>
        result.status === "rejected" ||
        [
          "continuation_ready",
          "lease_expired",
          "reservation_unavailable",
        ].includes(result.value.kind),
    ),
  ).toBe(true);
  if (
    concurrentDuplicates.every(
      (result: r<(typeof concurrentDuplicates)[number]>) =>
        result.status === "fulfilled" &&
        result.value.kind === "continuation_ready",
    )
  )
    expect(concurrentDuplicates[0]).toEqual(concurrentDuplicates[1]);
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .executeTakeFirstOrThrow(),
  ).toEqual(socketBefore);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .executeTakeFirstOrThrow(),
  ).toEqual(tenantSocketBefore);

  const changedOperationId = `continuation-other-socket-${crypto.randomUUID()}`;
  expect(await reserve(app, scenario.scope, changedOperationId)).toMatchObject({
    status: 200,
    body: { kind: "reserved" },
  });
  const changedTicket = await issueTicket(
    app,
    scenario.scope,
    scenario.reservationId,
    changedOperationId,
  );
  expect(changedTicket.status).toBe(200);
  const changedSocket = await redeem(
    app,
    String(changedTicket.body.ticket),
    scenario.credential,
  );
  expect(changedSocket.status).toBe(200);
  const changedGrant = IngestSocketGrant.assert(changedSocket.body);
  const conflictingTuple = AdmitSavedUploadContinuation.assert({
    ...scenario.bind(30_000),
    grantId: changedGrant.grantId,
    socketId: changedGrant.socketId,
  });
  expect(
    await app.service.admitSavedUploadContinuation(
      scenario.credential,
      conflictingTuple,
    ),
  ).toEqual({ kind: "lease_expired" });

  await pauseFor(1250);
  expect(
    await app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
  ).toEqual({ kind: "lease_expired" });

  await app.service.close();
  const restartedHandler = await app.reopenHandle();
  const reservationAfterRestart = await restartedHandler(
    new Request(`${app.authOrigin}/v1/ingest/reservations`, {
      method: "POST",
      headers: {
        cookie: scenario.scope.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(
        reserveBody(scenario.scope, scenario.freshOperationId),
      ),
    }),
  );
  expect(reservationAfterRestart.status).toBe(409);
  expect(await reservationAfterRestart.json()).toEqual({
    kind: "reservation_unavailable",
  });
  const restartedResponse = await restartedHandler(
    new Request(`${app.authOrigin}/internal/ingest/continuation`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${scenario.credential}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(scenario.bind(30_000)),
    }),
  );
  expect(restartedResponse.status).toBe(200);
  expect(await restartedResponse.json()).toEqual({
    kind: "reservation_unavailable",
  });
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toHaveLength(1);
  expect(rejectedDuplicate).toBeUndefined();
});

test("concurrent first continuation binds recover after brief control transaction contention", async () => {
  const transactionFailures: string[] = [];
  const startGate = continuationBindTransactionStartGate();
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionStartGate: startGate.beforeExecute,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  const first = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await startGate.firstEntered;
  const second = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await startGate.secondEntered;
  gate.arm();
  startGate.releaseFirst();
  await gate.entered;
  startGate.releaseSecond();
  await pauseFor(40);
  gate.release();
  const results = await Promise.allSettled([first, second]);
  expect(
    transactionFailures.every((failure) => failure.startsWith("control:")),
  ).toBe(true);
  expect(
    results.map((result: r<(typeof results)[number]>) =>
      result.status === "fulfilled" ? result.value.kind : result.status,
    ),
  ).toEqual(["continuation_ready", "continuation_ready"]);
  if (
    results.every(
      (result: r<(typeof results)[number]>) => result.status === "fulfilled",
    )
  )
    expect(results[0]).toEqual(results[1]);
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toHaveLength(1);
});

test("the original continuation authority snapshot retries brief control BEGIN contention", async () => {
  const transactionFailures: string[] = [];
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const blocker = app.control
    .withPlugin(gate.plugin)
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await gate.entered;
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await pauseFor(40);
  gate.release();
  await blocker;
  expect(await binding).toMatchObject({ kind: "continuation_ready" });
  expect(transactionFailures.length).toBeGreaterThan(0);
  expect(
    transactionFailures.every(
      (failure) =>
        failure.startsWith("control:") &&
        failure.includes("#continuationGrant"),
    ),
  ).toBe(true);
});

test("the final continuation snapshot retries control BEGIN contention after tenant proof", async () => {
  const transactionFailures: string[] = [];
  const queryGate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const startGate = continuationBindTransactionStartGate();
  const app = await fixture({
    seedSlot: true,
    controlPlugin: queryGate.plugin,
    transactionStartGate: startGate.beforeExecute,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await startGate.firstEntered;
  queryGate.arm();
  const blocker = app.control
    .withPlugin(queryGate.plugin)
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await queryGate.entered;
  startGate.releaseFirst();
  startGate.releaseSecond();
  await pauseFor(40);
  queryGate.release();
  await blocker;
  expect(await binding).toMatchObject({ kind: "continuation_ready" });
  expect(transactionFailures.length).toBeGreaterThan(0);
  expect(
    transactionFailures.every(
      (failure) =>
        failure.startsWith("control:") &&
        failure.includes("admitSavedUploadContinuation") &&
        !failure.includes("#continuationGrant"),
    ),
  ).toBe(true);
});

test("a bind does not retry SQLITE_BUSY after entering its short transaction", async () => {
  const busy = controlMutationBusyOnce(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const transactionFailures: string[] = [];
  const app = await fixture({
    seedSlot: true,
    controlPlugin: busy.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.message : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  busy.arm();
  await expect(
    app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
  ).rejects.toThrow("synthetic busy after callback entry");
  expect(busy.count()).toBe(1);
  expect(transactionFailures).toHaveLength(1);
  expect(transactionFailures[0]).toStartWith(
    "control: synthetic busy after callback entry",
  );
  expect(transactionFailures[0]).toContain("admitSavedUploadContinuation");
});

test("authority BEGIN contention exhausts its bounded retry with a finite refusal", async () => {
  const transactionFailures: string[] = [];
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  const blockerDatabase = app.control.withPlugin(gate.plugin);
  gate.arm();
  const blocker = blockerDatabase
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await gate.entered;
  const bindingOperation = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  const binding = bindingOperation.then(
    (value: r<Awaited<typeof bindingOperation>>) => ({
      status: "fulfilled" as const,
      value,
    }),
    (error: unknown) => ({ status: "rejected" as const, error }),
  );
  const outcome = await binding;
  gate.release();
  await blocker;
  expect(outcome).toEqual({
    status: "fulfilled",
    value: { kind: "reservation_unavailable" },
  });
  expect(transactionFailures.length).toBeGreaterThan(0);
  expect(
    transactionFailures.every(
      (failure) =>
        failure.startsWith("control:") &&
        failure.includes("#continuationGrant"),
    ),
  ).toBe(true);
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
});

test("the reported bind duration can expire during control BEGIN backoff", async () => {
  const transactionFailures: string[] = [];
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      transactionFailures.push(
        `${database}: ${error instanceof Error ? error.stack : String(error)}\n${invocationStack}`,
      );
    },
  });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const blocker = app.control
    .withPlugin(gate.plugin)
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await gate.entered;
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(100),
  );
  expect(await binding).toEqual({ kind: "lease_expired" });
  gate.release();
  await blocker;
  expect(transactionFailures.length).toBeGreaterThan(0);
  expect(
    transactionFailures.every(
      (failure) =>
        failure.startsWith("control:") &&
        failure.includes("#continuationGrant"),
    ),
  ).toBe(true);
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
});

test("service close cancels an authority retry before its next BEGIN", async () => {
  const firstBusy = Promise.withResolvers<void>();
  let sawBusy = false;
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      if (
        !sawBusy &&
        database === "control" &&
        error instanceof Error &&
        "code" in error &&
        error.code === "SQLITE_BUSY" &&
        invocationStack.includes("#continuationGrant")
      ) {
        sawBusy = true;
        firstBusy.resolve();
      }
    },
  });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const blocker = app.control
    .withPlugin(gate.plugin)
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await gate.entered;
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await firstBusy.promise;
  await app.service.close();
  gate.release();
  await blocker;
  expect(await binding).toEqual({ kind: "reservation_unavailable" });
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
});

test("reservation retirement cancels the authority retry before its next BEGIN", async () => {
  const secondBusy = Promise.withResolvers<void>();
  let busyCount = 0;
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "SelectQueryNode",
  );
  const app = await fixture({
    seedSlot: true,
    controlPlugin: gate.plugin,
    transactionFailureTrace(database, error, invocationStack) {
      if (
        database === "control" &&
        error instanceof Error &&
        "code" in error &&
        error.code === "SQLITE_BUSY" &&
        invocationStack.includes("#continuationGrant")
      ) {
        busyCount++;
        if (busyCount === 2) secondBusy.resolve();
      }
    },
  });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const blocker = app.control
    .withPlugin(gate.plugin)
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      await trx
        .selectFrom("admitted_upload_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", scenario.claim.continuationId)
        .execute();
    });
  await gate.entered;
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(30_000),
  );
  await secondBusy.promise;
  gate.release();
  await blocker;
  const replacement = await app.service.requestReplacement(
    {
      reservationId: scenario.reservationId,
      tenantId: scenario.scope.actorId,
      resource: scenario.grant.resource,
      workerFence: scenario.grant.workerFence,
    },
    "fatal",
  );
  expect(replacement.kind).toBe("requested");
  const bindingResult = await binding;
  expect(bindingResult).toEqual({ kind: "reservation_unavailable" });
});

test("a delayed first continuation bind expires before installing its capability", async () => {
  const gate = controlMutationGate(
    "admitted_upload_continuations",
    "SelectQueryNode",
  );
  const app = await fixture({ seedSlot: true, controlPlugin: gate.plugin });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const binding = app.service.admitSavedUploadContinuation(
    scenario.credential,
    scenario.bind(100),
  );
  await gate.entered;
  await pauseFor(150);
  gate.release();
  expect(await binding).toEqual({ kind: "lease_expired" });
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
  ).toMatchObject({ kind: "continuation_ready" });
});

test("an expired fixed cap rolls back its delayed post-write socket insert", async () => {
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "InsertQueryNode",
  );
  const app = await fixture({ seedSlot: true, controlPlugin: gate.plugin });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const binding = postJSON(
    app,
    "/internal/ingest/continuation",
    scenario.bind(100),
    { credential: scenario.credential },
  );
  await gate.entered;
  await pauseFor(150);
  gate.release();
  const response = await binding;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ kind: "reservation_unavailable" });
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.service.admitSavedUploadContinuation(
      scenario.credential,
      scenario.bind(30_000),
    ),
  ).toEqual({ kind: "lease_expired" });
});

test("service close during a continuation bind rolls back the socket write", async () => {
  const gate = controlMutationGate(
    "admitted_upload_continuation_sockets",
    "InsertQueryNode",
  );
  const app = await fixture({ seedSlot: true, controlPlugin: gate.plugin });
  const scenario = await admittedContinuationScenario(app);
  gate.arm();
  const binding = postJSON(
    app,
    "/internal/ingest/continuation",
    scenario.bind(30_000),
    { credential: scenario.credential },
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  gate.release();
  const response = await binding;
  await closing;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ kind: "reservation_unavailable" });
  expect(closed).toBe(true);
  expect(
    await app.control
      .selectFrom("admitted_upload_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .where("continuation_id", "=", scenario.claim.continuationId)
      .execute(),
  ).toEqual([]);
});

test("retired reservation operations stay bound to history beside a live successor", async () => {
  const app = await fixture({ seedSlot: true });
  const originalScope = app.scopes[0]!;
  const original = await reserve(app, originalScope);
  expect(original.status).toBe(200);
  const retiredId = String(original.body.reservationId);
  const successorId = crypto.randomUUID();

  await app.control
    .updateTable("ingest_reservations")
    .set({ state: "retired" })
    .where("id", "=", retiredId)
    .execute();
  await app.control
    .insertInto("ingest_reservations")
    .values({
      id: successorId,
      tenant_id: originalScope.actorId,
      slot_id: resource.slotId,
      resource_payload: ingestResourceKey(resource),
      state: "active" as const,
      worker_fence: 2,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      activation_receipt: "successor-activation-receipt",
    })
    .execute();

  const replays = await Promise.all(
    Array.from({ length: 8 }, () => reserve(app, originalScope)),
  );
  expect(
    replays.map((replay: r<(typeof replays)[number]>) => [
      replay.status,
      replay.body.kind,
    ]),
  ).toEqual(Array.from({ length: 8 }, () => [409, "reservation_unavailable"]));
  const changedPayload = await reserve(
    app,
    app.scopes[1]!,
    originalScope.reservationInput.operationId,
  );
  expect(changedPayload.status).toBe(409);
  expect(changedPayload.body.kind).toBe("operation_conflict");
  const oldTicket = await issueTicket(app, originalScope, retiredId);
  expect(oldTicket.status).toBe(409);
  expect(oldTicket.body.kind).toBe("reservation_unavailable");

  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select(["id", "state", "metadata_count"])
      .orderBy("id")
      .execute(),
  ).toEqual(
    [
      { id: retiredId, state: "retired" as const, metadata_count: 1 },
      { id: successorId, state: "active" as const, metadata_count: 0 },
    ].sort(
      (
        left: r<{
          id: string;
          state: "active" | "retired";
          metadata_count: number;
        }>,
        right: r<{
          id: string;
          state: "active" | "retired";
          metadata_count: number;
        }>,
      ) => left.id.localeCompare(right.id),
    ),
  );
  expect(
    await app.control
      .selectFrom("ingest_reservation_requests")
      .select(["actor_id", "operation_id", "reservation_id"])
      .execute(),
  ).toEqual([
    {
      actor_id: originalScope.actorId,
      operation_id: originalScope.reservationInput.operationId,
      reservation_id: retiredId,
    },
  ]);
});

test("replacement identity mismatches leave the active reservation owner usable", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const reservation = await app.control
    .selectFrom("ingest_reservations")
    .select(["tenant_id", "worker_fence", "state"])
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  expect(reservation.worker_fence).not.toBeNull();

  const identity = {
    reservationId,
    tenantId: reservation.tenant_id,
    resource,
    workerFence: reservation.worker_fence,
  };
  const wrongTenant = await app.service.requestReplacement(
    { ...identity, tenantId: crypto.randomUUID() },
    "fatal",
  );
  const wrongResource = await app.service.requestReplacement(
    { ...identity, resource: { ...resource, volumeId: "wrong-volume" } },
    "fatal",
  );
  const wrongFence = await app.service.requestReplacement(
    { ...identity, workerFence: Number(identity.workerFence) + 1 },
    "fatal",
  );
  expect([wrongTenant, wrongResource, wrongFence]).toEqual([
    { kind: "identity_mismatch" },
    { kind: "identity_mismatch" },
    { kind: "identity_mismatch" },
  ]);

  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select(["state", "worker_fence"])
      .where("id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "active", worker_fence: identity.workerFence });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "active" });
  expect(
    await app.control.selectFrom("ingest_replacements").selectAll().execute(),
  ).toEqual([]);
  expect(
    await app.owner.selectFrom("ingest_fence_terminals").selectAll().execute(),
  ).toEqual([]);
  expect(app.ownerDestroyCount()).toBe(0);

  const ticket = await issueTicket(app, scope, reservationId);
  expect(ticket.status).toBe(200);
  expect(ticket.body.kind).toBe("ticket");
  expect(app.ownerDestroyCount()).toBe(0);
});

test("replacement reopens and verifies a terminal after lost commit acknowledgement", async () => {
  const app = await fixture({
    seedSlot: true,
    throwAfterTerminalCommitAcknowledgement: true,
  });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const reservation = await app.control
    .selectFrom("ingest_reservations")
    .select(["tenant_id", "worker_fence"])
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  if (reservation.worker_fence === null)
    throw new Error("Activated reservation is missing its worker fence");

  const requested = await app.service.requestReplacement(
    {
      reservationId,
      tenantId: reservation.tenant_id,
      resource,
      workerFence: reservation.worker_fence,
    },
    "fatal",
  );

  if (requested.kind !== "requested")
    throw new Error("Reservation replacement request was not accepted");
  expect(requested.kind).toBe("requested");
  expect(app.terminalCommitAcknowledgementFailures()).toBe(1);
  const terminal = await app.owner
    .selectFrom("ingest_fence_terminals")
    .select([
      "reservation_id",
      "tenant_id",
      "database_name",
      "resource_payload",
      "generation",
    ])
    .where("reservation_id", "=", reservationId)
    .executeTakeFirstOrThrow();
  expect(terminal).toMatchObject({
    reservation_id: reservationId,
    tenant_id: reservation.tenant_id,
    database_name: (
      await app.control
        .selectFrom("tenants")
        .select("database_name")
        .where("tenant_id", "=", reservation.tenant_id)
        .executeTakeFirstOrThrow()
    ).database_name,
    resource_payload: ingestResourceKey(resource),
    generation: reservation.worker_fence,
  });
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select([
        "phase",
        "tenant_terminal_generation",
        "tenant_terminal_digest",
        "destroy_dispatched_at",
        "create_dispatched_at",
      ])
      .where("id", "=", requested.replacementId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    phase: "destroying",
    tenant_terminal_generation: reservation.worker_fence,
    tenant_terminal_digest: expect.any(String),
    destroy_dispatched_at: null,
    create_dispatched_at: null,
  });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "replacing" });
  expect(app.providerCounts).toEqual({ create: 0, inspect: 2, mint: 2 });
  expect(app.ownerDestroyCount()).toBe(2);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("replacement with a mismatched persisted terminal stays fenced", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const reservation = await app.control
    .selectFrom("ingest_reservations")
    .select(["tenant_id", "worker_fence"])
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  if (reservation.worker_fence === null)
    throw new Error("Activated reservation is missing its worker fence");
  const databaseName = (
    await app.control
      .selectFrom("tenants")
      .select("database_name")
      .where("tenant_id", "=", reservation.tenant_id)
      .executeTakeFirstOrThrow()
  ).database_name;
  const wrongResource = ingestResourceKey({
    ...resource,
    volumeId: "wrong-volume",
  });
  await app.owner
    .insertInto("ingest_fence_terminals")
    .values({
      reservation_id: reservationId,
      tenant_id: reservation.tenant_id,
      database_name: databaseName,
      resource_payload: wrongResource,
      generation: reservation.worker_fence,
      terminalized_at: new Date().toISOString(),
    })
    .execute();

  const requested = await app.service.requestReplacement(
    {
      reservationId,
      tenantId: reservation.tenant_id,
      resource,
      workerFence: reservation.worker_fence,
    },
    "fatal",
  );

  expect(requested.kind).toBe("requested");
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select([
        "phase",
        "fenced_at",
        "tenant_terminal_digest",
        "destroy_dispatched_at",
        "create_dispatched_at",
      ])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    phase: "fencing",
    fenced_at: null,
    tenant_terminal_digest: null,
    destroy_dispatched_at: null,
    create_dispatched_at: null,
  });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "quarantined" });
  expect(
    await app.owner
      .selectFrom("ingest_fence_terminals")
      .select(["reservation_id", "resource_payload", "generation"])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    reservation_id: reservationId,
    resource_payload: wrongResource,
    generation: reservation.worker_fence,
  });
  expect(app.providerCounts).toEqual({ create: 0, inspect: 2, mint: 2 });
  expect(app.ownerDestroyCount()).toBe(2);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("replacement with a missing terminal stays fenced", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const reservation = await app.control
    .selectFrom("ingest_reservations")
    .select(["tenant_id", "worker_fence"])
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  if (reservation.worker_fence === null)
    throw new Error("Activated reservation is missing its worker fence");
  await app.owner
    .updateTable("ingest_fence_claims")
    .set({
      resource_payload: ingestResourceKey({
        ...resource,
        volumeId: "wrong-volume",
      }),
    })
    .where("reservation_id", "=", reservationId)
    .execute();

  const requested = await app.service.requestReplacement(
    {
      reservationId,
      tenantId: reservation.tenant_id,
      resource,
      workerFence: reservation.worker_fence,
    },
    "fatal",
  );

  expect(requested.kind).toBe("requested");
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select([
        "phase",
        "fenced_at",
        "tenant_terminal_digest",
        "destroy_dispatched_at",
        "create_dispatched_at",
      ])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    phase: "fencing",
    fenced_at: null,
    tenant_terminal_digest: null,
    destroy_dispatched_at: null,
    create_dispatched_at: null,
  });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "quarantined" });
  expect(
    await app.owner.selectFrom("ingest_fence_terminals").selectAll().execute(),
  ).toEqual([]);
  expect(app.providerCounts).toEqual({ create: 0, inspect: 2, mint: 2 });
  expect(app.ownerDestroyCount()).toBe(2);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("reservation metadata reaches its exact total cap without exceeding ticket or socket bounds", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);

  for (let index = 1; index < 32; index++) {
    const joined = await reserve(
      app,
      scope,
      `reserve-cap-${index}-${crypto.randomUUID()}`,
    );
    expect(joined.status).toBe(200);
    expect(joined.body.reservationId).toBe(reservationId);
    expect(joined.body.reservationUntil).toBe(reserved.body.reservationUntil);
  }

  let lastSocket: Record<string, unknown> | undefined;
  for (let index = 0; index < 64; index++) {
    const issued = await issueTicket(app, scope, reservationId);
    expect(issued.status).toBe(200);
    const socket = await redeem(app, String(issued.body.ticket));
    expect(socket.status).toBe(200);
    lastSocket = socket.body;
    if (index < 32) {
      const admission = await authorizeStage(
        app,
        socket.body,
        stageDeclaration(`claim-cap-${index}`, `batch-cap-${index}`),
      );
      expect(admission.status).toBe(200);
    }
    if (index % 4 === 3 && index < 63) {
      await app.control
        .updateTable("ingest_tickets")
        .set({ socket_expires_at: new Date(0).toISOString() })
        .where("reservation_id", "=", reservationId)
        .where("socket_id", "is not", null)
        .execute();
    }
  }

  const deniedClaim = await authorizeStage(
    app,
    lastSocket!,
    stageDeclaration("claim-after-total-cap", "batch-after-total-cap"),
  );
  expect(deniedClaim.status).toBe(403);
  expect(deniedClaim.body.kind).toBe("attempts_exhausted");
  const counts = await app.control
    .selectFrom("ingest_reservations")
    .select("metadata_count")
    .where("id", "=", reservationId)
    .executeTakeFirstOrThrow();
  expect(counts.metadata_count).toBe(128);
  expect(
    await app.control
      .selectFrom("ingest_reservation_requests")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(32);
  expect(
    await app.control
      .selectFrom("ingest_tickets")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(64);
  expect(
    await app.control
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(32);
});

test("received manifest uses exact semantic grant, declaration, and member identity", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const declaration = stageDeclaration(
    `manifest-op-${crypto.randomUUID()}`,
    `manifest-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, scope, declaration);
  const before = { ...app.providerCounts };

  const recorded = await app.service.recordReceivedManifest(
    fixtureSlotCredential,
    input,
  );
  expect(recorded).toMatchObject({
    kind: "recorded",
    batchId: declaration.batchId,
    claimId: input.claimId,
    bodySha256: declaration.bodySha256,
    workerFence: input.grant.workerFence,
  });

  const grant = input.grant;
  const grantScope = grant.scope;
  const member = input.members[0]!;
  if (member.kind !== "message")
    throw new Error("Fixture member is not an ordinary message");
  const sourceChat = member.source.chat;
  const reordered = RecordReceivedManifest.assert({
    members: [
      {
        originalMessageAt: member.originalMessageAt,
        sourceTimestamp: member.sourceTimestamp,
        source: {
          messageId: member.source.messageId,
          partId: "",
          chat: {
            conversationId: sourceChat.conversationId,
            accountId: sourceChat.accountId,
            network: sourceChat.network,
          },
        },
        kind: member.kind,
        observedAt: member.observedAt,
        eventId: member.eventId,
        sequence: member.sequence,
      },
    ],
    declaration: {
      observationCount: declaration.observationCount,
      bodyBytes: declaration.bodyBytes,
      bodySha256: declaration.bodySha256,
      encoderVersion: declaration.encoderVersion,
      subsetThrough: declaration.subsetThrough,
      subsetAfter: declaration.subsetAfter,
      windowIdentityDigest: declaration.windowIdentityDigest,
      windowThrough: declaration.windowThrough,
      windowAfter: declaration.windowAfter,
      windowId: declaration.windowId,
      scopeId: declaration.scopeId,
      leaseGeneration: declaration.leaseGeneration,
      leaseId: declaration.leaseId,
      batchId: declaration.batchId,
      operationId: declaration.operationId,
      kind: declaration.kind,
      version: declaration.version,
    },
    grant: {
      socketUntil: grant.socketUntil,
      socketId: grant.socketId,
      grantId: grant.grantId,
      workerFence: grant.workerFence,
      reservationUntil: grant.reservationUntil,
      reservationId: grant.reservationId,
      resource: {
        resourceGeneration: grant.resource.resourceGeneration,
        volumeId: grant.resource.volumeId,
        machineId: grant.resource.machineId,
        workerId: grant.resource.workerId,
        slotId: grant.resource.slotId,
      },
      scope: {
        assignmentEpoch: grantScope.assignmentEpoch,
        assignmentId: grantScope.assignmentId,
        ruleRevision: grantScope.ruleRevision,
        accessRevision: grantScope.accessRevision,
        chat: {
          conversationId: grantScope.chat.conversationId,
          network: grantScope.chat.network,
          accountId: grantScope.chat.accountId,
        },
        groupId: grantScope.groupId,
        linkEpoch: grantScope.linkEpoch,
        connectionGeneration: grantScope.connectionGeneration,
        connectionId: grantScope.connectionId,
        ownerConnectionId: grantScope.ownerConnectionId,
        sourceLinkId: grantScope.sourceLinkId,
        registrationId: grantScope.registrationId,
        sessionId: grantScope.sessionId,
        actorId: grantScope.actorId,
      },
    },
    claimId: input.claimId,
  });
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, reordered),
  ).toMatchObject({ kind: "duplicate", batchId: declaration.batchId });
  expect(app.providerCounts).toEqual(before);
  const saved = await app.owner
    .selectFrom("received_batches")
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(saved.scope_payload).not.toContain(scope.cookie);
  expect(
    await app.owner.selectFrom("received_batch_members").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toHaveLength(1);
});

test("an elapsed stage admission can record metadata under live exact authority", async () => {
  const app = await fixture({ seedSlot: true });
  const declaration = stageDeclaration(
    `manifest-expiry-op-${crypto.randomUUID()}`,
    `manifest-expiry-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, app.scopes[0]!, declaration);
  await app.control
    .updateTable("ingest_stage_admissions")
    .set({ expires_at: new Date(0).toISOString() })
    .where("id", "=", input.claimId)
    .execute();

  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, input),
  ).toMatchObject({ kind: "recorded", batchId: declaration.batchId });
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("memory_active").selectAll().execute(),
  ).toEqual([]);
});

test("worker credential, grant, stage claim, complete scope, and fence all gate manifest recording", async () => {
  const app = await fixture({ seedSlot: true });
  const declaration = stageDeclaration(
    `manifest-authority-op-${crypto.randomUUID()}`,
    `manifest-authority-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, app.scopes[0]!, declaration);

  expect(
    await app.service.recordReceivedManifest("0".repeat(64), input),
  ).not.toMatchObject({ kind: "recorded" });
  const wrongScope = RecordReceivedManifest.assert({
    ...input,
    grant: {
      ...input.grant,
      scope: {
        ...input.grant.scope,
        accessRevision: input.grant.scope.accessRevision + 1,
      },
    },
  });
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, wrongScope),
  ).not.toMatchObject({ kind: "recorded" });
  const unknownClaim = RecordReceivedManifest.assert({
    ...input,
    claimId: `unknown-${crypto.randomUUID()}`,
  });
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      unknownClaim,
    ),
  ).not.toMatchObject({ kind: "recorded" });

  await app.control
    .updateTable("tenants")
    .set({ schema_version: 10 })
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, input),
  ).not.toMatchObject({ kind: "recorded" });
  await app.control
    .updateTable("tenants")
    .set({ schema_version: TENANT_SCHEMA_VERSION })
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();

  await app.owner
    .updateTable("worker_fence")
    .set({ generation: input.grant.workerFence + 1 })
    .where("id", "=", 1)
    .execute();
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, input),
  ).not.toMatchObject({ kind: "recorded" });
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toEqual([]);
});

test("revocation before the owner write leaves no received metadata", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const declaration = stageDeclaration(
    `manifest-revoked-before-op-${crypto.randomUUID()}`,
    `manifest-revoked-before-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, scope, declaration);
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();

  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, input),
  ).not.toMatchObject({ kind: "recorded" });
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toEqual([]);
});

test("reservation retirement before an owner write denies the late manifest call", async () => {
  const app = await fixture({ seedSlot: true });
  const declaration = stageDeclaration(
    `manifest-retired-before-op-${crypto.randomUUID()}`,
    `manifest-retired-before-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, app.scopes[0]!, declaration);
  await app.service.close();

  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, input),
  ).toMatchObject({ kind: "reservation_unavailable" });
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toEqual([]);
});

test("retirement waits for the captured owner write before destroying its database", async () => {
  const gate = receivedAttemptGate();
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const declaration = stageDeclaration(
    `manifest-retired-during-op-${crypto.randomUUID()}`,
    `manifest-retired-during-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, app.scopes[0]!, declaration);
  gate.arm();
  const write = app.service.recordReceivedManifest(
    fixtureSlotCredential,
    input,
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  gate.release();

  const result = await write;
  await closing;
  expect(result).toMatchObject({ kind: "reservation_unavailable" });
  expect(closed).toBe(true);
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toHaveLength(1);
});

test("service close drains an owner open already in progress without transferring its handle", async () => {
  let resolveEntered: (() => void) | undefined;
  let releaseGate: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    resolveEntered = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseGate = resolve;
  });
  const app = await fixture({
    seedSlot: true,
    async afterOwnerOpen() {
      resolveEntered?.();
      await gate;
    },
  });
  const scope = app.scopes[0]!;
  const reserving = reserve(app, scope);
  await entered;

  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  expect(app.ownerDestroyCount()).toBe(0);
  releaseGate?.();

  const response = await reserving;
  await closing;
  expect(response.body.kind).toBe("reservation_unavailable");
  expect(closed).toBe(true);
  expect(app.ownerDestroyCount()).toBe(1);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
  expect(
    await app.control.selectFrom("ingest_reservations").selectAll().execute(),
  ).toEqual([]);
});

test("service close drains a reservation allocation before owner transfer", async () => {
  const gate = controlMutationGate("ingest_reservations", "InsertQueryNode");
  const app = await fixture({ seedSlot: true, controlPlugin: gate.plugin });
  const scope = app.scopes[0]!;
  gate.arm();
  const reserving = reserve(app, scope);
  await gate.entered;

  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  expect(app.ownerDestroyCount()).toBe(0);
  gate.release();

  const response = await reserving;
  const reservationAfterAllocation = await app.control
    .selectFrom("ingest_reservations")
    .select(["state"])
    .execute();
  const allocatedId = (
    await app.control
      .selectFrom("ingest_reservations")
      .select("id")
      .executeTakeFirstOrThrow()
  ).id;
  await closing;
  expect(response.body.kind).toBe("reservation_unavailable");
  expect(closed).toBe(true);
  expect(reservationAfterAllocation).toEqual([{ state: "quarantined" }]);
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select([
        "reason",
        "phase",
        "destroy_dispatched_at",
        "create_dispatched_at",
      ])
      .execute(),
  ).toEqual([
    {
      reason: "fatal",
      phase: "destroying",
      destroy_dispatched_at: null,
      create_dispatched_at: null,
    },
  ]);
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "replacing" });
  expect(
    await app.owner
      .selectFrom("ingest_fence_terminals")
      .select(["reservation_id", "generation"])
      .execute(),
  ).toEqual([{ reservation_id: allocatedId, generation: null }]);
  // The allocation owner, terminalization owner and independent proof owner
  // each have a distinct handle in this pre-transfer close cut.
  expect(app.ownerDestroyCount()).toBe(3);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("close and activation quarantine drain the same owner operation and destroy once", async () => {
  const gate = controlMutationGate("ingest_fence_claims", "InsertQueryNode");
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const scope = app.scopes[0]!;
  gate.arm();
  const reserving = reserve(app, scope);
  await gate.entered;
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select(["state"])
      .execute(),
  ).toEqual([{ state: "reserving" }]);

  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  expect(app.ownerDestroyCount()).toBe(0);
  gate.release();

  const response = await reserving;
  const reservationAfterActivation = await app.control
    .selectFrom("ingest_reservations")
    .select(["state"])
    .execute();
  const activatedId = (
    await app.control
      .selectFrom("ingest_reservations")
      .select("id")
      .executeTakeFirstOrThrow()
  ).id;
  await closing;
  expect(response.body.kind).toBe("reservation_unavailable");
  expect(closed).toBe(true);
  expect(reservationAfterActivation).toEqual([{ state: "quarantined" }]);
  expect(
    await app.control
      .selectFrom("ingest_replacements")
      .select([
        "reason",
        "phase",
        "destroy_dispatched_at",
        "create_dispatched_at",
      ])
      .execute(),
  ).toEqual([
    {
      reason: "fatal",
      phase: "destroying",
      destroy_dispatched_at: null,
      create_dispatched_at: null,
    },
  ]);
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select("state")
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "replacing" });
  expect(
    await app.owner
      .selectFrom("ingest_fence_terminals")
      .select(["reservation_id", "generation"])
      .execute(),
  ).toEqual([{ reservation_id: activatedId, generation: 1 }]);
  expect(app.ownerDestroyCount()).toBe(2);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("revocation during the owner write leaves inert metadata and returns no success", async () => {
  const gate = receivedAttemptGate();
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const scope = app.scopes[0]!;
  const declaration = stageDeclaration(
    `manifest-revoked-during-op-${crypto.randomUUID()}`,
    `manifest-revoked-during-batch-${crypto.randomUUID()}`,
  );
  const input = await admittedManifest(app, scope, declaration);
  gate.arm();
  const write = app.service.recordReceivedManifest(
    fixtureSlotCredential,
    input,
  );
  await gate.entered;
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();
  gate.release();

  const result = await write;
  expect(result).not.toMatchObject({ kind: "recorded" });
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("memory_active").selectAll().execute(),
  ).toEqual([]);
  expect(
    await app.owner.selectFrom("memory_events").selectAll().execute(),
  ).toEqual([]);
  await app.service.close();
});

test("source-original admission commits and exactly replays a received first original", async () => {
  const app = await fixture({ seedSlot: true });
  const declaration = stageDeclaration(
    `source-original-op-${crypto.randomUUID()}`,
    `source-original-batch-${crypto.randomUUID()}`,
  );
  const manifest = await admittedManifest(app, app.scopes[0]!, declaration);
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, manifest),
  ).toMatchObject({ kind: "recorded", batchId: declaration.batchId });

  const input = firstOriginalInput(manifest);
  const admissionResponse = await postJSON(
    app,
    "/internal/ingest/source-original",
    input,
    { credential: fixtureSlotCredential },
  );
  expect(admissionResponse.status).toBe(200);
  const first = OriginalMemberResult.assert(await admissionResponse.json());
  expect(first).toMatchObject({
    kind: "historical_admitted",
    batchId: declaration.batchId,
    memberIndex: 0,
    stageClaimId: manifest.claimId,
    workerFence: manifest.grant.workerFence,
    digestVersion: 1,
    semanticDigest: input.semanticDigest,
    barrier: "settled",
  });

  const replayResponse = await postJSON(
    app,
    "/internal/ingest/source-original",
    input,
    { credential: fixtureSlotCredential },
  );
  expect(replayResponse.status).toBe(200);
  const replay = OriginalMemberResult.assert(await replayResponse.json());
  expect(replay).toEqual(first);
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control.selectFrom("source_cache_barriers").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.service.admitFirstOriginal(fixtureSlotCredential, {
      ...input,
      memberIndex: 99,
    }),
  ).toMatchObject({ kind: "batch_conflict" });
});

test("fresh grant replay of one batch is exact and actual authority revocation denies admission", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const declaration = stageDeclaration(
    `source-replay-op-${crypto.randomUUID()}`,
    `source-replay-batch-${crypto.randomUUID()}`,
  );
  const firstManifest = await admittedManifest(app, scope, declaration);
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      firstManifest,
    ),
  ).toMatchObject({ kind: "recorded" });
  const first = OriginalMemberResult.assert(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(firstManifest),
    ),
  );

  const reservationId = firstManifest.grant.reservationId;
  const freshTicket = await issueTicket(app, scope, reservationId);
  expect(freshTicket.status).toBe(200);
  const freshSocket = await redeem(app, String(freshTicket.body.ticket));
  expect(freshSocket.status).toBe(200);
  const freshAdmission = await authorizeStage(
    app,
    freshSocket.body,
    declaration,
  );
  expect(freshAdmission.status).toBe(200);
  const admitted = StageAdmission.assert(freshAdmission.body);
  const replayManifest = receivedManifest(
    admitted.claimId,
    admitted.grant,
    declaration,
    firstManifest.members[0]!.eventId,
  );
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      replayManifest,
    ),
  ).toMatchObject({ kind: "recorded", batchId: declaration.batchId });
  const replay = OriginalMemberResult.assert(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(replayManifest),
    ),
  );
  expect(replay).toMatchObject({
    ...first,
    kind: "historical_admitted",
    stageClaimId: replayManifest.claimId,
  });
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(1);

  const revokedDeclaration = stageDeclaration(
    `source-revoked-op-${crypto.randomUUID()}`,
    `source-revoked-batch-${crypto.randomUUID()}`,
  );
  const revokedManifest = await admittedManifest(
    app,
    scope,
    revokedDeclaration,
  );
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      revokedManifest,
    ),
  ).toMatchObject({ kind: "recorded" });
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();
  expect(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(revokedManifest),
    ),
  ).toMatchObject({ kind: "not_authorized" });
});

test("partial source admission resumes member 0 replay and admits member 1 under a fresh grant", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const declaration = stageDeclaration(
    `source-partial-op-${crypto.randomUUID()}`,
    `source-partial-batch-${crypto.randomUUID()}`,
    2,
  );
  const firstManifest = await admittedManifest(app, scope, declaration);
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      firstManifest,
    ),
  ).toMatchObject({ kind: "recorded" });

  const firstMember = OriginalMemberResult.assert(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(firstManifest, 0),
    ),
  );
  expect(firstMember.kind).toBe("historical_admitted");
  const settled = await app.control
    .selectFrom("source_cache_barriers")
    .select(["owner_tenant_id", "chat_key"])
    .where("operation_id", "=", firstMember.operationId)
    .executeTakeFirstOrThrow();
  const blockerId = `partial-admission-blocker-${crypto.randomUUID()}`;
  await app.control
    .insertInto("source_cache_barriers")
    .values({
      owner_tenant_id: settled.owner_tenant_id,
      operation_id: blockerId,
      chat_key: settled.chat_key,
      operation_payload: "synthetic pending source barrier",
      original_message_at_exact: null,
      state: "pending",
      prepared_at: new Date().toISOString(),
      settled_at: null,
    })
    .execute();
  expect(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(firstManifest, 1),
    ),
  ).toMatchObject({ kind: "source_pending", memberIndex: 1 });
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);

  await app.control
    .deleteFrom("source_cache_barriers")
    .where("operation_id", "=", blockerId)
    .execute();
  const freshTicket = await issueTicket(
    app,
    scope,
    firstManifest.grant.reservationId,
  );
  expect(freshTicket.status).toBe(200);
  const freshSocket = await redeem(app, String(freshTicket.body.ticket));
  expect(freshSocket.status).toBe(200);
  const freshAdmission = await authorizeStage(
    app,
    freshSocket.body,
    declaration,
  );
  expect(freshAdmission.status).toBe(200);
  const admitted = StageAdmission.assert(freshAdmission.body);
  const replayManifest = receivedManifest(
    admitted.claimId,
    admitted.grant,
    declaration,
    firstManifest.members[0]!.eventId,
  );
  expect(
    await app.service.recordReceivedManifest(
      fixtureSlotCredential,
      replayManifest,
    ),
  ).toMatchObject({ kind: "recorded", batchId: declaration.batchId });
  const resumedFirst = OriginalMemberResult.assert(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(replayManifest, 0),
    ),
  );
  expect(resumedFirst).toMatchObject({
    kind: "historical_admitted",
    operationId: firstMember.operationId,
    memberIndex: 0,
  });
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  const resumedSecond = OriginalMemberResult.assert(
    await app.service.admitFirstOriginal(
      fixtureSlotCredential,
      firstOriginalInput(replayManifest, 1),
    ),
  );
  expect(resumedSecond).toMatchObject({
    kind: "historical_admitted",
    memberIndex: 1,
    stageClaimId: replayManifest.claimId,
  });
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(2);
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(2);
});

test("reservation close holds the owner pin until a pending source freeze returns", async () => {
  const gate = sourceProposalGate();
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const declaration = stageDeclaration(
    `source-close-op-${crypto.randomUUID()}`,
    `source-close-batch-${crypto.randomUUID()}`,
  );
  const manifest = await admittedManifest(app, app.scopes[0]!, declaration);
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, manifest),
  ).toMatchObject({ kind: "recorded" });
  gate.arm();
  const admission = app.service.admitFirstOriginal(
    fixtureSlotCredential,
    firstOriginalInput(manifest),
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  gate.release();
  expect(await admission).toMatchObject({ kind: "reservation_unavailable" });
  await closing;
  expect(closed).toBe(true);
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toEqual([]);
  expect(
    await app.control.selectFrom("source_cache_barriers").selectAll().execute(),
  ).toEqual([]);
});

test("reservation close holds the owner pin through source commit and allows exact barrier reconciliation", async () => {
  const gate = sourceProposalGate("source_revision_claims");
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const declaration = stageDeclaration(
    `source-commit-close-op-${crypto.randomUUID()}`,
    `source-commit-close-batch-${crypto.randomUUID()}`,
  );
  const manifest = await admittedManifest(app, app.scopes[0]!, declaration);
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, manifest),
  ).toMatchObject({ kind: "recorded" });
  gate.arm();
  const admission = app.service.admitFirstOriginal(
    fixtureSlotCredential,
    firstOriginalInput(manifest),
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  gate.release();
  expect(await admission).toMatchObject({ kind: "reservation_unavailable" });
  await closing;
  expect(closed).toBe(true);
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toEqual([{ state: "pending" }]);

  const identity = firstOriginalIdentity(
    manifest.grant.scope.ownerConnectionId,
    manifest.members[0]!.source,
    declaration.batchId,
    0,
  );
  expect(
    await settleSourceCacheBarrier(
      app.control,
      app.owner,
      manifest.grant.scope.actorId,
      identity.operationId,
    ),
  ).toMatchObject({ kind: "settled" });
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toEqual([{ state: "settled" }]);
});

test("reservation close holds the owner pin while source cache settlement completes", async () => {
  const gate = sourceSettlementGate();
  const app = await fixture({ seedSlot: true, controlPlugin: gate.plugin });
  const declaration = stageDeclaration(
    `source-settlement-close-op-${crypto.randomUUID()}`,
    `source-settlement-close-batch-${crypto.randomUUID()}`,
  );
  const manifest = await admittedManifest(app, app.scopes[0]!, declaration);
  expect(
    await app.service.recordReceivedManifest(fixtureSlotCredential, manifest),
  ).toMatchObject({ kind: "recorded" });
  gate.arm();
  const admission = app.service.admitFirstOriginal(
    fixtureSlotCredential,
    firstOriginalInput(manifest),
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  gate.release();
  expect(await admission).toMatchObject({ kind: "reservation_unavailable" });
  await closing;
  expect(closed).toBe(true);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toEqual([{ state: "settled" }]);
  expect(
    await app.owner.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
});

test("source-original route rejects cookies, malformed private bodies, and oversized requests", async () => {
  const app = await fixture({ seedSlot: true });
  const path = "/internal/ingest/source-original";
  const validBody = {
    reservationId: "reservation-fixture",
    grantId: "grant-fixture",
    socketId: "socket-fixture",
    claimId: "claim-fixture",
    batchId: "batch-fixture",
    memberIndex: 0,
    digestVersion: "1",
    semanticDigest: "d".repeat(64),
  };
  const cookieWithCredential = await postJSON(app, path, validBody, {
    cookie: app.scopes[0]!.cookie,
    credential: fixtureSlotCredential,
  });
  expect(cookieWithCredential.status).toBe(403);
  expect(await cookieWithCredential.json()).toEqual({ kind: "not_authorized" });

  const malformed = await postJSON(
    app,
    path,
    { ...validBody, privateText: "must not be accepted" },
    { credential: fixtureSlotCredential },
  );
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ kind: "invalid_payload" });

  const oversized = await app.handle(
    new Request(`${app.authOrigin}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${fixtureSlotCredential}`,
        "content-type": "application/json",
      },
      body: `{"padding":"${"x".repeat(MAX_SOURCE_ORIGINAL_REQUEST_BYTES)}"}`,
    }),
  );
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toEqual({ kind: "invalid_payload" });
});

test("context tickets are purpose-bound, preserve one-use state on wrong endpoint, and recheck persisted owner", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);

  const contextIssue = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, reservationId),
    { cookie: scope.cookie },
  );
  expect(contextIssue.status).toBe(200);
  const contextTicket = IssueContextTicketResult.assert(
    await contextIssue.json(),
  );
  if (contextTicket.kind !== "ticket")
    throw new Error("Context ticket was not issued");
  const contextTicketRemaining = contextTicket.remainingMs;
  expect(contextTicket).toMatchObject({
    kind: "ticket",
    purpose: "context_read",
    reservationId,
  });
  if (typeof contextTicketRemaining !== "number")
    throw new Error("Context ticket remaining duration missing");
  expect(contextTicketRemaining).toBeGreaterThan(0);
  expect(contextTicketRemaining).toBeLessThanOrEqual(30_000);

  const uploadIssue = await issueTicket(app, scope, reservationId);
  expect(uploadIssue.status).toBe(200);
  const contextGrantId = String(contextTicket.grantId);
  const uploadGrantId = String(uploadIssue.body.grantId);
  const contextCredential = String(contextTicket.ticket);
  const uploadCredential = String(uploadIssue.body.ticket);

  const foreignCookie = await app.signInForeign();
  const foreignActorQuery = await sql<{ id: string }>`SELECT id FROM "user"
    WHERE email LIKE 'foreign-%' LIMIT 1`.execute(app.control);
  const foreignActor = foreignActorQuery.rows[0];
  if (foreignActor === undefined)
    throw new Error("Foreign actor fixture missing");
  const foreignOperation = `foreign-context-${crypto.randomUUID()}`;
  await app.control
    .insertInto("ingest_reservation_requests")
    .values({
      actor_id: foreignActor.id,
      operation_id: foreignOperation,
      reservation_id: reservationId,
      request_payload: "foreign request fixture",
      scope_payload: "{}",
      created_at: new Date().toISOString(),
    })
    .execute();
  await app.control
    .updateTable("ingest_context_tickets")
    .set({ actor_id: foreignActor.id, operation_id: foreignOperation })
    .where("id", "=", contextGrantId)
    .execute();
  const persistedOwnerMismatch = await redeemContext(app, contextCredential);
  expect(persistedOwnerMismatch.status).toBe(403);
  expect(persistedOwnerMismatch.body.kind).toBe("not_authorized");
  expect(
    await app.control
      .selectFrom("ingest_context_tickets")
      .select(["consumed_at", "socket_id"])
      .where("id", "=", contextGrantId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ consumed_at: null, socket_id: null });
  await app.control
    .updateTable("ingest_context_tickets")
    .set({
      actor_id: scope.actorId,
      operation_id: scope.reservationInput.operationId,
    })
    .where("id", "=", contextGrantId)
    .execute();

  const contextTicketAtUploadEndpoint = await redeem(app, contextCredential);
  expect(contextTicketAtUploadEndpoint.status).toBe(403);
  const uploadTicketAtContextEndpoint = await redeemContext(
    app,
    uploadCredential,
  );
  expect(uploadTicketAtContextEndpoint.status).toBe(403);

  const redeemedContext = await redeemContext(app, contextCredential);
  expect(redeemedContext.body).toMatchObject({ kind: "context_authorized" });
  expect(redeemedContext.status).toBe(200);
  const authority = ContextSocketAuthority.assert(redeemedContext.body);
  expect(authority.grant).toMatchObject({
    grantId: contextGrantId,
    purpose: "context_read",
    reservationId,
    scope: { actorId: scope.actorId, sessionId: scope.sessionId },
  });
  expect(authority.remainingMs).toBeGreaterThan(0);
  expect(authority.remainingMs).toBeLessThanOrEqual(30_000);
  expect((await redeemContext(app, contextCredential)).status).toBe(403);

  const redeemedUpload = await redeem(app, uploadCredential);
  expect(redeemedUpload.status).toBe(200);
  expect(redeemedUpload.body.grantId).toBe(uploadGrantId);
  expect((await redeem(app, uploadCredential)).status).toBe(403);
  expect(foreignCookie).toContain("=");
  const storedContextTicket = await app.control
    .selectFrom("ingest_context_tickets")
    .select([
      "ticket_digest",
      "scope_payload",
      "resource_payload",
      "worker_fence",
    ])
    .where("id", "=", contextGrantId)
    .executeTakeFirstOrThrow();
  expect(storedContextTicket.ticket_digest).not.toBe(contextCredential);
  expect(storedContextTicket.scope_payload).toBe(
    JSON.stringify(contextTicket.scope),
  );
  expect(storedContextTicket.resource_payload).toBe(
    ingestResourceKey(IngestResource.assert(contextTicket.resource)),
  );
  expect(storedContextTicket.worker_fence).toBe(contextTicket.workerFence);
});

test("context admission shares ticket and socket limits with upload and releases only its own socket", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const tickets: Array<{ kind: "context" | "upload"; ticket: string }> = [];

  for (let index = 0; index < 8; index++) {
    if (index % 2 === 0) {
      const issued = await postJSON(
        app,
        "/v1/ingest/context-tickets",
        issueContextBody(scope, reservationId),
        { cookie: scope.cookie },
      );
      expect(issued.status).toBe(200);
      tickets.push({
        kind: "context",
        ticket: String(
          ((await issued.json()) as Record<string, unknown>).ticket,
        ),
      });
    } else {
      const issued = await issueTicket(app, scope, reservationId);
      expect(issued.status).toBe(200);
      tickets.push({ kind: "upload", ticket: String(issued.body.ticket) });
    }
  }
  expect(
    (
      await postJSON(
        app,
        "/v1/ingest/context-tickets",
        issueContextBody(scope, reservationId),
        { cookie: scope.cookie },
      ).then(async (response: r<Response>) => response.json())
    ).kind,
  ).toBe("attempts_exhausted");

  const sockets: Array<{
    kind: "context" | "upload";
    grant: Record<string, unknown>;
  }> = [];
  for (const item of tickets.slice(0, 4)) {
    const redeemed =
      item.kind === "context"
        ? await redeemContext(app, item.ticket)
        : await redeem(app, item.ticket);
    expect(redeemed.status).toBe(200);
    const grant =
      item.kind === "context"
        ? ContextSocketAuthority.assert(redeemed.body).grant
        : redeemed.body;
    sockets.push({ kind: item.kind, grant });
  }
  const fifthSocket = tickets[4]!;
  const denied =
    fifthSocket.kind === "context"
      ? await redeemContext(app, fifthSocket.ticket)
      : await redeem(app, fifthSocket.ticket);
  expect(denied.status).toBe(403);
  expect(denied.body.kind).toBe("attempts_exhausted");

  const contextSocket = sockets.find(
    (socket: r<(typeof sockets)[number]>) => socket.kind === "context",
  )!;
  const contextAuthority = await authorizeContextSocket(
    app,
    contextSocket.grant,
  );
  expect(contextAuthority.status).toBe(200);
  const call = await authorizeContextCall(
    app,
    contextSocket.grant,
    crypto.randomUUID(),
    1024,
  );
  expect(call.status).toBe(200);
  const assignedCall = ContextCallAuthorization.assert(call.body);
  const closed = await closeContext(
    app,
    CloseContext.assert({
      grantId: assignedCall.grantId,
      socketId: assignedCall.socketId,
      kind: "close_socket",
    }),
  );
  expect(closed.status).toBe(200);
  expect(ContextClosed.assert(closed.body).kind).toBe("context_closed");
  expect(
    await app.control
      .selectFrom("ingest_context_calls")
      .select("state")
      .where("call_id", "=", assignedCall.callId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "cancelled" });

  const pendingContext = tickets[6]!;
  expect(pendingContext.kind).toBe("context");
  const replacementSocket = await redeemContext(app, pendingContext.ticket);
  expect(replacementSocket.status).toBe(200);
  const uploadSocket = sockets.find(
    (socket: r<(typeof sockets)[number]>) => socket.kind === "upload",
  )!;
  const uploadAdmission = await authorizeStage(
    app,
    uploadSocket.grant,
    stageDeclaration(
      `context-close-${crypto.randomUUID()}`,
      `context-close-${crypto.randomUUID()}`,
    ),
  );
  expect(uploadAdmission.status).toBe(200);
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("metadata_count")
      .where("id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ metadata_count: expect.any(Number) });
});

test("context calls assign bounded ordinals atomically and never refund failed work", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const issued = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, reservationId),
    { cookie: scope.cookie },
  );
  expect(issued.status).toBe(200);
  const ticket = (await issued.json()) as Record<string, unknown>;
  const redeemed = await redeemContext(app, String(ticket.ticket));
  expect(redeemed.status).toBe(200);
  const authority = ContextSocketAuthority.assert(redeemed.body);
  const contextSocket = await authorizeContextSocket(app, authority.grant);
  expect(contextSocket.status).toBe(200);
  const socketGrant = ContextSocketAuthority.assert(contextSocket.body).grant;

  const callId = crypto.randomUUID();
  const admitted = await authorizeContextCall(app, socketGrant, callId, 2048);
  expect(admitted.status).toBe(200);
  const call = ContextCallAuthorization.assert(admitted.body);
  const callRemaining = call.remainingMs;
  if (typeof callRemaining !== "number" || Number.isNaN(callRemaining))
    throw new Error("Context call remaining duration is not finite");
  expect(call).toMatchObject({
    callId,
    ordinal: 1,
  });
  expect(callRemaining).toBeLessThanOrEqual(5000);
  const identity = ContextCallIdentity.assert({
    grantId: call.grantId,
    socketId: call.socketId,
    callId: call.callId,
    ordinal: call.ordinal,
  });
  const checked = await checkContextCall(app, scope, identity);
  expect(checked.status).toBe(200);
  expect(ContextCallAuthorization.assert(checked.body)).toMatchObject({
    callId,
    ordinal: 1,
    expiresAt: call.expiresAt,
  });
  const wrongCookie = await app.signInForeign();
  expect(
    (await checkContextCall(app, scope, identity, wrongCookie)).status,
  ).toBe(403);

  const secondWhileActive = await authorizeContextCall(
    app,
    socketGrant,
    crypto.randomUUID(),
    100,
  );
  expect(secondWhileActive.status).toBe(403);
  expect(secondWhileActive.body.kind).toBe("operation_conflict");
  const cancelled = await closeContext(
    app,
    CloseContext.assert({ ...identity, kind: "cancel_call" }),
  );
  expect(cancelled.status).toBe(200);
  expect(ContextClosed.assert(cancelled.body).kind).toBe(
    "context_call_cancelled",
  );
  expect((await recheckContextCall(app, call)).status).toBe(403);

  const expiredCallId = crypto.randomUUID();
  const expired = await authorizeContextCall(app, socketGrant, expiredCallId);
  expect(expired.status).toBe(200);
  const expiredCall = ContextCallAuthorization.assert(expired.body);
  await app.control
    .updateTable("ingest_context_calls")
    .set({
      authorized_at: new Date(Date.now() - 2_000).toISOString(),
      expires_at: new Date(Date.now() - 1_000).toISOString(),
    })
    .where("call_id", "=", expiredCallId)
    .execute();
  const nextCallId = crypto.randomUUID();
  const next = await authorizeContextCall(app, socketGrant, nextCallId);
  expect(next.status).toBe(200);
  const nextCall = ContextCallAuthorization.assert(next.body);
  expect(nextCall.ordinal).toBe(3);
  expect(
    await app.control
      .selectFrom("ingest_context_calls")
      .select("state")
      .where("call_id", "=", expiredCallId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "expired" });
  const usage = await app.control
    .selectFrom("ingest_context_usage")
    .select(["call_count", "reserved_bytes", "reserved_ms"])
    .where("reservation_id", "=", reservationId)
    .executeTakeFirstOrThrow();
  expect(usage).toEqual({
    call_count: 3,
    reserved_bytes: 3 * (MAX_CONTEXT_CALL_BYTES + MAX_CONTEXT_RESULT_BYTES),
    reserved_ms: 15_000,
  });
  const settled = await recheckContextCall(app, nextCall);
  expect(settled.status).toBe(200);
  expect(ContextCallSettlement.assert(settled.body).kind).toBe(
    "context_settled",
  );
  expect((await recheckContextCall(app, nextCall)).status).toBe(403);

  let latest = nextCall;
  for (let ordinal = 4; ordinal <= 8; ordinal++) {
    const admittedCall = await authorizeContextCall(
      app,
      socketGrant,
      crypto.randomUUID(),
    );
    expect(admittedCall.status).toBe(200);
    latest = ContextCallAuthorization.assert(admittedCall.body);
    expect(latest.ordinal).toBe(ordinal);
    expect(
      (
        await closeContext(
          app,
          CloseContext.assert({
            grantId: latest.grantId,
            socketId: latest.socketId,
            callId: latest.callId,
            ordinal: latest.ordinal,
            kind: "cancel_call",
          }),
        )
      ).status,
    ).toBe(200);
  }
  const ninth = await authorizeContextCall(
    app,
    socketGrant,
    crypto.randomUUID(),
  );
  expect(ninth.status).toBe(403);
  expect(ninth.body.kind).toBe("attempts_exhausted");
  expect((await recheckContextCall(app, latest)).status).toBe(403);
});

test("context check re-evaluates current session, device, source link, membership, assignment and fence", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const issued = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, reservationId),
    { cookie: scope.cookie },
  );
  expect(issued.status).toBe(200);
  const ticket = (await issued.json()) as Record<string, unknown>;
  const redeemed = await redeemContext(app, String(ticket.ticket));
  expect(redeemed.status).toBe(200);
  const authority = ContextSocketAuthority.assert(redeemed.body);
  const admitted = await authorizeContextCall(
    app,
    authority.grant,
    crypto.randomUUID(),
    512,
  );
  expect(admitted.status).toBe(200);
  const call = ContextCallAuthorization.assert(admitted.body);
  const identity = ContextCallIdentity.assert({
    grantId: call.grantId,
    socketId: call.socketId,
    callId: call.callId,
    ordinal: call.ordinal,
  });
  expect((await checkContextCall(app, scope, identity)).status).toBe(200);

  const membership = await app.control
    .selectFrom("memberships")
    .selectAll()
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();
  expect((await checkContextCall(app, scope, identity)).status).toBe(403);
  await app.control
    .updateTable("memberships")
    .set({ active: membership.active })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();

  const assignment = await app.control
    .selectFrom("chat_assignments")
    .selectAll()
    .where("id", "=", scope.assignmentId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("chat_assignments")
    .set({ epoch: assignment.epoch + 1 })
    .where("id", "=", scope.assignmentId)
    .execute();
  expect((await checkContextCall(app, scope, identity)).status).toBe(403);
  await app.control
    .updateTable("chat_assignments")
    .set({ epoch: assignment.epoch })
    .where("id", "=", scope.assignmentId)
    .execute();

  const device = await app.control
    .selectFrom("ingest_devices")
    .selectAll()
    .where("id", "=", scope.registrationId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("ingest_devices")
    .set({ revoked_at: new Date().toISOString() })
    .where("id", "=", scope.registrationId)
    .execute();
  expect((await checkContextCall(app, scope, identity)).status).toBe(403);
  await app.control
    .updateTable("ingest_devices")
    .set({ revoked_at: device.revoked_at })
    .where("id", "=", scope.registrationId)
    .execute();

  const link = await app.control
    .selectFrom("device_source_links")
    .selectAll()
    .where("id", "=", scope.sourceLinkId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("device_source_links")
    .set({
      link_epoch: `${link.link_epoch === "8".repeat(48) ? "9" : "8"}`.repeat(
        48,
      ),
    })
    .where("id", "=", scope.sourceLinkId)
    .execute();
  expect((await checkContextCall(app, scope, identity)).status).toBe(403);
  await app.control
    .updateTable("device_source_links")
    .set({ link_epoch: link.link_epoch })
    .where("id", "=", scope.sourceLinkId)
    .execute();

  const session = await app.control
    .selectFrom("session")
    .selectAll()
    .where("id", "=", scope.sessionId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("session")
    .set({ expiresAt: new Date(0).toISOString() })
    .where("id", "=", scope.sessionId)
    .execute();
  expect(
    await app.service.checkContextCall(
      scope.actorId,
      scope.sessionId,
      ContextCallIdentity.assert(identity),
    ),
  ).toMatchObject({ kind: "not_authorized" });
  await app.control
    .updateTable("session")
    .set({ expiresAt: session.expiresAt })
    .where("id", "=", scope.sessionId)
    .execute();

  const reservation = await app.owner
    .selectFrom("worker_fence")
    .select("generation")
    .where("id", "=", 1)
    .executeTakeFirstOrThrow();
  await app.owner
    .updateTable("worker_fence")
    .set({ generation: reservation.generation + 1 })
    .where("id", "=", 1)
    .execute();
  expect(
    await app.service.checkContextCall(
      scope.actorId,
      scope.sessionId,
      ContextCallIdentity.assert(identity),
    ),
  ).toMatchObject({ kind: "reservation_unavailable" });
  await app.owner
    .updateTable("worker_fence")
    .set({ generation: reservation.generation })
    .where("id", "=", 1)
    .execute();

  expect((await recheckContextCall(app, call)).status).toBe(200);
});

test("context deadlines clip to session and reservation and metadata failure is atomic", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const sessionUntil = new Date(Date.now() + 20_000).toISOString();
  const reservationUntil = new Date(Date.now() + 25_000).toISOString();
  await app.control
    .updateTable("session")
    .set({ expiresAt: sessionUntil })
    .where("id", "=", scope.sessionId)
    .execute();
  await app.control
    .updateTable("ingest_reservations")
    .set({ expires_at: reservationUntil })
    .where("id", "=", reservationId)
    .execute();

  const sessionTicket = await app.service.issueContextTicket(
    scope.actorId,
    scope.sessionId,
    IssueContextTicket.assert(issueContextBody(scope, reservationId)),
  );
  if (sessionTicket.kind !== "ticket")
    throw new Error("Expected session-clipped context ticket");
  expect(
    new Date(String(sessionTicket.ticketUntil)).getTime(),
  ).toBeLessThanOrEqual(new Date(sessionUntil).getTime());
  if (typeof sessionTicket.remainingMs !== "number")
    throw new Error("Session-clipped ticket duration missing");
  expect(sessionTicket.remainingMs).toBeGreaterThan(0);
  expect(sessionTicket.remainingMs).toBeLessThanOrEqual(20_000);
  const sessionSocket = await redeemContext(app, sessionTicket.ticket);
  expect(sessionSocket.status).toBe(200);
  const sessionAuthority = ContextSocketAuthority.assert(sessionSocket.body);
  expect(
    new Date(sessionAuthority.grant.socketUntil).getTime(),
  ).toBeLessThanOrEqual(new Date(sessionUntil).getTime());
  expect(sessionAuthority.remainingMs).toBeGreaterThan(0);
  expect(sessionAuthority.remainingMs).toBeLessThanOrEqual(20_000);

  const longerSessionUntil = new Date(Date.now() + 25_000).toISOString();
  const shortReservationUntil = new Date(Date.now() + 10_000).toISOString();
  await app.control
    .updateTable("session")
    .set({ expiresAt: longerSessionUntil })
    .where("id", "=", scope.sessionId)
    .execute();
  await app.control
    .updateTable("ingest_reservations")
    .set({ expires_at: shortReservationUntil })
    .where("id", "=", reservationId)
    .execute();
  const reservationTicket = await app.service.issueContextTicket(
    scope.actorId,
    scope.sessionId,
    IssueContextTicket.assert(issueContextBody(scope, reservationId)),
  );
  expect(reservationTicket.kind).toBe("ticket");
  if (reservationTicket.kind !== "ticket")
    throw new Error("Expected context ticket");
  expect(new Date(reservationTicket.ticketUntil).getTime()).toBeLessThanOrEqual(
    new Date(shortReservationUntil).getTime(),
  );
  expect(reservationTicket.remainingMs).toBeGreaterThan(0);
  expect(reservationTicket.remainingMs).toBeLessThanOrEqual(10_000);

  await app.control
    .updateTable("ingest_reservations")
    .set({ metadata_count: 128 })
    .where("id", "=", reservationId)
    .execute();
  const deniedByMetadata = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, reservationId),
    { cookie: scope.cookie },
  );
  expect(deniedByMetadata.status).toBe(409);
  expect(((await deniedByMetadata.json()) as { kind: string }).kind).toBe(
    "attempts_exhausted",
  );
  expect(
    await app.control
      .selectFrom("ingest_context_tickets")
      .select("id")
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(2);
  expect(
    await app.control
      .selectFrom("ingest_context_usage")
      .select("reservation_id")
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("metadata_count")
      .where("id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ metadata_count: 128 });

  await app.control
    .updateTable("ingest_reservations")
    .set({ metadata_count: 128 })
    .where("id", "=", reservationId)
    .execute();
  const socket = await authorizeContextSocket(app, sessionAuthority.grant);
  expect(socket.status).toBe(200);
  const grant = ContextSocketAuthority.assert(socket.body).grant;
  const deniedCall = await authorizeContextCall(app, grant);
  expect(deniedCall.status).toBe(403);
  expect(deniedCall.body.kind).toBe("attempts_exhausted");
  expect(
    await app.control
      .selectFrom("ingest_context_usage")
      .select(["call_count", "reserved_bytes", "reserved_ms"])
      .where("reservation_id", "=", reservationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ call_count: 0, reserved_bytes: 0, reserved_ms: 0 });
  expect(
    await app.control
      .selectFrom("ingest_context_calls")
      .select("call_id")
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(0);
});

test("context call remaining time includes delayed preflight and final owner fence work", async () => {
  const gate = contextResultGate("ingest_fence_claims");
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  const reservationId = String(reserved.body.reservationId);
  const issued = await postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, reservationId),
    { cookie: scope.cookie },
  );
  expect(issued.status).toBe(200);
  const ticket = (await issued.json()) as Record<string, unknown>;
  const redeemed = await redeemContext(app, String(ticket.ticket));
  expect(redeemed.status).toBe(200);
  const authority = ContextSocketAuthority.assert(redeemed.body);
  const startedSocket = await authorizeContextSocket(app, authority.grant);
  expect(startedSocket.status).toBe(200);
  const grant = ContextSocketAuthority.assert(startedSocket.body).grant;

  gate.arm();
  const started = performance.now();
  const authorizing = authorizeContextCall(
    app,
    grant,
    crypto.randomUUID(),
    512,
  );
  await gate.entered;
  await Bun.sleep(150);
  gate.release();
  const response = await authorizing;
  expect(response.status).toBe(200);
  const call = ContextCallAuthorization.assert(response.body);
  const elapsed = performance.now() - started;
  expect(call.remainingMs).toBeGreaterThan(0);
  expect(call.remainingMs).toBeLessThanOrEqual(Math.floor(5000 - elapsed + 25));
});

test("context owner pin drains an in-flight fence query before service close", async () => {
  const gate = contextResultGate("ingest_fence_claims");
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const scope = app.scopes[0]!;
  const reserved = await reserve(app, scope);
  expect(reserved.status).toBe(200);
  gate.arm();
  const issuing = postJSON(
    app,
    "/v1/ingest/context-tickets",
    issueContextBody(scope, String(reserved.body.reservationId)),
    { cookie: scope.cookie },
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  gate.release();
  const response = await issuing;
  await closing;
  expect(closed).toBe(true);
  expect(response.status).toBe(409);
  expect(((await response.json()) as { kind: string }).kind).toBe(
    "reservation_unavailable",
  );
});

test("observed work seals admitted evidence, funds one extraction, and replays a no-memory receipt", async () => {
  const app = await fixture({ seedSlot: true });
  const basis = await observedWorkBasis(app, app.scopes[0]!);
  const providerCounts = { ...app.providerCounts };
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  const seal = ObservedWorkStep.assert({
    ...base,
    kind: "seal",
    eligibleMemberIndices: [0],
  });
  expect(Buffer.byteLength(JSON.stringify(seal))).toBeLessThanOrEqual(
    MAX_OBSERVED_STEP_BYTES,
  );
  const sealed = await observedWorkPost(app, seal);
  expect(sealed.status).toBe(200);
  const work = SealedObservedWork.assert(sealed.body);
  expect(work.kind).toBe("new_sealed");
  expect(work.semanticDigest).toBe(base.semanticDigest);

  const common = {
    reservationId: base.reservationId,
    grantId: base.grantId,
    socketId: base.socketId,
    claimId: base.claimId,
    batchId: base.batchId,
    memberIndex: base.memberIndex,
    digestVersion: base.digestVersion,
    semanticDigest: work.semanticDigest,
    workKey: work.workKey,
  };
  const priorRequest = ObservedWorkStep.assert({
    ...common,
    kind: "prior_heads",
  });
  const workRow = await app.owner
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", work.workKey)
    .executeTakeFirstOrThrow();
  const workSources = await app.owner
    .selectFrom("extraction_work_sources")
    .selectAll()
    .where("work_key", "=", work.workKey)
    .orderBy("ordinal")
    .execute();
  expect(workSources.length).toBeGreaterThan(0);
  expect(workSources[0]?.role).toBe("source");
  for (const source of workSources) {
    const currentSource = await app.owner
      .selectFrom("source_refs as source")
      .innerJoin(
        "source_heads as head",
        "head.message_key",
        "source.message_key",
      )
      .innerJoin(
        "source_parent_heads as parent",
        "parent.parent_key",
        "source.parent_key",
      )
      .select([
        "source.connection_id as connectionId",
        "source.network as network",
        "source.account_id as accountId",
        "source.realm_id as realmId",
        "source.conversation_id as conversationId",
        "source.status as sourceStatus",
        "source.revision_id as revisionId",
        "head.current_source_ref_id as currentSourceRefId",
        "parent.status as parentStatus",
        "parent.generation as currentGeneration",
      ])
      .where("source.id", "=", source.source_ref_id)
      .where("source.message_key", "=", source.message_key)
      .executeTakeFirstOrThrow();
    expect(currentSource).toMatchObject({
      connectionId: workRow.owner_connection_id,
      sourceStatus: "present",
      revisionId: source.revision_id,
      currentSourceRefId: source.source_ref_id,
      parentStatus: "active",
      currentGeneration: source.parent_generation,
    });
    expect(
      canonicalChatKey({
        network: SourceNetwork.assert(currentSource.network),
        accountId: currentSource.accountId,
        conversationId: currentSource.conversationId,
        ...(currentSource.realmId === null
          ? {}
          : { realmId: currentSource.realmId }),
      }),
    ).toBe(workRow.chat_key);
    expect(source.revision_id).toBe(currentSource.revisionId);
    expect(source.parent_generation).toBe(currentSource.currentGeneration);
  }
  expect(
    await app.owner
      .selectFrom("worker_fence")
      .select("generation")
      .where("id", "=", 1)
      .executeTakeFirstOrThrow(),
  ).toEqual({ generation: basis.manifest.grant.workerFence });
  const priorRows = await app.owner
    .selectFrom("extraction_work_heads")
    .selectAll()
    .where("work_key", "=", work.workKey)
    .orderBy("ordinal")
    .execute();
  expect(
    createHash("sha256")
      .update("telephone.extraction-prior-heads.v1\0")
      .update(
        JSON.stringify(
          priorRows.map((head: r<(typeof priorRows)[number]>) => [
            head.kind,
            head.head_id,
            head.head_digest,
          ]),
        ),
      )
      .digest("hex"),
  ).toBe(workRow.prior_head_digest);
  const prior = await observedWorkPost(app, priorRequest);
  expect(prior.status).toBe(200);
  expect(prior.body.kind).toBe("prior_heads");
  expect(Buffer.byteLength(JSON.stringify(prior.body))).toBeLessThanOrEqual(
    256 * 1024,
  );
  const sealReplay = await observedWorkPost(app, seal);
  expect(SealedObservedWork.assert(sealReplay.body)).toMatchObject({
    workKey: work.workKey,
    fundingClaimId: work.fundingClaimId,
  });
  expect(
    await app.control
      .selectFrom("first_funding_claims")
      .select("claim_id")
      .where("owner_tenant_id", "=", app.scopes[0]!.actorId)
      .where("work_key", "=", work.workKey)
      .execute(),
  ).toHaveLength(1);
  const replayedHeads = await observedWorkPost(app, priorRequest);
  expect(replayedHeads.body.kind).toBe("prior_heads");

  const inputDigest = "1".repeat(64);
  const deadlineAt = new Date(Date.now() + 19_000).toISOString();
  const reserved = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "reserve_extraction",
      inputDigest,
      deadlineAt,
    }),
  );
  expect(reserved).toMatchObject({ status: 200 });
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  const settlement = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "settle_extraction",
      attemptId,
      inputDigest,
      resultKind: "no_candidate",
      usage: { kind: "known", inputTokens: 3, outputTokens: 0, totalTokens: 3 },
    }),
  );
  expect(settlement.body.kind).toBe("settled");
  const commit = ObservedWorkStep.assert({
    ...common,
    kind: "commit_extraction",
    attemptId,
    inputDigest,
    candidate: null,
  });
  const committed = await observedWorkPost(app, commit);
  expect(committed.body.kind).toBe("committed");
  const replay = await observedWorkPost(app, commit);
  expect(replay.body).toEqual(committed.body);
  expect(app.providerCounts).toEqual(providerCounts);
});

test("observed work classification uses the same sealed member and records a stable replyability receipt", async () => {
  const app = await fixture({ seedSlot: true });
  const basis = await observedWorkBasis(app, app.scopes[0]!);
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  const sealResponse = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
    }),
  );
  const sealed = SealedObservedWork.assert(sealResponse.body);
  const common = {
    reservationId: base.reservationId,
    grantId: base.grantId,
    socketId: base.socketId,
    claimId: base.claimId,
    batchId: base.batchId,
    memberIndex: base.memberIndex,
    digestVersion: base.digestVersion,
    semanticDigest: sealed.semanticDigest,
    workKey: sealed.workKey,
  };
  const inputDigest = "2".repeat(64);
  const classificationRevision = "replyability-revision-fixture";
  const reserved = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "reserve_classification",
      classificationRevision,
      inputDigest,
      deadlineAt: new Date(Date.now() + 19_000).toISOString(),
    }),
  );
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  expect(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...common,
          kind: "settle_classification",
          attemptId,
          inputDigest,
          resultKind: "ready",
          usage: {
            kind: "known",
            inputTokens: 2,
            outputTokens: 1,
            totalTokens: 3,
          },
        }),
      )
    ).body.kind,
  ).toBe("settled");
  const commit = ObservedWorkStep.assert({
    ...common,
    kind: "commit_classification",
    attemptId,
    inputDigest,
    classificationRevision,
    replyable: false,
  });
  const committed = await observedWorkPost(app, commit);
  expect(committed.body.kind).toBe("classified");
  expect(committed.body.effectiveReplyable).toBe(false);
  expect(await observedWorkPost(app, commit)).toEqual(committed);
});

test("observed work settles known usage after group access is revoked but denies the derived commit", async () => {
  const app = await fixture({ seedSlot: true });
  const scope = app.scopes[0]!;
  const basis = await observedWorkBasis(app, scope);
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  const sealResponse = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
    }),
  );
  const sealed = SealedObservedWork.assert(sealResponse.body);
  const common = {
    reservationId: base.reservationId,
    grantId: base.grantId,
    socketId: base.socketId,
    claimId: base.claimId,
    batchId: base.batchId,
    memberIndex: base.memberIndex,
    digestVersion: base.digestVersion,
    semanticDigest: sealed.semanticDigest,
    workKey: sealed.workKey,
  };
  const inputDigest = "3".repeat(64);
  const reserved = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "reserve_extraction",
      inputDigest,
      deadlineAt: new Date(Date.now() + 19_000).toISOString(),
    }),
  );
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", scope.groupId)
    .where("tenant_id", "=", scope.actorId)
    .execute();

  const settled = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "settle_extraction",
      attemptId,
      inputDigest,
      resultKind: "no_candidate",
      usage: { kind: "known", inputTokens: 4, outputTokens: 0, totalTokens: 4 },
    }),
  );
  expect(settled.body.kind).toBe("settled");
  expect(
    await app.owner
      .selectFrom("extraction_attempts")
      .select(["state", "result_kind", "input_tokens", "total_tokens"])
      .where("attempt_id", "=", attemptId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    state: "known",
    result_kind: "no_candidate",
    input_tokens: 4,
    total_tokens: 4,
  });

  const commit = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...common,
      kind: "commit_extraction",
      attemptId,
      inputDigest,
      candidate: null,
    }),
  );
  expect(commit.body.kind).toBe("not_authorized");
  expect(
    await app.owner
      .selectFrom("processing_receipts")
      .select("receipt_id")
      .where("job_key", "=", sealed.workKey)
      .execute(),
  ).toEqual([]);
});

test("observed work rejects foreign context proof, scope, semantic digest, and unadmitted member", async () => {
  const app = await fixture({ seedSlot: true });
  const basis = await observedWorkBasis(app, app.scopes[0]!);
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  const wrongGrant = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
      context: { ...base.context, grantId: "foreign-context-grant" },
    }),
  );
  expect(wrongGrant.body.kind).toBe("pending");

  const wrongMember = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      memberIndex: 1,
      eligibleMemberIndices: [1],
    }),
  );
  expect(wrongMember.body.kind).toBe("batch_conflict");
  const wrongSemanticSeal = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
      semanticDigest: "9".repeat(64),
    }),
  );
  expect(wrongSemanticSeal.body.kind).toBe("conflict");

  const contextTicket = await app.control
    .selectFrom("ingest_context_tickets")
    .select("scope_payload")
    .where("id", "=", basis.authority.grant.grantId)
    .executeTakeFirstOrThrow();
  await app.control
    .updateTable("ingest_context_tickets")
    .set({
      scope_payload: JSON.stringify({
        ...basis.authority.grant.scope,
        accessRevision: basis.authority.grant.scope.accessRevision + 1,
      }),
    })
    .where("id", "=", basis.authority.grant.grantId)
    .execute();
  const wrongScope = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
    }),
  );
  expect(wrongScope.body.kind).toBe("pending");

  await app.control
    .updateTable("ingest_context_tickets")
    .set({ scope_payload: contextTicket.scope_payload })
    .where("id", "=", basis.authority.grant.grantId)
    .execute();
  const validSeal = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
    }),
  );
  const sealed = SealedObservedWork.assert(validSeal.body);
  const sealedWork = {
    reservationId: base.reservationId,
    grantId: base.grantId,
    socketId: base.socketId,
    claimId: base.claimId,
    batchId: base.batchId,
    memberIndex: base.memberIndex,
    digestVersion: base.digestVersion,
    semanticDigest: "9".repeat(64),
    workKey: sealed.workKey,
  };
  const wrongSemantic = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...sealedWork,
      kind: "prior_heads",
    }),
  );
  expect(wrongSemantic.body.kind).toBe("conflict");
});

test("observed work owner query pin drains through close and retires the owner once", async () => {
  const gate = contextResultGate("extraction_work_seals");
  const app = await fixture({ seedSlot: true, ownerPlugin: gate.plugin });
  const basis = await observedWorkBasis(app, app.scopes[0]!);
  const base = observedWorkRequest(basis.manifest, basis.authority, basis.call);
  gate.arm();
  const operation = observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...base,
      kind: "seal",
      eligibleMemberIndices: [0],
    }),
  );
  await gate.entered;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  expect(app.ownerDestroyCount()).toBe(0);
  gate.release();
  await operation;
  await closing;
  expect(closed).toBe(true);
  expect(app.ownerDestroyCount()).toBe(1);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("group suggestion uses saved replyability, stays pending until settled, and replays its exact publication receipt", async () => {
  const app = await fixture({ seedSlot: true });
  const prepared = await observedReplyableWork(app);
  const { work, classificationReceiptId } = prepared;
  const materialRequest = ObservedWorkStep.assert({
    ...work,
    kind: "group_material",
    classificationReceiptId,
  });
  const materialResponse = await observedWorkPost(app, materialRequest);
  expect(materialResponse.body.kind).toBe("group_material");
  expect(materialResponse.body.effectiveReplyable).toBe(true);
  const materialDigest = String(materialResponse.body.materialDigest);
  const inputDigest = "6".repeat(64);
  const reserveRequest = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest,
    inputDigest,
    deadlineAt: new Date(Date.now() + 19_000).toISOString(),
  });
  const reservation = await observedWorkPost(app, reserveRequest);
  expect(reservation.body.kind).toBe("reserved");
  const attemptId = String(reservation.body.attemptId);
  expect(await observedWorkPost(app, reserveRequest)).toMatchObject({
    status: 200,
    body: { kind: "existing_pending", attemptId, inputDigest },
  });
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select("attempt_id")
      .where("attempt_id", "=", attemptId)
      .execute(),
  ).toHaveLength(1);

  const finalize = ObservedWorkStep.assert({
    ...work,
    kind: "finalize",
    classificationReceiptId,
    materialDigest,
    attemptId,
    inputDigest,
    text: "A saved, synthetic group suggestion.",
  });
  expect((await observedWorkPost(app, finalize)).body.kind).toBe("pending");
  expect(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...work,
          kind: "settle_suggestion",
          attemptId,
          inputDigest,
          resultKind: "ready",
          usage: {
            kind: "known",
            inputTokens: 2,
            outputTokens: 1,
            totalTokens: 3,
          },
        }),
      )
    ).body.kind,
  ).toBe("settled");
  expect(await observedWorkPost(app, reserveRequest)).toMatchObject({
    status: 200,
    body: { kind: "existing_pending", attemptId, inputDigest },
  });
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select("attempt_id")
      .where("attempt_id", "=", attemptId)
      .execute(),
  ).toHaveLength(1);

  const completed = await observedWorkPost(app, finalize);
  expect(completed.status).toBe(200);
  expect(completed.body.kind).toBe("committed");
  const receipt = await app.control
    .selectFrom("group_suggestion_receipts")
    .selectAll()
    .where("attempt_id", "=", attemptId)
    .executeTakeFirstOrThrow();
  expect(receipt.disposition).toBe("published");
  expect(receipt.publication_id).toEqual(expect.any(String));
  expect(receipt.slot_generation).toEqual(expect.any(Number));
  const publicationCount = await app.control
    .selectFrom("suggestion_publications")
    .select("suggestion_id")
    .where("suggestion_id", "=", receipt.publication_id!)
    .execute();
  expect(publicationCount).toHaveLength(1);
  expect(await observedWorkPost(app, finalize)).toEqual(completed);
  expect(
    await app.control
      .selectFrom("group_suggestion_receipts")
      .select("receipt_id")
      .where("attempt_id", "=", attemptId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("suggestion_publications")
      .select("suggestion_id")
      .where("suggestion_id", "=", receipt.publication_id!)
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("batch_terminal_acceptances")
      .select(["acceptance_id", "candidate_id"])
      .where("owner_tenant_id", "=", app.scopes[0]!.actorId)
      .where("batch_id", "=", work.batchId)
      .execute(),
  ).toHaveLength(1);
});

test("group suggestion retains known usage after membership loss and blocks finalization", async () => {
  const app = await fixture({ seedSlot: true });
  const { work, classificationReceiptId } = await observedReplyableWork(app);
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  const inputDigest = "7".repeat(64);
  const reserved = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "reserve_suggestion",
      classificationReceiptId,
      materialDigest: String(material.body.materialDigest),
      inputDigest,
      deadlineAt: new Date(Date.now() + 19_000).toISOString(),
    }),
  );
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", app.scopes[0]!.groupId)
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();

  expect(
    (
      await observedWorkPost(
        app,
        ObservedWorkStep.assert({
          ...work,
          kind: "settle_suggestion",
          attemptId,
          inputDigest,
          resultKind: "ready",
          usage: {
            kind: "known",
            inputTokens: 5,
            outputTokens: 2,
            totalTokens: 7,
          },
        }),
      )
    ).body.kind,
  ).toBe("settled");
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["state", "input_tokens", "output_tokens", "total_tokens"])
      .where("attempt_id", "=", attemptId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    state: "known",
    input_tokens: 5,
    output_tokens: 2,
    total_tokens: 7,
  });
  const denied = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "finalize",
      classificationReceiptId,
      materialDigest: String(material.body.materialDigest),
      attemptId,
      inputDigest,
      text: "Must not publish after membership loss.",
    }),
  );
  expect(denied.body.kind).toBe("not_authorized");
  expect(
    await app.control
      .selectFrom("group_suggestion_receipts")
      .select("receipt_id")
      .where("attempt_id", "=", attemptId)
      .execute(),
  ).toEqual([]);
});

test("identical suggestion replay advances one slot and keeps its saved deadline", async () => {
  const app = await fixture({ seedSlot: true });
  const { work, classificationReceiptId } = await observedReplyableWork(app);
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  const targetKey = String(
    (material.body.target as Record<string, unknown>).targetKey,
  );
  const before = await app.control
    .selectFrom("suggestion_slot_generations")
    .selectAll()
    .where("group_id", "=", app.scopes[0]!.groupId)
    .where("target_key", "=", targetKey)
    .executeTakeFirst();
  expect(before).toBeUndefined();
  const deadlineAt = new Date(Date.now() + 19_000).toISOString();
  const request = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    inputDigest: "8".repeat(64),
    deadlineAt,
  });
  const first = await observedWorkPost(app, request);
  const replay = await observedWorkPost(app, request);
  expect(first.body.kind).toBe("reserved");
  expect(replay.body.kind).toBe("existing_pending");
  expect(first.body.attemptId).toBe(replay.body.attemptId);
  const attemptId = String(first.body.attemptId);
  const saved = await app.control
    .selectFrom("group_work_attempts")
    .selectAll()
    .where("attempt_id", "=", attemptId)
    .executeTakeFirstOrThrow();
  expect(saved.state).toBe("reserved");
  expect(saved.deadline_at).toBe(deadlineAt);
  expect(saved.cache_revision).toBe(1);
  const slot = await app.control
    .selectFrom("suggestion_slot_generations")
    .select("generation")
    .where("group_id", "=", app.scopes[0]!.groupId)
    .where("target_key", "=", targetKey)
    .executeTakeFirstOrThrow();
  expect(slot.generation).toBe(1);
  const replayed = await app.control
    .selectFrom("group_work_attempts")
    .select(["deadline_at", "cache_revision"])
    .where("attempt_id", "=", attemptId)
    .executeTakeFirstOrThrow();
  expect(replayed).toEqual({
    deadline_at: saved.deadline_at,
    cache_revision: saved.cache_revision,
  });
  expect(
    await app.control
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", app.scopes[0]!.groupId)
      .where("target_key", "=", targetKey)
      .executeTakeFirstOrThrow(),
  ).toEqual({ generation: 1 });
  await sql
    .raw('DROP TRIGGER "group_work_attempts_settlement"')
    .execute(app.control);
  await app.control
    .updateTable("group_work_attempts")
    .set({ source_revision: "different-saved-source-revision" })
    .where("attempt_id", "=", attemptId)
    .execute();
  expect((await observedWorkPost(app, request)).body.kind).toBe("conflict");
  expect(
    await app.control
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", app.scopes[0]!.groupId)
      .where("target_key", "=", targetKey)
      .executeTakeFirstOrThrow(),
  ).toEqual({ generation: 1 });
});

test("not-requested suggestions use no slot and can finalize and replay", async () => {
  const app = await fixture({ seedSlot: true });
  const { work, classificationReceiptId } = await observedReplyableWork(
    app,
    false,
  );
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  expect(material.body.effectiveReplyable).toBe(false);
  const inputDigest = "9".repeat(64);
  const request = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    inputDigest,
    deadlineAt: new Date(Date.now() + 19_000).toISOString(),
  });
  const reserved = await observedWorkPost(app, request);
  expect(reserved.body.kind).toBe("reserved");
  const attemptId = String(reserved.body.attemptId);
  expect((await observedWorkPost(app, request)).body.kind).toBe("reserved");
  const attempt = await app.control
    .selectFrom("group_work_attempts")
    .select(["state", "provider", "cache_revision", "result_kind"])
    .where("attempt_id", "=", attemptId)
    .executeTakeFirstOrThrow();
  expect(attempt).toEqual({
    state: "not_requested",
    provider: null,
    cache_revision: 0,
    result_kind: "no_suggestion",
  });
  expect(
    await app.control
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", app.scopes[0]!.groupId)
      .execute(),
  ).toEqual([]);
  const finalize = ObservedWorkStep.assert({
    ...work,
    kind: "finalize",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    attemptId,
    inputDigest,
    text: null,
  });
  const completed = await observedWorkPost(app, finalize);
  expect(completed.body.kind).toBe("committed");
  expect(await observedWorkPost(app, finalize)).toEqual(completed);
  expect(
    await app.control
      .selectFrom("group_suggestion_receipts")
      .select(["disposition", "publication_id", "slot_generation"])
      .where("attempt_id", "=", attemptId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    disposition: "no_suggestion",
    publication_id: null,
    slot_generation: null,
  });
});

test("suggestion reservation rolls back its slot when attempt insertion fails", async () => {
  const app = await fixture({ seedSlot: true });
  const { work, classificationReceiptId } = await observedReplyableWork(app);
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  const targetKey = String(
    (material.body.target as Record<string, unknown>).targetKey,
  );
  await sql
    .raw(
      "CREATE TRIGGER reject_observed_group_attempt BEFORE INSERT ON group_work_attempts BEGIN SELECT RAISE(ABORT, 'test attempt insert failure'); END",
    )
    .execute(app.control);
  const request = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    inputDigest: "a".repeat(64),
    deadlineAt: new Date(Date.now() + 19_000).toISOString(),
  });
  await expect(
    app.service.observedWorkStep(fixtureSlotCredential, request),
  ).rejects.toThrow("test attempt insert failure");
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select("attempt_id")
      .execute(),
  ).toEqual([]);
  expect(
    await app.control
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", app.scopes[0]!.groupId)
      .where("target_key", "=", targetKey)
      .execute(),
  ).toEqual([]);
});

test("suggestion reservation rechecks authority and barriers before changing the slot", async () => {
  const app = await fixture({ seedSlot: true });
  const { work, classificationReceiptId } = await observedReplyableWork(app);
  const material = await observedWorkPost(
    app,
    ObservedWorkStep.assert({
      ...work,
      kind: "group_material",
      classificationReceiptId,
    }),
  );
  const targetKey = String(
    (material.body.target as Record<string, unknown>).targetKey,
  );
  const sourceBarrier = await app.control
    .selectFrom("source_cache_barriers")
    .select(["owner_tenant_id", "chat_key"])
    .where("state", "=", "settled")
    .executeTakeFirstOrThrow();
  const operationId = `suggestion-blocker-${crypto.randomUUID()}`;
  await app.control
    .insertInto("source_cache_barriers")
    .values({
      owner_tenant_id: sourceBarrier.owner_tenant_id,
      operation_id: operationId,
      chat_key: sourceBarrier.chat_key,
      operation_payload: "test pending barrier",
      original_message_at_exact: null,
      state: "pending",
      prepared_at: new Date().toISOString(),
      settled_at: null,
    })
    .execute();
  const request = ObservedWorkStep.assert({
    ...work,
    kind: "reserve_suggestion",
    classificationReceiptId,
    materialDigest: String(material.body.materialDigest),
    inputDigest: "b".repeat(64),
    deadlineAt: new Date(Date.now() + 19_000).toISOString(),
  });
  expect((await observedWorkPost(app, request)).body.kind).toBe("pending");
  await app.control
    .deleteFrom("source_cache_barriers")
    .where("operation_id", "=", operationId)
    .execute();
  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", app.scopes[0]!.groupId)
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();
  expect((await observedWorkPost(app, request)).body.kind).toBe(
    "not_authorized",
  );
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select("attempt_id")
      .execute(),
  ).toEqual([]);
  expect(
    await app.control
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", app.scopes[0]!.groupId)
      .where("target_key", "=", targetKey)
      .execute(),
  ).toEqual([]);
});

test("common suggestion reads reject an older publication prompt revision without changing terminal acknowledgements", async () => {
  const app = await fixture({ seedSlot: true });
  const completed = await finalizeObservedSuggestion(app);
  const readSuggestion = async () => {
    const response = await app.handle(
      new Request(`${app.authOrigin}/v1/groups/suggestions/read`, {
        method: "POST",
        headers: {
          cookie: app.scopes[0]!.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify(completed.suggestionRead),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  expect(await readSuggestion()).toMatchObject({
    status: 200,
    body: { kind: "ready", text: "A saved, synthetic group suggestion." },
  });
  const receipt = await app.control
    .selectFrom("group_suggestion_receipts")
    .select("publication_id")
    .where("attempt_id", "=", completed.attemptId)
    .executeTakeFirstOrThrow();
  expect(receipt.publication_id).not.toBeNull();
  await app.control
    .updateTable("suggestion_publications")
    .set({ prompt_revision: "reply-suggestion-v2" })
    .where("suggestion_id", "=", receipt.publication_id!)
    .execute();
  expect(await readSuggestion()).toEqual({
    status: 200,
    body: { kind: "missing", request: completed.suggestionRead },
  });
  const terminal = await app.handle(
    new Request(`${app.authOrigin}/v1/ingest/terminals/lookup`, {
      method: "POST",
      headers: {
        cookie: app.scopes[0]!.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(completed.lookup),
    }),
  );
  expect(terminal.status).toBe(200);
  expect(await terminal.json()).toMatchObject({ kind: "committed" });
});

test("terminal acknowledgements survive reopen and group revocation while common suggestion reads require membership", async () => {
  const app = await fixture({ seedSlot: true });
  const completed = await finalizeObservedSuggestion(app);
  const readTerminal = async (
    handle: r<(request: r<Request>) => Promise<Response>>,
    cookie: string,
    lookup: r<typeof completed.lookup> = completed.lookup,
  ) => {
    const response = await handle(
      new Request(`${app.authOrigin}/v1/ingest/terminals/lookup`, {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify(lookup),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const readSuggestion = async (
    handle: r<(request: r<Request>) => Promise<Response>>,
    cookie: string,
  ) => {
    const response = await handle(
      new Request(`${app.authOrigin}/v1/groups/suggestions/read`, {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify(completed.suggestionRead),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  expect(
    (await readSuggestion(app.handle, app.scopes[0]!.cookie)).body,
  ).toMatchObject({
    kind: "ready",
    text: "A saved, synthetic group suggestion.",
  });
  expect(await readTerminal(app.handle, app.scopes[0]!.cookie)).toMatchObject({
    status: 200,
    body: { kind: "committed" },
  });
  const scope = completed.basis.manifest.grant.scope;
  const source = await app.owner
    .selectFrom("source_refs as source")
    .innerJoin("source_heads as head", "head.message_key", "source.message_key")
    .innerJoin(
      "source_parent_heads as parent",
      "parent.parent_key",
      "source.parent_key",
    )
    .select([
      "source.id as sourceRefId",
      "source.message_id as messageId",
      "parent.generation as parentGeneration",
      "parent.original_message_at as originalMessageAt",
      "parent.original_message_at_exact as originalMessageAtExact",
    ])
    .where("source.connection_id", "=", scope.ownerConnectionId)
    .where("source.conversation_id", "=", scope.chat.conversationId)
    .whereRef("head.current_source_ref_id", "=", "source.id")
    .executeTakeFirstOrThrow();
  expect(
    await commitConditionalSourceChange(app.owner, {
      kind: "upsert",
      operationId: `source-edit-${crypto.randomUUID()}`,
      tenantId: scope.actorId,
      connectionId: scope.ownerConnectionId,
      workerFence: completed.basis.manifest.grant.workerFence,
      source: {
        chat: scope.chat,
        messageId: source.messageId,
        partId: "",
        revisionId: `revision-${crypto.randomUUID()}`,
      },
      expectedParentGeneration: source.parentGeneration,
      expectedPartSourceRefId: source.sourceRefId,
      sourceRefId: `source-ref-edit-${crypto.randomUUID()}`,
      observedAt: new Date(Date.now() + 1000).toISOString(),
      originalMessageAt: source.originalMessageAtExact,
    }),
  ).toMatchObject({ kind: "committed" });

  await app.control
    .updateTable("session")
    .set({ expiresAt: new Date(0).toISOString() })
    .where("id", "=", scope.sessionId)
    .execute();
  await app.service.close();
  const reopened = await app.reopenHandle();
  const newSession = await app.signInOwner();
  const historical = await readTerminal(reopened, newSession);
  expect(historical.status).toBe(200);
  expect(historical.body).toEqual(completed.completed.body);

  expect(await readTerminal(reopened, await app.signInForeign())).toMatchObject(
    {
      status: 403,
      body: { kind: "not_authorized" },
    },
  );
  expect(
    await readTerminal(reopened, newSession, {
      ...completed.lookup,
      sourceLinkId: `foreign-${crypto.randomUUID()}`,
    }),
  ).toMatchObject({ status: 403, body: { kind: "not_authorized" } });
  expect(
    await readTerminal(reopened, newSession, {
      ...completed.lookup,
      bodySha256: "d".repeat(64),
    }),
  ).toMatchObject({ status: 200, body: { kind: "conflict" } });
  await app.control
    .updateTable("ingest_devices")
    .set({ revoked_at: new Date().toISOString() })
    .where("id", "=", app.scopes[0]!.registrationId)
    .execute();
  expect(await readTerminal(reopened, newSession)).toMatchObject({
    status: 403,
    body: { kind: "not_authorized" },
  });
  await app.control
    .updateTable("ingest_devices")
    .set({ revoked_at: null })
    .where("id", "=", app.scopes[0]!.registrationId)
    .execute();

  await app.control
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", completed.basis.manifest.grant.scope.groupId)
    .where("tenant_id", "=", completed.basis.manifest.grant.scope.actorId)
    .execute();
  expect(await readTerminal(reopened, newSession)).toMatchObject({
    status: 200,
    body: { kind: "committed" },
  });
  expect(await readSuggestion(reopened, newSession)).toMatchObject({
    status: 403,
    body: { kind: "not_authorized" },
  });
});

test("service close drains an owned public suggestion read handle before destroy", async () => {
  const entered = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  let armed = false;
  const app = await fixture({
    seedSlot: true,
    afterOwnerOpen: async () => {
      if (!armed) return;
      armed = false;
      entered.resolve();
      await held.promise;
    },
  });
  const completed = await finalizeObservedSuggestion(app);
  armed = true;
  const reading = postJSON(
    app,
    "/v1/groups/suggestions/read",
    completed.suggestionRead,
    { cookie: app.scopes[0]!.cookie },
  );
  await entered.promise;
  let closed = false;
  const closing = app.service.close().then(() => {
    closed = true;
  });
  await waitForNextTurn();
  expect(closed).toBe(false);
  expect(app.ownerDestroyCount()).toBe(0);
  held.resolve();
  const response = await reading;
  await closing;
  expect(closed).toBe(true);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ kind: "unavailable" });
  expect(app.ownerDestroyCount()).toBe(2);
  expect(app.ownerQueriesAfterDestroy()).toBe(0);
});

test("terminal lookup fails closed when its saved tenant admission is missing", async () => {
  const app = await fixture({ seedSlot: true });
  const completed = await finalizeObservedSuggestion(app);
  await app.service.close();
  const reopened = await app.reopenHandle();
  await sql
    .raw('DROP TRIGGER "received_stage_attempts_immutable"')
    .execute(app.owner);
  await app.owner
    .deleteFrom("received_stage_attempts")
    .where("claim_id", "=", completed.basis.manifest.claimId)
    .execute();
  const response = await reopened(
    new Request(`${app.authOrigin}/v1/ingest/terminals/lookup`, {
      method: "POST",
      headers: {
        cookie: await app.signInOwner(),
        "content-type": "application/json",
      },
      body: JSON.stringify(completed.lookup),
    }),
  );
  expect(response.status).toBe(200);
  const result = (await response.json()) as { kind: string };
  expect(["conflict", "unavailable"]).toContain(result.kind);
});

const tenantMigrations: Record<string, Migration> = {
  "001-foundation": tenantFoundation,
  "002-tenant-identity": tenantIdentityMigration,
  "003-replyability": tenantReplyabilityMigration,
  "004-source-identity": tenantSourceIdentityMigration,
  "005-source-message-time": tenantSourceMessageTimeMigration,
  "006-memory-calendar": tenantMemoryCalendarMigration,
  "007-processing-outcomes": tenantProcessingOutcomesMigration,
  "008-source-time-precision": tenantSourceTimePrecisionMigration,
  "009-source-change-rejections": tenantSourceChangeRejectionsMigration,
  "010-ingest-fence-claims": tenantIngestFenceClaimsMigration,
  "011-received-manifests": tenantReceivedManifestsMigration,
  "012-source-revision-claims": tenantSourceRevisionClaimsMigration,
  "013-observed-work-receipts": tenantObservedWorkMigration,
  "014-observed-snapshot-context-proofs": tenantObservedContextProofsMigration,
  "015-ingest-fence-terminals": tenantIngestFenceTerminalsMigration,
  "016-admitted-upload-continuations":
    tenantAdmittedUploadContinuationsMigration,
};
