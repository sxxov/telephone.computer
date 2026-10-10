import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

import {
  CreatePaidGroupResult,
  IngestResource,
  IssueIngestTicket,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLinkResult,
  ReserveIngest,
  ReserveIngestResult,
  type IngestScope as IngestScopeValue,
} from "@telephone/contracts/control";
import { type LocalOwnerContextQuery } from "@telephone/contracts/context";
import {
  IngestClientFrame,
  MAX_RECEIVED_METADATA_BYTES,
  MAX_UPLOAD_BATCH_BYTES,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  AdmitFirstOriginal,
  RecordReceivedManifest,
  IngestServerFrame,
  StageAdmission,
  StageDeclaration,
} from "@telephone/contracts/ingest";
import {
  Migrator,
  type Kysely,
  type KyselyPlugin,
  type Migration,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
} from "kysely";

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
import { readIngestConfig } from "../../packages/ingest/src/config.js";
import {
  createIngestServer,
  type ContextOwnedResult,
} from "../../packages/ingest/src/server.js";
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

const resource = IngestResource.assert({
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

interface SocketClient {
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
  "../../../messenger/src/data/ingest.ts",
  import.meta.url,
).href;
const uploadCryptoModule = realpathSync(
  Bun.resolveSync(
    "expo-crypto",
    join(repository, "messenger/src/data/ingest.ts"),
  ),
);
const uploadSecureStoreModule = realpathSync(
  join(
    repository,
    "messenger/node_modules/expo-secure-store/build/SecureStore.js",
  ),
);
const uploadFetchModule = realpathSync(
  Bun.resolveSync(
    "expo/fetch",
    join(repository, "messenger/src/data/ingest.ts"),
  ),
);
const uploadFetchImplementation = realpathSync(
  Bun.resolveSync(
    "expo/src/winter/fetch/fetch",
    join(repository, "messenger/src/data/ingest.ts"),
  ),
);
const uploadNativeModule = realpathSync(
  join(repository, "messenger/modules/connector-runtime/index.ts"),
);
const uploadExpoModule = realpathSync(
  join(repository, "messenger/node_modules/expo/src/Expo.ts"),
);
const uploadReactNativeModule = realpathSync(
  Bun.resolveSync(
    "react-native",
    join(repository, "messenger/src/data/ingest.ts"),
  ),
);
const contextResponderModule = new URL(
  "../../../messenger/src/data/context.ts",
  import.meta.url,
).href;
const contextRawMarker = "synthetic context raw marker 64a94d8d";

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

function tlsServerSocket(url: string, token: string, ca: string): SocketClient {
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

function nextFrame(client: wr<SocketClient>): Promise<unknown> {
  const queued = client.queued.shift();
  if (queued !== undefined) return Promise.resolve(queued);
  return within(
    new Promise((resolve: r<(value: unknown) => void>) =>
      client.waiters.push(resolve),
    ),
    "WebSocket frame",
  );
}

function gate(): Gate {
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

function sourceFreezeGate(): Gate & { arm(): void; plugin: KyselyPlugin } {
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

function within<T>(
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

async function openSocket(client: r<SocketClient>): Promise<void> {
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

async function closeSocket(client: r<SocketClient>): Promise<void> {
  if (client.socket.readyState === WebSocket.CLOSED) return;
  const closed = new Promise<void>((resolve: r<() => void>) =>
    client.socket.addEventListener("close", () => resolve(), { once: true }),
  );
  client.socket.close();
  await within(closed, "WebSocket close");
}

async function fixture(options: r<FixtureOptions> = {}): Promise<Fixture> {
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

function bodyFor(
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

async function sendQualifiedBatch(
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

async function reserveResponse(app: r<Fixture>): Promise<Response> {
  return app.request(`${app.controlOrigin}/v1/ingest/reservations`, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { cookie: app.scope.cookie, "content-type": "application/json" },
    body: JSON.stringify(app.scope.reservationInput),
  });
}

async function reserveOverControl(app: r<Fixture>): Promise<string> {
  const response = await reserveResponse(app);
  expect(response.status).toBe(200);
  const result = (await response.json()) as {
    kind: string;
    reservationId: string;
  };
  expect(result.kind).toBe("reserved");
  return result.reservationId;
}

async function runUploadBuilder(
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

interface ContextResponderReady {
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

async function runContextResponder(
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

function leaseFrame(value: unknown): { leaseId: string; generation: number } {
  const frame = IngestServerFrame.assert(value);
  if (frame.kind !== "lease")
    throw new Error(`Lease request returned ${frame.kind}`);
  return frame.lease;
}

interface BuilderReport {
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

function scratchCounts(directory: string): ScratchCounts {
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

async function assertContextTransportHasNoPersistence(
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

test("trusted control HTTPS and worker WSS reserve, reconnect, lease, and stage only temporary bytes", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);

  const wrongHost = await app.request(
    `${app.workerOrigin.replace("127.0.0.1", "localhost")}/upload`,
    {
      method: "GET",
      redirect: "error",
      cache: "no-store",
    },
  );
  expect(wrongHost.status).toBe(401);

  const firstTicket = await app.issueTicket(reservationId);
  const workerURL = `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`;
  expect(new URL(workerURL).search).toBe("");
  expect(workerURL).not.toContain(firstTicket.ticket);
  const first = tlsServerSocket(workerURL, firstTicket.ticket, app.ca);
  await openSocket(first);
  const connected = IngestServerFrame.assert(await nextFrame(first));
  expect(connected.kind).toBe("connected");
  if (connected.kind !== "connected") throw new Error("WSS did not connect");
  expect(connected.grant.scope.actorId).toBe(app.scope.actorId);
  expect(connected.grant.resource).toEqual(resource);

  const leaseOperation = "integration-lease-operation";
  const firstLeaseResult = nextFrame(first);
  first.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({ kind: "lease", operationId: leaseOperation }),
    ),
  );
  const firstLease = leaseFrame(await firstLeaseResult);

  const consumed = await app.control
    .selectFrom("ingest_tickets")
    .select("consumed_at")
    .where("id", "=", firstTicket.grantId)
    .executeTakeFirstOrThrow();
  expect(consumed.consumed_at).not.toBeNull();

  const secondTicket = await app.issueTicket(reservationId);
  const second = tlsServerSocket(workerURL, secondTicket.ticket, app.ca);
  await openSocket(second);
  const secondConnected = IngestServerFrame.assert(await nextFrame(second));
  expect(secondConnected.kind).toBe("connected");
  if (secondConnected.kind !== "connected")
    throw new Error("WSS reconnect did not connect");
  const replayLeaseResult = nextFrame(second);
  second.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({ kind: "lease", operationId: leaseOperation }),
    ),
  );
  const replayLease = leaseFrame(await replayLeaseResult);
  expect(replayLease.leaseId).toBe(firstLease.leaseId);
  expect(replayLease.generation).toBe(firstLease.generation);

  const capacitySockets: SocketClient[] = [];
  for (let index = 0; index < 2; index++) {
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(workerURL, ticket.ticket, app.ca);
    try {
      await openSocket(client);
    } catch {
      throw new Error(`Capacity socket ${index} was rejected`);
    }
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    capacitySockets.push(client);
  }
  const overflowTicket = await app.issueTicket(reservationId);
  const overflow = tlsServerSocket(workerURL, overflowTicket.ticket, app.ca);
  await expect(openSocket(overflow)).rejects.toThrow("WSS handshake failed");
  expect(overflow.socket.readyState).not.toBe(WebSocket.OPEN);
  for (const client of capacitySockets) await closeSocket(client);

  const bytes = bodyFor(app.scope, false);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "integration-stage-operation",
    batchId: "integration-stage-batch",
    leaseId: replayLease.leaseId,
    leaseGeneration: replayLease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(second);
  second.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  StageAdmission.assert(ready.admission);
  const receivedResult = nextFrame(second);
  second.socket.send(bytes);
  const received = IngestServerFrame.assert(await receivedResult);
  expect(received.kind).toBe("received");
  if (received.kind !== "received")
    throw new Error("Temporary receipt missing");
  expect(received.batchId).toBe(declaration.batchId);
  expect(received.workerFence).toBe(connected.grant.workerFence);
  expect(received).not.toHaveProperty("receiptId");
  expect(received.kind).not.toBe("committed");

  const ownerIdentity = await app.owner
    .selectFrom("tenant_identity")
    .select("database_name")
    .where("id", "=", 1)
    .executeTakeFirstOrThrow();
  const ownerBatch = await app.owner
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .executeTakeFirstOrThrow();
  expect(ownerBatch).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    reservation_id: connected.grant.reservationId,
    worker_fence: connected.grant.workerFence,
    body_sha256: declaration.bodySha256,
    body_bytes: bytes.byteLength,
    observation_count: 1,
    lease_id: declaration.leaseId,
    lease_generation: declaration.leaseGeneration,
  });
  const ownerMembers = await app.owner
    .selectFrom("received_batch_members")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .orderBy("member_index")
    .execute();
  expect(ownerMembers).toHaveLength(1);
  expect(ownerMembers[0]).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    member_index: 0,
    sequence: "1",
    kind: "message",
    event_id: "event-fixture-1",
    source_payload: JSON.stringify([
      "whatsapp",
      "account-fixture",
      null,
      "chat-fixture",
      "message-fixture-1",
      [0],
      [0],
    ]),
    observed_at: "2026-10-02T11:00:01.000Z",
    source_timestamp: "2026-10-02T11:00:00.000Z",
    original_message_at: null,
  });
  const ownerAttempt = await app.owner
    .selectFrom("received_stage_attempts")
    .selectAll()
    .where("claim_id", "=", ready.admission.claimId)
    .executeTakeFirstOrThrow();
  expect(ownerAttempt).toMatchObject({
    tenant_id: app.scope.actorId,
    database_name: ownerIdentity.database_name,
    batch_id: declaration.batchId,
    grant_id: secondTicket.grantId,
    socket_id: secondConnected.grant.socketId,
    operation_id: declaration.operationId,
  });
  expect(
    JSON.stringify({
      batch: ownerBatch,
      members: ownerMembers,
      attempt: ownerAttempt,
    }),
  ).not.toContain("synthetic raw staging fixture");
  for (const table of [
    "source_refs",
    "source_heads",
    "memory_events",
    "replyable_messages",
    "source_change_intents",
  ] as const) {
    expect(
      await app.owner.selectFrom(table).selectAll().execute(),
    ).toHaveLength(0);
  }

  const scratchPath = join(app.directory, "scratch", "scratch.sqlite");
  const scratch = new Database(scratchPath, { readonly: true, strict: true });
  try {
    const staged = scratch
      .query<
        {
          connection_id: string;
          connection_generation: string;
          raw_body: Uint8Array;
          byte_length: number;
          observation_count: number;
        },
        [string, string]
      >(
        "SELECT connection_id, connection_generation, raw_body, byte_length, observation_count FROM staged_batch_payloads WHERE tenant_id=? AND batch_id=?",
      )
      .get(app.scope.actorId, declaration.batchId);
    expect(staged).not.toBeNull();
    expect(staged?.connection_id).toBe(app.scope.connectionGeneration);
    expect(staged?.connection_generation).toBe(app.scope.connectionGeneration);
    expect(Buffer.from(staged?.raw_body ?? [])).toEqual(Buffer.from(bytes));
    expect(staged?.byte_length).toBe(bytes.byteLength);
    expect(staged?.observation_count).toBe(1);
    const manifest = scratch
      .query<
        {
          chunk_index: number;
          partition_day: string;
          day_basis: string;
          timezone: string;
          first_index: number;
          observation_count: number;
          state: string;
        },
        [string, string]
      >(
        "SELECT chunk_index, partition_day, day_basis, timezone, first_index, observation_count, state FROM staged_batch_manifests WHERE tenant_id=? AND batch_id=?",
      )
      .get(app.scope.actorId, declaration.batchId);
    expect(manifest).toEqual({
      chunk_index: 0,
      partition_day: "2026-10-02",
      day_basis: "provisional_source_timestamp",
      timezone: "UTC",
      first_index: 0,
      observation_count: 1,
      state: "awaiting_normalization",
    });
    const claim = scratch
      .query<
        {
          tenant_id: string;
          batch_id: string;
          reservation_id: string;
          grant_id: string;
          socket_id: string;
          body_bytes: number;
          observation_count: number;
        },
        [string]
      >(
        "SELECT tenant_id, batch_id, reservation_id, grant_id, socket_id, body_bytes, observation_count FROM scratch_stage_claims WHERE id=?",
      )
      .get(ready.admission.claimId);
    expect(claim).toMatchObject({
      tenant_id: app.scope.actorId,
      batch_id: declaration.batchId,
      reservation_id: connected.grant.reservationId,
      grant_id: secondTicket.grantId,
      socket_id: secondConnected.grant.socketId,
      body_bytes: bytes.byteLength,
      observation_count: 1,
    });
    expect(
      scratch
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM scratch_lease_operations",
        )
        .get()?.count,
    ).toBe(1);
  } finally {
    scratch.close();
  }

  const controlStaging = await app.control
    .selectFrom("ingest_stage_admissions")
    .select(["declaration_payload", "grant_payload"])
    .where("reservation_id", "=", reservationId)
    .execute();
  expect(controlStaging).toHaveLength(1);
  expect(JSON.stringify(controlStaging)).not.toContain(
    "synthetic raw staging fixture",
  );
  expect(JSON.parse(controlStaging[0]!.declaration_payload)).toEqual(
    declaration,
  );
  await closeSocket(first);
  await closeSocket(second);
  await app.closeWorker();
  await expect(
    app.request(`${app.workerOrigin}/upload`, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
    }),
  ).rejects.toThrow();
  expect(scratchCounts(app.directory).state).toBe("terminal");
}, 30_000);

test("uploadPaidChat drives real control HTTPS and WSS through native receipt writeback", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "success");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "1",
    pending: 0,
    deferred: 0,
    selectedTarget: {
      chat: app.scope.chat,
      messageId: "builder-message-1",
      partId: "",
    },
    batchId: "builder-batch-1",
    bodySha256: expect.any(String),
  });
  expect(report.connectedSockets).toBe(2);
  expect(report.events).toContain("http:/v1/ingest/context-tickets:200");
  expect(report.events).toContain("server:context_connected");
  expect(report.events).toContain("client:context_ready");
  expect(
    report.nativeCalls.some(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "readWhatsAppPreparationLink",
    ),
  ).toBe(true);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    report.events.some((event) => event.startsWith("client:declare:")),
  ).toBe(true);
  expect(
    report.events.find((event) => event.startsWith("client:declare:")),
  ).toContain("builder-batch-1");
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("client:binary");
  expect(report.events).toContain("server:received");
  expect(
    report.nativeCalls
      .filter((call: r<BuilderReport["nativeCalls"][number]>) =>
        ["readPaidChatUpload", "recordPaidChatUploadResult"].includes(
          call.method,
        ),
      )
      .map((call: r<BuilderReport["nativeCalls"][number]>) => call.method),
  ).toEqual(["readPaidChatUpload", "recordPaidChatUploadResult"]);
  const uploadRead = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  const uploadWriteback = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "recordPaidChatUploadResult",
  );
  expect(uploadRead?.args.slice(0, 2)).toEqual([
    app.scope.connectionGeneration,
    app.scope.connectionGeneration,
  ]);
  expect(uploadRead?.args[2]).toMatchObject({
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
  });
  expect(uploadRead?.args.slice(3, 5)).toEqual(["1", "0"]);
  expect(uploadRead?.args[5]).toMatchObject({
    version: 1,
    sessionId: app.scope.sessionId,
    reservationId: expect.any(String),
    grantId: expect.any(String),
    socketId: expect.any(String),
    leaseId: expect.any(String),
    leaseGeneration: 1,
    workerFence: 1,
  });
  expect(uploadWriteback?.args[2]).toEqual(uploadRead?.args[2]);
  expect(uploadWriteback?.args[3]).toBe("builder-batch-1");
  expect(uploadWriteback?.args[5]).toEqual(uploadRead?.args[5]);
  expect(uploadWriteback?.args.at(-1)).toEqual({ kind: "received" });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "active" });
  expect(
    await app.control
      .selectFrom("ingest_tickets")
      .select("consumed_at")
      .executeTakeFirstOrThrow(),
  ).not.toMatchObject({ consumed_at: null });
  const payload = await app.control
    .selectFrom("ingest_stage_admissions")
    .select(["id", "declaration_payload", "grant_payload"])
    .executeTakeFirstOrThrow();
  expect(payload.declaration_payload).toContain("builder-batch-1");
  expect(payload.declaration_payload).not.toContain(
    "synthetic builder upload payload",
  );
  const scratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    {
      readonly: true,
      strict: true,
    },
  );
  try {
    const staged = scratch
      .query<{ raw_body: Uint8Array; state: string }, [string, string]>(
        "SELECT payload.raw_body, manifest.state FROM staged_batch_payloads AS payload JOIN staged_batch_manifests AS manifest ON manifest.tenant_id=payload.tenant_id AND manifest.batch_id=payload.batch_id WHERE payload.tenant_id=? AND payload.batch_id=?",
      )
      .get(app.scope.actorId, "builder-batch-1");
    expect(staged?.state).toBe("awaiting_normalization");
    const encoded = Buffer.from(staged?.raw_body ?? []).toString("utf8");
    expect(encoded).toContain("synthetic builder upload payload");
    expect(JSON.parse(encoded)).toMatchObject({
      connectionId: app.scope.connectionGeneration,
      connectionGeneration: app.scope.connectionGeneration,
      chat: app.scope.chat,
      through: "1",
    });
  } finally {
    scratch.close();
  }
}, 60_000);

