import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  CreatePaidGroupResult,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLink,
  RegisterIngestSourceLinkResult,
} from "@telephone/contracts/control";
import {
  sql,
  type Kysely,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
} from "kysely";

import {
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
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

interface Fixture {
  db: Kysely<ControlSchema>;
  directory: string;
  handle(request: r<Request>): Promise<Response>;
  origin: string;
  service: GroupService;
  signIn(email: string): Promise<string>;
  identity(cookie: string): Promise<{ actorId: string; sessionId: string }>;
}

interface ReadyOwner {
  accessRevision: number;
  actorId: string;
  cookie: string;
  groupId: string;
  registrationId: string;
  ruleRevision: number;
  sessionId: string;
}

const databases: Kysely<ControlSchema>[] = [];
const tenantDatabases: Kysely<TenantSchema>[] = [];
const ingests: IngestReservationService[] = [];
const directories: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  for (const server of servers) await server.stop();
  for (const ingest of ingests) await ingest.close();
  for (const db of tenantDatabases) await db.destroy();
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  servers.length = 0;
  ingests.length = 0;
  tenantDatabases.length = 0;
  databases.length = 0;
  directories.length = 0;
});

async function fixture(): Promise<Fixture> {
  const directory = await makeTempDir("telephone-source-links-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  databases.push(db);
  await migrateControl(db);
  const emails: AuthEmail[] = [];
  const auth = createControlAuth(
    db,
    "http://localhost:8080",
    crypto.randomUUID().replaceAll("-", ""),
    async (mail: r<AuthEmail>) => {
      emails.push(mail);
    },
  );
  const service = new GroupService(db);
  const turso = {
    organization: "synthetic-control-org",
    group: "synthetic-control-group",
    managementToken: "synthetic-management-token",
  };
  const ingest = new IngestReservationService(
    db,
    createTursoProvider(turso, async () => {
      throw new Error("Unexpected synthetic Turso provider request");
    }),
    turso,
    "synthetic-ingest-rpc-master-secret-with-32-characters",
    async () => {
      throw new Error("Unexpected owner database open in empty inventory test");
    },
    async () => {
      throw new Error("Unexpected ingest worker RPC in empty inventory test");
    },
    "http://localhost:8080",
  );
  ingests.push(ingest);
  const handle = createControlHandler(auth, db, service, ingest);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request: r<Request>): Promise<Response> {
      return handle(request);
    },
  });
  servers.push(server);
  const registeredEmails = new Set<string>();

  const signUp = async (email: string): Promise<void> => {
    const response = await handle(
      new Request("http://localhost:8080/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Source Link Test",
          email,
          password: "long-source-link-password-123",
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
      new Request("http://localhost:8080/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "long-source-link-password-123",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) throw new Error("Session cookie missing");
    return cookie;
  };

  return {
    db,
    directory,
    handle,
    origin: server.url.origin,
    service,
    async signIn(email: string): Promise<string> {
      if (!registeredEmails.has(email)) {
        await signUp(email);
        registeredEmails.add(email);
      }
      return signIn(email);
    },
    async identity(
      cookie: string,
    ): Promise<{ actorId: string; sessionId: string }> {
      const session = await auth.api.getSession({
        headers: new Headers({ cookie }),
      });
      if (session === null) throw new Error("Session missing");
      return { actorId: session.user.id, sessionId: session.session.id };
    },
  };
}

async function registerDevice(
  app: re<Fixture>,
  cookie: string,
  installationId: string,
): Promise<ReturnType<typeof RegisterIngestDeviceResult.assert>> {
  const response = await fetch(`${app.origin}/v1/ingest/devices`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ installationId }),
  });
  expect(response.status).toBe(200);
  return RegisterIngestDeviceResult.assert(await response.json());
}

