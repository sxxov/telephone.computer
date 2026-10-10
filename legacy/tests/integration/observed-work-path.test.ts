import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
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
  ingestResourceKey,
  IssueIngestTicket,
  RegisterIngestDeviceResult,
  RegisterIngestSourceLinkResult,
  ReserveIngest,
  ReserveIngestResult,
  type IngestScope as IngestScopeValue,
} from "@telephone/contracts/control";
import {
  LocalPaidPreparationScope,
  LocalPaidUploadTransport,
} from "@telephone/contracts/connector";
import { type LocalOwnerContextQuery } from "@telephone/contracts/context";
import { MemoryExtractionMaterial } from "../../packages/memory/src/extraction-packet.js";
import {
  ReadCommonSuggestion,
  ReadCommonSuggestionResult,
  LookupIngestTerminal,
  MAX_OBSERVED_GROUP_MATERIAL_BYTES,
  MAX_OBSERVED_READ_BYTES,
} from "@telephone/contracts/observed-work";
import {
  IngestClientFrame,
  MAX_RECEIVED_METADATA_BYTES,
  MAX_UPLOAD_BATCH_BYTES,
  MAX_SOURCE_ORIGINAL_REQUEST_BYTES,
  AdmitFirstOriginal,
  RecordReceivedManifest,
  IngestServerFrame,
  IngestSocketGrant,
  StageAdmission,
  StageDeclaration,
} from "@telephone/contracts/ingest";
import {
  Migrator,
  sql,
  type Kysely,
  type KyselyPlugin,
  type Migration,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type Transaction,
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
import { IngestRecycleManager } from "../../packages/control/src/recycle.js";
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
import {
  createLocalIngestWorkerLifecycle,
  type PlannedLocalWorkerCreatedCandidate,
} from "../fixtures/ingest-local-lifecycle.js";
import { startPlannedLocalUpgradeParent } from "../fixtures/planned-local-upgrade-parent.js";
import { startPlannedLocalUpgradeCoordinatorProcess } from "../fixtures/planned-local-upgrade-coordinator.js";
import {
  createPlannedLocalSlotUpgradeCoordinator,
  plannedLocalEvidenceSha256,
  readPlannedLocalBatchEvidence,
  type PlannedLocalUpgradeHandoff,
} from "../fixtures/planned-local-slot-upgrade.js";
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
  controlTlsCertPath: string;
  controlTlsKeyPath: string;
  workerTlsCertPath: string;
  workerTlsKeyPath: string;
  controlTlsLeafDerSha256: string;
  workerTlsLeafDerSha256: string;
  credential: string;
  ca: string;
  controlRPCPaths: string[];
  receivedMetadataByteLengths: number[];
  receivedMetadataPayloads: string[];
  sourceOriginalPayloads: string[];
  providerCalls: string[];
  providerUserInputs: string[];
  providerSuggestionRequestDigests: string[];
  observedWorkResponseCancellationKinds: string[];
  scope: TestScope;
  secondCookie: string;
  secondSessionId: string;
  handle(request: r<Request>): Promise<Response>;
  request(url: string, options: re<RequestInit>): Promise<Response>;
  issueTicket(
    operationId?: string,
  ): Promise<{ ticket: string; grantId: string }>;
  closeWorker(): Promise<void>;
  service: IngestReservationService;
  localLifecycle: ReturnType<typeof createLocalIngestWorkerLifecycle> | null;
  reopenService(): Promise<IngestReservationService>;
}

interface FixtureOptions {
  actualChildLifecycle?: boolean;
  skipWorkerStartup?: boolean;
  separateTlsLeaves?: boolean;
  resourceGeneration?: number;
  beforeObservedWorkRequest?: (kind: string) => Promise<Response | undefined>;
  beforeControlRPC?: (path: string) => Promise<void>;
  beforeControlRequest?: (path: string) => Promise<void>;
  beforeTerminalLookup?: () => Promise<void>;
  beforeProviderRequest?: (format: string) => Promise<void>;
  observedWorkResponseBytes?: Partial<
    Record<"group_material" | "reserve_suggestion", number>
  >;
  ownerPlugin?: KyselyPlugin;
  providerOutputText?: (
    format: string,
    userInput: string,
  ) => string | undefined;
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
const localLifecycleOwners: Array<
  ReturnType<typeof createLocalIngestWorkerLifecycle>
> = [];
const plannedUpgradeParents: Array<
  Awaited<ReturnType<typeof startPlannedLocalUpgradeParent>>
> = [];
const plannedUpgradeSuccessorOwners: Array<
  ReturnType<typeof createLocalIngestWorkerLifecycle>
> = [];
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
  for (const owner of localLifecycleOwners) await owner.close();
  for (const service of services) await service.close();
  for (const parent of plannedUpgradeParents) await parent.close();
  for (const owner of plannedUpgradeSuccessorOwners) await owner.close();
  for (const server of controlServers) server.stop(true);
  for (const db of owners) await db.destroy();
  for (const db of controls) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  workers.length = 0;
  localLifecycleOwners.length = 0;
  plannedUpgradeParents.length = 0;
  plannedUpgradeSuccessorOwners.length = 0;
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
  const workerResource = IngestResource.assert({
    ...resource,
    resourceGeneration:
      options.resourceGeneration ?? resource.resourceGeneration,
  });
  const workerCredential = deriveIngestWorkerCredential(
    rpcSecret,
    workerResource,
  );
  const directory = mkdtempSync(join("/private/tmp", "telephone-staging-wss-"));
  directories.push(directory);
  const tlsDirectory = join(directory, "tls");
  const scratchDirectory = join(directory, "scratch");
  mkdirSync(tlsDirectory);
  mkdirSync(scratchDirectory);
  const tlsCertPath = join(tlsDirectory, "server.pem");
  const tlsKeyPath = join(tlsDirectory, "server-key.pem");
  const workerTlsCertPath = options.separateTlsLeaves
    ? join(tlsDirectory, "worker.pem")
    : tlsCertPath;
  const workerTlsKeyPath = options.separateTlsLeaves
    ? join(tlsDirectory, "worker-key.pem")
    : tlsKeyPath;
  const caCertPath = options.separateTlsLeaves
    ? join(tlsDirectory, "ca.pem")
    : tlsCertPath;
  if (options.separateTlsLeaves) {
    const caKeyPath = join(tlsDirectory, "ca-key.pem");
    execFileSync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-keyout",
      caKeyPath,
      "-out",
      caCertPath,
      "-subj",
      "/CN=telephone-local-test-ca",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "keyUsage=critical,keyCertSign,cRLSign",
    ]);
    for (const leaf of [
      {
        name: "control",
        commonName: "localhost",
        san: "DNS:localhost,IP:127.0.0.1",
        keyPath: tlsKeyPath,
        certPath: tlsCertPath,
      },
      {
        name: "worker",
        commonName: "127.0.0.1",
        san: "IP:127.0.0.1",
        keyPath: workerTlsKeyPath,
        certPath: workerTlsCertPath,
      },
    ]) {
      const requestPath = join(tlsDirectory, `${leaf.name}.csr`);
      const extensionsPath = join(tlsDirectory, `${leaf.name}-extensions.cnf`);
      const serialPath = join(tlsDirectory, `${leaf.name}.srl`);
      writeFileSync(
        extensionsPath,
        `subjectAltName=${leaf.san}\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\n`,
        { mode: 0o600 },
      );
      execFileSync("openssl", [
        "req",
        "-new",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        leaf.keyPath,
        "-out",
        requestPath,
        "-subj",
        `/CN=${leaf.commonName}`,
      ]);
      execFileSync("openssl", [
        "x509",
        "-req",
        "-in",
        requestPath,
        "-CA",
        caCertPath,
        "-CAkey",
        caKeyPath,
        "-CAcreateserial",
        "-CAserial",
        serialPath,
        "-out",
        leaf.certPath,
        "-days",
        "1",
        "-sha256",
        "-extfile",
        extensionsPath,
      ]);
    }
  } else {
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
  }
  const ca = readFileSync(caCertPath, "utf8");
  const controlPort = await freePort();
  const workerPort = await freePort();
  const controlOrigin = `https://localhost:${controlPort}`;
  const workerOrigin = `https://127.0.0.1:${workerPort}`;
  const controlRPCPaths: string[] = [];
  const receivedMetadataByteLengths: number[] = [];
  const receivedMetadataPayloads: string[] = [];
  const sourceOriginalPayloads: string[] = [];
  const providerCalls: string[] = [];
  const providerUserInputs: string[] = [];
  const providerSuggestionRequestDigests: string[] = [];
  const observedWorkResponseCancellationKinds: string[] = [];
  const control = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controls.push(control);
  await migrateControl(control);

  const config = readIngestConfig({
    INGEST_SLOT_ID: workerResource.slotId,
    INGEST_BIND_HOST: "127.0.0.1",
    INGEST_WORKER_ID: workerResource.workerId,
    FLY_MACHINE_ID: workerResource.machineId,
    INGEST_VOLUME_ID: workerResource.volumeId,
    INGEST_RESOURCE_GENERATION: String(workerResource.resourceGeneration),
    INGEST_WORKER_CREDENTIAL: workerCredential,
    INGEST_CONTROL_ORIGIN: controlOrigin,
    INGEST_ORIGIN: workerOrigin,
    INGEST_WSS_PATH: "/upload",
    INGEST_SCRATCH_DIRECTORY: scratchDirectory,
    INGEST_TLS_CERT_PATH: workerTlsCertPath,
    INGEST_TLS_KEY_PATH: workerTlsKeyPath,
    OPENAI_API_KEY: "synthetic-observed-work-provider-key",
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
  const fakeProviderRequest = async (
    _url: string,
    init: re<RequestInit>,
  ): Promise<Response> => {
    const payload = JSON.parse(String(init.body));
    const format = payload.text?.format?.name;
    providerCalls.push(format ?? "unknown");
    const userInput =
      typeof payload.input?.[1]?.content === "string"
        ? payload.input[1].content
        : "";
    if (format === "reply_suggestion_v1") {
      providerUserInputs.push(userInput);
      providerSuggestionRequestDigests.push(
        createHash("sha256").update(String(init.body)).digest("hex"),
      );
    }
    await options.beforeProviderRequest?.(format ?? "unknown");
    const defaultOutputText =
      format === "memory_extraction_v2"
        ? JSON.stringify({ candidate: null })
        : format === "replyability_v1"
          ? JSON.stringify({ replyable: true })
          : JSON.stringify({ text: "Synthetic suggested reply" });
    const text =
      options.providerOutputText?.(format ?? "unknown", userInput) ??
      defaultOutputText;
    return Response.json({
      object: "response",
      status: "completed",
      model: payload.model,
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text }],
        },
      ],
      usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
    });
  };
  let worker: ReturnType<typeof createIngestServer> | null = null;
  let localLifecycle: ReturnType<
    typeof createLocalIngestWorkerLifecycle
  > | null = null;
  if (options.actualChildLifecycle === true && !options.skipWorkerStartup) {
    const modelCallsPath = join(directory, "synthetic-model-call-count.txt");
    writeFileSync(modelCallsPath, "0", { mode: 0o600 });
    localLifecycle = createLocalIngestWorkerLifecycle({
      authorityId: "synthetic-test-lifecycle-authority",
      controlOrigin,
      controlCa: ca,
      credentialSecret: rpcSecret,
      modelCallsPath,
      oldWorkerOrigin: workerOrigin,
      rootDirectory: directory,
      tlsCertPath: workerTlsCertPath,
      tlsKeyPath: workerTlsKeyPath,
      wssPath: "/upload",
    });
    localLifecycleOwners.push(localLifecycle);
    await localLifecycle.startOldWorker(workerResource);
  } else if (!options.skipWorkerStartup) {
    worker = createIngestServer(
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
        let response = await trustedRequest(url, init);
        if (path === "observed-work" && typeof init.body === "string") {
          const requestBody: unknown = JSON.parse(init.body);
          if (
            typeof requestBody === "object" &&
            requestBody !== null &&
            "kind" in requestBody &&
            (requestBody.kind === "group_material" ||
              requestBody.kind === "reserve_suggestion")
          ) {
            const kind = requestBody.kind;
            const targetBytes = options.observedWorkResponseBytes?.[kind];
            if (targetBytes !== undefined) {
              const original = new Uint8Array(await response.arrayBuffer());
              if (original.byteLength > targetBytes)
                throw new Error(
                  "Observed-work fixture response exceeded its target",
                );
              const padded = new Uint8Array(targetBytes);
              padded.set(original);
              padded.fill(0x20, original.byteLength);
              const responseLimit =
                kind === "group_material"
                  ? MAX_OBSERVED_GROUP_MATERIAL_BYTES
                  : MAX_OBSERVED_READ_BYTES;
              const chunks =
                targetBytes > responseLimit
                  ? [
                      padded.subarray(0, responseLimit),
                      padded.subarray(responseLimit),
                    ]
                  : [padded];
              let nextChunk = 0;
              const headers = new Headers(response.headers);
              headers.delete("content-length");
              response = new Response(
                new ReadableStream<Uint8Array>(
                  {
                    pull(
                      controller: wr<
                        ReadableStreamDefaultController<Uint8Array>
                      >,
                    ) {
                      const chunk = chunks[nextChunk];
                      nextChunk += 1;
                      if (chunk === undefined) {
                        if (targetBytes <= responseLimit) controller.close();
                        return;
                      }
                      controller.enqueue(chunk);
                      if (
                        nextChunk === chunks.length &&
                        targetBytes <= responseLimit
                      )
                        controller.close();
                    },
                    cancel() {
                      observedWorkResponseCancellationKinds.push(kind);
                    },
                  },
                  { highWaterMark: 0 },
                ),
                {
                  status: response.status,
                  statusText: response.statusText,
                  headers,
                },
              );
            }
          }
        }
        await options.beforeControlRPC?.(path);
        controlRPCPaths.push(path);
        return response;
      },
      fakeProviderRequest,
    );
    workers.push(worker);
  }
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
  let service: IngestReservationService;
  const makeService = (): IngestReservationService =>
    new IngestReservationService(
      control,
      provider,
      providerConfig,
      rpcSecret,
      open,
      async (url: string, options: re<RequestInit>) =>
        trustedRequest(url, options),
      controlOrigin,
    );
  service = makeService();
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
      id: workerResource.slotId,
      worker_id: workerResource.workerId,
      machine_id: workerResource.machineId,
      volume_id: workerResource.volumeId,
      resource_generation: workerResource.resourceGeneration,
      worker_origin: workerOrigin,
      wss_path: "/upload",
      lifecycle_authority_id: "synthetic-test-lifecycle-authority",
      clean_receipt_id: "synthetic-test-clean-resource-receipt",
      verified_at: new Date().toISOString(),
      credential_digest: ingestWorkerCredentialDigest(workerCredential),
      state: "available",
    })
    .execute();
  let route = createControlHandler(auth, control, groups, service);
  const handle = async (request: r<Request>): Promise<Response> => {
    if (new URL(request.url).pathname === "/internal/ingest/observed-work") {
      const body: unknown = await request.clone().json();
      if (
        typeof body === "object" &&
        body !== null &&
        "kind" in body &&
        typeof body.kind === "string"
      ) {
        const intercepted = await options.beforeObservedWorkRequest?.(
          body.kind,
        );
        if (intercepted !== undefined) return intercepted;
      }
    }
    const response = await route(request);
    if (new URL(request.url).pathname === "/v1/ingest/terminals/lookup")
      await options.beforeTerminalLookup?.();
    return response;
  };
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
  const secondCookie = await signIn(ownerEmail);
  const secondSession = await auth.api.getSession({
    headers: new Headers({ cookie: secondCookie }),
  });
  if (secondSession === null) throw new Error("Second owner session missing");
  return {
    control,
    owner,
    directory,
    controlOrigin,
    workerOrigin,
    controlTlsCertPath: tlsCertPath,
    controlTlsKeyPath: tlsKeyPath,
    workerTlsCertPath,
    workerTlsKeyPath,
    controlTlsLeafDerSha256: createHash("sha256")
      .update(new X509Certificate(readFileSync(tlsCertPath)).raw)
      .digest("hex"),
    workerTlsLeafDerSha256: createHash("sha256")
      .update(new X509Certificate(readFileSync(workerTlsCertPath)).raw)
      .digest("hex"),
    credential: workerCredential,
    ca,
    controlRPCPaths,
    receivedMetadataByteLengths,
    receivedMetadataPayloads,
    sourceOriginalPayloads,
    providerCalls,
    providerUserInputs,
    providerSuggestionRequestDigests,
    observedWorkResponseCancellationKinds,
    scope,
    secondCookie,
    secondSessionId: secondSession.session.id,
    handle,
    request,
    issueTicket,
    closeWorker: async () => {
      if (localLifecycle !== null) await localLifecycle.close();
      else await worker?.close();
    },
    service,
    localLifecycle,
    async reopenService() {
      await service.close();
      service = makeService();
      services.push(service);
      route = createControlHandler(auth, control, groups, service);
      return service;
    },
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
  options: re<{
    scope?: TestScope;
    databasePath?: string;
    messageTexts?: string[];
  }> = {},
): Promise<BuilderReport> {
  const scope = options.scope ?? app.scope;
  const originalCount =
    scenario === "hundred-originals"
      ? 100
      : scenario.startsWith("two-originals")
        ? 2
        : 1;
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-upload-builder-"),
  );
  directories.push(directory);
  const contextPath = join(directory, "context.json");
  const reportPath = join(directory, "report.json");
  const goDirectory = join(directory, "go");
  mkdirSync(goDirectory);
  const goDatabasePath =
    options.databasePath ?? join(goDirectory, "localmatrix.sqlite");
  const goRequestPath = join(goDirectory, "request.json");
  const goTestBinary = join(goDirectory, "localmatrix.test");
  const localScope = {
    version: 1,
    controlOrigin: app.controlOrigin,
    actorId: scope.actorId,
    installationId: scope.installationId,
    registrationId: scope.registrationId,
    sourceLinkId: scope.sourceLinkId,
    ownerConnectionId: scope.ownerConnectionId,
    connectionId: scope.connectionGeneration,
    network: "whatsapp",
    accountId: scope.chat.accountId,
    linkEpoch: scope.linkEpoch,
    groupId: scope.groupId,
    portalId: scope.chat.conversationId,
    accessRevision: scope.accessRevision,
    ruleRevision: scope.ruleRevision,
    selectionMode: scope.selectionMode,
    assignmentId: scope.assignmentId,
    assignmentEpoch: scope.assignmentEpoch,
  };
  const goEnvironment = {
    ...process.env,
    GOCACHE: "/private/tmp/telephone-go-cache",
    GOPATH: "/private/tmp/telephone-gopath",
    GOTOOLCHAIN: "local",
    GOPROXY: "off",
  };
  const go = "/private/tmp/telephone-go-toolchain/go/bin/go";
  const goCwd = join(repository, "messenger/modules/connector-runtime/go");
  execFileSync(go, ["test", "-c", "-o", goTestBinary, "./localmatrix"], {
    cwd: goCwd,
    env: goEnvironment,
    stdio: "pipe",
  });
  const runGoFixture = (): void => {
    execFileSync(
      goTestBinary,
      ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"],
      {
        cwd: goCwd,
        env: { ...goEnvironment, OBSERVED_WORK_FIXTURE_REQUEST: goRequestPath },
        stdio: "pipe",
        timeout: 5_000,
      },
    );
  };
  writeFileSync(
    goRequestPath,
    JSON.stringify({
      mode: options.databasePath === undefined ? "prepare" : "prepare_existing",
      path: goDatabasePath,
      scope: localScope,
      memberCount: originalCount,
      messageTexts: options.messageTexts,
    }),
  );
  runGoFixture();
  const preparation = JSON.parse(
    readFileSync(goRequestPath + ".result", "utf8"),
  ).preparation;
  const dropPhase =
    scenario === "lost-lease"
      ? "lease"
      : scenario === "lost-ready_for_body"
        ? "ready_for_body"
        : scenario === "lost-received"
          ? "received"
          : scenario === "two-originals-lost-terminal-ready"
            ? "terminal_ready"
            : null;
  writeFileSync(
    contextPath,
    JSON.stringify({
      ca: app.ca,
      cookie: scope.cookie,
      sessionId: scope.sessionId,
      preparation,
      goDatabasePath,
      goRequestPath,
      goTestBinary,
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
          UPLOAD_GO_CWD: goCwd,
          UPLOAD_GO_ENV: JSON.stringify(goEnvironment),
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
    return {
      ...(JSON.parse(await Bun.file(reportPath).text()) as Omit<
        BuilderReport,
        "databasePath" | "fixtureDirectory"
      >),
      databasePath: goDatabasePath,
      fixtureDirectory: directory,
    };
  } finally {
    if (options.databasePath !== undefined)
      rmSync(directory, { recursive: true, force: true });
  }
}

async function prepareKnownUnresolvedUpload(
  app: re<Fixture>,
): Promise<{ batchId: string; bodySha256: string; report: BuilderReport }> {
  const report = await runUploadBuilder(app, "lost-terminal-ack");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "1",
  });
  expect(
    Number(
      readFileSync(
        join(app.directory, "synthetic-model-call-count.txt"),
        "utf8",
      ),
    ),
  ).toBe(2);
  const uploadResult = report.results[0];
  if (
    typeof uploadResult !== "object" ||
    uploadResult === null ||
    !("kind" in uploadResult) ||
    uploadResult.kind !== "received" ||
    !("batchId" in uploadResult) ||
    typeof uploadResult.batchId !== "string" ||
    !("bodySha256" in uploadResult) ||
    typeof uploadResult.bodySha256 !== "string"
  )
    throw new Error("Unresolved upload identity is missing");
  expect(
    report.nativeCalls.some(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toBe(false);
  expect(
    await app.control
      .selectFrom("batch_terminal_acceptances")
      .select(["acceptance_id"])
      .where("batch_id", "=", uploadResult.batchId)
      .execute(),
  ).toEqual([]);
  expect(
    await app.owner
      .selectFrom("extraction_attempts")
      .select(["state"])
      .execute(),
  ).toEqual([{ state: "known" }]);
  expect(
    await app.owner
      .selectFrom("classification_attempts")
      .select(["state"])
      .execute(),
  ).toEqual([{ state: "known" }]);
  expect(
    await app.owner
      .selectFrom("classification_receipts")
      .select(["replyable"])
      .execute(),
  ).toEqual([{ replyable: 1 }]);
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["attempt_id"])
      .execute(),
  ).toEqual([]);
  return {
    batchId: uploadResult.batchId,
    bodySha256: uploadResult.bodySha256,
    report,
  };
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
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-context-responder-"),
  );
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
  directories.push(directory);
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
    events.push("native:preparation-link");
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
  databasePath: string;
  fixtureDirectory: string;
  recovered?: { recorded: number; pending: number };
  recoveryAgain?: { recorded: number; pending: number };
  remaining?: unknown[];
}