test("owner context responder serves bounded query kinds over authenticated TLS without upload persistence", async () => {
  const app = await fixture();
  const { ready, results, report } = await runContextResponder(
    app,
    async (socket: r<ContextResponderReady>) => {
      const chat = {
        network: "whatsapp" as const,
        accountId: socket.scope.chat.accountId,
        conversationId: socket.scope.chat.conversationId,
      };
      const source = {
        chat,
        messageId: "synthetic-context-anchor",
        partId: "context-part",
      };
      const shared = {
        version: 1 as const,
        connectionId: socket.scope.connectionId,
        generation: socket.scope.connectionGeneration,
        accountId: chat.accountId,
        chat,
      };
      const selection = {
        grantId: socket.grantId,
        socketId: socket.socketId,
        scope: socket.scope,
      };
      const requestContext = async (
        query: r<LocalOwnerContextQuery>,
        label: string,
      ): Promise<ContextOwnedResult> => {
        const controller = new AbortController();
        try {
          return await within(
            app.requestOwnerContext(selection, query, controller.signal),
            label,
            7_000,
          );
        } catch (error) {
          controller.abort();
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}; worker RPC paths: ${app.controlRPCPaths.join(",")}`,
          );
        }
      };
      const ids: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: "10",
        kind: "ids",
        sources: [source],
      };
      const neighbors: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: "10",
        kind: "local_neighbors",
        anchor: source,
        direction: "before",
        limit: 2,
        cursorSequence: "10",
      };
      const offset: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_offset",
        anchor: source,
        offset: 1,
        limit: 2,
        cursorSequence: null,
      };
      const date: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_date",
        date: "2026-10-03",
        timeZone: "UTC",
        limit: 1,
        cursor: null,
      };
      const dateRange: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_date_range",
        fromInclusive: "2026-10-03T00:00:00Z",
        toExclusive: "2026-10-04T00:00:00Z",
        limit: 1,
        cursor: null,
      };
      const first = await requestContext(ids, "IDs context request");
      const second = await requestContext(
        neighbors,
        "Neighbor context request",
      );
      const third = await requestContext(offset, "Offset context request");
      const fourth = await requestContext(date, "Date context request");
      const fifth = await requestContext(
        dateRange,
        "Date-range context request",
      );
      const search: LocalOwnerContextQuery = {
        ...shared,
        throughSequence: null,
        kind: "local_search",
        term: "明",
        matchVersion: "literal_utf8_v1",
        limit: 1,
        cursor: null,
      };
      const sixth = await requestContext(search, "Literal-search request");
      const rangeResult =
        fifth.kind === "local_partial" &&
        fifth.result.kind === "local_date_range"
          ? fifth.result
          : null;
      let rejected: ContextOwnedResult = { kind: "unavailable" };
      if (rangeResult !== null && rangeResult.nextCursor !== null) {
        const wrongBoundsContinuation: LocalOwnerContextQuery = {
          ...dateRange,
          throughSequence: rangeResult.throughSequence,
          cursor: rangeResult.nextCursor,
        };
        rejected = await requestContext(
          wrongBoundsContinuation,
          "Wrong-bound date-range continuation",
        );
      }
      return [first, second, third, fourth, fifth, sixth, rejected];
    },
  );

  expect(ready.scope.actorId).toBe(app.scope.actorId);
  expect(results).toHaveLength(7);
  expect(results[0]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "ids",
      status: "ok",
      coverage: "local_partial",
      items: [{ status: "found", row: { text: contextRawMarker } }],
    },
  });
  expect(results[1]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_neighbors",
      status: "ok",
      coverage: "local_partial",
      rows: [
        { sequence: "9", text: contextRawMarker },
        { sequence: "8", text: contextRawMarker },
      ],
      nextCursorSequence: "8",
    },
  });
  expect(results[2]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_offset",
      status: "ok",
      offset: 1,
      requestedCursorSequence: null,
      rows: [{ sequence: "6" }, { sequence: "7" }],
      nextCursorSequence: "7",
    },
  });
  expect(results[3]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_date",
      status: "ok",
      date: "2026-10-03",
      timeZone: "UTC",
      fromInclusive: "2026-10-03T00:00:00.000000000Z",
      toExclusive: "2026-10-04T00:00:00.000000000Z",
      rows: [{ sourceTimeOrder: "2026-10-03T09:00:00.000000001Z" }],
    },
  });
  expect(results[4]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_date_range",
      status: "ok",
      requestedCursor: null,
      rows: [{ sourceTimeOrder: "2026-10-03T09:00:00.000000001Z" }],
      nextCursor: {
        fromInclusive: "2026-10-03T00:00:00.000000000Z",
        toExclusive: "2026-10-04T00:00:00.000000000Z",
      },
    },
  });
  expect(results[5]).toMatchObject({
    kind: "local_partial",
    result: {
      kind: "local_search",
      status: "ok",
      term: "明",
      matchVersion: "literal_utf8_v1",
      scannedCandidateCount: 2,
      scanComplete: false,
      hits: [{ sequence: "7", text: "明天 is a literal match" }],
    },
  });
  expect(results[6]).toEqual({ kind: "unavailable" });
  expect(report).toMatchObject({
    outcome: null,
    contextReads: [
      "ids",
      "local_neighbors",
      "local_offset",
      "local_date",
      "local_date_range",
      "local_search",
      "local_date_range",
    ],
    clientFrames: [
      "context_ready",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
      "context_result",
    ],
  });
  expect(report.linkReads).toBeGreaterThanOrEqual(7);
  await assertContextTransportHasNoPersistence(app, 7);
}, 30_000);

test("assignment revocation after the device result prevents worker acceptance", async () => {
  const recheckGate = gate();
  let intercepted = false;
  const app = await fixture({
    beforeControlRequest(path) {
      if (path === "context-recheck" && !intercepted) {
        intercepted = true;
        return recheckGate.wait();
      }
      return Promise.resolve();
    },
  });
  const { results, report } = await runContextResponder(
    app,
    async (socket: r<ContextResponderReady>) => {
      const chat = {
        network: "whatsapp" as const,
        accountId: socket.scope.chat.accountId,
        conversationId: socket.scope.chat.conversationId,
      };
      const query: LocalOwnerContextQuery = {
        version: 1,
        connectionId: socket.scope.connectionId,
        generation: socket.scope.connectionGeneration,
        accountId: chat.accountId,
        chat,
        throughSequence: "10",
        kind: "ids",
        sources: [
          {
            chat,
            messageId: "synthetic-context-anchor",
            partId: "context-part",
          },
        ],
      };
      const pending = app.requestOwnerContext(
        {
          grantId: socket.grantId,
          socketId: socket.socketId,
          scope: socket.scope,
        },
        query,
        new AbortController().signal,
      );
      await within(recheckGate.entered, "worker context recheck gate", 10_000);
      try {
        const response = await app.request(
          `${app.controlOrigin}/v1/groups/${encodeURIComponent(app.scope.groupId)}/selection`,
          {
            method: "PATCH",
            redirect: "error",
            cache: "no-store",
            headers: {
              cookie: app.scope.cookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              operationId: `context-revoke-${crypto.randomUUID()}`,
              expectedRevision: app.scope.ruleRevision,
              remove: [app.scope.chat],
            }),
          },
        );
        expect(response.status).toBe(200);
      } finally {
        recheckGate.release();
      }
      return [await pending];
    },
  );

  expect(intercepted).toBe(true);
  expect(results).toEqual([{ kind: "unavailable" }]);
  expect(JSON.stringify(results)).not.toContain(contextRawMarker);
  expect(report).toMatchObject({ outcome: null, contextReads: ["ids"] });
  await assertContextTransportHasNoPersistence(app, 1);
}, 30_000);

test("source-original admission remains a bounded private control RPC over TLS", async () => {
  const app = await fixture();
  const path = `${app.controlOrigin}/internal/ingest/source-original`;
  const body = AdmitFirstOriginal.assert({
    reservationId: "unknown-reservation",
    grantId: "unknown-grant",
    socketId: "unknown-socket",
    claimId: "unknown-claim",
    batchId: "unknown-batch",
    memberIndex: 99,
    digestVersion: 1,
    semanticDigest: "e".repeat(64),
  });
  const denied = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({ kind: "not_authorized" });

  const cookieIsNotWorkerAuth = await app.request(path, {
    method: "POST",
    headers: {
      cookie: app.scope.cookie,
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(cookieIsNotWorkerAuth.status).toBe(403);
  expect(await cookieIsNotWorkerAuth.json()).toEqual({
    kind: "not_authorized",
  });

  const malformed = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...body,
      sourceText: "must not cross the boundary",
    }),
  });
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ kind: "invalid_payload" });

  const unknown = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(unknown.status).toBe(403);
  const deniedBody = await unknown.json();
  expect(deniedBody).toEqual({ kind: "reservation_unavailable" });
  expect(JSON.stringify(deniedBody)).not.toContain(app.scope.actorId);

  const oversized = await app.request(path, {
    method: "POST",
    headers: {
      authorization: `Bearer ${app.credential}`,
      "content-type": "application/json",
    },
    body: `{"padding":"${"x".repeat(MAX_SOURCE_ORIGINAL_REQUEST_BYTES)}"}`,
  });
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toEqual({ kind: "invalid_payload" });
});

test("TLS and WSS admit two source originals under the unchanged frozen scope", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "2",
  });

  await within(
    (async () => {
      while (
        app.sourceOriginalPayloads.length < 2 ||
        app.controlRPCPaths.filter((path) => path === "source-original")
          .length < 2 ||
        (
          await app.owner
            .selectFrom("source_revision_claims")
            .selectAll()
            .execute()
        ).length < 2
      )
        await delay(10);
    })(),
    "two source-original admissions",
  );
  expect(
    app.controlRPCPaths.filter((path) => path === "source-original"),
  ).toHaveLength(2);
  const payloads: Array<Record<string, unknown>> =
    app.sourceOriginalPayloads.map(
      (payload: r<string>) => JSON.parse(payload) as Record<string, unknown>,
    );
  expect(
    payloads.map((payload: r<Record<string, unknown>>) => payload.memberIndex),
  ).toEqual([0, 1]);
  expect(
    payloads.every(
      (payload: r<Record<string, unknown>>) => payload.digestVersion === 1,
    ),
  ).toBe(true);
  expect(JSON.stringify(payloads)).not.toContain(
    "synthetic builder upload payload",
  );
  expect(JSON.stringify(payloads)).not.toContain("builder-sender");
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(2);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toEqual([{ state: "settled" }, { state: "settled" }]);
  const revisions = await app.control
    .selectFrom("paid_groups")
    .select(["access_revision", "source_cache_revision"])
    .where("id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  expect(revisions.access_revision).toBe(app.scope.accessRevision);
  expect(revisions.source_cache_revision).toBe(2);
}, 60_000);

test("TLS and WSS persist member 99 from a qualified 100-member batch", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "hundred-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "100",
  });

  await within(
    (async () => {
      while (
        app.sourceOriginalPayloads.length < 100 ||
        (
          await app.owner
            .selectFrom("source_admission_observations")
            .selectAll()
            .execute()
        ).length < 100
      )
        await delay(10);
    })(),
    "100 source-original admissions",
    30_000,
  );
  const payloads: Array<Record<string, unknown>> =
    app.sourceOriginalPayloads.map(
      (payload: r<string>) => JSON.parse(payload) as Record<string, unknown>,
    );
  expect(payloads).toHaveLength(100);
  expect(
    payloads.map((payload: r<Record<string, unknown>>) => payload.memberIndex),
  ).toEqual(Array.from({ length: 100 }, (_, index) => index));
  expect(payloads.at(-1)).toMatchObject({
    memberIndex: 99,
    batchId: "builder-batch-1",
  });
  expect(
    await app.owner
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(100);
  expect(
    await app.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .execute(),
  ).toHaveLength(100);
}, 60_000);

test("worker close waits for the outstanding source admission task", async () => {
  const pending = gate();
  let sourceAdmissionCalls = 0;
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      if (path !== "source-original") return Promise.resolve();
      sourceAdmissionCalls += 1;
      return sourceAdmissionCalls === 1 ? pending.wait() : Promise.resolve();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  let closing: Promise<void> | null = null;
  let repeatedClose: Promise<void> | null = null;
  try {
    await openSocket(client);
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    const leaseResult = nextFrame(client);
    client.socket.send(
      JSON.stringify(
        IngestClientFrame.assert({
          kind: "lease",
          operationId: "held-source-task-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);
    const observations = [1, 2].map((sequence) => ({
      kind: "message",
      sequence: String(sequence),
      eventId: `event-held-source-${sequence}`,
      source: {
        chat: app.scope.chat,
        messageId: `message-held-source-${sequence}`,
        partId: "",
      },
      senderId: "held-source-sender",
      sourceTimestamp: "2026-10-02T11:00:00.000Z",
      originalMessageAt: "2026-10-02T11:00:00.000Z",
      observedAt: "2026-10-02T11:00:01.000Z",
      text: "held source admission fixture",
    }));
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        version: 2,
        connectionId: app.scope.connectionGeneration,
        connectionGeneration: app.scope.connectionGeneration,
        chat: app.scope.chat,
        after: "0",
        through: "2",
        observations,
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
      operationId: "held-source-task-operation",
      batchId: "held-source-task-batch",
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      scopeId: "1",
      windowId: "1",
      windowAfter: "0",
      windowThrough: "2",
      windowIdentityDigest: "b".repeat(64),
      subsetAfter: "0",
      subsetThrough: "2",
      encoderVersion: 1,
      bodySha256,
      bodyBytes: bytes.byteLength,
      observationCount: 2,
    });
    const ready = nextFrame(client);
    client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
    expect(IngestServerFrame.assert(await ready).kind).toBe("ready_for_body");
    const received = nextFrame(client);
    client.socket.send(bytes);
    expect(IngestServerFrame.assert(await received).kind).toBe("received");
    await pending.entered;

    let closed = false;
    closing = app.closeWorker().then(() => {
      closed = true;
    });
    repeatedClose = app.closeWorker();
    await Promise.resolve();
    expect(closed).toBe(false);
    pending.release();
    await Promise.all([closing, repeatedClose]);
    expect(closed).toBe(true);
    expect(sourceAdmissionCalls).toBe(1);
    expect(app.sourceOriginalPayloads).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("source_revision_claims")
        .selectAll()
        .execute(),
    ).toHaveLength(1);
  } finally {
    pending.release();
    await closeSocket(client);
    await app.closeWorker();
  }
});

test("worker coalesces duplicate batches and caps live source tasks at four", async () => {
  const pending = gate();
  let enteredCount = 0;
  let resolveFour: (() => void) | undefined;
  const fourEntered = new Promise<void>((resolve: r<() => void>) => {
    resolveFour = resolve;
  });
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      if (path !== "source-original") return Promise.resolve();
      enteredCount++;
      if (enteredCount === 4) resolveFour?.();
      return pending.wait();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  try {
    await openSocket(client);
    expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
      "connected",
    );
    const leaseResult = nextFrame(client);
    client.socket.send(
      JSON.stringify(
        IngestClientFrame.assert({
          kind: "lease",
          operationId: "bounded-source-task-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);

    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-1");
    while (app.sourceOriginalPayloads.length < 1) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-1");
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-2");
    while (app.sourceOriginalPayloads.length < 2) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-3");
    while (app.sourceOriginalPayloads.length < 3) await delay(10);
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-4");
    await fourEntered;
    await sendQualifiedBatch(client, app.scope, lease, "bounded-source-task-5");
    await delay(20);

    expect(enteredCount).toBe(4);
    expect(app.sourceOriginalPayloads).toHaveLength(4);
    expect(JSON.stringify(app.sourceOriginalPayloads)).not.toContain(
      "bounded synthetic source admission body",
    );
    pending.release();
    await within(
      (async () => {
        while (
          app.controlRPCPaths.filter((path) => path === "source-original")
            .length < 4 ||
          (
            await app.owner
              .selectFrom("source_revision_claims")
              .selectAll()
              .execute()
          ).length < 4
        )
          await delay(10);
      })(),
      "four source tasks to drain",
    );
    await closeSocket(client);
  } finally {
    pending.release();
  }
});

test("source admission RPC expiry leaves the pending driver call fenced from publication", async () => {
  const pending = sourceFreezeGate();
  const app = await fixture({
    ownerPlugin: pending.plugin,
    beforeControlRPC(path: string): Promise<void> {
      if (path === "received") pending.arm();
      return Promise.resolve();
    },
  });
  try {
    const reservationId = await reserveOverControl(app);
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(
      `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
      ticket.ticket,
      app.ca,
    );
    await openSocket(client);
    const connected = IngestServerFrame.assert(await nextFrame(client));
    if (connected.kind !== "connected") throw new Error("WSS did not connect");
    const leaseResult = nextFrame(client);
    client.socket.send(
      JSON.stringify(
        IngestClientFrame.assert({
          kind: "lease",
          operationId: "timeout-source-lease",
        }),
      ),
    );
    const lease = leaseFrame(await leaseResult);
    const bytes = bodyFor(app.scope);
    const declaration = StageDeclaration.assert({
      version: 1,
      kind: "declare",
      operationId: "timeout-source-operation",
      batchId: "timeout-source-batch",
      leaseId: lease.leaseId,
      leaseGeneration: lease.generation,
      scopeId: "1",
      windowId: "1",
      windowAfter: "0",
      windowThrough: "1",
      windowIdentityDigest: "f".repeat(64),
      subsetAfter: "0",
      subsetThrough: "1",
      encoderVersion: 1,
      bodySha256: await crypto.subtle
        .digest("SHA-256", bytes)
        .then((digest: r<ArrayBuffer>) =>
          [...new Uint8Array(digest)]
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join(""),
        ),
      bodyBytes: bytes.byteLength,
      observationCount: 1,
    });
    const ready = nextFrame(client);
    client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
    expect(IngestServerFrame.assert(await ready).kind).toBe("ready_for_body");
    const received = nextFrame(client);
    client.socket.send(bytes);
    expect(IngestServerFrame.assert(await received).kind).toBe("received");
    await pending.entered;
    await delay(5100);
    pending.release();

    await within(
      (async () => {
        while (
          (
            await app.owner
              .selectFrom("source_admission_proposals")
              .selectAll()
              .execute()
          ).length === 0
        )
          await delay(10);
      })(),
      "pending source proposal completion",
    );
    expect(app.controlRPCPaths).not.toContain("source-original");
    expect(
      await app.owner
        .selectFrom("source_revision_claims")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await app.owner.selectFrom("source_change_intents").selectAll().execute(),
    ).toEqual([]);
    expect(
      await app.control
        .selectFrom("source_cache_barriers")
        .selectAll()
        .execute(),
    ).toEqual([]);
    await app.closeWorker();
  } finally {
    pending.release();
  }
}, 15_000);

test("uploadPaidChat stops empty and exhausted native inventories before staging", async () => {
  for (const scenario of ["empty", "exhausted"]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toEqual([null]);
    expect(report.connectedSockets).toBe(2);
    expect(
      report.events.some((event) => event.startsWith("client:declare:")),
    ).toBe(false);
    expect(report.events).not.toContain("client:binary");
    expect(
      report.nativeCalls
        .filter(
          (call: r<BuilderReport["nativeCalls"][number]>) =>
            call.method === "readPaidChatUpload",
        )
        .map((call: r<BuilderReport["nativeCalls"][number]>) => call.method),
    ).toEqual(["readPaidChatUpload"]);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 0,
      claims: 0,
    });
    if (scenario === "empty")
      expect(report.results[0]).toMatchObject({ kind: "empty", pending: 1 });
    else expect(report.results[0]).toEqual({ kind: "attempts_exhausted" });
  }
}, 30_000);

