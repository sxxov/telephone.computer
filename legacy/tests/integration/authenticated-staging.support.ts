import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { CreatePaidGroupResult, IngestResource, IssueIngestTicket, RegisterIngestDeviceResult, RegisterIngestSourceLinkResult, ReserveIngest, ReserveIngestResult, type IngestScope as IngestScopeValue } from "@common/contracts/control";
import { type LocalOwnerContextQuery } from "@common/contracts/context";
import { IngestClientFrame, MAX_RECEIVED_METADATA_BYTES, MAX_UPLOAD_BATCH_BYTES, MAX_SOURCE_ORIGINAL_REQUEST_BYTES, AdmitFirstOriginal, RecordReceivedManifest, IngestServerFrame, StageAdmission, StageDeclaration } from "@common/contracts/ingest";
import { type Kysely, type KyselyPlugin, type Migration, type PluginTransformQueryArgs, type PluginTransformResultArgs } from "kysely";
import { createControlAuth, type AuthEmail } from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService, type IngestOwnerOpener } from "../../packages/control/src/ingest-reservations.js";
import { deriveIngestWorkerCredential, ingestWorkerCredentialDigest } from "../../packages/control/src/ingest-worker-credentials.js";
import { claimTenantProvisioning, recordTenantProvisioningCreateDispatched, recordTenantProvisioningReceipt } from "../../packages/control/src/tenants.js";
import { readIngestConfig } from "../../packages/ingest/src/config.js";
import { createIngestServer, type ContextOwnedResult } from "../../packages/ingest/src/server.js";
import { openControlDatabase, type ControlSchema } from "../../packages/storage/src/control.js";
import { claimTenantIdentity, openTenantDatabase, type TenantSchema } from "../../packages/storage/src/tenant.js";
import { migrateControl, migrateTenant } from "../../packages/storage/src/migrate.js";
import type { TursoDatabase, TursoProvider } from "../../packages/control/src/turso.js";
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

export { Database };
export { existsSync };
export { join };
export { delay };
export type { LocalOwnerContextQuery };
export { IngestClientFrame };
export { MAX_RECEIVED_METADATA_BYTES };
export { MAX_UPLOAD_BATCH_BYTES };
export { MAX_SOURCE_ORIGINAL_REQUEST_BYTES };
export { AdmitFirstOriginal };
export { RecordReceivedManifest };
export { IngestServerFrame };
export { StageAdmission };
export { StageDeclaration };
export type { ContextOwnedResult };


export const resource = IngestResource.assert({
  slotId: "integration-slot",
  workerId: "integration-worker",
  machineId: "integration-machine",
  volumeId: "integration-volume",
  resourceGeneration: 1,
});
const rpcSecret = "synthetic-integration-rpc-secret-with-sufficient-length";
const providerConfig = {
  organization: "ingest-integration-org",
  group: "default",
  managementToken: "synthetic-provider-token",
};
const providerDatabase = {
  id: "integration-provider-db",
  hostname: "ingest-integration.turso.io",
};
const credential = deriveIngestWorkerCredential(rpcSecret, resource);
const tenantMigrations: Record<string, Migration> = {
  "001_foundation": tenantFoundation,
  "002_tenant_identity": tenantIdentityMigration,
  "003_replyability": tenantReplyabilityMigration,
  "004_source_identity": tenantSourceIdentityMigration,
  "005_source_message_time": tenantSourceMessageTimeMigration,
  "006_memory_calendar": tenantMemoryCalendarMigration,
  "007_processing_outcomes": tenantProcessingOutcomesMigration,
  "008_source_time_precision": tenantSourceTimePrecisionMigration,
  "009_source_change_rejections": tenantSourceChangeRejectionsMigration,
  "010_ingest_fence_claims": tenantIngestFenceClaimsMigration,
  "011_received_manifests": tenantReceivedManifestsMigration,
  "012_source_revision_claims": tenantSourceRevisionClaimsMigration,
};

interface TestScope {
  actorId: string;
  assignmentEpoch: number;
  assignmentId: string;
  chat: { network: "whatsapp"; accountId: string; conversationId: string };
  connectionGeneration: string;
  cookie: string;
  groupId: string;
  installationId: string;
  linkEpoch: string;
  ownerConnectionId: string;
  selectionMode: "all" | "explicit";
  accessRevision: number;
  registrationId: string;
  reservationInput: ReturnType<typeof ReserveIngest.assert>;
  ruleRevision: number;
  sessionId: string;
  sourceLinkId: string;
}

interface Fixture {
  control: Kysely<ControlSchema>;
  owner: Kysely<TenantSchema>;
  directory: string;
  controlOrigin: string;
  workerOrigin: string;
  credential: string;
  ca: string;
  controlRPCPaths: string[];
  receivedMetadataByteLengths: number[];
  receivedMetadataPayloads: string[];
  sourceOriginalPayloads: string[];
  scope: TestScope;
  handle(request: r<Request>): Promise<Response>;
  request(url: string, options: re<RequestInit>): Promise<Response>;
  issueTicket(
    operationId?: string,
  ): Promise<{ ticket: string; grantId: string }>;
  closeWorker(): Promise<void>;
  requestOwnerContext: ReturnType<
    typeof createIngestServer
  >["requestOwnerContext"];
}

interface FixtureOptions {
  beforeControlRPC?: (path: string) => Promise<void>;
  beforeControlRequest?: (path: string) => Promise<void>;
  ownerPlugin?: KyselyPlugin;
  receivedFailure?: { status: 403; body: string };
}

interface ScratchCounts {
  payloads: number;
  claims: number;
  state: string;
}

interface Gate {
  entered: Promise<void>;
  wait(): Promise<void>;
  release(): void;
}

interface TestWebSocketInit {
  headers: Record<string, string>;
  tls: { ca: string };
}

type TestWebSocketConstructor = new (
  url: string,
  options: r<TestWebSocketInit>,
) => WebSocket;

export interface SocketClient {
  socket: WebSocket;
  queued: unknown[];
  waiters: Array<(value: unknown) => void>;
}

const controls: Kysely<ControlSchema>[] = [];
const owners: Kysely<TenantSchema>[] = [];
const services: IngestReservationService[] = [];
const workers: Array<{ close(): Promise<void> }> = [];
const controlServers: Array<{ stop(closeActive?: boolean): void }> = [];
const directories: string[] = [];
const sockets: SocketClient[] = [];
const repository = fileURLToPath(new URL("../../../", import.meta.url));
const uploadModule = new URL(
  "../../../packages/client/messenger/src/data/ingest.ts",
  import.meta.url,
).href;
const uploadCryptoModule = realpathSync(
  Bun.resolveSync(
    "expo-crypto",
    join(repository, "packages/client/messenger/src/data/ingest.ts"),
  ),
);
const uploadSecureStoreModule = realpathSync(
  join(
    repository,
    "packages/client/messenger/node_modules/expo-secure-store/build/SecureStore.js",
  ),
);
const uploadFetchModule = realpathSync(
  Bun.resolveSync(
    "expo/fetch",
    join(repository, "packages/client/messenger/src/data/ingest.ts"),
  ),
);
const uploadFetchImplementation = realpathSync(
  Bun.resolveSync(
    "expo/src/winter/fetch/fetch",
    join(repository, "packages/client/messenger/src/data/ingest.ts"),
  ),
);
const uploadNativeModule = realpathSync(
  join(repository, "packages/client/messenger/modules/connector-runtime/index.ts"),
);
const uploadExpoModule = realpathSync(
  join(repository, "packages/client/messenger/node_modules/expo/src/Expo.ts"),
);
const uploadReactNativeModule = realpathSync(
  Bun.resolveSync(
    "react-native",
    join(repository, "packages/client/messenger/src/data/ingest.ts"),
  ),
);
const contextResponderModule = new URL(
  "../../../packages/client/messenger/src/data/context.ts",
  import.meta.url,
).href;
export const contextRawMarker = "synthetic context raw marker 64a94d8d";

