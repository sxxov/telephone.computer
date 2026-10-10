import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { CreatePaidGroupResult, RegisterIngestDeviceResult, RegisterIngestSourceLink, RegisterIngestSourceLinkResult } from "@telephone/contracts/control";
import { sql, type Kysely, type KyselyPlugin, type PluginTransformQueryArgs, type PluginTransformResultArgs } from "kysely";
import { createControlAuth, type AuthEmail } from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
import { claimTenantProvisioning, recordTenantProvisioningCreateDispatched, recordTenantProvisioningReceipt } from "../../packages/control/src/tenants.js";
import { openControlDatabase, type ControlSchema } from "../../packages/storage/src/control.js";
import { claimTenantIdentity, openTenantDatabase, type TenantSchema } from "../../packages/storage/src/tenant.js";
import { migrateControl, migrateTenant } from "../../packages/storage/src/migrate.js";

export { RegisterIngestSourceLinkResult };
export { sql };
export type { KyselyPlugin };
export type { PluginTransformQueryArgs };
export type { PluginTransformResultArgs };
export { GroupService };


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

export async function fixture(): Promise<Fixture> {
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

export async function registerDevice(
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

export async function activeOwner(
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

export function requestBody(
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

export async function postLink(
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

export async function linkRows(app: re<Fixture>): Promise<{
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

export async function expectDeniedWithoutMapping(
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