// The staging fixture has no terminal completion producer; each successful
// retry may wait the unchanged 30-second socket/lease deadline after received.
test("uploadPaidChat reconnects explicitly with the original lease operation and batch", async () => {
  for (const scenario of [
    "lost-lease",
    "lost-ready_for_body",
    "lost-received",
  ]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toHaveLength(2);
    expect(report.errors[0]).not.toBeNull();
    expect(report.errors[1]).toBeNull();
    expect(report.socketsAfterFirst).toBe(2);
    expect(report.connectedSockets).toBe(4);
    expect(report.results[1]).toMatchObject({
      kind: "received",
      subsetThrough: "1",
    });
    const leaseOperations = report.events.filter((event) =>
      event.startsWith("client:lease:"),
    );
    expect(leaseOperations).toHaveLength(2);
    expect(leaseOperations[1]).toBe(leaseOperations[0]);
    expect(report.events).not.toContain("client:release");
    if (scenario !== "lost-lease")
      expect(
        report.events.filter(
          (event) => event === "native:batch:builder-batch-1",
        ),
      ).toHaveLength(2);
    expect(
      report.nativeCalls.filter(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_batches")
        .select("batch_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_batch_members")
        .select("batch_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      await app.owner
        .selectFrom("received_stage_attempts")
        .select("claim_id")
        .execute(),
    ).toHaveLength(scenario === "lost-received" ? 2 : 1);
  }
}, 120_000);

test("uploadPaidChat cancellation and late local mismatches do not stage or write back", async () => {
  for (const scenario of ["cancel", "late-invalidated", "mismatch"]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).not.toBeNull();
    expect(
      report.events.some((event) => event.startsWith("client:declare:")),
    ).toBe(false);
    expect(report.events).not.toContain("client:binary");
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toBe(false);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 0,
      claims: 0,
    });
  }
}, 30_000);