afterEach(async () => {
  for (const client of sockets)
    if (client.socket.readyState < WebSocket.CLOSING) client.socket.close();
  for (const worker of workers) await worker.close();
  for (const service of services) await service.close();
  for (const server of controlServers) server.stop(true);
  for (const db of owners) await db.destroy();
  for (const db of controls) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  workers.length = 0;
  services.length = 0;
  controlServers.length = 0;
  owners.length = 0;
  controls.length = 0;
  directories.length = 0;
  sockets.length = 0;
});

async function freePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>(
    (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    },
  );
  const address = listener.address();
  if (address === null || typeof address === "string")
    throw new Error("Loopback port was not assigned");
  await new Promise<void>(
    (resolve: r<() => void>, reject: r<(reason: unknown) => void>) =>
      listener.close((error: r<Error> | undefined) =>
        error === undefined ? resolve() : reject(error),
      ),
  );
  return address.port;
}

export function tlsServerSocket(url: string, token: string, ca: string): SocketClient {
  const Constructor = WebSocket as unknown as TestWebSocketConstructor;
  const socket = new Constructor(url, {
    headers: { Authorization: `Bearer ${token}` },
    tls: { ca },
  });
  const client: SocketClient = { socket, queued: [], waiters: [] };
  sockets.push(client);
  socket.addEventListener("message", (event: r<MessageEvent>) => {
    const waiter = client.waiters.shift();
    const value = JSON.parse(String(event.data)) as unknown;
    if (waiter === undefined) client.queued.push(value);
    else waiter(value);
  });
  return client;
}

export function nextFrame(client: wr<SocketClient>): Promise<unknown> {
  const queued = client.queued.shift();
  if (queued !== undefined) return Promise.resolve(queued);
  return within(
    new Promise((resolve: r<(value: unknown) => void>) =>
      client.waiters.push(resolve),
    ),
    "WebSocket frame",
  );
}

export function gate(): Gate {
  let signalEntered: () => void = () => {};
  let resume: () => void = () => {};
  const entered = new Promise<void>((resolve: r<() => void>) => {
    signalEntered = resolve;
  });
  const waiting = new Promise<void>((resolve: r<() => void>) => {
    resume = resolve;
  });
  return {
    entered,
    wait(): Promise<void> {
      signalEntered();
      return waiting;
    },
    release(): void {
      resume();
    },
  };
}

export function sourceFreezeGate(): Gate & { arm(): void; plugin: KyselyPlugin } {
  const pending = gate();
  let armed = false;
  const gatedQueries = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        armed &&
        JSON.stringify(args.node).includes("source_admission_proposals")
      )
        gatedQueries.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedQueries.delete(args.queryId)) {
        armed = false;
        await pending.wait();
      }
      return args.result;
    },
  };
  return {
    ...pending,
    plugin,
    arm() {
      armed = true;
    },
  };
}

export function within<T>(
  work: r<Promise<T>>,
  action: string,
  timeoutMs = 2000,
): Promise<T> {
  const controller = new AbortController();
  return Promise.race([
    work,
    delay(timeoutMs, undefined, { signal: controller.signal }).then(() => {
      throw new Error(`${action} timed out`);
    }),
  ]).finally(() => controller.abort());
}

export async function openSocket(client: r<SocketClient>): Promise<void> {
  await within(
    new Promise<void>(
      (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
        client.socket.addEventListener("open", () => resolve(), { once: true });
        client.socket.addEventListener(
          "error",
          () => reject(new Error("WSS handshake failed")),
          { once: true },
        );
      },
    ),
    "WebSocket open",
  );
}

export async function closeSocket(client: r<SocketClient>): Promise<void> {
  if (client.socket.readyState === WebSocket.CLOSED) return;
  const closed = new Promise<void>((resolve: r<() => void>) =>
    client.socket.addEventListener("close", () => resolve(), { once: true }),
  );
  client.socket.close();
  await within(closed, "WebSocket close");
}

