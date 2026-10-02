import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  CreatePaidGroupResult,
  IngestResource,
  IssueIngestTicket,
  ingestResourceKey,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLinkResult,
  ReserveIngest,
} from "@telephone/contracts/control";
import { canonicalChatKey } from "@telephone/contracts/source";
import {
  IngestActivation,
  StageAdmission,
  StageDeclaration,
  type StageDeclaration as StageDeclarationValue,
} from "@telephone/contracts/ingest";
import { Migrator, type Kysely, type Migration } from "kysely";

import {
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import {
  IngestReservationService,
  type IngestOwnerOpener,
} from "../../packages/control/src/ingest-reservations.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "../../packages/control/src/ingest-worker-credentials.js";
import {
  claimTenantProvisioning,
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
  providerCounts: { create: number; inspect: number; mint: number };
  scopes: AcceptedScope[];
  service: IngestReservationService;
  signInForeign(): Promise<string>;
}

interface FixtureOptions {
  seedSlot?: boolean;
  afterProviderInspect?: (db: wr<Kysely<ControlSchema>>) => Promise<void>;
  afterOwnerOpen?: (db: wr<Kysely<ControlSchema>>) => Promise<void>;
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
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-ingest-reservations-"),
  );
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
    owners.push(serviceDatabase);
    await options.afterOwnerOpen?.(control);
    return serviceDatabase;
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
  service = new IngestReservationService(
    control,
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
    providerCounts,
    scopes,
    service,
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

function stageDeclaration(
  operationId: string,
  batchId: string,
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
    observationCount: 1,
  });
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

test("empty inventory and registry schema 9 stop before provider calls or fence claims", async () => {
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
    .set({ schema_version: 9 })
    .where("tenant_id", "=", app.scopes[0]!.actorId)
    .execute();
  const registry9 = await reserve(
    app,
    app.scopes[0]!,
    `registry-nine-${crypto.randomUUID()}`,
  );
  expect(registry9.status).toBe(403);
  expect(registry9.body.kind).toBe("not_authorized");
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

test("physical owner schema 9 is denied before allocation or fence advancement", async () => {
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
    .set({ schema_version: 10 })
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
      state: "active",
      worker_fence: 1,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      activation_receipt: "persisted-activation-receipt",
    })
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
  ).toBe("quarantined");
  expect(app.providerCounts).toEqual({ create: 0, inspect: 0, mint: 0 });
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
};