test("received RPC accepts only bounded strict 403 denial responses", async () => {
  const failures = [
    {
      body: JSON.stringify({ kind: "batch_conflict" }),
      frame: "batch_conflict",
    },
    {
      body: JSON.stringify({ kind: "forged_denial" }),
      frame: "invalid_payload",
    },
    {
      body: `${JSON.stringify({ kind: "batch_conflict", padding: "" }).slice(0, -2)}${"x".repeat(32769)}"}`,
      frame: "invalid_payload",
    },
  ] as const;
  for (const failure of failures) {
    const app = await fixture({
      receivedFailure: { status: 403, body: failure.body },
    });
    const report = await runUploadBuilder(app, "received-denial");
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toBeNull();
    expect(report.results[0]).toMatchObject({ kind: failure.frame });
    expect(report.events).toContain(`server:${failure.frame}`);
    expect(report.events).not.toContain("server:received");
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatUploadResult",
      ),
    ).toBe(false);
    expect(app.controlRPCPaths).toContain("received");
    expect(
      await app.owner
        .selectFrom("received_batches")
        .select("batch_id")
        .execute(),
    ).toHaveLength(0);
    expect(scratchCounts(app.directory)).toMatchObject({
      payloads: 1,
      claims: 1,
    });
  }
}, 30_000);