export async function fixture(options: r<FixtureOptions> = {}): Promise<Fixture> {
  const directory = await makeTempDir("telephone-staging-wss-");
  directories.push(directory);
  const tlsDirectory = join(directory, "tls");
  const scratchDirectory = join(directory, "scratch");
  mkdirSync(tlsDirectory);
  mkdirSync(scratchDirectory);
  const tlsCertPath = join(tlsDirectory, "server.pem");
  const tlsKeyPath = join(tlsDirectory, "server-key.pem");
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-keyout",
    tlsKeyPath,
    "-out",
    tlsCertPath,
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
  ]);
  const ca = readFileSync(tlsCertPath, "utf8");
  const controlPort = await freePort();
  const workerPort = await freePort();
  const controlOrigin = `https://localhost:${controlPort}`;
  const workerOrigin = `https://127.0.0.1:${workerPort}`;
  const controlRPCPaths: string[] = [];
  const receivedMetadataByteLengths: number[] = [];
  const receivedMetadataPayloads: string[] = [];
  const sourceOriginalPayloads: string[] = [];
  const control = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controls.push(control);
  await migrateControl(control);

  const config = readIngestConfig({
    INGEST_SLOT_ID: resource.slotId,
    INGEST_WORKER_ID: resource.workerId,
    FLY_MACHINE_ID: resource.machineId,
    INGEST_VOLUME_ID: resource.volumeId,
    INGEST_RESOURCE_GENERATION: String(resource.resourceGeneration),
    INGEST_WORKER_CREDENTIAL: credential,
    INGEST_CONTROL_ORIGIN: controlOrigin,
    INGEST_BIND_HOST: "127.0.0.1",
    INGEST_ORIGIN: workerOrigin,
    INGEST_WSS_PATH: "/upload",
    INGEST_SCRATCH_DIRECTORY: scratchDirectory,
    INGEST_TLS_CERT_PATH: tlsCertPath,
    INGEST_TLS_KEY_PATH: tlsKeyPath,
    PORT: String(workerPort),
  });
  const trustedRequest = async (
    url: string,
    options: re<RequestInit>,
  ): Promise<Response> => {
    const init: RequestInit & { tls: { ca: string } } = {
      ...options,
      tls: { ca },
    };
    return fetch(url, init);
  };
  const worker = createIngestServer(
    config,
    async (url: string, init: re<RequestInit>) => {
      const path = new URL(url).pathname.split("/").at(-1) ?? "";
      await options.beforeControlRequest?.(path);
      if (path === "received") {
        const payload = typeof init.body === "string" ? init.body : "";
        receivedMetadataByteLengths.push(Buffer.byteLength(payload, "utf8"));
        receivedMetadataPayloads.push(payload);
      }
      if (path === "source-original")
        sourceOriginalPayloads.push(
          typeof init.body === "string" ? init.body : "",
        );
      if (path === "received" && options.receivedFailure !== undefined) {
        controlRPCPaths.push(path);
        return new Response(options.receivedFailure.body, {
          status: options.receivedFailure.status,
          headers: { "Content-Type": "application/json" },
        });
      }
      const response = await trustedRequest(url, init);
      await options.beforeControlRPC?.(path);
      controlRPCPaths.push(path);
      return response;
    },
  );
  workers.push(worker);
  const provider: TursoProvider = {
    async inspect(name: string): Promise<TursoDatabase | null> {
      return {
        id: providerDatabase.id,
        hostname: providerDatabase.hostname,
        name,
        group: providerConfig.group,
      };
    },
    async create(): Promise<never> {
      throw new Error("Provider creation is outside this test");
    },
    async mint(): Promise<string> {
      return "synthetic-owner-sql-token";
    },
  };
  const open: IngestOwnerOpener = async (
    database: r<TursoDatabase>,
    token: string,
  ): Promise<Kysely<TenantSchema>> => {
    if (
      database.hostname !== providerDatabase.hostname ||
      token !== "synthetic-owner-sql-token"
    )
      throw new Error("Test owner database binding mismatch");
    const db = await openTenantDatabase(
      `file:${join(directory, `${database.name}.db`)}`,
      token,
    );
    owners.push(db);
    return options.ownerPlugin === undefined
      ? db
      : db.withPlugin(options.ownerPlugin);
  };
  const service = new IngestReservationService(
    control,
    provider,
    providerConfig,
    rpcSecret,
    open,
    async (url: string, options: re<RequestInit>) =>
      trustedRequest(url, options),
    controlOrigin,
  );
  services.push(service);

  const emails: AuthEmail[] = [];
  const auth = createControlAuth(
    control,
    controlOrigin,
    crypto.randomUUID().replaceAll("-", ""),
    async (email: r<AuthEmail>) => {
      emails.push(email);
    },
  );
  const groups = new GroupService(control);
  const handleAuth = createControlHandler(auth, control, groups, service);
  const signUp = async (email: string): Promise<void> => {
    const response = await handleAuth(
      new Request(`${controlOrigin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "WSS integration",
          email,
          password: "long-integration-password-123",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const verification = emails.at(-1)?.url;
    if (verification === undefined) throw new Error("Verification URL missing");
    expect((await handleAuth(new Request(verification))).status).toBe(302);
  };
  const signIn = async (email: string): Promise<string> => {
    const response = await handleAuth(
      new Request(`${controlOrigin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "long-integration-password-123",
        }),
      }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) throw new Error("Session cookie missing");
    return cookie;
  };

  const ownerEmail = "owner@wss-integration.example";
  await signUp(ownerEmail);
  const cookie = await signIn(ownerEmail);
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  if (session === null) throw new Error("Owner session missing");
  const actorId = session.user.id;
  await control
    .insertInto("pilot_creation_grants")
    .values({
      id: `pilot-${crypto.randomUUID()}`,
      tenant_id: actorId,
      issued_at: new Date().toISOString(),
      consumed_group_id: null,
    })
    .execute();
  const groupResponse = await handleAuth(
    new Request(`${controlOrigin}/v1/groups`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `group-${crypto.randomUUID()}`,
        name: "TLS staging fixture",
      }),
    }),
  );
  expect(groupResponse.status).toBe(201);
  const created = CreatePaidGroupResult.assert(await groupResponse.json());
  if (created.kind !== "created") throw new Error("Paid group fixture failed");
  const claimTime = new Date().toISOString();
  const claim = await claimTenantProvisioning(
    control,
    actorId,
    created.tenantOperationId,
    1,
    providerConfig.organization,
    providerConfig.group,
    crypto.randomUUID(),
    claimTime,
  );
  if (claim.kind !== "claimed") throw new Error("Provisioning claim missing");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    control,
    claim.claim,
    claimTime,
  );
  if (dispatched.kind !== "updated")
    throw new Error("Provisioning dispatch missing");
  const providerReceipt = await recordTenantProvisioningReceipt(
    control,
    dispatched.claim,
    {
      databaseId: providerDatabase.id,
      databaseName: claim.claim.databaseName,
      hostname: providerDatabase.hostname,
      organizationId: providerConfig.organization,
      groupName: providerConfig.group,
    },
    claimTime,
  );
  if (providerReceipt.kind !== "updated")
    throw new Error("Provider receipt missing");
  const owner = await openTenantDatabase(
    `file:${join(directory, `${claim.claim.databaseName}.db`)}`,
  );
  owners.push(owner);
  await migrateTenant(owner);
  await claimTenantIdentity(owner, actorId, claim.claim.databaseName);
  expect(
    await groups.confirmTenantReady(owner, providerReceipt.claim),
  ).toMatchObject({ kind: "activated" });

  const chat = {
    network: "whatsapp" as const,
    accountId: "account-fixture",
    conversationId: "chat-fixture",
  };
  const bind = await handleAuth(
    new Request(`${controlOrigin}/v1/me/chat-bindings`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ chats: [chat] }),
    }),
  );
  expect(bind.status).toBe(200);
  const rules = await handleAuth(
    new Request(`${controlOrigin}/v1/groups/${created.groupId}/selection`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: `selection-${crypto.randomUUID()}`,
        expectedRevision: 0,
        add: [chat],
      }),
    }),
  );
  expect(rules.status).toBe(200);
  const revision = await control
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
  const installationId = crypto.randomUUID();
  const deviceResponse = await handleAuth(
    new Request(`${controlOrigin}/v1/ingest/devices`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ installationId }),
    }),
  );
  expect(deviceResponse.status).toBe(200);
  const device = RegisterIngestDeviceResult.assert(await deviceResponse.json());
  if (device.kind !== "registered")
    throw new Error("Device registration failed");
  const localConnectionId = "1".repeat(48);
  const linkEpoch = "3".repeat(48);
  const linkResponse = await handleAuth(
    new Request(`${controlOrigin}/v1/ingest/source-links`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        registrationId: device.registrationId,
        localConnectionId,
        linkEpoch,
        groupId: created.groupId,
        chat,
        expectedAccessRevision: revision.accessRevision,
        expectedRuleRevision: revision.ruleRevision,
      }),
    }),
  );
  expect(linkResponse.status).toBe(200);
  const link = RegisterIngestSourceLinkResult.assert(await linkResponse.json());
  if (link.kind !== "registered")
    throw new Error("Source link registration failed");
  const scope: TestScope = {
    actorId,
    assignmentEpoch: link.assignmentEpoch,
    assignmentId: link.assignmentId,
    accessRevision: link.accessRevision,
    chat,
    connectionGeneration: localConnectionId,
    cookie,
    groupId: created.groupId,
    installationId,
    linkEpoch,
    ownerConnectionId: link.ownerConnectionId,
    selectionMode: link.selectionMode,
    registrationId: device.registrationId,
    ruleRevision: link.ruleRevision,
    sessionId: session.session.id,
    sourceLinkId: link.sourceLinkId,
    reservationInput: ReserveIngest.assert({
      operationId: `reserve-${crypto.randomUUID()}`,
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
  };

  await control
    .insertInto("ingest_worker_slots")
    .values({
      id: resource.slotId,
      worker_id: resource.workerId,
      machine_id: resource.machineId,
      volume_id: resource.volumeId,
      resource_generation: resource.resourceGeneration,
      worker_origin: workerOrigin,
      wss_path: "/upload",
      lifecycle_authority_id: "synthetic-test-lifecycle-authority",
      clean_receipt_id: "synthetic-test-clean-resource-receipt",
      verified_at: new Date().toISOString(),
      credential_digest: ingestWorkerCredentialDigest(credential),
      state: "available",
    })
    .execute();
  const handle = createControlHandler(auth, control, groups, service);
  const controlServer = Bun.serve({
    hostname: "localhost",
    port: controlPort,
    tls: { cert: Bun.file(tlsCertPath), key: Bun.file(tlsKeyPath) },
    fetch: (request: r<Request>) => handle(request),
  });
  controlServers.push(controlServer);
  const request = trustedRequest;
  const issueTicket = async (
    reservationId: string,
  ): Promise<{ ticket: string; grantId: string }> => {
    const response = await request(`${controlOrigin}/v1/ingest/tickets`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(
        IssueIngestTicket.assert({
          ...scope.reservationInput,
          operationId: scope.reservationInput.operationId,
          reservationId,
        }),
      ),
    });
    if (response.status !== 200)
      throw new Error(
        `Ticket route returned ${response.status}: ${JSON.stringify(await response.json())}`,
      );
    const body = (await response.json()) as { ticket: string; grantId: string };
    return body;
  };
  return {
    control,
    owner,
    directory,
    controlOrigin,
    workerOrigin,
    credential,
    ca,
    controlRPCPaths,
    receivedMetadataByteLengths,
    receivedMetadataPayloads,
    sourceOriginalPayloads,
    scope,
    handle,
    request,
    issueTicket,
    closeWorker: worker.close,
    requestOwnerContext: worker.requestOwnerContext,
  };
}