async function activeOwner(
  app: re<Fixture>,
  email = "owner@example.test",
): Promise<ReadyOwner> {
  const cookie = await app.signIn(email);
  const { actorId, sessionId } = await app.identity(cookie);
  const grantId = `grant-${crypto.randomUUID()}`;
  await app.db
    .insertInto("pilot_creation_grants")
    .values({
      id: grantId,
      tenant_id: actorId,
      issued_at: new Date().toISOString(),
      consumed_group_id: null,
    })
    .execute();
  const createdResponse = await app.handle(
    new Request(`${app.origin}/v1/groups`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `create-${crypto.randomUUID()}`,
        name: "Friends",
      }),
    }),
  );
  expect(createdResponse.status).toBe(201);
  const created = CreatePaidGroupResult.assert(await createdResponse.json());
  if (created.kind !== "created") throw new Error("Paid group was not created");

  // Drive the actual local provisioning/readiness gate used by GroupService.
  const claimTime = new Date().toISOString();
  const acquired = await claimTenantProvisioning(
    app.db,
    actorId,
    created.tenantOperationId,
    1,
    "source-link-fixture-org",
    "default",
    crypto.randomUUID(),
    claimTime,
  );
  if (acquired.kind !== "claimed")
    throw new Error("Tenant claim was not acquired");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    app.db,
    acquired.claim,
    claimTime,
  );
  if (dispatched.kind !== "updated")
    throw new Error("Tenant create was not dispatched");
  const receipt = await recordTenantProvisioningReceipt(
    app.db,
    dispatched.claim,
    {
      databaseId: `provider-${crypto.randomUUID()}`,
      databaseName: acquired.claim.databaseName,
      hostname: "source-link-fixture.turso.io",
      organizationId: "source-link-fixture-org",
      groupName: "default",
    },
    claimTime,
  );
  if (receipt.kind !== "updated")
    throw new Error("Tenant receipt was not recorded");

  const tenantDb = await openTenantDatabase(
    `file:${join(app.directory, `${acquired.claim.databaseName}.db`)}`,
  );
  tenantDatabases.push(tenantDb);
  await migrateTenant(tenantDb);
  await claimTenantIdentity(tenantDb, actorId, acquired.claim.databaseName);
  expect(
    await app.service.confirmTenantReady(tenantDb, receipt.claim),
  ).toMatchObject({
    kind: "activated",
  });
  expect(
    await app.db
      .selectFrom("paid_groups")
      .select("status")
      .where("id", "=", created.groupId)
      .executeTakeFirst(),
  ).toEqual({ status: "active" });

  const chat = {
    network: "whatsapp" as const,
    accountId: "wa-account-a",
    conversationId: "wa-chat-a",
  };
  const registeredBindings = await app.handle(
    new Request(`${app.origin}/v1/me/chat-bindings`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ chats: [chat] }),
    }),
  );
  expect(registeredBindings.status).toBe(200);
  const selected = await app.handle(
    new Request(`${app.origin}/v1/groups/${created.groupId}/selection`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `selection-${crypto.randomUUID()}`,
        expectedRevision: 0,
        add: [chat],
      }),
    }),
  );
  expect(selected.status).toBe(200);
  expect(await selected.json()).toEqual({ kind: "changed", revision: 1 });

  const device = await registerDevice(app, cookie, crypto.randomUUID());
  if (device.kind !== "registered")
    throw new Error("Device was not registered");
  const scope = await app.db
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
  return {
    accessRevision: scope.accessRevision,
    actorId,
    cookie,
    groupId: created.groupId,
    registrationId: device.registrationId,
    ruleRevision: scope.ruleRevision,
    sessionId,
  };
}

function requestBody(
  owner: r<ReadyOwner>,
  overrides: r<Record<string, unknown>> = {},
): RegisterIngestSourceLink {
  return RegisterIngestSourceLink.assert({
    registrationId: owner.registrationId,
    localConnectionId: "1".repeat(48),
    linkEpoch: "2".repeat(48),
    groupId: owner.groupId,
    chat: {
      network: "whatsapp",
      accountId: "wa-account-a",
      conversationId: "wa-chat-a",
    },
    expectedAccessRevision: owner.accessRevision,
    expectedRuleRevision: owner.ruleRevision,
    ...overrides,
  });
}