test("near-limit hundred-member batches cross the protected metadata RPC", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  const connected = IngestServerFrame.assert(await nextFrame(client));
  if (connected.kind !== "connected") throw new Error("WSS did not connect");
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "max-metadata-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const sourceTimestamp = "2026-10-02T11:00:00.000Z";
  const observations = Array.from({ length: 100 }, (_, index) => ({
    kind: "message" as const,
    sequence: String(index + 1),
    eventId: `event-${index}`.padEnd(256, "E"),
    source: {
      chat: app.scope.chat,
      messageId: `message-${index}`.padEnd(256, "M"),
      partId: `part-${index}`.padEnd(256, "P"),
    },
    senderId: "RAW_SENDER_SECRET",
    sourceTimestamp,
    originalMessageAt: sourceTimestamp,
    observedAt: "2026-10-02T11:00:01.000Z",
    text: `RAW_TEXT_SECRET${"x".repeat(8500)}`,
  }));
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      connectionId: app.scope.connectionGeneration,
      connectionGeneration: app.scope.connectionGeneration,
      chat: app.scope.chat,
      after: "0",
      through: "100",
      observations,
    }),
  );
  expect(bytes.byteLength).toBeGreaterThan(900_000);
  expect(bytes.byteLength).toBeLessThanOrEqual(MAX_UPLOAD_BATCH_BYTES);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "max-metadata-stage",
    batchId: "max-metadata-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "100",
    windowIdentityDigest: "f".repeat(64),
    subsetAfter: "0",
    subsetThrough: "100",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: observations.length,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  const receivedResult = nextFrame(client);
  client.socket.send(bytes);
  const received = IngestServerFrame.assert(await receivedResult);
  expect(received).toMatchObject({
    kind: "received",
    batchId: declaration.batchId,
    workerFence: connected.grant.workerFence,
  });

  expect(app.receivedMetadataByteLengths).toHaveLength(1);
  const metadataBytes = app.receivedMetadataByteLengths[0]!;
  expect(metadataBytes).toBeGreaterThan(32_768);
  expect(metadataBytes).toBeLessThanOrEqual(MAX_RECEIVED_METADATA_BYTES);
  const metadataPayload = app.receivedMetadataPayloads[0]!;
  expect(metadataPayload).not.toContain("RAW_TEXT_SECRET");
  expect(metadataPayload).not.toContain("RAW_SENDER_SECRET");
  const manifest = RecordReceivedManifest.assert(JSON.parse(metadataPayload));
  expect(manifest.members).toHaveLength(100);
  expect(manifest.members[0]?.sequence).toBe("1");
  expect(manifest.members[0]?.eventId).toBe("event-0".padEnd(256, "E"));
  expect(manifest.members[99]?.sequence).toBe("100");
  expect(manifest.members[99]?.eventId).toBe("event-99".padEnd(256, "E"));

  const ownerRows = await app.owner
    .selectFrom("received_batch_members")
    .selectAll()
    .where("batch_id", "=", declaration.batchId)
    .orderBy("member_index")
    .execute();
  expect(ownerRows).toHaveLength(100);
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.member_index),
  ).toEqual(Array.from({ length: 100 }, (_, index) => index));
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.event_id),
  ).toEqual(
    observations.map(
      (observation: r<(typeof observations)[number]>) => observation.eventId,
    ),
  );
  expect(
    ownerRows.map((row: r<(typeof ownerRows)[number]>) => row.source_payload),
  ).toEqual(
    observations.map((observation: r<(typeof observations)[number]>) =>
      JSON.stringify([
        app.scope.chat.network,
        app.scope.chat.accountId,
        null,
        app.scope.chat.conversationId,
        observation.source.messageId,
        [1, observation.source.partId],
        [0],
      ]),
    ),
  );
  expect(JSON.stringify(ownerRows)).not.toContain("RAW_TEXT_SECRET");
  expect(JSON.stringify(ownerRows)).not.toContain("RAW_SENDER_SECRET");
  await closeSocket(client);
}, 30_000);