export function bodyFor(
  scope: r<TestScope>,
  qualifiedOriginal = true,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: scope.connectionGeneration,
      connectionGeneration: scope.connectionGeneration,
      chat: scope.chat,
      after: "0",
      through: "1",
      observations: [
        {
          kind: "message",
          sequence: "1",
          eventId: "event-fixture-1",
          source: qualifiedOriginal
            ? { chat: scope.chat, messageId: "message-fixture-1", partId: "" }
            : { chat: scope.chat, messageId: "message-fixture-1" },
          senderId: "sender-fixture",
          sourceTimestamp: "2026-10-02T11:00:00.000Z",
          originalMessageAt: qualifiedOriginal
            ? "2026-10-02T11:00:00.000Z"
            : null,
          observedAt: "2026-10-02T11:00:01.000Z",
          text: "synthetic raw staging fixture",
        },
      ],
    }),
  );
}

export async function sendQualifiedBatch(
  client: wr<SocketClient>,
  scope: r<TestScope>,
  lease: r<{ leaseId: string; generation: number }>,
  batchId: string,
): Promise<StageDeclaration> {
  const messageId = `source-${batchId}`;
  const timestamp = "2026-10-02T11:00:00.000Z";
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: scope.connectionGeneration,
      connectionGeneration: scope.connectionGeneration,
      chat: scope.chat,
      after: "0",
      through: "1",
      observations: [
        {
          kind: "message",
          sequence: "1",
          eventId: `event-${batchId}`,
          source: { chat: scope.chat, messageId, partId: "" },
          senderId: "bounded-source-sender",
          sourceTimestamp: timestamp,
          originalMessageAt: timestamp,
          observedAt: "2026-10-02T11:00:01.000Z",
          text: "bounded synthetic source admission body",
        },
      ],
    }),
  );
  const bodySha256 = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: `operation-${batchId}`,
    batchId,
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256,
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  expect(IngestServerFrame.assert(await readyResult).kind).toBe(
    "ready_for_body",
  );
  const receivedResult = nextFrame(client);
  client.socket.send(bytes);
  expect(IngestServerFrame.assert(await receivedResult).kind).toBe("received");
  return declaration;
}

export async function reserveResponse(app: r<Fixture>): Promise<Response> {
  return app.request(`${app.controlOrigin}/v1/ingest/reservations`, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { cookie: app.scope.cookie, "content-type": "application/json" },
    body: JSON.stringify(app.scope.reservationInput),
  });
}

export async function reserveOverControl(app: r<Fixture>): Promise<string> {
  const response = await reserveResponse(app);
  expect(response.status).toBe(200);
  const result = (await response.json()) as {
    kind: string;
    reservationId: string;
  };
  expect(result.kind).toBe("reserved");
  return result.reservationId;
}