function runGoStoreFixture(
  report: r<BuilderReport>,
  request: r<Record<string, unknown>>,
): unknown {
  const goDirectory = join(report.fixtureDirectory, "go");
  const requestPath = join(goDirectory, "request.json");
  writeFileSync(requestPath, JSON.stringify(request));
  execFileSync(
    join(goDirectory, "localmatrix.test"),
    ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"],
    {
      cwd: goDirectory,
      env: {
        ...process.env,
        OBSERVED_WORK_FIXTURE_REQUEST: requestPath,
      },
      stdio: "pipe",
      timeout: 5_000,
    },
  );
  return JSON.parse(readFileSync(requestPath + ".result", "utf8"));
}

const builderProgram = String.raw`
import { mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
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
let closeCurrentSocket;
let signalTerminalReady;
const terminalReady = new Promise((resolve) => {
  const timeout = setTimeout(resolve, 20_000);
  signalTerminalReady = () => {
    clearTimeout(timeout);
    resolve();
  };
});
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
const prep = context.preparation;
const common = (subsetAfter) => ({
  version: 1, connectionId: prep.connectionId, generation: prep.generation,
  scope: prep.scope, scopeId: prep.scopeId, windowId: prep.window.windowId,
  windowAfter: prep.window.afterSequence, windowThrough: prep.window.throughSequence,
  windowIdentityDigest: prep.window.identityDigest, subsetAfter,
});
let ackFailureInjected = false;
const native = {
  async readWhatsAppPreparationLink(connectionId, generation, accountId) {
    return JSON.stringify({
      version: 1,
      network: "whatsapp",
      connectionId,
      generation,
      accountId,
      linkEpoch: context.preparation.scope.linkEpoch,
    });
  },
  async readLocalContext(network, connectionId, generation, accountId, encodedQuery) {
    const query = JSON.parse(encodedQuery);
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: "context",
      path: context.goDatabasePath,
      scope: context.preparation.scope,
      query,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    const result = JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8")).result;
    events.push("native:context:" + result.kind + ":" + result.status + ":" + JSON.stringify(result.items?.map((item) => item.status)));
    return JSON.stringify(result);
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
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: context.preparation.window.count >= 2 ? "legacy_read" : "read",
      path: context.goDatabasePath, scope: receivedScope,
      generation, windowId: Number(windowId), subsetAfter: Number(subsetAfter),
      memberCount: context.preparation.window.count, transport,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    const output = JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8"));
    events.push("native:batch:" + output.upload.batchId);
    events.push("native:upload-result:" + JSON.stringify(output.upload));
    return JSON.stringify(output.upload);
  },
  async recordPaidChatUploadResult(connectionId, generation, encodedScope, batchId, sha, encodedTransport, encodedRecord) {
    nativeCalls.push({ method: "recordPaidChatUploadResult", args: [connectionId, generation,
      JSON.parse(encodedScope), batchId, sha, JSON.parse(encodedTransport), JSON.parse(encodedRecord)] });
    events.push("native:record:start");
    if (context.scenario === "two-originals-early-terminal-ready") await terminalReady;
    const scope = JSON.parse(encodedScope);
    const transport = JSON.parse(encodedTransport);
    const record = JSON.parse(encodedRecord);
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: "upload_result", path: context.goDatabasePath, scope, generation,
      batchId, bodySha256: sha, transport, uploadKind: record.kind,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    const saved = JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8"));
    if (saved.status !== "recorded") throw new Error("Native upload receipt was not saved");
    events.push("native:record:finish");
  },
  async listPendingPaidChatTerminals(connectionId, generation, controlOrigin, actorId, installationId, afterBatchId, limit) {
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: "pending_terminals", path: context.goDatabasePath,
      controlOrigin, actorId, installationId, afterBatchId, limit,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    const items = JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8"));
    events.push("native:pending-terminals:" + items.length);
    return JSON.stringify(items);
  },
  async readSavedPaidChatUpload(connectionId, generation, controlOrigin, actorId, installationId, batchId) {
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: "saved_upload", path: context.goDatabasePath,
      controlOrigin, actorId, installationId, batchId, generation,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    const output = JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8"));
    events.push("native:saved-upload:" + (output.saved?.kind ?? output.kind));
    if (output.saved === undefined)
      return JSON.stringify({
        version: 1, kind: output.kind, connectionId, generation, batchId,
        reason: output.reason,
      });
    return JSON.stringify(output.saved);
  },
  async recordPaidChatTerminal(connectionId, generation, origin, actorId, installationId, encodedLookup, encodedTerminal) {
    const lookup = JSON.parse(encodedLookup);
    const terminal = JSON.parse(encodedTerminal);
    nativeCalls.push({ method: "recordPaidChatTerminal", args: [connectionId, generation, origin, actorId, installationId, lookup, terminal] });
    if (context.scenario === "two-originals-close-during-terminal-ack") {
      events.push("native:terminal-ack-start");
      closeCurrentSocket?.();
      events.push("native:terminal-ack-socket-closed");
    }
    if (context.scenario === "lost-terminal-ack" || (context.scenario === "two-originals-lost-terminal-ack" && !ackFailureInjected)) {
      ackFailureInjected = true;
      events.push("native:terminal-ack-lost:" + lookup.batchId);
      throw new Error("Native terminal persistence interrupted");
    }
    writeFileSync(context.goRequestPath, JSON.stringify({
      mode: "terminal",
      path: context.goDatabasePath,
      scope: context.preparation.scope,
      lookup,
      terminal,
    }));
    execFileSync(context.goTestBinary, ["-test.run", "^TestObservedWorkPathFixture$", "-test.count=1"], {
      cwd: process.env.UPLOAD_GO_CWD,
      env: { ...JSON.parse(process.env.UPLOAD_GO_ENV), OBSERVED_WORK_FIXTURE_REQUEST: context.goRequestPath },
      stdio: "pipe",
      timeout: 5_000,
    });
    events.push("native:terminal:" + lookup.batchId + ":" + JSON.parse(readFileSync(context.goRequestPath + ".result", "utf8")).status);
  },
};

const realFetch = globalThis.fetch.bind(globalThis);
const tlsFetch = async (input, init = {}) => {
  const response = await realFetch(input, {
    ...init,
    tls: { ca: context.ca },
  });
  events.push("http:" + new URL(String(input)).pathname + ":" + response.status);
  return response;
};
globalThis.fetch = tlsFetch;
const trustedFetch = () => ({ fetch: tlsFetch });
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
  #index;
  constructor(url, _protocols, options) {
    connectedSockets += 1;
    this.#index = connectedSockets;
    this.#socket = new RealWebSocket(url, {
      headers: options.headers,
      tls: { ca: context.ca },
    });
    if (this.#index === 1) closeCurrentSocket = () => this.#socket.close();
    this.#socket.addEventListener("message", (event) => {
      const frame = typeof event.data === "string" ? JSON.parse(event.data) : null;
      events.push(frame === null ? "server:binary" : "server:" + frame.kind);
      if (frame?.kind === "terminal_ready") signalTerminalReady?.();
      if (!dropped && this.#index === 1 && frame?.kind === context.dropPhase) {
        dropped = true;
        this.#socket.close();
        return;
      }
      this.onmessage?.(event);
      if (this.#index === 1 && frame?.kind === "received" && context.scenario === "two-originals-foreign-terminal-ready") {
        this.onmessage?.({ data: JSON.stringify({
          kind: "terminal_ready",
          batchId: globalThis.crypto.randomUUID(), bodySha256: "0".repeat(64),
        }) });
      }
      if (this.#index === 1 && frame?.kind === "ready_for_body" && context.scenario === "two-originals-pre-received-terminal-ready") {
        this.onmessage?.({ data: JSON.stringify({
          kind: "terminal_ready",
          batchId: globalThis.crypto.randomUUID(), bodySha256: "0".repeat(64),
        }) });
      }
      if (this.#index === 1 && frame?.kind === "terminal_ready" && context.scenario === "two-originals-duplicate-terminal-ready") {
        events.push("test:duplicate-terminal_ready");
        this.onmessage?.(event);
      }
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
    } else events.push("client:binary:" + createHash("sha256").update(Buffer.from(value)).digest("hex") + ":" + Buffer.from(value).byteLength);
    this.#socket.send(value);
  }
  close() { this.#socket.close(); }
}
globalThis.WebSocket = NativeWebSocketTestAdapter;

const { recoverPaidChatTerminals, uploadPaidChat } = await import(ingestModule);
test("builder drives authenticated TLS and WSS upload", async () => {
  if (context.scenario === "recover-terminals") {
    const account = {
      connection: {
        version: 1,
        network: "whatsapp",
        connectionId: context.preparation.scope.connectionId,
        generation: context.preparation.scope.connectionId,
      },
      accountId: context.preparation.scope.accountId,
    };
    const recovered = await recoverPaidChatTerminals(
      { getCookie: async () => context.cookie },
      context.preparation.scope.controlOrigin,
      context.preparation.scope.actorId,
      account,
      new AbortController().signal,
      () => true,
    );
    const remaining = JSON.parse(
      await native.listPendingPaidChatTerminals(
        account.connection.connectionId,
        account.connection.generation,
        context.preparation.scope.controlOrigin,
        context.preparation.scope.actorId,
        context.preparation.scope.installationId,
        "",
        10,
      ),
    );
    const recoveryAgain = await recoverPaidChatTerminals(
      { getCookie: async () => context.cookie },
      context.preparation.scope.controlOrigin,
      context.preparation.scope.actorId,
      account,
      new AbortController().signal,
      () => true,
    );
    writeFileSync(
      reportPath,
      JSON.stringify({
        results: [], errors: [], connectedSockets: 0, socketsAfterFirst: 0,
        recovered, recoveryAgain, remaining, events, nativeCalls,
      }),
    );
    return;
  }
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

test("uploads and acknowledges every same-day Go Store observation", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("server:received");

  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  expect(batchEvent).toBeDefined();
  const batchId = batchEvent?.slice("native:batch:".length) ?? "";
  const uploadEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:upload-result:"),
  );
  expect(uploadEvent).toBeDefined();
  const upload = JSON.parse(
    uploadEvent?.slice("native:upload-result:".length) ?? "{}",
  );
  expect(upload.observationCount).toBe(2);
  const body = JSON.parse(upload.bodyJson);
  expect(body.observations).toHaveLength(2);
  expect(
    body.observations.map(
      (item: r<{ source: { messageId: string }; text: string }>) => [
        item.source.messageId,
        item.text,
      ],
    ),
  ).toEqual([
    ["ordinary-source-message", "ordinary source message"],
    ["ordinary-source-message-2", "ordinary source message 2"],
  ]);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("native:context:ids:ok:"),
    ),
  ).toHaveLength(2);
  expect(report.events).toContain("native:terminal:" + batchId + ":recorded");
  const snapshot = await app.owner
    .selectFrom("observed_snapshots")
    .select(["snapshot_id", "member_count"])
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  expect(snapshot.member_count).toBe(2);
  const proofs = await app.owner
    .selectFrom("observed_snapshot_context_proofs")
    .select(["member_index", "snapshot_id", "work_key", "proof_digest"])
    .where("batch_id", "=", batchId)
    .orderBy("member_index")
    .execute();
  expect(proofs).toHaveLength(2);
  expect(
    proofs.map((proof: r<(typeof proofs)[number]>) => proof.member_index),
  ).toEqual([0, 1]);
  expect(
    proofs.map((proof: r<(typeof proofs)[number]>) => proof.snapshot_id),
  ).toEqual([snapshot.snapshot_id, snapshot.snapshot_id]);
  expect(
    new Set(proofs.map((proof: r<(typeof proofs)[number]>) => proof.work_key))
      .size,
  ).toBe(2);
  const candidate = await app.owner
    .selectFrom("batch_terminals")
    .select(["candidate_id", "candidate_digest", "member_count"])
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  expect(candidate.member_count).toBe(2);
  expect(candidate.candidate_id).toBe(
    createHash("sha256")
      .update("telephone.batch-terminal-candidate.v2\0")
      .update(JSON.stringify([candidate.candidate_digest]))
      .digest("hex"),
  );
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);
  const workAttempts = await app.control
    .selectFrom("group_work_attempts")
    .select(["prompt_revision", "input_digest"])
    .where("group_id", "=", app.scope.groupId)
    .orderBy("reserved_at")
    .execute();
  expect(workAttempts).toHaveLength(2);
  expect(
    workAttempts.map(
      (attempt: r<(typeof workAttempts)[number]>) => attempt.prompt_revision,
    ),
  ).toEqual(["reply-suggestion-v3", "reply-suggestion-v3"]);
  expect(
    workAttempts.some(
      (attempt: r<(typeof workAttempts)[number]>) =>
        attempt.prompt_revision === "reply-suggestion-v2",
    ),
  ).toBe(false);
  expect(
    workAttempts
      .map((attempt: r<(typeof workAttempts)[number]>) => attempt.input_digest)
      .sort(),
  ).toEqual([...app.providerSuggestionRequestDigests].sort());
  const publications = await app.control
    .selectFrom("suggestion_publications")
    .select("prompt_revision")
    .orderBy("suggestion_id")
    .execute();
  expect(publications).toHaveLength(2);
  expect(
    publications.map(
      (publication: r<(typeof publications)[number]>) =>
        publication.prompt_revision,
    ),
  ).toEqual(["reply-suggestion-v3", "reply-suggestion-v3"]);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ).length,
  ).toBeLessThanOrEqual(2);
}, 120_000);

test("accepted terminal survives actual child replacement, service reopen, and successor reserve", async () => {
  const app = await fixture({ actualChildLifecycle: true });
  const modelCallsPath = join(app.directory, "synthetic-model-call-count.txt");
  const lifecycleOwner = app.localLifecycle;
  if (lifecycleOwner === null) throw new Error("Actual child owner is missing");
  const oldDirectories = lifecycleOwner.ownedDirectories();
  const oldReservationId = await reserveOverControl(app);
  const oldReservation = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("id", "=", oldReservationId)
    .executeTakeFirstOrThrow();
  expect(oldReservation.state).toBe("active");
  expect(oldReservation.worker_fence).not.toBeNull();

  const report = await runUploadBuilder(app, "two-originals");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  const batchId = batchEvent?.slice("native:batch:".length);
  if (batchId === undefined)
    throw new Error("Accepted upload batch is missing");
  const acceptance = await app.control
    .selectFrom("batch_terminal_acceptances")
    .selectAll()
    .where("owner_tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  const received = await app.owner
    .selectFrom("received_batches")
    .select(["window_id", "window_identity_digest", "body_sha256"])
    .where("tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  const lookup = LookupIngestTerminal.assert({
    registrationId: acceptance.registration_id,
    sourceLinkId: acceptance.source_link_id,
    ownerConnectionId: acceptance.owner_connection_id,
    localConnectionId: acceptance.local_connection_id,
    connectionGeneration: acceptance.connection_generation,
    linkEpoch: acceptance.link_epoch,
    batchId,
    windowId: received.window_id,
    windowIdentityDigest: received.window_identity_digest,
    bodySha256: received.body_sha256,
  });
  expect(
    await app.service.lookupIngestTerminal(
      app.scope.actorId,
      app.scope.sessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 2 });
  const acceptedModelCalls = Number(readFileSync(modelCallsPath, "utf8"));
  expect(acceptedModelCalls).toBeGreaterThan(0);

  const manager = new IngestRecycleManager(
    app.control,
    app.service,
    lifecycleOwner.lifecycle,
    rpcSecret,
  );
  const request = await app.service.requestReplacement(
    {
      reservationId: oldReservationId,
      tenantId: app.scope.actorId,
      resource,
      workerFence: oldReservation.worker_fence,
    },
    "completed",
  );
  expect(request.kind).toBe("requested");
  if (request.kind !== "requested")
    throw new Error("Replacement intent missing");
  expect(await manager.runReplacement(request.replacementId)).toEqual({
    kind: "complete",
  });
  expect(oldDirectories).toHaveLength(1);
  expect(existsSync(oldDirectories[0]!)).toBe(false);
  const retired = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("id", "=", oldReservationId)
    .executeTakeFirstOrThrow();
  expect(retired).toMatchObject({
    state: "retired",
    resource_payload: ingestResourceKey(resource),
  });

  await manager.close();
  const reopened = await app.reopenService();
  expect(
    await reopened.lookupIngestTerminal(
      app.scope.actorId,
      app.scope.sessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 2 });
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
  const successor = await reopened.reserve(
    app.scope.actorId,
    app.scope.sessionId,
    ReserveIngest.assert({
      ...app.scope.reservationInput,
      operationId: `reserve-successor-${crypto.randomUUID()}`,
    }),
  );
  if (successor.kind !== "reserved") {
    const slotState = await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "worker_id", "resource_generation"])
      .where("id", "=", resource.slotId)
      .executeTakeFirst();
    const reservationStates = await app.control
      .selectFrom("ingest_reservations")
      .select(["id", "state", "worker_fence"])
      .where("tenant_id", "=", app.scope.actorId)
      .execute();
    const phases = await app.control
      .selectFrom("ingest_replacements")
      .select([
        "reservation_id",
        "phase",
        "reason",
        "claim_id",
        "claim_expires_at",
      ])
      .where("tenant_id", "=", app.scope.actorId)
      .execute();
    throw new Error(
      `Successor reservation ${successor.kind}; slot=${JSON.stringify(slotState)}; reservations=${JSON.stringify(reservationStates)}; replacements=${JSON.stringify(phases)}`,
    );
  }
  expect(successor.reservationId).not.toBe(oldReservationId);
  expect(successor.resource).toMatchObject({
    slotId: resource.slotId,
    resourceGeneration: 2,
  });
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
  const rows = await app.control
    .selectFrom("ingest_reservations")
    .select(["id", "state", "resource_payload"])
    .where("tenant_id", "=", app.scope.actorId)
    .orderBy("created_at")
    .execute();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ id: oldReservationId, state: "retired" });
  expect(rows[1]).toMatchObject({
    id: successor.reservationId,
    state: "active",
  });
  const publishedDirectories = lifecycleOwner
    .ownedDirectories()
    .filter((path: r<string>) => existsSync(path));
  expect(publishedDirectories).toHaveLength(1);
  await manager.close();
  expect(existsSync(publishedDirectories[0]!)).toBe(true);
  await reopened.close();
  await lifecycleOwner.close();
  expect(existsSync(publishedDirectories[0]!)).toBe(false);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(acceptedModelCalls);
}, 120_000);

test("keeps known replyability before suggestion reservation for an unresolved upload", async () => {
  const interceptedKinds: string[] = [];
  const app = await fixture({
    actualChildLifecycle: true,
    beforeObservedWorkRequest: async (kind) => {
      if (kind !== "group_material" || interceptedKinds.length !== 0)
        return undefined;
      interceptedKinds.push(kind);
      return Response.json({ kind: "pending" });
    },
  });
  await prepareKnownUnresolvedUpload(app);
  expect(interceptedKinds).toEqual(["group_material"]);
}, 120_000);

test("continues the exact saved upload after clean replacement and acknowledges its original terminal", async () => {
  const groupMaterialRequests: string[] = [];
  const app = await fixture({
    actualChildLifecycle: true,
    beforeObservedWorkRequest: async (kind) => {
      if (kind === "group_material") {
        groupMaterialRequests.push(kind);
        return groupMaterialRequests.length === 1
          ? Response.json({ kind: "pending" })
          : undefined;
      }
      if (kind.startsWith("continue_")) groupMaterialRequests.push(kind);
      return undefined;
    },
  });
  const unresolved = await prepareKnownUnresolvedUpload(app);
  expect(groupMaterialRequests).toEqual(["group_material"]);
  const initialUploadEvent = unresolved.report.events.find((event: r<string>) =>
    event.startsWith("native:upload-result:"),
  );
  if (initialUploadEvent === undefined)
    throw new Error("Original native upload body is missing");
  const initialUpload = JSON.parse(
    initialUploadEvent.slice("native:upload-result:".length),
  ) as {
    batchId: string;
    bodyJson: string;
    bodySha256: string;
    bodyBytes: number;
    windowId: string;
    windowIdentityDigest: string;
    subsetAfter: string;
    subsetThrough: string;
  };
  const extractionAttemptsBefore = await app.owner
    .selectFrom("extraction_attempts")
    .selectAll()
    .execute();
  const classificationAttemptsBefore = await app.owner
    .selectFrom("classification_attempts")
    .selectAll()
    .execute();
  const savedRead = runGoStoreFixture(unresolved.report, {
    mode: "saved_upload",
    path: unresolved.report.databasePath,
    controlOrigin: app.controlOrigin,
    actorId: app.scope.actorId,
    installationId: app.scope.installationId,
    batchId: unresolved.batchId,
    generation: app.scope.connectionGeneration,
  }) as {
    evidenceBoundary: string;
    currentGeneration: string;
    saved: {
      kind: string;
      batchId: string;
      bodyJson: string;
      bodySha256: string;
      bodyBytes: number;
      windowId: string;
      windowIdentityDigest: string;
      subsetAfter: string;
      subsetThrough: string;
      originalGeneration: string;
      memberDigest: string;
      originalTransport: {
        reservationId: string;
        workerFence: number;
      };
      lookup: { batchId: string; bodySha256: string };
    };
  };
  expect(savedRead.evidenceBoundary).toBe("offline_store");
  expect(savedRead.currentGeneration).toBe(app.scope.connectionGeneration);
  expect(savedRead.saved).toMatchObject({
    kind: "saved_ready",
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
    subsetAfter: "0",
    subsetThrough: "1",
    lookup: {
      batchId: unresolved.batchId,
      bodySha256: unresolved.bodySha256,
    },
  });
  expect(savedRead.saved.bodyJson).toBe(initialUpload.bodyJson);
  expect(savedRead.saved.bodySha256).toBe(initialUpload.bodySha256);
  expect(savedRead.saved.bodyBytes).toBe(initialUpload.bodyBytes);
  expect(savedRead.saved.windowId).toBe(initialUpload.windowId);
  expect(savedRead.saved.windowIdentityDigest).toBe(
    initialUpload.windowIdentityDigest,
  );
  expect(savedRead.saved.subsetAfter).toBe(initialUpload.subsetAfter);
  expect(savedRead.saved.subsetThrough).toBe(initialUpload.subsetThrough);
  expect(savedRead.saved.memberDigest).toMatch(/^[0-9a-f]{64}$/);
  const savedBody = JSON.parse(savedRead.saved.bodyJson) as {
    version: number;
    connectionGeneration: string;
    observations: unknown[];
  };
  expect(savedBody.version).toBe(2);
  expect(savedBody.connectionGeneration).toBe(
    savedRead.saved.originalGeneration,
  );
  expect(savedBody.observations).toHaveLength(1);
  expect(Buffer.byteLength(savedRead.saved.bodyJson)).toBe(
    savedRead.saved.bodyBytes,
  );

  const lifecycleOwner = app.localLifecycle;
  if (lifecycleOwner === null)
    throw new Error("Actual child lifecycle owner is missing");
  const oldDirectories = lifecycleOwner.ownedDirectories();
  const oldReservations = await app.control
    .selectFrom("ingest_reservations")
    .selectAll()
    .where("tenant_id", "=", app.scope.actorId)
    .where("state", "=", "active")
    .execute();
  expect(oldReservations).toHaveLength(1);
  const oldReservation = oldReservations[0]!;
  if (oldReservation.worker_fence === null)
    throw new Error("Old upload reservation has no worker fence");
  const manager = new IngestRecycleManager(
    app.control,
    app.service,
    lifecycleOwner.lifecycle,
    rpcSecret,
  );
  const replacement = await app.service.requestReplacement(
    {
      reservationId: oldReservation.id,
      tenantId: app.scope.actorId,
      resource,
      workerFence: oldReservation.worker_fence,
    },
    "completed",
  );
  if (replacement.kind !== "requested")
    throw new Error("Old upload replacement was not requested");
  expect(await manager.runReplacement(replacement.replacementId)).toEqual({
    kind: "complete",
  });
  expect(oldDirectories).toHaveLength(1);
  expect(existsSync(oldDirectories[0]!)).toBe(false);
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select("state")
      .where("id", "=", oldReservation.id)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "retired" });
  await manager.close();
  const reopened = await app.reopenService();
  const freshScope = {
    ...app.scope,
    cookie: app.secondCookie,
    sessionId: app.secondSessionId,
  };
  const continued = await runUploadBuilder(app, "continue-saved-upload", {
    databasePath: unresolved.report.databasePath,
    scope: freshScope,
  });
  expect(continued.errors).toEqual([null]);
  expect(continued.results[0]).toMatchObject({
    kind: "saved_upload_committed",
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
    subsetThrough: "1",
  });
  expect(continued.events).toContain("native:saved-upload:saved_ready");
  expect(
    continued.events.some((event: r<string>) =>
      event.startsWith("client:continue_admitted_batch:"),
    ),
  ).toBe(true);
  expect(continued.events).toContain("server:ready_for_saved_body");
  expect(continued.events).toContain(
    `client:binary:${savedRead.saved.bodySha256}:${savedRead.saved.bodyBytes}`,
  );
  expect(groupMaterialRequests).toContain("group_material");
  expect(
    groupMaterialRequests.some((kind: r<string>) =>
      kind.startsWith("continue_"),
    ),
  ).toBe(true);
  expect(continued.connectedSockets).toBe(2);
  expect(continued.events).toContain("server:context_connected");
  expect(continued.events).toContain("client:context_ready");
  expect(
    Number(
      readFileSync(
        join(app.directory, "synthetic-model-call-count.txt"),
        "utf8",
      ),
    ),
  ).toBe(3);
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["attempt_id"])
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select(["id", "group_id", "target_key"])
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner.selectFrom("extraction_attempts").selectAll().execute(),
  ).toEqual(extractionAttemptsBefore);
  expect(
    await app.owner.selectFrom("classification_attempts").selectAll().execute(),
  ).toEqual(classificationAttemptsBefore);
  const continuationSockets = await app.owner
    .selectFrom("received_batch_continuation_sockets")
    .select(["continuation_id", "grant_id", "socket_id"])
    .execute();
  const continuations = await app.owner
    .selectFrom("received_batch_continuations")
    .select([
      "continuation_id",
      "batch_id",
      "body_sha256",
      "window_identity_digest",
      "reservation_id",
      "original_worker_fence",
      "execution_reservation_id",
      "execution_worker_fence",
    ])
    .execute();
  const continuationProofs = await app.owner
    .selectFrom("received_batch_continuation_context_proofs")
    .select(["continuation_id", "grant_id", "socket_id", "proof_digest"])
    .execute();
  expect(continuationSockets).toHaveLength(1);
  expect(continuations).toHaveLength(1);
  expect(continuations[0]).toMatchObject({
    continuation_id: continuationSockets[0]?.continuation_id,
    batch_id: unresolved.batchId,
    body_sha256: savedRead.saved.bodySha256,
    window_identity_digest: savedRead.saved.windowIdentityDigest,
    reservation_id: savedRead.saved.originalTransport.reservationId,
  });
  const continuedRead = continued.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  if (continuedRead === undefined)
    throw new Error("Continuation did not read the new reservation upload");
  const newTransport = continuedRead.args[5] as {
    sessionId: string;
    reservationId: string;
    workerFence: number;
  };
  expect(newTransport).toMatchObject({ sessionId: app.secondSessionId });
  expect(newTransport.reservationId).not.toBe(
    savedRead.saved.originalTransport.reservationId,
  );
  expect(newTransport.workerFence).toBeGreaterThan(
    savedRead.saved.originalTransport.workerFence,
  );
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual({
    state: "active",
    resource_generation: resource.resourceGeneration + 1,
  });
  expect(continuations[0]?.execution_reservation_id).toBe(
    newTransport.reservationId,
  );
  expect(continuations[0]?.execution_worker_fence).toBe(
    newTransport.workerFence,
  );
  expect(continuationProofs).toHaveLength(1);
  expect(continuationProofs[0]).toMatchObject({
    continuation_id: continuationSockets[0]?.continuation_id,
    grant_id: continuationSockets[0]?.grant_id,
    socket_id: continuationSockets[0]?.socket_id,
  });
  expect(continuationProofs[0]?.proof_digest).toMatch(/^[0-9a-f]{64}$/);
  const terminalAcks = continued.nativeCalls.filter(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "recordPaidChatTerminal",
  );
  expect(terminalAcks).toHaveLength(1);
  const ackLookup = terminalAcks[0]?.args[5];
  const ackTerminal = terminalAcks[0]?.args[6];
  expect(ackLookup).toMatchObject({
    batchId: unresolved.batchId,
    bodySha256: unresolved.bodySha256,
  });
  expect(ackTerminal).toMatchObject({ kind: "committed" });
  const acceptance = await app.control
    .selectFrom("batch_terminal_acceptances")
    .selectAll()
    .where("owner_tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", unresolved.batchId)
    .executeTakeFirstOrThrow();
  const received = await app.owner
    .selectFrom("received_batches")
    .select(["window_id", "window_identity_digest", "body_sha256"])
    .where("tenant_id", "=", app.scope.actorId)
    .where("batch_id", "=", unresolved.batchId)
    .executeTakeFirstOrThrow();
  expect(received.body_sha256).toBe(savedRead.saved.bodySha256);
  const lookup = LookupIngestTerminal.assert({
    registrationId: acceptance.registration_id,
    sourceLinkId: acceptance.source_link_id,
    ownerConnectionId: acceptance.owner_connection_id,
    localConnectionId: acceptance.local_connection_id,
    connectionGeneration: acceptance.connection_generation,
    linkEpoch: acceptance.link_epoch,
    batchId: unresolved.batchId,
    windowId: received.window_id,
    windowIdentityDigest: received.window_identity_digest,
    bodySha256: received.body_sha256,
  });
  expect(
    await reopened.lookupIngestTerminal(
      app.scope.actorId,
      app.secondSessionId,
      lookup,
    ),
  ).toMatchObject({ kind: "committed", observationCount: 1 });
  const tenantRegistry = await app.control
    .selectFrom("tenants")
    .select("database_name")
    .where("tenant_id", "=", app.scope.actorId)
    .executeTakeFirstOrThrow();
  await expect(
    app.owner.transaction().execute((trx: wr<Transaction<TenantSchema>>) =>
      readPlannedLocalBatchEvidence(trx, {
        tenantId: app.scope.actorId,
        databaseName: tenantRegistry.database_name,
        batchId: unresolved.batchId,
        bodySha256: unresolved.bodySha256,
      }),
    ),
  ).rejects.toThrow("Plan060 unresolved batch already has terminal evidence");
}, 180_000);

async function preparePlannedLocalUpgrade() {
  const interceptedKinds: string[] = [];
  const app = await fixture({
    skipWorkerStartup: true,
    separateTlsLeaves: true,
    resourceGeneration: 4,
    beforeObservedWorkRequest: async (kind) => {
      if (kind !== "group_material" || interceptedKinds.length !== 0)
        return undefined;
      interceptedKinds.push(kind);
      return Response.json({ kind: "pending" });
    },
  });
  const initialResource = IngestResource.assert({
    ...resource,
    resourceGeneration: 4,
  });
  const workerResourcesRoot = join(app.directory, "worker-resources");
  const journalPath = join(app.directory, "synthetic-provider-journal.jsonl");
  const modeMarkerPath = join(app.directory, "synthetic-provider-mode.marker");
  const modelCallsPath = join(app.directory, "synthetic-model-call-count.txt");
  const journalContents = Buffer.from(
    '{"kind":"known"}\n{"kind":"known"}\n',
    "utf8",
  );
  const modeMarkerContents = Buffer.from("synthetic-provider-disabled\n");
  writeFileSync(journalPath, journalContents, { mode: 0o600 });
  writeFileSync(modeMarkerPath, modeMarkerContents, { mode: 0o600 });
  writeFileSync(modelCallsPath, "0", { mode: 0o600 });
  const journalBefore = lstatSync(journalPath);
  const modeMarkerBefore = lstatSync(modeMarkerPath);
  const journalPrefixSha256 = createHash("sha256")
    .update(journalContents)
    .digest("hex");
  const modeMarkerSha256 = createHash("sha256")
    .update(modeMarkerContents)
    .digest("hex");
  const lifecycleParent = await startPlannedLocalUpgradeParent({
    sessionId: crypto.randomUUID().replaceAll("-", ""),
    workerResourcesRoot,
    config: {
      authorityId: "synthetic-test-lifecycle-authority",
      controlOrigin: app.controlOrigin,
      controlCa: app.ca,
      credentialSecret: rpcSecret,
      modelCallsPath,
      oldWorkerOrigin: app.workerOrigin,
      rootDirectory: workerResourcesRoot,
      tlsCertPath: app.workerTlsCertPath,
      tlsKeyPath: app.workerTlsKeyPath,
      controlTlsLeafDerSha256: app.controlTlsLeafDerSha256,
      wssPath: "/upload",
    },
  });
  plannedUpgradeParents.push(lifecycleParent);
  await within(
    lifecycleParent.startOldWorker(initialResource),
    "planned local old worker JSONL startup",
    100_000,
  );
  const manager = new IngestRecycleManager(
    app.control,
    app.service,
    lifecycleParent.lifecycle,
    rpcSecret,
  );

  const unresolved = await prepareKnownUnresolvedUpload(app);
  expect(interceptedKinds).toEqual(["group_material"]);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(2);

  const pendingReplacement = await app.control
    .selectFrom("ingest_replacements")
    .select(["id", "phase"])
    .where("tenant_id", "=", app.scope.actorId)
    .executeTakeFirst();
  if (pendingReplacement?.phase === "fencing")
    void manager.runReplacement(pendingReplacement.id).catch(() => {});

  const replacementDeadline = Date.now() + 180_000;
  let slot = await app.control
    .selectFrom("ingest_worker_slots")
    .selectAll()
    .where("id", "=", resource.slotId)
    .executeTakeFirstOrThrow();
  let reservationStates: string[] = [];
  let replacementPhases: string[] = [];
  while (Date.now() < replacementDeadline) {
    slot = await app.control
      .selectFrom("ingest_worker_slots")
      .selectAll()
      .where("id", "=", resource.slotId)
      .executeTakeFirstOrThrow();
    reservationStates = (
      await app.control
        .selectFrom("ingest_reservations")
        .select(["state"])
        .where("tenant_id", "=", app.scope.actorId)
        .execute()
    ).map((row: r<{ state: string }>) => row.state);
    replacementPhases = (
      await app.control
        .selectFrom("ingest_replacements")
        .select(["phase"])
        .where("tenant_id", "=", app.scope.actorId)
        .execute()
    ).map((row: r<{ phase: string }>) => row.phase);
    if (
      slot.state === "available" &&
      slot.resource_generation === initialResource.resourceGeneration + 1 &&
      reservationStates.length === 1 &&
      reservationStates[0] === "retired" &&
      replacementPhases.length === 1 &&
      replacementPhases[0] === "complete"
    )
      break;
    await delay(250);
  }
  if (
    slot.state !== "available" ||
    slot.resource_generation !== initialResource.resourceGeneration + 1 ||
    reservationStates.length !== 1 ||
    reservationStates[0] !== "retired" ||
    replacementPhases.length !== 1 ||
    replacementPhases[0] !== "complete"
  ) {
    const replacement = await app.control
      .selectFrom("ingest_replacements")
      .select([
        "phase",
        "failure_code",
        "tenant_terminal_generation",
        "destroy_dispatched_at",
        "destroy_verified_at",
        "create_dispatched_at",
        "candidate_creation_receipt_id",
        "candidate_clean_receipt_id",
        "candidate_verification_digest",
        "claim_expires_at",
      ])
      .where("tenant_id", "=", app.scope.actorId)
      .executeTakeFirst();
    throw new Error(
      `Natural replacement did not complete: ${JSON.stringify({
        slotState: slot.state,
        resourceGeneration: slot.resource_generation,
        reservationStates,
        replacement,
      })}`,
    );
  }
  expect(slot.state).toBe("available");
  expect(slot.resource_generation).toBe(initialResource.resourceGeneration + 1);
  expect(reservationStates).toEqual(["retired"]);
  expect(replacementPhases).toEqual(["complete"]);

  const oldResource = IngestResource.assert({
    slotId: slot.id,
    workerId: slot.worker_id,
    machineId: slot.machine_id,
    volumeId: slot.volume_id,
    resourceGeneration: slot.resource_generation,
  });
  const registry = await app.control
    .selectFrom("tenants as tenant")
    .innerJoin(
      "tenant_operations as operation",
      "operation.tenant_id",
      "tenant.tenant_id",
    )
    .selectAll("operation")
    .select(["tenant.database_name", "tenant.ready", "tenant.schema_version"])
    .where("tenant.tenant_id", "=", app.scope.actorId)
    .executeTakeFirstOrThrow();
  expect(registry.ready).toBe(1);
  const ownerEvidence = await app.owner
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      readPlannedLocalBatchEvidence(trx, {
        tenantId: app.scope.actorId,
        databaseName: registry.database_name,
        batchId: unresolved.batchId,
        bodySha256: unresolved.bodySha256,
      }),
    );
  const acceptances = await app.control
    .selectFrom("batch_terminal_acceptances")
    .select(["acceptance_id"])
    .where("owner_tenant_id", "=", app.scope.actorId)
    .where("database_name", "=", registry.database_name)
    .orderBy("acceptance_id")
    .execute();
  expect(acceptances).toEqual([]);

  await manager.close();
  await app.service.close();
  const parentExit = await lifecycleParent.stopAndWait();
  expect(parentExit).toEqual({
    exitCode: 0,
    ownerRootAbsent: true,
    stopReplyValid: true,
  });
  expect(existsSync(workerResourcesRoot)).toBe(false);
  expect(lstatSync(journalPath)).toMatchObject({
    dev: journalBefore.dev,
    ino: journalBefore.ino,
    size: journalBefore.size,
  });
  expect(
    createHash("sha256").update(readFileSync(journalPath)).digest("hex"),
  ).toBe(journalPrefixSha256);
  expect(
    createHash("sha256").update(readFileSync(modeMarkerPath)).digest("hex"),
  ).toBe(modeMarkerSha256);
  await app.reopenService();

  const ownerRegistryDigest = createHash("sha256")
    .update(JSON.stringify(registry))
    .digest("hex");
  const journalAfter = lstatSync(journalPath);
  const runId = crypto.randomUUID().replaceAll("-", "");
  const identityBinding = JSON.stringify({
    runId,
    sessionId: lifecycleParent.sessionId,
    oldResourcePayload: ingestResourceKey(oldResource),
    unresolvedBatchId: unresolved.batchId,
    unresolvedBatchBodySha256: unresolved.bodySha256,
    unresolvedBatchEvidenceSha256: plannedLocalEvidenceSha256(
      ownerEvidence.projection,
    ),
    journalDevice: journalAfter.dev,
    journalInode: journalAfter.ino,
    journalPrefixSha256,
    modeMarkerSha256,
  });
  const handoffSha256 = createHash("sha256")
    .update(identityBinding)
    .digest("hex");
  const handoff: PlannedLocalUpgradeHandoff = {
    version: 1,
    runId,
    parentSessionId: lifecycleParent.sessionId,
    parentExitCode: 0,
    ownerCloseCompleted: true,
    ownerRootPath: workerResourcesRoot,
    journalPath,
    modeMarkerPath,
    ownerRootAbsent: true,
    actorId: app.scope.actorId,
    groupId: app.scope.groupId,
    tenantId: app.scope.actorId,
    ownerDatabaseName: registry.database_name,
    oldResourcePayload: ingestResourceKey(oldResource),
    oldWorkerOrigin: slot.worker_origin,
    controlOrigin: app.controlOrigin,
    oldWssPath: slot.wss_path,
    oldLifecycleAuthorityId: slot.lifecycle_authority_id,
    oldCredentialDigest: slot.credential_digest,
    oldCleanReceiptId: slot.clean_receipt_id,
    oldVerifiedAt: slot.verified_at,
    oldOwnerRegistryDigest: ownerRegistryDigest,
    newOwnerRegistryDigest: ownerRegistryDigest,
    unresolvedBatchId: unresolved.batchId,
    unresolvedBatchBodySha256: unresolved.bodySha256,
    unresolvedBatchEvidenceSha256: plannedLocalEvidenceSha256(
      ownerEvidence.projection,
    ),
    unresolvedBatchTerminalAbsent: true,
    historicalControlAcceptanceIds: [],
    historicalControlAcceptanceBindingsSha256: plannedLocalEvidenceSha256([]),
    tlsCaDerSha256: createHash("sha256")
      .update(new X509Certificate(app.ca).raw)
      .digest("hex"),
    controlTlsLeafDerSha256: app.controlTlsLeafDerSha256,
    workerTlsLeafDerSha256: app.workerTlsLeafDerSha256,
    journalDevice: journalAfter.dev,
    journalInode: journalAfter.ino,
    journalByteLength: journalAfter.size,
    journalPrefixSha256,
    modeMarkerSha256,
    knownCalls: 2,
    unknownCalls: 0,
    inFlightCalls: 0,
    remainingCalls: 10,
    providerCallCap: 12,
    handoffSha256,
    claimSha256: createHash("sha256")
      .update(`${runId}:${handoffSha256}`)
      .digest("hex"),
  };
  const successorOwner = createLocalIngestWorkerLifecycle({
    authorityId: `synthetic-successor-${crypto.randomUUID().replaceAll("-", "")}`,
    controlOrigin: app.controlOrigin,
    controlCa: app.ca,
    credentialSecret: rpcSecret,
    controlTlsLeafDerSha256: app.controlTlsLeafDerSha256,
    oldWorkerOrigin: slot.worker_origin,
    rootDirectory: workerResourcesRoot,
    tlsCertPath: app.workerTlsCertPath,
    tlsKeyPath: app.workerTlsKeyPath,
    wssPath: slot.wss_path,
  });
  plannedUpgradeSuccessorOwners.push(successorOwner);
  const coordinator = createPlannedLocalSlotUpgradeCoordinator(
    app.control,
    app.owner,
    successorOwner,
  );
  const firstStage = ownerEvidence.stageBindings[0];
  if (firstStage === undefined)
    throw new Error("Known unresolved upload has no stage admission");
  const admission = await app.control
    .selectFrom("ingest_stage_admissions")
    .selectAll()
    .where("id", "=", firstStage.claimId)
    .executeTakeFirstOrThrow();
  const grant = IngestSocketGrant.assert(JSON.parse(admission.grant_payload));
  const declaration = StageDeclaration.assert(
    JSON.parse(admission.declaration_payload),
  );
  const staleControlPayloads = [
    {
      field: "grant_payload" as const,
      original: admission.grant_payload,
      changed: JSON.stringify({
        ...grant,
        socketId: `${grant.socketId}-changed`,
      }),
    },
    {
      field: "declaration_payload" as const,
      original: admission.declaration_payload,
      changed: JSON.stringify({
        ...declaration,
        operationId: `${declaration.operationId}-changed`,
      }),
    },
  ];
  for (const variant of staleControlPayloads) {
    await app.control
      .updateTable("ingest_stage_admissions")
      .set({ [variant.field]: variant.changed })
      .where("id", "=", admission.id)
      .execute();
    await expect(coordinator.begin(handoff)).rejects.toThrow();
    expect(
      await app.control
        .selectFrom("ingest_worker_slots")
        .select(["state", "resource_generation"])
        .where("id", "=", slot.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "available", resource_generation: 5 });
    expect(
      await app.control
        .selectFrom("planned_local_slot_upgrades")
        .select(["upgrade_id"])
        .where("slot_id", "=", slot.id)
        .execute(),
    ).toEqual([]);
    await app.control
      .updateTable("ingest_stage_admissions")
      .set({ [variant.field]: variant.original })
      .where("id", "=", admission.id)
      .execute();
    const restoredAdmission = await app.control
      .selectFrom("ingest_stage_admissions")
      .select([variant.field])
      .where("id", "=", admission.id)
      .executeTakeFirstOrThrow();
    expect(restoredAdmission[variant.field]).toBe(variant.original);
  }
  return {
    app,
    interceptedKinds,
    initialResource,
    workerResourcesRoot,
    journalPath,
    modeMarkerPath,
    modelCallsPath,
    journalContents,
    journalBefore,
    modeMarkerBefore,
    journalPrefixSha256,
    modeMarkerContents,
    modeMarkerSha256,
    lifecycleParent,
    unresolved,
    slot,
    registry,
    oldResource,
    handoff,
    successorOwner,
    coordinator,
  };
}

async function reopenPlannedUpgradeDatabases(
  app: wr<Fixture>,
  databaseName: r<string>,
): Promise<{
  control: Kysely<ControlSchema>;
  owner: Kysely<TenantSchema>;
}> {
  const controlIndex = controls.indexOf(app.control);
  const ownerIndex = owners.indexOf(app.owner);
  if (controlIndex < 0 || ownerIndex < 0)
    throw new Error("Planned upgrade databases are not fixture-owned");
  controls.splice(controlIndex, 1);
  owners.splice(ownerIndex, 1);
  await app.control.destroy();
  await app.owner.destroy();
  const control = await openControlDatabase(
    `file:${join(app.directory, "control.db")}`,
  );
  controls.push(control);
  const owner = await openTenantDatabase(
    `file:${join(app.directory, `${databaseName}.db`)}`,
  );
  owners.push(owner);
  for (const db of [control, owner]) {
    const integrity = await sql<{
      integrity_check: string;
    }>`PRAGMA integrity_check`.execute(db);
    expect(
      integrity.rows.map(
        (row: r<{ integrity_check: string }>) => row.integrity_check,
      ),
    ).toEqual(["ok"]);
    const foreignKeys = await sql<{
      table: string;
    }>`PRAGMA foreign_key_check`.execute(db);
    expect(foreignKeys.rows).toEqual([]);
  }
  return { control, owner };
}

type PlannedUpgradeLossPhase =
  "slot_quarantined" | "candidate_created" | "candidate_verified" | "published";

async function runPlannedUpgradeCoordinatorLoss(
  cut: r<PlannedUpgradeLossPhase>,
): Promise<void> {
  const prepared = await preparePlannedLocalUpgrade();
  const {
    app,
    workerResourcesRoot,
    journalPath,
    modeMarkerPath,
    modelCallsPath,
    journalContents,
    journalBefore,
    modeMarkerContents,
    modeMarkerBefore,
    journalPrefixSha256,
    modeMarkerSha256,
    unresolved,
    slot,
    registry,
    oldResource,
    handoff,
    successorOwner,
  } = prepared;
  const coordinatorProcess = await startPlannedLocalUpgradeCoordinatorProcess({
    controlDatabaseUrl: `file:${join(app.directory, "control.db")}`,
    tenantDatabaseUrl: `file:${join(app.directory, `${registry.database_name}.db`)}`,
    handoff,
    owner: successorOwner,
  });
  let processKilled = false;
  let upgradeId = "";
  let candidate: PlannedLocalWorkerCreatedCandidate | null = null;
  try {
    const begun = await coordinatorProcess.begin();
    expect(begun.phase).toBe("slot_quarantined");
    upgradeId = begun.upgradeId;
    if (cut !== "slot_quarantined") {
      const created = await coordinatorProcess.createAndRecordCandidate();
      expect(created.phase).toBe("candidate_created");
      candidate = created.candidate;
    }
    if (cut === "candidate_verified" || cut === "published") {
      expect((await coordinatorProcess.verifyCandidate()).phase).toBe(
        "candidate_verified",
      );
    }
    if (cut === "published")
      expect((await coordinatorProcess.publish()).phase).toBe("published");
    const exitCode = await coordinatorProcess.killAndWait();
    processKilled = true;
    expect(exitCode).not.toBe(0);
  } finally {
    if (!processKilled) await coordinatorProcess.killAndWait();
  }
  expect(upgradeId).not.toBe("");

  const expectedSlot =
    cut === "published"
      ? { state: "available" as const, resource_generation: 6 }
      : { state: "quarantined" as const, resource_generation: 5 };
  const ownedDirectories = successorOwner.ownedDirectories();
  if (cut === "slot_quarantined") {
    expect(ownedDirectories).toEqual([]);
    expect(existsSync(workerResourcesRoot)).toBe(false);
  } else {
    if (candidate === null)
      throw new Error("Candidate creation ACK omitted its candidate");
    expect(ownedDirectories.length).toBeGreaterThan(0);
    for (const directory of ownedDirectories)
      expect(existsSync(directory)).toBe(true);
    const verifiedAfterLoss = await successorOwner.verifyUnreservedSuccessor(
      candidate.resource,
      candidate,
    );
    expect(verifiedAfterLoss.resourcePayload).toBe(candidate.resourcePayload);
    expect(verifiedAfterLoss.workerOrigin).toBe(candidate.workerOrigin);
  }

  const { control, owner } = await reopenPlannedUpgradeDatabases(
    app,
    registry.database_name,
  );
  const slotAfterLoss = await control
    .selectFrom("ingest_worker_slots")
    .selectAll()
    .where("id", "=", oldResource.slotId)
    .executeTakeFirstOrThrow();
  const slotResourcePayload = ingestResourceKey(
    IngestResource.assert({
      slotId: slotAfterLoss.id,
      workerId: slotAfterLoss.worker_id,
      machineId: slotAfterLoss.machine_id,
      volumeId: slotAfterLoss.volume_id,
      resourceGeneration: slotAfterLoss.resource_generation,
    }),
  );
  expect({
    state: slotAfterLoss.state,
    resource_generation: slotAfterLoss.resource_generation,
  }).toEqual(expectedSlot);

  const upgrade = await control
    .selectFrom("planned_local_slot_upgrades")
    .selectAll()
    .where("upgrade_id", "=", upgradeId)
    .executeTakeFirstOrThrow();
  expect(upgrade.phase).toBe(cut);
  expect(upgrade.published_at !== null).toBe(cut === "published");
  expect(upgrade.old_resource_payload).toBe(handoff.oldResourcePayload);
  expect(upgrade.unresolved_batch_id).toBe(unresolved.batchId);
  expect(upgrade.unresolved_batch_body_sha256).toBe(unresolved.bodySha256);
  expect(upgrade.unresolved_batch_evidence_sha256).toBe(
    handoff.unresolvedBatchEvidenceSha256,
  );
  expect(upgrade.historical_acceptance_count).toBe(0);
  expect(upgrade.historical_acceptance_ids_payload).toBe("[]");
  if (cut === "published") {
    if (
      upgrade.candidate_resource_payload === null ||
      upgrade.candidate_worker_origin === null ||
      upgrade.candidate_wss_path === null ||
      upgrade.candidate_lifecycle_authority_id === null ||
      upgrade.candidate_credential_digest === null ||
      upgrade.candidate_clean_receipt_id === null ||
      upgrade.candidate_verified_at === null
    )
      throw new Error("Published upgrade is missing its verified candidate");
    expect([slotResourcePayload]).toEqual([upgrade.candidate_resource_payload]);
    expect([
      slotAfterLoss.worker_origin,
      slotAfterLoss.wss_path,
      slotAfterLoss.lifecycle_authority_id,
      slotAfterLoss.credential_digest,
      slotAfterLoss.clean_receipt_id,
      slotAfterLoss.verified_at,
    ]).toEqual([
      upgrade.candidate_worker_origin,
      upgrade.candidate_wss_path,
      upgrade.candidate_lifecycle_authority_id,
      upgrade.candidate_credential_digest,
      upgrade.candidate_clean_receipt_id,
      upgrade.candidate_verified_at,
    ]);
  } else {
    expect([slotResourcePayload]).toEqual([handoff.oldResourcePayload]);
    expect(slotAfterLoss.worker_origin).toBe(handoff.oldWorkerOrigin);
    expect(slotAfterLoss.wss_path).toBe(handoff.oldWssPath);
    expect(slotAfterLoss.lifecycle_authority_id).toBe(
      handoff.oldLifecycleAuthorityId,
    );
    expect(slotAfterLoss.credential_digest).toBe(handoff.oldCredentialDigest);
    expect(slotAfterLoss.clean_receipt_id).toBe(handoff.oldCleanReceiptId);
    expect(slotAfterLoss.verified_at).toBe(handoff.oldVerifiedAt);
  }
  if (cut === "slot_quarantined") {
    expect(upgrade.candidate_resource_payload).toBeNull();
    expect(upgrade.candidate_creation_receipt_id).toBeNull();
  } else {
    expect(upgrade.candidate_resource_payload).not.toBeNull();
    expect(upgrade.candidate_creation_receipt_id).not.toBeNull();
  }
  expect(upgrade.candidate_clean_receipt_id !== null).toBe(
    cut === "candidate_verified" || cut === "published",
  );

  const batchEvidence = await owner
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      readPlannedLocalBatchEvidence(trx, {
        tenantId: handoff.tenantId,
        databaseName: handoff.ownerDatabaseName,
        batchId: handoff.unresolvedBatchId,
        bodySha256: handoff.unresolvedBatchBodySha256,
      }),
    );
  expect(plannedLocalEvidenceSha256(batchEvidence.projection)).toBe(
    handoff.unresolvedBatchEvidenceSha256,
  );
  expect(
    await control
      .selectFrom("batch_terminal_acceptances")
      .select(["acceptance_id"])
      .where("owner_tenant_id", "=", handoff.tenantId)
      .where("database_name", "=", handoff.ownerDatabaseName)
      .execute(),
  ).toEqual([]);
  expect(
    await control
      .selectFrom("group_work_attempts")
      .select(["attempt_id"])
      .where("owner_tenant_id", "=", handoff.tenantId)
      .execute(),
  ).toEqual([]);
  expect(
    await control
      .selectFrom("group_suggestions")
      .select(["id"])
      .where("group_id", "=", handoff.groupId)
      .execute(),
  ).toEqual([]);
  expect(
    await control
      .selectFrom("ingest_reservations")
      .select(["id"])
      .where("tenant_id", "=", handoff.tenantId)
      .where("state", "in", ["reserving", "active", "quarantined"])
      .execute(),
  ).toEqual([]);

  const journalAfter = lstatSync(journalPath);
  expect({
    dev: journalAfter.dev,
    ino: journalAfter.ino,
    size: journalAfter.size,
    mode: journalAfter.mode & 0o777,
  }).toEqual({
    dev: journalBefore.dev,
    ino: journalBefore.ino,
    size: journalBefore.size,
    mode: journalBefore.mode & 0o777,
  });
  expect(readFileSync(journalPath)).toEqual(journalContents);
  expect(
    createHash("sha256").update(readFileSync(journalPath)).digest("hex"),
  ).toBe(journalPrefixSha256);
  const modeMarkerAfter = lstatSync(modeMarkerPath);
  expect(modeMarkerAfter.mode & 0o777).toBe(modeMarkerBefore.mode & 0o777);
  expect(readFileSync(modeMarkerPath)).toEqual(modeMarkerContents);
  expect(
    createHash("sha256").update(readFileSync(modeMarkerPath)).digest("hex"),
  ).toBe(modeMarkerSha256);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(2);

  let ownerCalls = 0;
  const refusingOwner = {
    async startUnreservedSuccessor() {
      ownerCalls += 1;
      throw new Error("Unexpected owner call");
    },
    async verifyUnreservedSuccessor() {
      ownerCalls += 1;
      throw new Error("Unexpected owner call");
    },
  };
  const freshCoordinator = createPlannedLocalSlotUpgradeCoordinator(
    control,
    owner,
    refusingOwner,
  );
  await expect(freshCoordinator.begin(handoff)).rejects.toThrow();
  await expect(
    freshCoordinator.createAndRecordCandidate(upgradeId),
  ).rejects.toThrow("Planned upgrade is not owned by this coordinator");
  await expect(freshCoordinator.verifyCandidate(upgradeId)).rejects.toThrow(
    "Planned upgrade is not owned by this coordinator",
  );
  await expect(freshCoordinator.publish(upgradeId)).rejects.toThrow(
    "Planned upgrade is not owned by this coordinator",
  );
  expect(ownerCalls).toBe(0);
  expect(
    await control
      .selectFrom("planned_local_slot_upgrades")
      .select(["phase", "published_at"])
      .where("upgrade_id", "=", upgradeId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    phase: cut,
    published_at: cut === "published" ? expect.any(String) : null,
  });
  expect(
    await control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", oldResource.slotId)
      .executeTakeFirstOrThrow(),
  ).toEqual(expectedSlot);

  await successorOwner.close();
  const ownerIndex = plannedUpgradeSuccessorOwners.indexOf(successorOwner);
  if (ownerIndex < 0) throw new Error("Successor owner is not fixture-owned");
  plannedUpgradeSuccessorOwners.splice(ownerIndex, 1);
  for (const directory of ownedDirectories)
    expect(existsSync(directory)).toBe(false);
  expect(
    await control
      .selectFrom("planned_local_slot_upgrades")
      .select(["phase", "published_at"])
      .where("upgrade_id", "=", upgradeId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    phase: cut,
    published_at: cut === "published" ? expect.any(String) : null,
  });
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(2);
}

for (const phase of [
  "slot_quarantined",
  "candidate_created",
  "candidate_verified",
  "published",
] as const) {
  test(
    `records owner-surviving coordinator process loss after ${phase}`,
    async () => runPlannedUpgradeCoordinatorLoss(phase),
    360_000,
  );
}

test("publishes a planned local successor only after the captured owner exits", async () => {
  const {
    app,
    workerResourcesRoot,
    journalPath,
    modeMarkerPath,
    modelCallsPath,
    journalBefore,
    lifecycleParent,
    slot,
    oldResource,
    handoff,
    coordinator,
  } = await preparePlannedLocalUpgrade();
  const { upgradeId } = await coordinator.begin(handoff);
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", oldResource.slotId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "quarantined", resource_generation: 5 });
  await coordinator.createAndRecordCandidate(upgradeId);
  await coordinator.verifyCandidate(upgradeId);
  const candidateRootPresent = existsSync(workerResourcesRoot);
  expect(candidateRootPresent).toBe(true);
  const staleSlotTupleWrites: Array<{
    name: string;
    original: string;
    changed: string;
    write(value: string): Promise<unknown>;
  }> = [
    {
      name: "worker origin",
      original: slot.worker_origin,
      changed: `${slot.worker_origin}/stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ worker_origin: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "WSS path",
      original: slot.wss_path,
      changed: "/stale-upload",
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ wss_path: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "lifecycle authority",
      original: slot.lifecycle_authority_id,
      changed: `${slot.lifecycle_authority_id}-stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ lifecycle_authority_id: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "credential digest",
      original: slot.credential_digest,
      changed: "f".repeat(64),
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ credential_digest: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "clean receipt",
      original: slot.clean_receipt_id,
      changed: `${slot.clean_receipt_id}-stale`,
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ clean_receipt_id: value })
          .where("id", "=", slot.id)
          .execute(),
    },
    {
      name: "verification time",
      original: slot.verified_at,
      changed: "2026-10-08T00:00:00.000Z",
      write: (value) =>
        app.control
          .updateTable("ingest_worker_slots")
          .set({ verified_at: value })
          .where("id", "=", slot.id)
          .execute(),
    },
  ];
  for (const variant of staleSlotTupleWrites) {
    await variant.write(variant.changed);
    await expect(coordinator.publish(upgradeId)).rejects.toThrow();
    expect(
      await app.control
        .selectFrom("ingest_worker_slots")
        .select(["state", "resource_generation"])
        .where("id", "=", slot.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "quarantined", resource_generation: 5 });
    expect(
      await app.control
        .selectFrom("planned_local_slot_upgrades")
        .select(["phase", "published_at"])
        .where("upgrade_id", "=", upgradeId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ phase: "candidate_verified", published_at: null });
    await variant.write(variant.original);
  }
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select([
        "worker_origin",
        "wss_path",
        "lifecycle_authority_id",
        "credential_digest",
        "clean_receipt_id",
        "verified_at",
      ])
      .where("id", "=", slot.id)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({
    worker_origin: slot.worker_origin,
    wss_path: slot.wss_path,
    lifecycle_authority_id: slot.lifecycle_authority_id,
    credential_digest: slot.credential_digest,
    clean_receipt_id: slot.clean_receipt_id,
    verified_at: slot.verified_at,
  });
  await coordinator.publish(upgradeId);
  expect(Number(readFileSync(modelCallsPath, "utf8"))).toBe(2);
  expect(
    await app.control
      .selectFrom("planned_local_slot_upgrades")
      .select(["phase", "published_at"])
      .where("upgrade_id", "=", upgradeId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ phase: "published" });
  expect(
    await app.control
      .selectFrom("ingest_worker_slots")
      .select(["state", "resource_generation"])
      .where("id", "=", oldResource.slotId)
      .executeTakeFirstOrThrow(),
  ).toMatchObject({ state: "available", resource_generation: 6 });
  expect(
    await app.control
      .selectFrom("ingest_reservations")
      .select(["id"])
      .where("tenant_id", "=", app.scope.actorId)
      .where("state", "in", ["reserving", "active", "quarantined"])
      .execute(),
  ).toEqual([]);
}, 360_000);

test("queues the final terminal hint while the native upload receipt is being saved", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(
    app,
    "two-originals-early-terminal-ready",
  );
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  const recordStarted = report.events.indexOf("native:record:start");
  const terminalReady = report.events.indexOf("server:terminal_ready");
  const recordFinished = report.events.indexOf("native:record:finish");
  expect(recordStarted).toBeGreaterThanOrEqual(0);
  expect(terminalReady).toBeGreaterThan(recordStarted);
  expect(recordFinished).toBeGreaterThan(terminalReady);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
}, 120_000);

test("returns received after a lost terminal hint and records its saved terminal during recovery", async () => {
  const suggestion = gate();
  const firstPendingLookup = gate();
  let lookupCount = 0;
  const app = await fixture({
    beforeProviderRequest: async (format) => {
      if (format === "reply_suggestion_v1")
        await within(suggestion.wait(), "synthetic suggestion release", 30_000);
    },
    beforeTerminalLookup: async () => {
      if (++lookupCount === 1)
        await within(
          firstPendingLookup.wait(),
          "pending lookup release",
          30_000,
        );
    },
  });
  const uploading = runUploadBuilder(app, "two-originals-lost-terminal-ready");
  let report: BuilderReport | null = null;
  try {
    await Promise.all([
      within(suggestion.entered, "synthetic suggestions entered", 10_000),
      within(
        firstPendingLookup.entered,
        "pending terminal lookup entered",
        10_000,
      ),
    ]);
    suggestion.release();

    const terminalDeadline = Date.now() + 10_000;
    let terminalSaved = false;
    while (Date.now() < terminalDeadline) {
      terminalSaved =
        (
          await app.owner
            .selectFrom("batch_terminals")
            .select("batch_id")
            .execute()
        ).length > 0;
      if (terminalSaved) break;
      await delay(10);
    }
    if (!terminalSaved)
      throw new Error("The terminal was not saved after releasing suggestions");
    firstPendingLookup.release();
    report = await within(uploading, "lost-hint upload builder", 50_000);
  } finally {
    suggestion.release();
    firstPendingLookup.release();
    await within(
      uploading.then(
        () => undefined,
        () => undefined,
      ),
      "lost-hint upload builder cleanup",
      50_000,
    );
  }
  if (report === null) throw new Error("The lost-hint upload did not complete");
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "received",
    subsetThrough: "2",
  });
  expect(report.events).toContain("server:terminal_ready");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  expect(recovery.recovered).toEqual({ recorded: 1, pending: 0 });
  expect(recovery.recoveryAgain).toEqual({ recorded: 0, pending: 0 });
  expect(
    report.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
}, 120_000);

test("rejects foreign and pre-received terminal hints without acknowledging a terminal", async () => {
  for (const scenario of [
    "two-originals-foreign-terminal-ready",
    "two-originals-pre-received-terminal-ready",
  ]) {
    const app = await fixture();
    const report = await runUploadBuilder(app, scenario);
    expect(report.errors).toEqual(["Upload response invalid"]);
    expect(report.results).toEqual([null]);
    expect(
      report.events.some((event: r<string>) =>
        event.startsWith("native:terminal:"),
      ),
    ).toBe(false);
    expect(
      report.nativeCalls.some(
        (call: r<BuilderReport["nativeCalls"][number]>) =>
          call.method === "recordPaidChatTerminal",
      ),
    ).toBe(false);
  }
}, 120_000);

test("rejects a duplicate terminal hint before native terminal acknowledgement", async () => {
  const suggestion = gate();
  const firstPendingLookup = gate();
  let lookupCount = 0;
  const app = await fixture({
    beforeProviderRequest: async (format) => {
      if (format === "reply_suggestion_v1")
        await within(suggestion.wait(), "synthetic suggestion release", 30_000);
    },
    beforeTerminalLookup: async () => {
      if (++lookupCount === 1)
        await within(
          firstPendingLookup.wait(),
          "pending lookup release",
          30_000,
        );
    },
  });
  const uploading = runUploadBuilder(
    app,
    "two-originals-duplicate-terminal-ready",
  );
  let report: BuilderReport | null = null;
  try {
    await Promise.all([
      within(suggestion.entered, "synthetic suggestions entered", 10_000),
      within(
        firstPendingLookup.entered,
        "pending terminal lookup entered",
        10_000,
      ),
    ]);
    suggestion.release();

    const terminalDeadline = Date.now() + 10_000;
    let terminalSaved = false;
    while (Date.now() < terminalDeadline) {
      terminalSaved =
        (
          await app.owner
            .selectFrom("batch_terminals")
            .select("batch_id")
            .execute()
        ).length > 0;
      if (terminalSaved) break;
      await delay(10);
    }
    if (!terminalSaved)
      throw new Error("The terminal was not saved after releasing suggestions");
    firstPendingLookup.release();
    report = await within(uploading, "duplicate-hint upload builder", 50_000);
  } finally {
    suggestion.release();
    firstPendingLookup.release();
    await within(
      uploading.then(
        () => undefined,
        () => undefined,
      ),
      "duplicate-hint upload builder cleanup",
      50_000,
    );
  }
  if (report === null)
    throw new Error("The duplicate-hint upload did not complete");
  expect(report.errors).toEqual(["Upload response invalid"]);
  expect(report.results).toEqual([null]);
  expect(report.events).toContain("test:duplicate-terminal_ready");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  expect(
    report.nativeCalls.some(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toBe(false);
}, 120_000);

test("saves a valid terminal acknowledgement when its upload socket closes during persistence", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(
    app,
    "two-originals-close-during-terminal-ack",
  );
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(report.events).toContain("native:terminal-ack-start");
  expect(report.events).toContain("native:terminal-ack-socket-closed");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(true);
  expect(
    report.nativeCalls.filter(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toHaveLength(1);
}, 120_000);

test("publishes both suggestions from the final superseding memory and calendar heads", async () => {
  const app = await fixture({
    providerOutputText(format: string, userInput: string): string | undefined {
      if (format !== "memory_extraction_v2") return undefined;
      const decoded: unknown = JSON.parse(userInput);
      if (
        typeof decoded !== "object" ||
        decoded === null ||
        !("sources" in decoded) ||
        !("memories" in decoded) ||
        !("calendarEntries" in decoded)
      )
        throw new Error("Memory extraction fixture input is invalid");
      const material = MemoryExtractionMaterial.assert({
        completeForJob: true,
        sources: decoded.sources,
        memories: decoded.memories,
        calendarEntries: decoded.calendarEntries,
      });
      const source = material.sources.find(
        (item: r<(typeof material.sources)[number]>) => item.primary,
      );
      if (source === undefined)
        throw new Error("Primary fixture source is missing");
      const moved = source.normalizedText.includes("moved");
      const content = moved
        ? "The team meeting moved to 2026-10-13 and ends on 2026-10-14."
        : "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.";
      const fromDate = moved ? "2026-10-13" : "2026-10-12";
      const toDate = moved ? "2026-10-14" : "2026-10-13";
      return JSON.stringify({
        candidate: {
          content,
          sourceRefIds: [source.sourceRefId],
          supersedesIds: material.memories.map(
            (memory: r<(typeof material.memories)[number]>) => memory.id,
          ),
          calendar: [
            {
              kind: "date",
              previousEntryId: material.calendarEntries[0]?.id ?? null,
              fromDate,
              toDate,
            },
          ],
        },
      });
    },
  });
  const report = await runUploadBuilder(app, "two-originals", {
    messageTexts: [
      "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.",
      "The team meeting moved to 2026-10-13 and ends on 2026-10-14.",
    ],
  });
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);

  const memories = await app.owner
    .selectFrom("memory_events")
    .select(["id", "content"])
    .orderBy("recorded_at")
    .execute();
  expect(memories).toHaveLength(2);
  const firstMemory = memories[0];
  const secondMemory = memories[1];
  if (firstMemory === undefined || secondMemory === undefined)
    throw new Error("The supersession fixture did not commit both memories");
  expect(
    memories.map((memory: r<(typeof memories)[number]>) => memory.content),
  ).toEqual([
    "The team meeting is scheduled for 2026-10-12 and ends on 2026-10-13.",
    "The team meeting moved to 2026-10-13 and ends on 2026-10-14.",
  ]);
  expect(
    await app.owner.selectFrom("memory_supersessions").selectAll().execute(),
  ).toEqual([
    {
      old_memory_id: firstMemory.id,
      new_memory_id: secondMemory.id,
    },
  ]);
  expect(
    await app.owner.selectFrom("memory_active").selectAll().execute(),
  ).toEqual([{ memory_id: secondMemory.id }]);
  const calendar = await app.owner
    .selectFrom("calendar_entries")
    .select(["id", "memory_id", "previous_entry_id", "from_date", "to_date"])
    .orderBy("recorded_at")
    .execute();
  expect(calendar).toHaveLength(2);
  const firstCalendar = calendar[0];
  const secondCalendar = calendar[1];
  if (firstCalendar === undefined || secondCalendar === undefined)
    throw new Error(
      "The calendar supersession fixture did not commit both entries",
    );
  expect(firstCalendar.memory_id).toBe(firstMemory.id);
  expect(secondCalendar.previous_entry_id).toBe(firstCalendar.id);
  expect(secondCalendar).toMatchObject({
    memory_id: secondMemory.id,
    from_date: "2026-10-13",
    to_date: "2026-10-14",
  });

  expect(app.providerUserInputs).toHaveLength(2);
  expect(
    app.providerUserInputs.map((input) => JSON.parse(input).memories),
  ).toEqual([
    ["The team meeting moved to 2026-10-13 and ends on 2026-10-14."],
    ["The team meeting moved to 2026-10-13 and ends on 2026-10-14."],
  ]);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([
    { text: "Synthetic suggested reply" },
    { text: "Synthetic suggested reply" },
  ]);
}, 120_000);

test("publishes suggestions with both active memories from one chat and retains every dependency", async () => {
  const texts = [
    "The Oriole review is scheduled for 2026-10-23. Can you confirm?",
    "The Cedar call is scheduled for 2026-11-02. Can you confirm?",
  ];
  const app = await fixture({
    providerOutputText(format: string, userInput: string): string | undefined {
      if (format !== "memory_extraction_v2") return undefined;
      const decoded: unknown = JSON.parse(userInput);
      if (
        typeof decoded !== "object" ||
        decoded === null ||
        !("sources" in decoded) ||
        !("memories" in decoded) ||
        !("calendarEntries" in decoded)
      )
        throw new Error("Memory extraction fixture input is invalid");
      const material = MemoryExtractionMaterial.assert({
        completeForJob: true,
        sources: decoded.sources,
        memories: decoded.memories,
        calendarEntries: decoded.calendarEntries,
      });
      const source = material.sources.find(
        (item: r<(typeof material.sources)[number]>) => item.primary,
      );
      if (source === undefined)
        throw new Error("Primary fixture source is missing");
      const date = source.normalizedText.includes("Oriole")
        ? "2026-10-23"
        : "2026-11-02";
      const endDate = source.normalizedText.includes("Oriole")
        ? "2026-10-24"
        : "2026-11-03";
      return JSON.stringify({
        candidate: {
          content: source.normalizedText,
          sourceRefIds: [source.sourceRefId],
          supersedesIds: [],
          calendar: [
            {
              kind: "date",
              previousEntryId: null,
              fromDate: date,
              toDate: endDate,
            },
          ],
        },
      });
    },
  });
  const report = await runUploadBuilder(app, "two-originals", {
    messageTexts: texts,
  });
  expect(report.errors).toEqual([null]);
  expect(report.results[0]).toMatchObject({
    kind: "committed",
    subsetThrough: "2",
  });
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
    "reply_suggestion_v1",
  ]);
  const memories = await app.owner
    .selectFrom("memory_events as memory")
    .innerJoin("memory_active as active", "active.memory_id", "memory.id")
    .select(["memory.id", "memory.content"])
    .execute();
  expect(
    memories
      .map((memory: r<(typeof memories)[number]>) => memory.content)
      .sort(),
  ).toEqual([...texts].sort());
  expect(app.providerUserInputs).toHaveLength(2);
  for (const input of app.providerUserInputs) {
    const packet: unknown = JSON.parse(input);
    if (
      typeof packet !== "object" ||
      packet === null ||
      !("memories" in packet) ||
      !Array.isArray(packet.memories)
    )
      throw new Error("Suggestion fixture input is invalid");
    expect([...packet.memories].sort()).toEqual([...texts].sort());
  }
  const suggestions = await app.control
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", app.scope.groupId)
    .execute();
  expect(suggestions).toHaveLength(2);
  for (const suggestion of suggestions) {
    const dependencies = await app.control
      .selectFrom("suggestion_dependencies")
      .select(["owner_tenant_id", "memory_id"])
      .where("suggestion_id", "=", suggestion.id)
      .execute();
    expect(dependencies).toHaveLength(2);
    expect(
      dependencies
        .map((dependency: r<(typeof dependencies)[number]>) => [
          dependency.owner_tenant_id,
          dependency.memory_id,
        ])
        .sort(),
    ).toEqual(
      memories
        .map((memory: r<(typeof memories)[number]>) => [
          app.scope.actorId,
          memory.id,
        ])
        .sort(),
    );
  }
  expect(
    await app.owner.selectFrom("memory_citations").selectAll().execute(),
  ).toHaveLength(2);
  expect(
    await app.owner
      .selectFrom("calendar_entries")
      .select("from_date")
      .orderBy("from_date")
      .execute(),
  ).toEqual([{ from_date: "2026-10-23" }, { from_date: "2026-11-02" }]);
  expect(
    report.nativeCalls.filter(
      (call: r<BuilderReport["nativeCalls"][number]>) =>
        call.method === "recordPaidChatTerminal",
    ),
  ).toHaveLength(1);
}, 120_000);

test("streams group material at its exact UTF-8 limit and cancels one byte over before suggestion dispatch", async () => {
  const exact = await fixture({
    observedWorkResponseBytes: {
      group_material: MAX_OBSERVED_GROUP_MATERIAL_BYTES,
      reserve_suggestion: MAX_OBSERVED_READ_BYTES,
    },
    providerOutputText(format: string, userInput: string): string | undefined {
      if (format !== "memory_extraction_v2") return undefined;
      const decoded: unknown = JSON.parse(userInput);
      if (
        typeof decoded !== "object" ||
        decoded === null ||
        !("sources" in decoded) ||
        !("memories" in decoded) ||
        !("calendarEntries" in decoded)
      )
        throw new Error("Memory extraction fixture input is invalid");
      const material = MemoryExtractionMaterial.assert({
        completeForJob: true,
        sources: decoded.sources,
        memories: decoded.memories,
        calendarEntries: decoded.calendarEntries,
      });
      const source = material.sources.find(
        (item: r<(typeof material.sources)[number]>) => item.primary,
      );
      if (source === undefined)
        throw new Error("Primary fixture source is missing");
      return JSON.stringify({
        candidate: {
          content: "會議".repeat(500),
          sourceRefIds: [source.sourceRefId],
          supersedesIds: material.memories.map(
            (memory: r<(typeof material.memories)[number]>) => memory.id,
          ),
          calendar: [],
        },
      });
    },
  });
  const exactReport = await runUploadBuilder(exact, "ordinary-original");
  expect(exactReport.errors).toEqual([null]);
  expect(exactReport.results[0]).toMatchObject({ kind: "committed" });
  expect(exact.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
  ]);
  expect(exact.observedWorkResponseCancellationKinds).toEqual([]);

  const oversized = await fixture({
    observedWorkResponseBytes: {
      group_material: MAX_OBSERVED_GROUP_MATERIAL_BYTES + 1,
    },
  });
  const oversizedReport = await runUploadBuilder(
    oversized,
    "ordinary-original",
  );
  expect(oversizedReport.errors).toEqual([null]);
  expect(oversizedReport.results[0]).toMatchObject({ kind: "received" });
  expect(oversized.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
  ]);
  expect(oversized.observedWorkResponseCancellationKinds).toEqual([
    "group_material",
  ]);

  const unchangedLimit = await fixture({
    observedWorkResponseBytes: {
      reserve_suggestion: MAX_OBSERVED_READ_BYTES + 1,
    },
  });
  const unchangedLimitReport = await runUploadBuilder(
    unchangedLimit,
    "ordinary-original",
  );
  expect(unchangedLimitReport.errors).toEqual([null]);
  expect(unchangedLimitReport.results[0]).toMatchObject({ kind: "received" });
  expect(unchangedLimit.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
  ]);
  expect(unchangedLimit.observedWorkResponseCancellationKinds).toEqual([
    "reserve_suggestion",
  ]);
}, 120_000);

test("worker shutdown during the second member extraction drains before terminal publication", async () => {
  const secondExtraction = gate();
  let extractionCalls = 0;
  const app = await fixture({
    beforeProviderRequest: async (format: string) => {
      if (format === "memory_extraction_v2" && ++extractionCalls === 2)
        await secondExtraction.wait();
    },
  });
  const upload = runUploadBuilder(app, "two-originals");
  await secondExtraction.entered;
  const closing = app.closeWorker();
  secondExtraction.release();
  await closing;
  const report = await upload;

  expect(extractionCalls).toBe(2);
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toBe(false);
  expect(
    await app.control.selectFrom("group_suggestions").selectAll().execute(),
  ).toEqual([]);
}, 120_000);

test("observed source event reaches the authenticated worker from the Go Store", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "lost-terminal-ack");
  expect(report.errors).toEqual(["Native terminal persistence interrupted"]);
  expect(report.results).toEqual([null]);
  const read = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  expect(read?.args[5]).toMatchObject({
    sessionId: app.scope.sessionId,
    reservationId: expect.any(String),
    grantId: expect.any(String),
    socketId: expect.any(String),
    leaseId: expect.any(String),
    workerFence: 1,
  });
  expect(report.events).toContain("server:ready_for_body");
  expect(report.events).toContain("server:received");
  expect(
    report.events.some((event: r<string>) =>
      event.startsWith("native:terminal-ack-lost:"),
    ),
  ).toBe(true);
  const scratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    {
      readonly: true,
      strict: true,
    },
  );
  try {
    const batch = report.events.find((event: r<string>) =>
      event.startsWith("native:batch:"),
    );
    expect(batch).toBeDefined();
    const batchId = batch?.slice("native:batch:".length) ?? "";
    const staged = scratch
      .query<{ raw_body: Uint8Array; state: string }, [string, string]>(
        "SELECT payload.raw_body, manifest.state FROM staged_batch_payloads AS payload JOIN staged_batch_manifests AS manifest ON manifest.tenant_id=payload.tenant_id AND manifest.batch_id=payload.batch_id WHERE manifest.tenant_id=? AND manifest.batch_id=?",
      )
      .get(app.scope.actorId, batchId);
    if (staged === null)
      throw new Error("Observed source fixture has no staged payload");
    expect(staged.state).toBe("awaiting_normalization");
    expect(
      report.events.filter((event: r<string>) =>
        event.startsWith("client:binary:"),
      ),
    ).toEqual([
      `client:binary:${createHash("sha256").update(staged.raw_body).digest("hex")}:${staged.raw_body.byteLength}`,
    ]);
    const body = JSON.parse(Buffer.from(staged.raw_body).toString("utf8"));
    expect(body.observations).toHaveLength(1);
    expect(
      body.observations.map(
        (observation: r<{ text: string }>) => observation.text,
      ),
    ).toEqual(["ordinary source message"]);
  } finally {
    scratch.close();
  }
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  expect(recovery.recovered).toEqual({ recorded: 1, pending: 0 });
  expect(recovery.remaining).toEqual([]);
  expect(recovery.events).toContain("native:pending-terminals:1");
  expect(recovery.events).toContain("native:pending-terminals:0");
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("http:/v1/ingest/terminals/lookup:"),
    ),
  ).toHaveLength(1);
  expect(recovery.recoveryAgain).toEqual({ recorded: 0, pending: 0 });
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
  expect(app.sourceOriginalPayloads).toHaveLength(1);
  expect(app.sourceOriginalPayloads[0]).not.toContain(
    "ordinary source message",
  );
  if (app.providerCalls.length === 0)
    throw new Error(
      JSON.stringify({
        events: report.events,
        controlRPCPaths: app.controlRPCPaths,
        sourceOriginal: app.sourceOriginalPayloads,
      }),
    );
  expect(app.providerCalls).toEqual([
    "memory_extraction_v2",
    "replyability_v1",
    "reply_suggestion_v1",
  ]);
  expect(
    await app.owner
      .selectFrom("processing_receipts")
      .select("outcome")
      .execute(),
  ).toMatchObject([{ outcome: "no_candidate" }]);
  expect(
    await app.owner.selectFrom("replyable_messages").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([{ text: "Synthetic suggested reply" }]);
  const published = await app.control
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  const commonRequest = ReadCommonSuggestion.assert({
    groupId: app.scope.groupId,
    ownerConnectionId: app.scope.ownerConnectionId,
    source: {
      chat: app.scope.chat,
      messageId: "ordinary-source-message",
      partId: "",
    },
  });
  const commonResponse = await app.request(
    `${app.controlOrigin}/v1/groups/suggestions/read`,
    {
      method: "POST",
      headers: {
        cookie: app.secondCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(commonRequest),
    },
  );
  expect(commonResponse.status).toBe(200);
  const commonResult = ReadCommonSuggestionResult.assert(
    await commonResponse.json(),
  );
  expect(commonResult).toEqual({
    kind: "ready",
    request: commonRequest,
    suggestionId: published.id,
    text: "Synthetic suggested reply",
  });
  expect(
    await app.control
      .selectFrom("first_funding_claims")
      .select("claim_id")
      .execute(),
  ).toHaveLength(1);
  const originalFunding = await app.control
    .selectFrom("first_funding_claims")
    .select(["claim_id", "group_id", "work_key"])
    .executeTakeFirstOrThrow();
  await app.control
    .insertInto("pilot_creation_grants")
    .values({
      id: `pilot-${crypto.randomUUID()}`,
      tenant_id: app.scope.actorId,
      issued_at: new Date().toISOString(),
      consumed_group_id: null,
    })
    .execute();
  const groupResponse = await app.request(`${app.controlOrigin}/v1/groups`, {
    method: "POST",
    headers: {
      cookie: app.scope.cookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      operationId: `group-${crypto.randomUUID()}`,
      name: "Second observed-work group",
    }),
  });
  expect(groupResponse.status).toBe(201);
  const secondGroup = CreatePaidGroupResult.assert(await groupResponse.json());
  if (secondGroup.kind !== "created")
    throw new Error("Second paid group fixture failed");
  const secondSelection = await app.request(
    `${app.controlOrigin}/v1/groups/${secondGroup.groupId}/selection`,
    {
      method: "PATCH",
      headers: {
        cookie: app.scope.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        operationId: `selection-${crypto.randomUUID()}`,
        expectedRevision: 0,
        add: [app.scope.chat],
      }),
    },
  );
  expect(secondSelection.status).toBe(200);
  const secondRevision = await app.control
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
    .where("paid_groups.id", "=", secondGroup.groupId)
    .executeTakeFirstOrThrow();
  const secondLinkResponse = await app.request(
    `${app.controlOrigin}/v1/ingest/source-links`,
    {
      method: "POST",
      headers: {
        cookie: app.scope.cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        registrationId: app.scope.registrationId,
        localConnectionId: app.scope.connectionGeneration,
        linkEpoch: app.scope.linkEpoch,
        groupId: secondGroup.groupId,
        chat: app.scope.chat,
        expectedAccessRevision: secondRevision.accessRevision,
        expectedRuleRevision: secondRevision.ruleRevision,
      }),
    },
  );
  expect(secondLinkResponse.status).toBe(200);
  const secondLink = RegisterIngestSourceLinkResult.assert(
    await secondLinkResponse.json(),
  );
  if (secondLink.kind !== "registered")
    throw new Error("Second source link fixture failed");
  const secondScope: TestScope = {
    ...app.scope,
    accessRevision: secondLink.accessRevision,
    assignmentEpoch: secondLink.assignmentEpoch,
    assignmentId: secondLink.assignmentId,
    groupId: secondGroup.groupId,
    ownerConnectionId: secondLink.ownerConnectionId,
    ruleRevision: secondLink.ruleRevision,
    sourceLinkId: secondLink.sourceLinkId,
    reservationInput: ReserveIngest.assert({
      operationId: `reserve-${crypto.randomUUID()}`,
      registrationId: app.scope.registrationId,
      sourceLinkId: secondLink.sourceLinkId,
      groupId: secondGroup.groupId,
      chat: app.scope.chat,
      connectionGeneration: app.scope.connectionGeneration,
      expectedAccessRevision: secondLink.accessRevision,
      expectedRuleRevision: secondLink.ruleRevision,
      assignmentId: secondLink.assignmentId,
      assignmentEpoch: secondLink.assignmentEpoch,
    }),
  };
  const activeScratch = new Database(
    join(app.directory, "scratch", "scratch.sqlite"),
    { readonly: true, strict: true },
  );
  let leaseExpiry = 0;
  try {
    leaseExpiry =
      activeScratch
        .query<
          { expires_at_ms: number },
          [string, string, string, string, string]
        >(
          "SELECT expires_at_ms FROM chat_upload_leases WHERE tenant_id=? AND network=? AND account_id=? AND realm_id=? AND conversation_id=?",
        )
        .get(
          app.scope.actorId,
          app.scope.chat.network,
          app.scope.chat.accountId,
          "",
          app.scope.chat.conversationId,
        )?.expires_at_ms ?? 0;
  } finally {
    activeScratch.close();
  }
  await delay(Math.max(0, leaseExpiry - Date.now() + 25));
  const providerCallsBeforeReuse = [...app.providerCalls];
  const secondReport = await runUploadBuilder(app, "success", {
    scope: secondScope,
    databasePath: report.databasePath,
  });
  if (secondReport.errors[0] !== null)
    throw new Error(
      JSON.stringify({
        error: secondReport.errors[0],
        result: secondReport.results[0],
        events: secondReport.events,
        nativeCalls: secondReport.nativeCalls,
        controlRPCPaths: app.controlRPCPaths,
      }),
    );
  const secondUploadResult = secondReport.results[0];
  if (
    typeof secondUploadResult !== "object" ||
    secondUploadResult === null ||
    !("kind" in secondUploadResult) ||
    secondUploadResult.kind !== "committed"
  )
    throw new Error(
      JSON.stringify({
        result: secondUploadResult,
        events: secondReport.events,
        nativeCalls: secondReport.nativeCalls,
        controlRPCPaths: app.controlRPCPaths,
      }),
    );
  expect(secondUploadResult).toMatchObject({
    kind: "committed",
    subsetThrough: "1",
  });
  expect(secondReport.events).toContain("server:ready_for_body");
  expect(secondReport.events).toContain("server:received");
  expect(app.providerCalls).toEqual([
    ...providerCallsBeforeReuse,
    "reply_suggestion_v1",
  ]);
  expect(
    await app.owner
      .selectFrom("extraction_attempts")
      .select("attempt_id")
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.owner
      .selectFrom("classification_attempts")
      .select("attempt_id")
      .execute(),
  ).toHaveLength(1);
  expect(
    await app.control
      .selectFrom("first_funding_claims")
      .select(["claim_id", "group_id", "work_key"])
      .execute(),
  ).toEqual([originalFunding]);
  expect(
    await app.control
      .selectFrom("group_work_attempts")
      .select(["group_id", "funding_claim_id"])
      .orderBy("group_id")
      .execute(),
  ).toEqual(
    [
      {
        group_id: app.scope.groupId,
        funding_claim_id: originalFunding.claim_id,
      },
      {
        group_id: secondGroup.groupId,
        funding_claim_id: originalFunding.claim_id,
      },
    ].sort(
      (
        left: r<{ group_id: string; funding_claim_id: string }>,
        right: r<{ group_id: string; funding_claim_id: string }>,
      ) => left.group_id.localeCompare(right.group_id),
    ),
  );
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("text")
      .where("group_id", "=", secondGroup.groupId)
      .execute(),
  ).toEqual([{ text: "Synthetic suggested reply" }]);
}, 120_000);

test("recovers a two-member historical terminal after assignment changes and preserves the next Store batch", async () => {
  const app = await fixture();
  const report = await runUploadBuilder(app, "two-originals-lost-terminal-ack");
  expect(report.errors).toEqual(["Native terminal persistence interrupted"]);
  expect(report.results).toEqual([null]);
  expect(
    report.events.some((event) =>
      event.startsWith("native:terminal-ack-lost:"),
    ),
  ).toBe(true);
  const batchEvent = report.events.find((event: r<string>) =>
    event.startsWith("native:batch:"),
  );
  const batchId = batchEvent?.slice("native:batch:".length);
  if (batchId === undefined)
    throw new Error("Historical Store batch is missing");
  const candidate = await app.owner
    .selectFrom("batch_terminals")
    .select(["candidate_id", "candidate_digest", "member_count"])
    .where("batch_id", "=", batchId)
    .executeTakeFirstOrThrow();
  expect(candidate.member_count).toBe(2);
  expect(candidate.candidate_id).toBe(
    createHash("sha256")
      .update("telephone.batch-terminal-candidate.v2\0")
      .update(JSON.stringify([candidate.candidate_digest]))
      .digest("hex"),
  );
  const read = report.nativeCalls.find(
    (call: r<BuilderReport["nativeCalls"][number]>) =>
      call.method === "readPaidChatUpload",
  );
  const encodedScope = read?.args[2];
  if (typeof encodedScope !== "object" || encodedScope === null)
    throw new Error("Observed Go Store read context is missing");
  const localScope = LocalPaidPreparationScope.assert(encodedScope);
  const encodedTransport = read?.args[5];
  if (typeof encodedTransport !== "object" || encodedTransport === null)
    throw new Error("Observed Go Store transport is missing");
  const transport = LocalPaidUploadTransport.assert(encodedTransport);
  const appended = runGoStoreFixture(report, {
    mode: "append_legacy_prepare",
    path: report.databasePath,
    scope: localScope,
    messageTexts: ["next actual Store observation"],
  });
  if (
    typeof appended !== "object" ||
    appended === null ||
    !("preparation" in appended)
  )
    throw new Error("Go Store did not prepare the appended observation");
  const preparation = appended.preparation;
  if (
    typeof preparation !== "object" ||
    preparation === null ||
    !("window" in preparation)
  )
    throw new Error("Go Store appended window is missing");
  const window = preparation.window;
  if (
    typeof window !== "object" ||
    window === null ||
    !("count" in window) ||
    typeof window.count !== "number" ||
    !("windowId" in window) ||
    typeof window.windowId !== "string" ||
    !("afterSequence" in window) ||
    typeof window.afterSequence !== "string"
  )
    throw new Error("Go Store appended window has an invalid shape");
  expect(window.count).toBe(1);
  const nextReadRequest = {
    mode: "read",
    path: report.databasePath,
    scope: localScope,
    generation: String(localScope.connectionId),
    windowId: Number(window.windowId),
    subsetAfter: Number(window.afterSequence),
    memberCount: 1,
    transport,
  };
  const nextRead = runGoStoreFixture(report, nextReadRequest);
  if (
    typeof nextRead !== "object" ||
    nextRead === null ||
    !("upload" in nextRead)
  )
    throw new Error("Go Store did not read the appended window");
  const nextUpload = nextRead.upload;
  if (
    typeof nextUpload !== "object" ||
    nextUpload === null ||
    !("batchId" in nextUpload) ||
    typeof nextUpload.batchId !== "string" ||
    !("bodySha256" in nextUpload) ||
    typeof nextUpload.bodySha256 !== "string" ||
    !("bodyJson" in nextUpload) ||
    typeof nextUpload.bodyJson !== "string"
  )
    throw new Error("Go Store appended upload has an invalid shape");
  expect(
    JSON.parse(nextUpload.bodyJson).observations.map(
      (item: r<{ text: string }>) => item.text,
    ),
  ).toEqual(["next actual Store observation"]);
  const before = await app.control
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
    .where("paid_groups.id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  const removal = await app.handle(
    new Request(
      `${app.controlOrigin}/v1/groups/${app.scope.groupId}/selection`,
      {
        method: "PATCH",
        headers: {
          cookie: app.scope.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          operationId: `selection-${crypto.randomUUID()}`,
          expectedRevision: before.ruleRevision,
          remove: [app.scope.chat],
        }),
      },
    ),
  );
  expect(removal.status).toBe(200);
  const after = await app.control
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
    .where("paid_groups.id", "=", app.scope.groupId)
    .executeTakeFirstOrThrow();
  expect(after.accessRevision).toBeGreaterThan(before.accessRevision);
  expect(after.ruleRevision).toBeGreaterThan(before.ruleRevision);
  expect(
    await app.control
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", app.scope.groupId)
      .execute(),
  ).toEqual([]);
  await Bun.sleep(120_500);
  const recovery = await runUploadBuilder(app, "recover-terminals", {
    databasePath: report.databasePath,
  });
  if (recovery.recovered === undefined || recovery.recoveryAgain === undefined)
    throw new Error("The recovery fixture omitted its terminal results");
  expect(recovery.recovered.recorded).toBe(1);
  expect(recovery.recovered.pending).toBe(1);
  expect(recovery.recoveryAgain.recorded).toBe(0);
  expect(
    recovery.events.filter((event: r<string>) =>
      event.startsWith("native:terminal:"),
    ),
  ).toHaveLength(1);
  expect(recovery.events).toContain(`native:terminal:${batchId}:recorded`);
  const remainingBatchIds =
    recovery.remaining?.flatMap((item) =>
      typeof item === "object" &&
      item !== null &&
      "batchId" in item &&
      typeof item.batchId === "string"
        ? [item.batchId]
        : [],
    ) ?? [];
  expect(nextUpload.batchId).not.toBe(batchId);
  expect(remainingBatchIds).toEqual([nextUpload.batchId]);
  const nextReadAfterAck = runGoStoreFixture(report, nextReadRequest);
  if (
    typeof nextReadAfterAck !== "object" ||
    nextReadAfterAck === null ||
    !("upload" in nextReadAfterAck)
  )
    throw new Error(
      "Go Store did not retain the next batch after the historical ACK",
    );
  const retainedUpload = nextReadAfterAck.upload;
  if (
    typeof retainedUpload !== "object" ||
    retainedUpload === null ||
    !("batchId" in retainedUpload) ||
    typeof retainedUpload.batchId !== "string" ||
    !("bodySha256" in retainedUpload) ||
    typeof retainedUpload.bodySha256 !== "string"
  )
    throw new Error("Go Store retained upload has an invalid shape");
  expect(retainedUpload.batchId).toBe(nextUpload.batchId);
  expect(retainedUpload.bodySha256).toBe(nextUpload.bodySha256);
}, 180_000);