test("worker close rejects late activation, redeem, and stage callbacks", async () => {
  {
    const activation = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "activation" ? activation.wait() : Promise.resolve();
      },
    });
    const reserve = reserveResponse(app);
    try {
      await activation.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      activation.release();
      await closing;
      const response = await reserve;
      expect(response.status).not.toBe(200);
      expect(existsSync(join(app.directory, "scratch", "scratch.sqlite"))).toBe(
        false,
      );
      expect(
        await app.control
          .selectFrom("ingest_reservations")
          .select("state")
          .executeTakeFirstOrThrow(),
      ).not.toMatchObject({ state: "active" });
    } finally {
      activation.release();
    }
  }

  {
    const redeem = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "redeem" ? redeem.wait() : Promise.resolve();
      },
    });
    const reservationId = await reserveOverControl(app);
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(
      `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
      ticket.ticket,
      app.ca,
    );
    const opening = openSocket(client);
    try {
      await redeem.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      redeem.release();
      await closing;
      await expect(opening).rejects.toThrow("WSS handshake failed");
      await delay(25);
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "connected" }),
      );
      expect(scratchCounts(app.directory)).toEqual({
        payloads: 0,
        claims: 0,
        state: "terminal",
      });
    } finally {
      redeem.release();
    }
  }

  {
    const staging = gate();
    const app = await fixture({
      beforeControlRPC(path: string): Promise<void> {
        return path === "stage" ? staging.wait() : Promise.resolve();
      },
    });
    const reservationId = await reserveOverControl(app);
    const ticket = await app.issueTicket(reservationId);
    const client = tlsServerSocket(
      `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
      ticket.ticket,
      app.ca,
    );
    try {
      await openSocket(client);
      const connected = IngestServerFrame.assert(await nextFrame(client));
      if (connected.kind !== "connected")
        throw new Error("WSS did not connect");
      const leaseResult = nextFrame(client);
      client.socket.send(
        JSON.stringify(
          IngestClientFrame.assert({
            kind: "lease",
            operationId: "close-race-lease-operation",
          }),
        ),
      );
      const lease = leaseFrame(await leaseResult);
      const bytes = bodyFor(app.scope);
      const declaration = StageDeclaration.assert({
        version: 1,
        kind: "declare",
        operationId: "close-race-stage-operation",
        batchId: "close-race-stage-batch",
        leaseId: lease.leaseId,
        leaseGeneration: lease.generation,
        scopeId: "1",
        windowId: "1",
        windowAfter: "0",
        windowThrough: "1",
        windowIdentityDigest: "b".repeat(64),
        subsetAfter: "0",
        subsetThrough: "1",
        encoderVersion: 1,
        bodySha256: "0".repeat(64),
        bodyBytes: bytes.byteLength,
        observationCount: 1,
      });
      client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
      await staging.entered;
      let closed = false;
      const closing = app.closeWorker().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      staging.release();
      await closing;
      await closeSocket(client);
      await delay(25);
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "ready_for_body" }),
      );
      expect(client.queued).not.toContainEqual(
        expect.objectContaining({ kind: "received" }),
      );
      expect(app.controlRPCPaths).not.toContain("received");
      expect(
        await app.owner
          .selectFrom("received_batches")
          .select("batch_id")
          .execute(),
      ).toHaveLength(0);
      expect(scratchCounts(app.directory)).toEqual({
        payloads: 0,
        claims: 0,
        state: "terminal",
      });
    } finally {
      staging.release();
    }
  }
}, 30_000);