export async function runUploadBuilder(
  app: re<Fixture>,
  scenario: string,
): Promise<BuilderReport> {
  const originalCount =
    scenario === "hundred-originals"
      ? 100
      : scenario === "two-originals"
        ? 2
        : 1;
  const directory = await makeTempDir("telephone-upload-builder-");
  directories.push(directory);
  const contextPath = join(directory, "context.json");
  const reportPath = join(directory, "report.json");
  const localScope = {
    version: 1,
    controlOrigin: app.controlOrigin,
    actorId: app.scope.actorId,
    installationId: app.scope.installationId,
    registrationId: app.scope.registrationId,
    sourceLinkId: app.scope.sourceLinkId,
    ownerConnectionId: app.scope.ownerConnectionId,
    connectionId: app.scope.connectionGeneration,
    network: "whatsapp",
    accountId: app.scope.chat.accountId,
    linkEpoch: app.scope.linkEpoch,
    groupId: app.scope.groupId,
    portalId: app.scope.chat.conversationId,
    accessRevision: app.scope.accessRevision,
    ruleRevision: app.scope.ruleRevision,
    selectionMode: app.scope.selectionMode,
    assignmentId: app.scope.assignmentId,
    assignmentEpoch: app.scope.assignmentEpoch,
  };
  const preparation = {
    version: 1,
    kind: "prepared",
    connectionId: app.scope.connectionGeneration,
    generation: app.scope.connectionGeneration,
    scope: localScope,
    scopeId: "1",
    cursorSequence: String(originalCount),
    continuation: {
      kind: "ready",
      subsetAfter: "0",
      unresolvedReceipts: false,
    },
    window: {
      windowId: "1",
      afterSequence: "0",
      throughSequence: String(originalCount),
      count: originalCount,
      identityDigest: "a".repeat(64),
      selected: originalCount,
      deferred: 0,
    },
  };
  const dropPhase =
    scenario === "lost-lease"
      ? "lease"
      : scenario === "lost-ready_for_body"
        ? "ready_for_body"
        : scenario === "lost-received"
          ? "received"
          : null;
  writeFileSync(
    contextPath,
    JSON.stringify({
      ca: app.ca,
      cookie: app.scope.cookie,
      sessionId: app.scope.sessionId,
      preparation,
      scenario,
      dropPhase,
    }),
  );
  const scriptPath = join(directory, "upload-builder.test.ts");
  writeFileSync(scriptPath, builderProgram);
  try {
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "test", scriptPath],
      {
        cwd: repository,
        env: {
          ...process.env,
          UPLOAD_CONTEXT: contextPath,
          UPLOAD_REPORT: reportPath,
          UPLOAD_FETCH_MODULE: uploadFetchModule,
          UPLOAD_FETCH_IMPLEMENTATION: uploadFetchImplementation,
          UPLOAD_CRYPTO_MODULE: uploadCryptoModule,
          UPLOAD_SECURE_STORE_MODULE: uploadSecureStoreModule,
          UPLOAD_NATIVE_MODULE: uploadNativeModule,
          UPLOAD_EXPO_MODULE: uploadExpoModule,
          UPLOAD_REACT_NATIVE_MODULE: uploadReactNativeModule,
          UPLOAD_INGEST_MODULE: uploadModule,
        },
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    const exitCode = await child.exited;
    if (exitCode !== 0)
      throw new Error(
        `isolated ${scenario} upload builder failed (${exitCode})`,
      );
    return JSON.parse(await Bun.file(reportPath).text()) as BuilderReport;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export interface ContextResponderReady {
  grantId: string;
  socketId: string;
  scope: IngestScopeValue;
}

interface ContextResponderReport {
  outcome: string | null;
  contextReads: string[];
  linkReads: number;
  clientFrames: string[];
}

export async function runContextResponder(
  app: r<Fixture>,
  work: r<(ready: r<ContextResponderReady>) => Promise<unknown[]>>,
): Promise<{
  ready: ContextResponderReady;
  results: unknown[];
  report: ContextResponderReport;
}> {
  const reservationResponse = await reserveResponse(app);
  expect(reservationResponse.status).toBe(200);
  const reservation = ReserveIngestResult.assert(
    await reservationResponse.json(),
  );
  if (reservation.kind !== "reserved")
    throw new Error("Context reservation failed");
  const directory = await makeTempDir("telephone-context-responder-");
  directories.push(directory);
  const contextPath = join(directory, "context.json");
  const readyPath = join(directory, "ready.json");
  const reportPath = join(directory, "report.json");
  const scriptPath = join(directory, "context-responder.test.ts");
  writeFileSync(
    contextPath,
    JSON.stringify({
      ca: app.ca,
      controlOrigin: app.controlOrigin,
      cookie: app.scope.cookie,
      reservation,
      reservationOperationId: app.scope.reservationInput.operationId,
      account: {
        accountId: app.scope.chat.accountId,
        connection: {
          version: 1,
          network: "whatsapp",
          connectionId: app.scope.connectionGeneration,
          generation: app.scope.connectionGeneration,
        },
        linkEpoch: app.scope.linkEpoch,
      },
      rawMarker: contextRawMarker,
    }),
  );
  writeFileSync(scriptPath, contextResponderProgram);
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "test", scriptPath],
    {
      cwd: repository,
      env: {
        ...process.env,
        CONTEXT_CONTEXT: contextPath,
        CONTEXT_READY: readyPath,
        CONTEXT_REPORT: reportPath,
        CONTEXT_RESPONDER_MODULE: contextResponderModule,
        CONTEXT_CRYPTO_MODULE: uploadCryptoModule,
        CONTEXT_NATIVE_MODULE: uploadNativeModule,
        CONTEXT_FETCH_MODULE: uploadFetchModule,
        CONTEXT_FETCH_IMPLEMENTATION: uploadFetchImplementation,
      },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  try {
    const ready = await within(
      (async () => {
        for (;;) {
          if (existsSync(readyPath))
            return JSON.parse(
              readFileSync(readyPath, "utf8"),
            ) as ContextResponderReady;
          await delay(10);
        }
      })(),
      "context responder readiness",
      10_000,
    );
    await delay(20);
    const results = await work(ready);
    await app.closeWorker();
    const exitCode = await within(
      child.exited,
      "context responder exit",
      10_000,
    );
    if (exitCode !== 0)
      throw new Error(`isolated context responder failed (${exitCode})`);
    const report = JSON.parse(
      readFileSync(reportPath, "utf8"),
    ) as ContextResponderReport;
    return { ready, results, report };
  } finally {
    await app.closeWorker();
    await child.exited;
    rmSync(directory, { recursive: true, force: true });
  }
}

const contextResponderProgram = String.raw`
import { mock, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const context = JSON.parse(readFileSync(process.env.CONTEXT_CONTEXT!, "utf8"));
const readyPath = process.env.CONTEXT_READY!;
const reportPath = process.env.CONTEXT_REPORT!;
const responderModule = process.env.CONTEXT_RESPONDER_MODULE!;
const cryptoModule = process.env.CONTEXT_CRYPTO_MODULE!;
const nativeModule = process.env.CONTEXT_NATIVE_MODULE!;
const fetchModule = process.env.CONTEXT_FETCH_MODULE!;
const fetchImplementation = process.env.CONTEXT_FETCH_IMPLEMENTATION!;
const contextReads = [];
const clientFrames = [];
let linkReads = 0;
let authority = null;
const RealWebSocket = globalThis.WebSocket;
const realFetch = globalThis.fetch.bind(globalThis);

async function digest(value) {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  ));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const trustedFetch = (input, init = {}) => realFetch(input, {
  ...init,
  tls: { ca: context.ca },
});
globalThis.fetch = trustedFetch;

function localRow(source, sequence) {
  return {
    status: "found",
    rowKind: "event",
    sequence,
    source: { ...source, partId: source.partId ?? "" },
    eventSourceTime: "2026-10-03T09:00:00.000Z",
    observedAt: "2026-10-03T09:00:01.000Z",
    originalMessageAt: null,
    text: context.rawMarker,
    mediaPresent: false,
    replyTo: null,
  };
}

const native = {
  async readWhatsAppPreparationLink(connectionId, generation, accountId) {
    linkReads += 1;
    return JSON.stringify({
      version: 1,
      network: "whatsapp",
      connectionId,
      generation,
      accountId,
      linkEpoch: context.account.linkEpoch,
    });
  },
  async readLocalContext(network, connectionId, generation, accountId, encodedQuery) {
    const query = JSON.parse(encodedQuery);
    contextReads.push(query.kind);
    const common = {
      version: 1,
      connectionId,
      generation,
      accountId,
      chat: query.chat,
      requestedThroughSequence: query.throughSequence,
      kind: query.kind,
      status: "ok",
      throughSequence: query.throughSequence ?? "10",
      coverage: "local_partial",
    };
    if (network !== "whatsapp") throw new Error("Unexpected network");
    if (query.kind === "ids") {
      return JSON.stringify({
        ...common,
        items: query.sources.map((requested, index) => ({
          requested,
          status: "found",
          row: localRow(requested, String(index + 1)),
        })),
      });
    }
    if (query.kind === "local_neighbors") {
      return JSON.stringify({
        ...common,
        anchor: query.anchor,
        direction: query.direction,
        rows: [
          localRow({ ...query.anchor, messageId: "neighbor-9" }, "9"),
          localRow({ ...query.anchor, messageId: "neighbor-8" }, "8"),
        ],
        nextCursorSequence: "8",
      });
    }
    if (query.kind === "local_offset") {
      return JSON.stringify({
        ...common,
        anchor: query.anchor,
        offset: query.offset,
        limit: query.limit,
        requestedCursorSequence: query.cursorSequence,
        rows: [
          localRow({ ...query.anchor, messageId: "offset-6" }, "6"),
          localRow({ ...query.anchor, messageId: "offset-7" }, "7"),
        ],
        nextCursorSequence: "7",
      });
    }
    const sourceTimeOrder = "2026-10-03T09:00:00.000000001Z";
    const rangedRow = {
      ...localRow({ chat: query.chat, messageId: "time-context", partId: "context-part" }, "7"),
      eventSourceTime: "2026-10-03T09:00:00.000000001Z",
      sourceTimeOrder,
    };
    if (query.kind === "local_search") {
      const hit = {
        ...localRow({ chat: query.chat, messageId: "search-context", partId: "context-part" }, "7"),
        text: "明天 is a literal match",
      };
      const fromInclusive = query.fromInclusive === undefined
        ? null
        : "2026-10-03T00:00:00.000000000Z";
      const toExclusive = query.toExclusive === undefined
        ? null
        : "2026-10-04T00:00:00.000000000Z";
      return JSON.stringify({
        ...common,
        term: query.term,
        matchVersion: query.matchVersion,
        ...(query.fromInclusive === undefined ? {} : {
          fromInclusive: query.fromInclusive,
          toExclusive: query.toExclusive,
        }),
        limit: query.limit,
        requestedCursor: query.cursor,
        scannedCandidateCount: 2,
        scanComplete: false,
        nextCursor: {
          chat: query.chat,
          term: query.term,
          matchVersion: query.matchVersion,
          fromInclusive,
          toExclusive,
          throughSequence: query.throughSequence ?? "10",
          order: fromInclusive === null ? "sequence" : "source_time_sequence",
          lastSequence: "8",
          lastSourceTimeOrder: fromInclusive === null ? null : sourceTimeOrder,
        },
        hits: [
          fromInclusive === null ? hit : { ...hit, sourceTimeOrder },
        ],
      });
    }
    if (query.kind === "local_date") {
      return JSON.stringify({
        ...common,
        date: query.date,
        timeZone: query.timeZone,
        limit: query.limit,
        fromInclusive: "2026-10-03T00:00:00.000000000Z",
        toExclusive: "2026-10-04T00:00:00.000000000Z",
        requestedCursor: query.cursor,
        rows: [rangedRow],
        nextCursor: null,
      });
    }
    const fromInclusive = "2026-10-03T00:00:00.000000000Z";
    const toExclusive = "2026-10-04T00:00:00.000000000Z";
    if (query.cursor !== null) {
      return JSON.stringify({
        ...common,
        fromInclusive: query.fromInclusive,
        toExclusive: query.toExclusive,
        limit: query.limit,
        requestedCursor: { ...query.cursor, fromInclusive: "2026-10-02T00:00:00.000000000Z" },
        rows: [],
        nextCursor: null,
      });
    }
    const nextCursor = {
      sourceTimeOrder,
      sequence: "7",
      fromInclusive,
      toExclusive,
    };
    return JSON.stringify({
      ...common,
      fromInclusive: query.fromInclusive,
      toExclusive: query.toExclusive,
      limit: query.limit,
      requestedCursor: null,
      rows: [rangedRow],
      nextCursor,
    });
  },
};

mock.module("expo/fetch", () => ({ fetch: trustedFetch }));
mock.module(fetchModule, () => ({ fetch: trustedFetch }));
mock.module(fetchImplementation, () => ({ fetch: trustedFetch }));
mock.module("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm, value) => digest(value),
}));
mock.module(cryptoModule, () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm, value) => digest(value),
}));
mock.module(nativeModule, () => ({ ConnectorRuntime: native }));

class NativeWebSocketTestAdapter {
  static CONNECTING = RealWebSocket.CONNECTING;
  static OPEN = RealWebSocket.OPEN;
  static CLOSING = RealWebSocket.CLOSING;
  static CLOSED = RealWebSocket.CLOSED;
  onmessage = null;
  onerror = null;
  onclose = null;
  #socket;

  constructor(url, _protocols, options) {
    this.#socket = new RealWebSocket(url, {
      headers: options.headers,
      tls: { ca: context.ca },
    });
    this.#socket.addEventListener("message", (event) => {
      const frame = typeof event.data === "string" ? JSON.parse(event.data) : null;
      if (frame?.kind === "context_connected") authority = frame.authority;
      this.onmessage?.(event);
    });
    this.#socket.addEventListener("error", (event) => this.onerror?.(event));
    this.#socket.addEventListener("close", (event) => this.onclose?.(event));
  }

  get readyState() { return this.#socket.readyState; }

  send(value) {
    const frame = JSON.parse(value);
    clientFrames.push(frame.kind);
    this.#socket.send(value);
    if (frame.kind === "context_ready") {
      if (authority === null) throw new Error("Context authority was not received");
      const temporaryPath = readyPath + ".tmp";
      writeFileSync(temporaryPath, JSON.stringify({
        grantId: frame.grantId,
        socketId: frame.socketId,
        scope: authority.grant.scope,
      }));
      renameSync(temporaryPath, readyPath);
    }
  }

  close() { this.#socket.close(); }
}

globalThis.WebSocket = NativeWebSocketTestAdapter;
const { startOwnerContextResponder } = await import(responderModule);

test("real device responder uses the authenticated TLS worker context socket", async () => {
  let outcome = null;
  try {
    await startOwnerContextResponder(
      { getCookie: async () => context.cookie },
      {
        controlOrigin: context.controlOrigin,
        reservation: context.reservation,
        reservationOperationId: context.reservationOperationId,
        account: context.account,
      },
      new AbortController().signal,
      () => true,
    );
  } catch (error) {
    outcome = error instanceof Error ? error.message : String(error);
  }
  writeFileSync(reportPath, JSON.stringify({ outcome, contextReads, linkReads, clientFrames }));
  if (outcome !== null) throw new Error(outcome);
});
`;

export function leaseFrame(value: unknown): { leaseId: string; generation: number } {
  const frame = IngestServerFrame.assert(value);
  if (frame.kind !== "lease")
    throw new Error(`Lease request returned ${frame.kind}`);
  return frame.lease;
}

export interface BuilderReport {
  results: unknown[];
  errors: Array<string | null>;
  events: string[];
  nativeCalls: Array<{ method: string; args: unknown[] }>;
  connectedSockets: number;
  socketsAfterFirst: number;
}

const builderProgram = String.raw`
import { mock, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";

const context = JSON.parse(readFileSync(process.env.UPLOAD_CONTEXT!, "utf8"));
const reportPath = process.env.UPLOAD_REPORT!;
const fetchModule = process.env.UPLOAD_FETCH_MODULE!;
const cryptoModule = process.env.UPLOAD_CRYPTO_MODULE!;
const secureStoreModule = process.env.UPLOAD_SECURE_STORE_MODULE!;
const nativeModule = process.env.UPLOAD_NATIVE_MODULE!;
const expoModule = process.env.UPLOAD_EXPO_MODULE!;
const reactNativeModule = process.env.UPLOAD_REACT_NATIVE_MODULE!;
const ingestModule = process.env.UPLOAD_INGEST_MODULE!;
const events = [];
const nativeCalls = [];
const results = [];
const errors = [];
let connectedSockets = 0;
let socketsAfterFirst = 0;
let current = true;
let dropped = false;
let signalNativeRead;
let protectedInstallationId = context.preparation.scope.installationId;
const nativeReadStarted = new Promise((resolve) => { signalNativeRead = resolve; });
const RealWebSocket = globalThis.WebSocket;
globalThis.__DEV__ = false;
const ExpoTestEventEmitter = class {};
globalThis.expo = {
  EventEmitter: ExpoTestEventEmitter,
  SharedObject: class {},
  SharedRef: class {},
  NativeModule: class {},
  modules: { ExpoFetchModule: { NativeRequest: class {} } },
};

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function digest(value) {
  return hex(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
const firstObservation = {
  kind: "message", sequence: "1", eventId: "builder-event-1", observedAt: "2026-10-02T11:00:01.000Z",
  source: { chat: { network: "whatsapp", accountId: context.preparation.scope.accountId,
    conversationId: context.preparation.scope.portalId }, messageId: "builder-message-1", partId: "" },
  senderId: "builder-sender", sourceTimestamp: "2026-10-02T11:00:00.000Z",
  originalMessageAt: "2026-10-02T11:00:00.000Z", text: "synthetic builder upload payload",
};
const body = {
  version: 2,
  connectionId: context.preparation.connectionId,
  connectionGeneration: context.preparation.generation,
  chat: context.preparation.scope.network === "whatsapp"
    ? { network: "whatsapp", accountId: context.preparation.scope.accountId,
        conversationId: context.preparation.scope.portalId }
    : null,
  after: "0",
  through: String(context.preparation.window.count),
  observations: Array.from(
    { length: context.preparation.window.count },
    (_, index) => ({
      ...firstObservation,
      sequence: String(index + 1),
      eventId: "builder-event-" + (index + 1),
      source: {
        ...firstObservation.source,
        messageId: "builder-message-" + (index + 1),
      },
      observedAt: new Date(Date.parse(firstObservation.observedAt) + index * 1000).toISOString(),
      sourceTimestamp: new Date(Date.parse(firstObservation.sourceTimestamp) + index * 500).toISOString(),
      originalMessageAt: new Date(Date.parse(firstObservation.sourceTimestamp) + index * 500).toISOString(),
      text: "synthetic builder upload payload " + (index + 1),
    }),
  ),
};
const bodyJson = JSON.stringify(body);
const bodySha256 = await digest(bodyJson);
const prep = context.preparation;
const common = (subsetAfter) => ({
  version: 1, connectionId: prep.connectionId, generation: prep.generation,
  scope: prep.scope, scopeId: prep.scopeId, windowId: prep.window.windowId,
  windowAfter: prep.window.afterSequence, windowThrough: prep.window.throughSequence,
  windowIdentityDigest: prep.window.identityDigest, subsetAfter,
});
const native = {
  async readWhatsAppPreparationLink(connectionId, generation, accountId) {
    nativeCalls.push({ method: "readWhatsAppPreparationLink", args: [connectionId, generation, accountId] });
    return JSON.stringify({
      version: 1, network: "whatsapp", connectionId, generation, accountId,
      linkEpoch: context.preparation.scope.linkEpoch,
    });
  },
  async readPaidChatUpload(connectionId, generation, encodedScope, windowId, subsetAfter, encodedTransport) {
    const receivedScope = JSON.parse(encodedScope);
    const transport = JSON.parse(encodedTransport);
    nativeCalls.push({ method: "readPaidChatUpload", args: [connectionId, generation, receivedScope, windowId, subsetAfter, transport] });
    events.push("native:read");
    signalNativeRead?.();
    signalNativeRead = null;
    if (context.scenario === "cancel") await new Promise((resolve) => setTimeout(resolve, 60));
    if (context.scenario === "late-invalidated") current = false;
    if (context.scenario === "empty" || context.scenario === "exhausted") {
      if (context.scenario === "empty") return JSON.stringify({
        ...common(subsetAfter), kind: "empty", pending: 1, deferred: 0,
      });
      return JSON.stringify({ ...common(subsetAfter), kind: "attempts_exhausted" });
    }
    const outputBody = context.scenario === "mismatch"
      ? JSON.stringify({ ...body, connectionId: "foreign-connection" }) : bodyJson;
    const outputDigest = await digest(outputBody);
    events.push("native:batch:builder-batch-1");
    return JSON.stringify({
      ...common(subsetAfter), kind: "ready", pending: 0, deferred: 0,
      subsetThrough: String(body.observations.length), encoderVersion: 1, batchId: "builder-batch-1",
      bodyJson: outputBody, bodySha256: outputDigest,
      bodyBytes: new TextEncoder().encode(outputBody).byteLength, observationCount: body.observations.length,
    });
  },
  async recordPaidChatUploadResult(connectionId, generation, encodedScope, batchId, sha, encodedTransport, encodedRecord) {
    nativeCalls.push({ method: "recordPaidChatUploadResult", args: [connectionId, generation,
      JSON.parse(encodedScope), batchId, sha, JSON.parse(encodedTransport), JSON.parse(encodedRecord)] });
    events.push("native:record");
  },
};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => realFetch(input, {
  ...init,
  tls: { ca: context.ca },
});
const trustedFetch = () => ({
  fetch: async (input, init) => {
    const response = await globalThis.fetch(input, init);
    events.push("http:" + new URL(String(input)).pathname + ":" + response.status);
    return response;
  },
});
const bunCrypto = () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: () => globalThis.crypto.randomUUID(),
  digestStringAsync: async (_algorithm, value) => digest(value),
});
mock.module("expo/fetch", trustedFetch);
mock.module(fetchModule, trustedFetch);
mock.module(process.env.UPLOAD_FETCH_IMPLEMENTATION!, trustedFetch);
mock.module("expo-crypto", bunCrypto);
mock.module(cryptoModule, bunCrypto);
mock.module(secureStoreModule, () => ({
  isAvailableAsync: async () => true,
  getItemAsync: async () => protectedInstallationId,
  setItemAsync: async (_key, value) => { protectedInstallationId = value; },
}));
mock.module(nativeModule, () => ({ ConnectorRuntime: native }));
mock.module(expoModule, () => ({ requireNativeModule: () => native }));
const testReactNative = {
  NativeModules: {},
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  Platform: { OS: "ios", select: (values) => values.ios ?? values.default },
  NativeEventEmitter: class {},
  DeviceEventEmitter: { addListener: () => ({ remove: () => {} }) },
};
mock.module("react-native", () => testReactNative);
mock.module(reactNativeModule, () => testReactNative);
class NativeWebSocketTestAdapter {
  static CONNECTING = RealWebSocket.CONNECTING;
  static OPEN = RealWebSocket.OPEN;
  static CLOSING = RealWebSocket.CLOSING;
  static CLOSED = RealWebSocket.CLOSED;
  onmessage = null;
  onerror = null;
  onclose = null;
  #socket;
  #isUploadSocket;
  constructor(url, _protocols, options) {
    connectedSockets += 1;
    this.#isUploadSocket = new URL(String(url)).pathname.endsWith("/upload");
    this.#socket = new RealWebSocket(url, {
      headers: options.headers,
      tls: { ca: context.ca },
    });
    this.#socket.addEventListener("message", (event) => {
      const frame = typeof event.data === "string" ? JSON.parse(event.data) : null;
      events.push(frame === null ? "server:binary" : "server:" + frame.kind);
      if (!dropped && this.#isUploadSocket && frame?.kind === context.dropPhase) {
        dropped = true;
        this.#socket.close();
        return;
      }
      this.onmessage?.(event);
    });
    this.#socket.addEventListener("error", (event) => this.onerror?.(event));
    this.#socket.addEventListener("close", (event) => this.onclose?.(event));
  }
  get readyState() { return this.#socket.readyState; }
  send(value) {
    if (typeof value === "string") {
      const frame = JSON.parse(value);
      events.push("client:" + frame.kind + (frame.operationId ? ":" + frame.operationId : "") +
        (frame.batchId ? ":" + frame.batchId : ""));
    } else events.push("client:binary");
    this.#socket.send(value);
  }
  close() { this.#socket.close(); }
}
globalThis.WebSocket = NativeWebSocketTestAdapter;

const { uploadPaidChat } = await import(ingestModule);
test("builder drives authenticated TLS and WSS upload", async () => {
  const owned = { current: null };
  const invoke = async () => {
    try {
      const value = await uploadPaidChat(
        { getCookie: async () => context.cookie },
        { sessionId: context.sessionId, preparation: context.preparation, subsetAfter: "0" },
        owned,
        context.scenario === "cancel" ? cancel.signal : new AbortController().signal,
        () => current,
      );
      results.push(value);
      errors.push(null);
    } catch (cause) {
      results.push(null);
      errors.push(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const cancel = new AbortController();
  if (context.scenario === "cancel")
    nativeReadStarted.then(() => setTimeout(() => cancel.abort("cancel"), 10));
  await invoke();
  socketsAfterFirst = connectedSockets;
  if (["lost-lease", "lost-ready_for_body", "lost-received"].includes(context.scenario)) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    await invoke();
  }
  if (context.scenario === "cancel") await new Promise((resolve) => setTimeout(resolve, 80));
  writeFileSync(reportPath, JSON.stringify({ results, errors, events, nativeCalls, connectedSockets, socketsAfterFirst }));
}, 45_000);
`;

export function scratchCounts(directory: string): ScratchCounts {
  const scratch = new Database(join(directory, "scratch", "scratch.sqlite"), {
    readonly: true,
    strict: true,
  });
  try {
    return {
      payloads:
        scratch
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM staged_batch_payloads",
          )
          .get()?.count ?? -1,
      claims:
        scratch
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM scratch_stage_claims",
          )
          .get()?.count ?? -1,
      state:
        scratch
          .query<{ state: string }, []>(
            "SELECT state FROM scratch_reservation WHERE id=1",
          )
          .get()?.state ?? "missing",
    };
  } finally {
    scratch.close();
  }
}