async function postLink(
  app: re<Fixture>,
  cookie: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${app.origin}/v1/ingest/source-links`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function linkRows(app: re<Fixture>): Promise<{
  connections: unknown[];
  links: unknown[];
}> {
  const [connections, links] = await Promise.all([
    app.db
      .selectFrom("owner_source_connections")
      .selectAll()
      .orderBy("id")
      .execute(),
    app.db
      .selectFrom("device_source_links")
      .selectAll()
      .orderBy("id")
      .execute(),
  ]);
  return { connections, links };
}

async function expectDeniedWithoutMapping(
  app: re<Fixture>,
  cookie: string,
  body: unknown,
  before: re<Awaited<ReturnType<typeof linkRows>>>,
): Promise<void> {
  const response = await postLink(app, cookie, body);
  expect(response.status).toBe(403);
  expect(RegisterIngestSourceLinkResult.assert(await response.json())).toEqual({
    kind: "not_authorized",
  });
  expect(await linkRows(app)).toEqual(before);
}

test("source-link registration is bound to active owner selection and replays the same mapping", async () => {
  const app = await fixture();
  const owner = await activeOwner(app);
  const body = requestBody(owner);
  const first = await postLink(app, owner.cookie, body);
  expect(first.status).toBe(200);
  const result = RegisterIngestSourceLinkResult.assert(await first.json());
  expect(result).toMatchObject({
    kind: "registered",
    ownerId: owner.actorId,
    groupId: owner.groupId,
    chat: body.chat,
    registrationId: owner.registrationId,
    localConnectionId: "1".repeat(48),
    linkEpoch: "2".repeat(48),
    accessRevision: owner.accessRevision,
    ruleRevision: owner.ruleRevision,
    selectionMode: "explicit",
    assignmentEpoch: 1,
  });
  expect(result.kind).toBe("registered");
  if (result.kind !== "registered")
    throw new Error("Source link was not registered");
  const firstRows = await linkRows(app);
  expect(firstRows.connections).toHaveLength(1);
  expect(firstRows.connections[0]).toMatchObject({
    user_id: owner.actorId,
    network: "whatsapp",
    account_id: "wa-account-a",
  });
  expect(firstRows.links).toHaveLength(1);
  expect(firstRows.links[0]).toMatchObject({
    user_id: owner.actorId,
    registration_id: owner.registrationId,
    owner_connection_id: result.ownerConnectionId,
    local_connection_id: "1".repeat(48),
    link_epoch: "2".repeat(48),
  });

  const replay = await postLink(app, owner.cookie, body);
  expect(replay.status).toBe(200);
  expect(RegisterIngestSourceLinkResult.assert(await replay.json())).toEqual(
    result,
  );
  expect(await linkRows(app)).toEqual(firstRows);

  const secondDevice = await registerDevice(
    app,
    owner.cookie,
    crypto.randomUUID(),
  );
  if (secondDevice.kind !== "registered")
    throw new Error("Second device was not registered");
  const second = await postLink(app, owner.cookie, {
    ...body,
    registrationId: secondDevice.registrationId,
    localConnectionId: "3".repeat(48),
    linkEpoch: "4".repeat(48),
  });
  expect(second.status).toBe(200);
  const secondResult = RegisterIngestSourceLinkResult.assert(
    await second.json(),
  );
  if (secondResult.kind !== "registered")
    throw new Error("Second device link failed");
  expect(secondResult.ownerConnectionId).toBe(result.ownerConnectionId);
  const allRows = await linkRows(app);
  expect(allRows.connections).toHaveLength(1);
  expect(allRows.links).toHaveLength(2);
});

test("denied, stale, and mismatched attempts leave both source-link tables unchanged", async () => {
  const app = await fixture();
  const owner = await activeOwner(app);
  const foreignCookie = await app.signIn("foreign@example.test");
  const foreignDevice = await registerDevice(
    app,
    foreignCookie,
    crypto.randomUUID(),
  );
  if (foreignDevice.kind !== "registered")
    throw new Error("Foreign device was not registered");
  const body = requestBody(owner);
  const unchanged = await linkRows(app);

  const foreign = await postLink(app, foreignCookie, {
    ...body,
    registrationId: foreignDevice.registrationId,
  });
  expect(foreign.status).toBe(403);
  expect(RegisterIngestSourceLinkResult.assert(await foreign.json())).toEqual({
    kind: "not_authorized",
  });
  expect(await linkRows(app)).toEqual(unchanged);

  const wrongChat = await postLink(app, owner.cookie, {
    ...body,
    chat: {
      network: "whatsapp",
      accountId: "wa-account-a",
      conversationId: "unassigned",
    },
  });
  expect(wrongChat.status).toBe(403);
  expect(RegisterIngestSourceLinkResult.assert(await wrongChat.json())).toEqual(
    { kind: "not_authorized" },
  );
  expect(await linkRows(app)).toEqual(unchanged);

  const unsupportedNetwork = await postLink(app, owner.cookie, {
    ...body,
    chat: {
      network: "instagram",
      accountId: "wa-account-a",
      conversationId: "wa-chat-a",
    },
  });
  expect(unsupportedNetwork.status).toBe(403);
  expect(
    RegisterIngestSourceLinkResult.assert(await unsupportedNetwork.json()),
  ).toEqual({ kind: "not_authorized" });
  expect(await linkRows(app)).toEqual(unchanged);

  const unsupportedRealm = await postLink(app, owner.cookie, {
    ...body,
    chat: { ...body.chat, realmId: "unsupported" },
  });
  expect(unsupportedRealm.status).toBe(403);
  expect(
    RegisterIngestSourceLinkResult.assert(await unsupportedRealm.json()),
  ).toEqual({ kind: "not_authorized" });
  expect(await linkRows(app)).toEqual(unchanged);

  await app.db
    .updateTable("paid_groups")
    .set({ status: "paused" })
    .where("id", "=", owner.groupId)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("paid_groups")
    .set({ status: "active" })
    .where("id", "=", owner.groupId)
    .execute();

  await app.db
    .updateTable("group_entitlements")
    .set({ active: 0 })
    .where("group_id", "=", owner.groupId)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("group_entitlements")
    .set({ active: 1 })
    .where("group_id", "=", owner.groupId)
    .execute();

  await app.db
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", owner.groupId)
    .where("tenant_id", "=", owner.actorId)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("memberships")
    .set({ active: 1 })
    .where("group_id", "=", owner.groupId)
    .where("tenant_id", "=", owner.actorId)
    .execute();

  await app.db
    .updateTable("tenants")
    .set({ ready: 0 })
    .where("tenant_id", "=", owner.actorId)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("tenants")
    .set({ ready: 1 })
    .where("tenant_id", "=", owner.actorId)
    .execute();

  const assignment = await app.db
    .selectFrom("chat_assignments")
    .select("id")
    .where("group_id", "=", owner.groupId)
    .where("owner_tenant_id", "=", owner.actorId)
    .executeTakeFirstOrThrow();
  await app.db
    .updateTable("chat_assignments")
    .set({ active: 0 })
    .where("id", "=", assignment.id)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("chat_assignments")
    .set({ active: 1 })
    .where("id", "=", assignment.id)
    .execute();

  await app.db
    .updateTable("ingest_devices")
    .set({ revoked_at: new Date().toISOString() })
    .where("id", "=", owner.registrationId)
    .execute();
  await expectDeniedWithoutMapping(app, owner.cookie, body, unchanged);
  await app.db
    .updateTable("ingest_devices")
    .set({ revoked_at: null })
    .where("id", "=", owner.registrationId)
    .execute();

  const stale = await postLink(app, owner.cookie, {
    ...body,
    expectedAccessRevision: owner.accessRevision + 1,
  });
  expect(stale.status).toBe(409);
  expect(RegisterIngestSourceLinkResult.assert(await stale.json())).toEqual({
    kind: "access_changed",
  });
  expect(await linkRows(app)).toEqual(unchanged);

  const first = await postLink(app, owner.cookie, body);
  expect(first.status).toBe(200);
  const registered = RegisterIngestSourceLinkResult.assert(await first.json());
  if (registered.kind !== "registered")
    throw new Error("Initial link was not registered");
  const beforeConflict = await linkRows(app);
  const conflict = await postLink(app, owner.cookie, {
    ...body,
    linkEpoch: "5".repeat(48),
  });
  expect(conflict.status).toBe(409);
  expect(RegisterIngestSourceLinkResult.assert(await conflict.json())).toEqual({
    kind: "source_link_conflict",
  });
  expect(await linkRows(app)).toEqual(beforeConflict);

  await sql`UPDATE session SET expiresAt = '2000-01-01T00:00:00.000Z' WHERE id = ${owner.sessionId}`.execute(
    app.db,
  );
  expect(
    await app.service.registerSourceLink(owner.actorId, owner.sessionId, body),
  ).toEqual({
    kind: "unauthorized",
  });
  expect(await linkRows(app)).toEqual(beforeConflict);
  const expiredReplay = await postLink(app, owner.cookie, body);
  expect(expiredReplay.status).toBe(401);
  expect(await expiredReplay.json()).toEqual({ error: "unauthorized" });
  expect(await linkRows(app)).toEqual(beforeConflict);
});

test("source-link body must be one bounded strict canonical WhatsApp request", async () => {
  const app = await fixture();
  const owner = await activeOwner(app);
  const valid = requestBody(owner);
  const invalidBodies: unknown[] = [
    { ...valid, actorId: owner.actorId },
    { ...valid, sessionId: owner.sessionId },
    { ...valid, tenantId: owner.actorId },
    { ...valid, databaseUrl: "file:private.db" },
    { ...valid, chats: [valid.chat] },
    { ...valid, network: "whatsapp" },
    {
      ...valid,
      chat: { network: "signal", accountId: "a", conversationId: "b" },
    },
    { ...valid, localConnectionId: "A".repeat(48) },
    { ...valid, linkEpoch: "2".repeat(47) },
    { ...valid, registrationId: "x".repeat(257) },
    { ...valid, expectedAccessRevision: Number.MAX_SAFE_INTEGER + 1 },
  ];
  for (const body of invalidBodies) {
    const response = await postLink(app, owner.cookie, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_body" });
  }
  expect(await linkRows(app)).toEqual({ connections: [], links: [] });

  const validBody = JSON.stringify(valid);
  const validBodyBytes = new TextEncoder().encode(validBody);
  expect(validBodyBytes.byteLength).toBeLessThan(8192);
  const exactBoundaryBody = `${validBody}${" ".repeat(8192 - validBodyBytes.byteLength)}`;
  expect(new TextEncoder().encode(exactBoundaryBody).byteLength).toBe(8192);
  const atBoundary = await app.handle(
    new Request(`${app.origin}/v1/ingest/source-links`, {
      method: "POST",
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      body: exactBoundaryBody,
    }),
  );
  expect(atBoundary.status).toBe(200);
  const boundaryResult = RegisterIngestSourceLinkResult.assert(
    await atBoundary.json(),
  );
  expect(boundaryResult.kind).toBe("registered");
  const afterBoundary = await linkRows(app);
  expect(afterBoundary.connections).toHaveLength(1);
  expect(afterBoundary.links).toHaveLength(1);

  let streamCancelled = false;
  const oversizedBody = new ReadableStream<Uint8Array>({
    start(controller: r<ReadableStreamDefaultController<Uint8Array>>) {
      controller.enqueue(new Uint8Array(8193).fill(0x20));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const oversized = await app.handle(
    new Request(`${app.origin}/v1/ingest/source-links`, {
      method: "POST",
      headers: {
        cookie: owner.cookie,
        "content-type": "application/json",
        "content-length": "1",
      },
      body: oversizedBody,
    }),
  );
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);
  expect(await linkRows(app)).toEqual(afterBoundary);

  const invalidUtf8 = new ReadableStream<Uint8Array>({
    start(controller: r<ReadableStreamDefaultController<Uint8Array>>) {
      controller.enqueue(new Uint8Array([0xff]));
      controller.close();
    },
  });
  const invalidEncoding = await app.handle(
    new Request(`${app.origin}/v1/ingest/source-links`, {
      method: "POST",
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      body: invalidUtf8,
    }),
  );
  expect(invalidEncoding.status).toBe(400);
  expect(await invalidEncoding.json()).toEqual({ error: "invalid_body" });
  expect(await linkRows(app)).toEqual(afterBoundary);
});

test("source-link body read is cancelled on client abort or deadline", async () => {
  const app = await fixture();
  const cookie = await app.signIn("body-timeout@example.test");
  let enterRead: (() => void) | undefined;
  let streamCancelled = false;
  const readStarted = new Promise<void>((resolve: r<() => void>) => {
    enterRead = resolve;
  });
  const stalledBody = (): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      pull() {
        enterRead?.();
        return new Promise<void>(() => {});
      },
      cancel() {
        streamCancelled = true;
      },
    });
  const controller = new AbortController();
  const pending = app.handle(
    new Request(`${app.origin}/v1/ingest/source-links`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: stalledBody(),
      signal: controller.signal,
    }),
  );
  await readStarted;
  controller.abort();
  const aborted = await pending;
  expect(aborted.status).toBe(400);
  expect(await aborted.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);

  enterRead = undefined;
  streamCancelled = false;
  const deadlineReadStarted = new Promise<void>((resolve: r<() => void>) => {
    enterRead = resolve;
  });
  const deadline = await app
    .handle(
      new Request(`${app.origin}/v1/ingest/source-links`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: stalledBody(),
      }),
    )
    .then(async (response: r<Response>) => {
      await deadlineReadStarted;
      return response;
    });
  expect(deadline.status).toBe(400);
  expect(await deadline.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);
  expect(await linkRows(app)).toEqual({ connections: [], links: [] });
}, 10_000);

test("GroupService owns nested request values before they wait in its queue", async () => {
  const app = await fixture();
  const owner = await activeOwner(app, "queued@example.test");
  const secondDevice = await registerDevice(
    app,
    owner.cookie,
    crypto.randomUUID(),
  );
  if (secondDevice.kind !== "registered")
    throw new Error("Second device was not registered");

  let releaseSessionRead: (() => void) | undefined;
  let enterSessionRead: (() => void) | undefined;
  const sessionReadStarted = new Promise<void>((resolve: r<() => void>) => {
    enterSessionRead = resolve;
  });
  const sessionReadGate = new Promise<void>((resolve: r<() => void>) => {
    releaseSessionRead = resolve;
  });
  let pause = true;
  let waitingOnSessionRead = false;
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (pause) {
        const query = app.db
          .getExecutor()
          .compileQuery(args.node, args.queryId);
        waitingOnSessionRead = query.sql.includes('from "session"');
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (pause && waitingOnSessionRead) {
        pause = false;
        waitingOnSessionRead = false;
        enterSessionRead?.();
        await sessionReadGate;
      }
      return args.result;
    },
  };
  const queuedService = new GroupService(app.db.withPlugin(plugin));
  const first = queuedService.registerSourceLink(
    owner.actorId,
    owner.sessionId,
    requestBody(owner),
  );
  await sessionReadStarted;
  const proposed = requestBody(owner, {
    registrationId: secondDevice.registrationId,
    localConnectionId: "3".repeat(48),
    linkEpoch: "4".repeat(48),
  });
  const queued = queuedService.registerSourceLink(
    owner.actorId,
    owner.sessionId,
    proposed,
  );
  proposed.chat.accountId = "mutated-account";
  proposed.chat.conversationId = "mutated-chat";
  releaseSessionRead?.();

  const [firstResult, queuedResult] = await Promise.all([first, queued]);
  expect(firstResult.kind).toBe("registered");
  expect(queuedResult).toMatchObject({
    kind: "registered",
    chat: {
      network: "whatsapp",
      accountId: "wa-account-a",
      conversationId: "wa-chat-a",
    },
    registrationId: secondDevice.registrationId,
    localConnectionId: "3".repeat(48),
    linkEpoch: "4".repeat(48),
  });
  expect(await linkRows(app)).toMatchObject({
    connections: [{ account_id: "wa-account-a" }],
  });
});