test("worker close after body declaration preserves no staged bytes", async () => {
  const app = await fixture();
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
    "connected",
  );
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "declared-body-close-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const bytes = bodyFor(app.scope);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "declared-body-close-stage",
    batchId: "declared-body-close-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "c".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  expect(IngestServerFrame.assert(await readyResult).kind).toBe(
    "ready_for_body",
  );
  await app.closeWorker();
  await closeSocket(client);
  expect(scratchCounts(app.directory)).toEqual({
    payloads: 0,
    claims: 0,
    state: "terminal",
  });
  expect(app.controlRPCPaths).not.toContain("received");
  expect(
    await app.owner.selectFrom("received_batches").select("batch_id").execute(),
  ).toHaveLength(0);
}, 30_000);

test("worker close after owner commit preserves inert metadata without a received frame", async () => {
  const publication = gate();
  const app = await fixture({
    beforeControlRPC(path: string): Promise<void> {
      return path === "received" ? publication.wait() : Promise.resolve();
    },
  });
  const reservationId = await reserveOverControl(app);
  const ticket = await app.issueTicket(reservationId);
  const client = tlsServerSocket(
    `wss://127.0.0.1:${new URL(app.workerOrigin).port}/upload`,
    ticket.ticket,
    app.ca,
  );
  await openSocket(client);
  expect(IngestServerFrame.assert(await nextFrame(client)).kind).toBe(
    "connected",
  );
  const leaseResult = nextFrame(client);
  client.socket.send(
    JSON.stringify(
      IngestClientFrame.assert({
        kind: "lease",
        operationId: "owner-close-race-lease",
      }),
    ),
  );
  const lease = leaseFrame(await leaseResult);
  const bytes = bodyFor(app.scope, false);
  const declaration = StageDeclaration.assert({
    version: 1,
    kind: "declare",
    operationId: "owner-close-race-stage",
    batchId: "owner-close-race-batch",
    leaseId: lease.leaseId,
    leaseGeneration: lease.generation,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "d".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: await crypto.subtle
      .digest("SHA-256", bytes)
      .then((digest: r<ArrayBuffer>) =>
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    bodyBytes: bytes.byteLength,
    observationCount: 1,
  });
  const readyResult = nextFrame(client);
  client.socket.send(JSON.stringify(IngestClientFrame.assert(declaration)));
  const ready = IngestServerFrame.assert(await readyResult);
  expect(ready.kind).toBe("ready_for_body");
  if (ready.kind !== "ready_for_body")
    throw new Error("Body admission missing");
  client.socket.send(bytes);
  await publication.entered;
  expect(
    await app.owner.selectFrom("received_batches").select("batch_id").execute(),
  ).toHaveLength(1);

  try {
    let closed = false;
    const closing = app.closeWorker().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    publication.release();
    await closing;
    await closeSocket(client);
    await delay(25);
    expect(client.queued).not.toContainEqual(
      expect.objectContaining({ kind: "received" }),
    );
    expect(app.controlRPCPaths).toContain("received");
    expect(scratchCounts(app.directory).state).toBe("terminal");
    expect(
      await app.owner
        .selectFrom("received_stage_attempts")
        .select("claim_id")
        .execute(),
    ).toHaveLength(1);
  } finally {
    publication.release();
  }
}, 30_000);