function scratchUploadSideEffects(directory: string): {
  leases: number;
  admittedBatches: number;
  stagedPayloads: number;
} {
  const scratch = new Database(join(directory, "scratch", "scratch.sqlite"), {
    readonly: true,
    strict: true,
  });
  try {
    return {
      leases:
        scratch
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM chat_upload_leases",
          )
          .get()?.count ?? -1,
      admittedBatches:
        scratch
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM admitted_batches",
          )
          .get()?.count ?? -1,
      stagedPayloads:
        scratch
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM staged_batch_payloads",
          )
          .get()?.count ?? -1,
    };
  } finally {
    scratch.close();
  }
}

export async function assertContextTransportHasNoPersistence(
  app: r<Fixture>,
  expectedCalls: number,
): Promise<void> {
  const tickets = await app.control
    .selectFrom("ingest_context_tickets")
    .selectAll()
    .execute();
  const calls = await app.control
    .selectFrom("ingest_context_calls")
    .selectAll()
    .execute();
  const usage = await app.control
    .selectFrom("ingest_context_usage")
    .selectAll()
    .execute();
  expect(tickets).toHaveLength(1);
  expect(calls).toHaveLength(expectedCalls);
  expect(JSON.stringify({ tickets, calls, usage })).not.toContain(
    contextRawMarker,
  );

  const reservationId = tickets[0]!.reservation_id;
  expect(
    await app.control
      .selectFrom("ingest_tickets")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(0);
  expect(
    await app.control
      .selectFrom("ingest_stage_admissions")
      .selectAll()
      .where("reservation_id", "=", reservationId)
      .execute(),
  ).toHaveLength(0);
  expect(
    await app.owner.selectFrom("received_batches").selectAll().execute(),
  ).toHaveLength(0);
  expect(
    await app.owner.selectFrom("memory_events").selectAll().execute(),
  ).toHaveLength(0);
  expect(app.receivedMetadataPayloads).toEqual([]);
  expect(app.sourceOriginalPayloads).toEqual([]);
  expect(app.controlRPCPaths).toContain("context-socket");
  expect(app.controlRPCPaths).toContain("context-call");
  expect(app.controlRPCPaths).toContain("context-recheck");
  for (const path of ["stage", "received", "source-original"])
    expect(app.controlRPCPaths).not.toContain(path);
  expect(scratchUploadSideEffects(app.directory)).toEqual({
    leases: 0,
    admittedBatches: 0,
    stagedPayloads: 0,
  });
  expect(scratchCounts(app.directory).claims).toBe(0);
}
