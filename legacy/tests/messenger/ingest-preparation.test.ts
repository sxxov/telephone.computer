import { makeTempDir } from "../../../tests/support/tmp.js";
import "../../../tests/messenger/expo-fetch-mock.js";

import { afterEach, expect, test } from "bun:test";
import { realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CreatePaidGroupResult,
  RegisterIngestSourceLinkResult,
} from "@telephone/contracts/control";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import { type Kysely } from "kysely";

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
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";

interface Fixture {
  db: Kysely<ControlSchema>;
  directory: string;
  handle(request: r<Request>): Promise<Response>;
  origin: string;
  service: GroupService;
  tenantDatabases: Kysely<TenantSchema>[];
  cleanup(): Promise<void>;
  signIn(email: string): Promise<string>;
  identity(cookie: string): Promise<{ actorId: string; sessionId: string }>;
  requests: HttpObservation[];
}

interface HttpObservation {
  body: unknown;
  method: string;
  path: string;
}

interface ReadyOwner {
  accessRevision: number;
  actorId: string;
  chat: {
    network: "whatsapp";
    accountId: string;
    conversationId: string;
  };
  cookie: string;
  groupId: string;
  ruleRevision: number;
  sessionId: string;
}

interface WorkerContext {
  actorId: string;
  accountId: string;
  accessRevision: number;
  chat: ReadyOwner["chat"];
  connectionId: string;
  generation: string;
  groupId: string;
  origin: string;
  ruleRevision: number;
  sessionId: string;
  cookie: string;
  installationId: string;
  scenario: string;
}

interface WorkerReport {
  error: string | null;
  events: string[];
  nativeCalls: Array<{ method: string; args: unknown[] }>;
  result: unknown;
}

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const ingestModule = new URL(
  "../../../messenger/src/data/ingest.ts",
  import.meta.url,
).href;
const connectorContractsModule = new URL(
  "../../../packages/contracts/src/connector.ts",
  import.meta.url,
).href;
const secureStoreModule = realpathSync(
  join(
    repository,
    "messenger/node_modules/expo-secure-store/build/SecureStore.js",
  ),
);
const cryptoModule = realpathSync(
  join(repository, "messenger/node_modules/expo-crypto/build/Crypto.js"),
);
const expoModule = realpathSync(
  join(repository, "messenger/node_modules/expo/src/Expo.ts"),
);
const expoFetchModule = realpathSync(
  Bun.resolveSync(
    "expo/fetch",
    fileURLToPath(
      new URL("../../../messenger/src/data/control.ts", import.meta.url),
    ),
  ),
);

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  directories.length = 0;
});

async function fixture(): Promise<Fixture> {
  const directory = await makeTempDir("telephone-preparation-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  await migrateControl(db);
  const tenantDatabases: Kysely<TenantSchema>[] = [];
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
  const handle = createControlHandler(auth, db, service, ingest);
  const requests: HttpObservation[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request: r<Request>): Promise<Response> {
      let body: unknown = null;
      if (request.method === "POST" || request.method === "PATCH") {
        body = await request.clone().json();
      }
      requests.push({
        body,
        method: request.method,
        path: new URL(request.url).pathname,
      });
      return handle(request);
    },
  });
  const registeredEmails = new Set<string>();

  const signUp = async (email: string): Promise<void> => {
    const response = await handle(
      new Request("http://localhost:8080/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Preparation Test",
          email,
          password: "long-preparation-password-123",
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
          password: "long-preparation-password-123",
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
    tenantDatabases,
    async cleanup(): Promise<void> {
      await server.stop();
      await ingest.close();
      for (const tenantDb of tenantDatabases) await tenantDb.destroy();
      await db.destroy();
      rmSync(directory, { recursive: true, force: true });
    },
    requests,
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

async function withFixture(
  run: r<(app: re<Fixture>) => Promise<void>>,
): Promise<void> {
  const app = await fixture();
  try {
    await run(app);
  } finally {
    await app.cleanup();
  }
}

async function activeOwner(app: re<Fixture>): Promise<ReadyOwner> {
  const cookie = await app.signIn("owner@example.test");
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

  const claimTime = new Date().toISOString();
  const acquired = await claimTenantProvisioning(
    app.db,
    actorId,
    created.tenantOperationId,
    1,
    "preparation-fixture-org",
    "default",
    crypto.randomUUID(),
    claimTime,
  );
  if (acquired.kind !== "claimed")
    throw new Error("Tenant provisioning claim was not acquired");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    app.db,
    acquired.claim,
    claimTime,
  );
  if (dispatched.kind !== "updated")
    throw new Error("Tenant create intent was not recorded");
  const receipt = await recordTenantProvisioningReceipt(
    app.db,
    dispatched.claim,
    {
      databaseId: `fixture-${crypto.randomUUID()}`,
      databaseName: acquired.claim.databaseName,
      hostname: "preparation-fixture.turso.io",
      organizationId: "preparation-fixture-org",
      groupName: "default",
    },
    claimTime,
  );
  if (receipt.kind !== "updated")
    throw new Error("Tenant receipt was not recorded");
  const tenantDb = await openTenantDatabase(
    `file:${join(app.directory, `${acquired.claim.databaseName}.db`)}`,
  );
  app.tenantDatabases.push(tenantDb);
  await migrateTenant(tenantDb);
  await claimTenantIdentity(tenantDb, actorId, acquired.claim.databaseName);
  expect(
    await app.service.confirmTenantReady(tenantDb, receipt.claim),
  ).toMatchObject({
    kind: "activated",
  });

  const chat = {
    network: "whatsapp" as const,
    accountId: "wa-account-preparation",
    conversationId: "wa-chat-selected",
  };
  const bindings = await app.handle(
    new Request(`${app.origin}/v1/me/chat-bindings`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ chats: [chat] }),
    }),
  );
  expect(bindings.status).toBe(200);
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
  app.requests.length = 0;
  return {
    accessRevision: scope.accessRevision,
    actorId,
    chat,
    cookie,
    groupId: created.groupId,
    ruleRevision: scope.ruleRevision,
    sessionId,
  };
}

const workerProgram = String.raw`
import { expect, mock, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const context = JSON.parse(readFileSync(process.env.PREP_CONTEXT!, "utf8")) as {
  actorId: string; accountId: string; accessRevision: number;
  chat: { network: "whatsapp"; accountId: string; conversationId: string };
  connectionId: string; generation: string; groupId: string; origin: string;
  ruleRevision: number; sessionId: string; cookie: string;
  installationId: string; scenario: string;
};
const reportPath = process.env.PREP_REPORT!;
const securePath = process.env.PREP_SECURE_STORE!;
const nativePath = process.env.PREP_NATIVE_STATE!;
const secureStoreSpecifier = process.env.PREP_SECURE_MODULE!;
const cryptoSpecifier = process.env.PREP_CRYPTO_MODULE!;
const expoSpecifier = process.env.PREP_EXPO_MODULE!;
const expoFetchSpecifier = process.env.PREP_EXPO_FETCH_MODULE!;
const ingestSpecifier = process.env.PREP_INGEST_MODULE!;
const connectorContractsSpecifier = process.env.PREP_CONNECTOR_CONTRACTS_MODULE!;
const events: string[] = [];
const nativeCalls: Array<{ method: string; args: unknown[] }> = [];
let result: unknown = null;
let error: string | null = null;
const uploadEvidence: { sent: string[]; fetchPaths: string[] } = { sent: [], fetchPaths: [] };
const savedOriginalGeneration = context.scenario === "resume-old-generation" ? "3".repeat(48) : context.generation;
const savedChat = {
  network: "whatsapp",
  accountId: context.accountId,
  conversationId: context.chat.conversationId,
};
const savedSubsetAfter = context.scenario === "resume-subset-drift" ? "18" : "17";
const savedWindowThrough = [
  "resume-window-through-drift",
  "resume-continuation-drift",
  "resume-continuation-not-blocked",
  "resume-continuation-complete",
].includes(context.scenario) ? "19" : "18";
const adjustedSavedWindowThrough = context.scenario === "resume-subset-drift" ? "20" : savedWindowThrough;
const savedBodyJson = JSON.stringify({
  version: 2,
  connectionId: context.connectionId,
  connectionGeneration: savedOriginalGeneration,
  chat: savedChat,
  after: savedSubsetAfter,
  through: adjustedSavedWindowThrough,
  observations: [{
    sequence: adjustedSavedWindowThrough,
    eventId: "saved-preparation-event",
    observedAt: "2026-10-06T00:00:00Z",
    kind: "message",
    source: { chat: savedChat, messageId: "saved-preparation-message", partId: "text" },
    senderId: "saved-preparation-sender",
    sourceTimestamp: "2026-10-06T00:00:00Z",
    originalMessageAt: "2026-10-06T00:00:00Z",
    text: "Saved synthetic upload body.",
  }],
});
const savedBodySha256 = createHash("sha256").update(savedBodyJson).digest("hex");

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done: (value: T) => void) => { resolve = done; });
  return { promise, resolve };
}
const gateStarted = deferred<void>();
const gateRelease = deferred<void>();
async function gate(name: string): Promise<void> {
  if (
    context.scenario !== "cancel-" + name &&
    context.scenario !== "timeout-native-link" &&
    !(context.scenario === "timeout-pending-list" && name === "pending-list") &&
    !(context.scenario === "timeout-saved-read" && name === "saved-read") &&
    !(context.scenario === "mutate-input" && name === "cookie") &&
    !(
      (context.scenario === "switch-native" ||
        context.scenario === "switch-group") &&
      name === "native-link"
    ) &&
    !(context.scenario === "switch-pending-list" && name === "pending-list") &&
    !(context.scenario === "switch-saved-read" && name === "saved-read")
  ) return;
  gateStarted.resolve();
  await gateRelease.promise;
}

const installationKey = "telephone-computer_installation-id_v1";
const existing = (() => {
  try { return readFileSync(securePath, "utf8"); }
  catch { return null; }
})();
const secureStore = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 73,
  async isAvailableAsync(): Promise<boolean> {
    events.push("secure:available");
    return true;
  },
  async getItemAsync(key: string, options: unknown): Promise<string | null> {
    events.push("secure:get");
    expect(key).toBe(installationKey);
    expect(options).toEqual({ keychainAccessible: 73 });
    if (context.scenario === "storage-failure") throw new Error("synthetic protected storage failure");
    await gate("secure-get");
    try { return readFileSync(securePath, "utf8"); }
    catch { return existing; }
  },
  async setItemAsync(key: string, value: string, options: unknown): Promise<void> {
    events.push("secure:set");
    expect(key).toBe(installationKey);
    expect(options).toEqual({ keychainAccessible: 73 });
    writeFileSync(securePath, value);
  },
};
const crypto = {
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: (): string => context.installationId,
  digestStringAsync: async (): Promise<string> => "a".repeat(64),
};

let freshScope: Record<string, unknown> | null = null;
let freshRegistrationId = "";
let paidChatUploadRead = false;
const rehydrationScenarios = new Set([
  "cancel-pending-list", "cancel-saved-read", "switch-pending-list",
  "switch-saved-read", "timeout-pending-list", "timeout-saved-read",
]);

const native = {
  async readWhatsAppPreparationLink(connectionId: string, generation: string, accountId: string): Promise<string> {
    events.push("native:link");
    nativeCalls.push({ method: "readWhatsAppPreparationLink", args: [connectionId, generation, accountId] });
    if (context.scenario === "candidate-failure") throw new Error("no linked local account");
    await gate("native-link");
    return JSON.stringify({
      version: 1, network: "whatsapp", connectionId, generation,
      accountId, linkEpoch: "b".repeat(48),
    });
  },
  async preparePaidChatWindow(connectionId: string, generation: string, encoded: string, expected: string): Promise<string> {
    events.push("native:window");
    const scope = JSON.parse(encoded) as Record<string, unknown>;
    nativeCalls.push({ method: "preparePaidChatWindow", args: [connectionId, generation, scope, expected] });
    await gate("native-window");
    const returnedScope = { ...scope };
    if (context.scenario === "native-scope-mismatch") returnedScope.actorId = "foreign-actor";
    if (context.scenario.startsWith("resume-scope-") && context.scenario !== "resume-scope-version") {
      const field = context.scenario.slice("resume-scope-".length);
      const value: Record<string, unknown> = {
        controlOrigin: "https://other.example.test",
        actorId: "foreign-actor",
        installationId: "foreign-installation",
        registrationId: "foreign-registration",
        sourceLinkId: "foreign-source-link",
        ownerConnectionId: "foreign-owner-connection",
        connectionId: "3".repeat(48),
        network: "instagram",
        accountId: "foreign-account",
        linkEpoch: "4".repeat(48),
        groupId: "foreign-group",
        portalId: "foreign-chat",
        accessRevision: 999,
        ruleRevision: 999,
        selectionMode: "all",
        assignmentId: "foreign-assignment",
        assignmentEpoch: 999,
      };
      returnedScope[field] = value[field];
    }
    const through = expected === "0" ? "3" : String(Number(expected) + 3);
    const replay = context.scenario.startsWith("resume-") && context.scenario !== "resume-none" && context.scenario !== "resume-nonzero";
    const replayThrough = String(Number(expected) + 1);
    const widenedReplay = context.scenario === "resume-subset-drift" ||
      context.scenario === "resume-continuation-drift" ||
      context.scenario === "resume-continuation-not-blocked" ||
      context.scenario === "resume-continuation-complete";
    const continuation = replay
      ? context.scenario === "resume-continuation-drift"
        ? { kind: "blocked", subsetAfter: "18", reason: "pending_receipt", unresolvedReceipts: true }
        : context.scenario === "resume-continuation-not-blocked"
          ? { kind: "ready", subsetAfter: "17", unresolvedReceipts: true }
          : context.scenario === "resume-continuation-complete"
            ? { kind: "complete", unresolvedReceipts: true }
            : { kind: "blocked", subsetAfter: "17", reason: "pending_receipt", unresolvedReceipts: true }
      : context.scenario === "continuation-pending"
      ? { kind: "blocked", subsetAfter: expected, reason: "pending_receipt", unresolvedReceipts: true }
      : context.scenario === "continuation-source-changed"
        ? { kind: "blocked", subsetAfter: expected, reason: "source_changed", unresolvedReceipts: true }
        : context.scenario === "continuation-complete"
          ? { kind: "complete", unresolvedReceipts: true }
          : context.scenario === "continuation-invalid-boundary"
            ? { kind: "ready", subsetAfter: String(Number(through) + 1), unresolvedReceipts: false }
            : context.scenario === "continuation-invalid-blocked"
              ? { kind: "blocked", subsetAfter: expected, reason: "pending_receipt", unresolvedReceipts: false }
              : { kind: "ready", subsetAfter: context.scenario === "continuation-ready" ? "1" : expected, unresolvedReceipts: context.scenario === "continuation-ready" };
    const output = {
      version: 1, kind: replay && context.scenario === "resume-result-prepared" ? "prepared" : replay ? "replayed" : "prepared", connectionId, generation,
      scope: returnedScope, scopeId: replay ? "9" : "1", cursorSequence: replay && widenedReplay ? adjustedSavedWindowThrough : replay ? replayThrough : through,
      continuation,
      window: {
        windowId: replay && context.scenario === "resume-window-id-drift" ? "16" : replay ? "17" : "1",
        afterSequence: replay && context.scenario === "resume-window-after-drift" ? "15" : expected,
        throughSequence: replay && widenedReplay ? adjustedSavedWindowThrough : replay ? replayThrough : through,
        count: 3, identityDigest: "a".repeat(64), selected: 2, deferred: 1,
      },
    };
    if (replay && context.scenario === "resume-window-digest-drift")
      output.window.identityDigest = "c".repeat(64);
    if (replay && context.scenario === "resume-window-id-drift")
      output.window.windowId = "16";
    if (replay && context.scenario === "resume-scope-version")
      output.scope.version = 2;
    writeFileSync(nativePath, JSON.stringify(output));
    return JSON.stringify(output);
  },
  async readPaidChatUpload(connectionId: string, generation: string, encodedScope: string, windowId: string, subsetAfter: string, encodedTransport: string): Promise<string> {
    paidChatUploadRead = true;
    const scope = JSON.parse(encodedScope) as Record<string, unknown>;
    const transport = JSON.parse(encodedTransport) as Record<string, unknown>;
    nativeCalls.push({ method: "readPaidChatUpload", args: [connectionId, generation, scope, windowId, subsetAfter, transport] });
    if (context.scenario.startsWith("upload-lease-")) {
      const chat = {
        network: "whatsapp",
        accountId: context.accountId,
        conversationId: context.chat.conversationId,
      };
      const bodyJson = JSON.stringify({
        version: 2,
        connectionId,
        connectionGeneration: generation,
        chat,
        after: subsetAfter,
        through: "1",
        observations: [{
          sequence: "1",
          eventId: "synthetic-event-a",
          observedAt: "2026-10-06T00:00:00Z",
          kind: "message",
          source: { chat, messageId: "synthetic-message-a", partId: "text" },
          senderId: "synthetic-sender-a",
          sourceTimestamp: "2026-10-06T00:00:00Z",
          originalMessageAt: "2026-10-06T00:00:00Z",
          text: "Synthetic upload fixture.",
        }],
      });
      return JSON.stringify(LocalPaidUploadResult.assert({
        version: 1,
        connectionId,
        generation,
        scope,
        scopeId: "1",
        windowId,
        windowAfter: "0",
        windowThrough: "3",
        windowIdentityDigest: "a".repeat(64),
        subsetAfter,
        kind: "ready",
        subsetThrough: "1",
        encoderVersion: 1,
        batchId: "synthetic-batch-a",
        bodyJson,
        bodySha256: "a".repeat(64),
        bodyBytes: new TextEncoder().encode(bodyJson).byteLength,
        observationCount: 1,
        pending: 0,
        deferred: 0,
      }));
    }
    return JSON.stringify({
      version: 1, connectionId, generation, scope,
      scopeId: "1", windowId, windowAfter: "0", windowThrough: "3",
      windowIdentityDigest: "a".repeat(64), subsetAfter,
      kind: "saved_upload_unresolved",
      reason: context.scenario === "upload-unresolved-source-changed" ? "source_changed" : "pending_receipt",
    });
  },
  async listPendingPaidChatTerminals(connectionId: string, generation: string, controlOrigin: string, actorId: string, installationId: string, afterBatchId: string, limit: number): Promise<string> {
    nativeCalls.push({ method: "listPendingPaidChatTerminals", args: [connectionId, generation, controlOrigin, actorId, installationId, afterBatchId, limit] });
    if (context.scenario.startsWith("resume-") || rehydrationScenarios.has(context.scenario))
      await gate("pending-list");
    if (context.scenario === "upload-unresolved-pending" && !paidChatUploadRead)
      return JSON.stringify([]);
    if (context.scenario === "upload-unresolved-pending") {
      const preparation = JSON.parse(readFileSync(nativePath, "utf8")) as {
        scope: { registrationId: string; sourceLinkId: string; ownerConnectionId: string; linkEpoch: string };
        window: { windowId: string; identityDigest: string };
      };
      return JSON.stringify([{
        registrationId: preparation.scope.registrationId,
        sourceLinkId: preparation.scope.sourceLinkId,
        ownerConnectionId: preparation.scope.ownerConnectionId,
        localConnectionId: connectionId,
        connectionGeneration: generation,
        linkEpoch: preparation.scope.linkEpoch,
        batchId: "a".repeat(64),
        windowId: preparation.window.windowId,
        windowIdentityDigest: preparation.window.identityDigest,
        bodySha256: "b".repeat(64),
      }]);
    }
    if ((!context.scenario.startsWith("resume-") && !rehydrationScenarios.has(context.scenario)) || freshScope === null || context.scenario === "resume-none")
      return JSON.stringify([]);
    const makeCandidate = (index: number, matches: boolean): Record<string, unknown> => ({
      registrationId: matches ? freshScope!.registrationId : "other-registration",
      sourceLinkId: matches ? freshScope!.sourceLinkId : "other-source-link",
      ownerConnectionId: matches ? freshScope!.ownerConnectionId : "other-owner-connection",
      localConnectionId: connectionId,
      connectionGeneration: context.scenario === "resume-old-generation" ? "3".repeat(48) : generation,
      linkEpoch: matches ? freshScope!.linkEpoch : "4".repeat(48),
      batchId: index.toString(16).padStart(64, "0"),
      windowId: "17",
      windowIdentityDigest: "a".repeat(64),
      bodySha256: savedBodySha256,
    });
    const start = afterBatchId === "" ? 0 : Number.parseInt(afterBatchId.slice(-2), 16) + 1;
    if (context.scenario === "resume-limit")
      return JSON.stringify(Array.from({ length: 10 }, (_value, offset) => makeCandidate(start + offset, false)));
    if (context.scenario === "resume-later-page") {
      if (start === 0)
        return JSON.stringify(Array.from({ length: 10 }, (_value, offset) => makeCandidate(start + offset, false)));
      return JSON.stringify([makeCandidate(start, true)]);
    }
    if (context.scenario === "resume-none") return JSON.stringify([]);
    if (context.scenario === "resume-ambiguous")
      return JSON.stringify([makeCandidate(start, true), makeCandidate(start + 1, true)]);
    return JSON.stringify([makeCandidate(start, true)]);
  },
  async readSavedPaidChatUpload(connectionId: string, generation: string, controlOrigin: string, actorId: string, installationId: string, batchId: string): Promise<string> {
    nativeCalls.push({ method: "readSavedPaidChatUpload", args: [connectionId, generation, controlOrigin, actorId, installationId, batchId] });
    if (context.scenario === "upload-unresolved-pending")
      return JSON.stringify({ version: 1, kind: "saved_blocked", connectionId, generation, batchId, reason: "batch_conflict" });
    if ((!context.scenario.startsWith("resume-") && !rehydrationScenarios.has(context.scenario)) || freshScope === null)
      throw new Error("Unexpected saved upload read");
    await gate("saved-read");
    if (context.scenario === "resume-saved-blocked")
      return JSON.stringify({ version: 1, kind: "saved_blocked", connectionId, generation, batchId, reason: "source_changed" });
    const scope = { ...freshScope };
    if (context.scenario === "resume-foreign-scope") {
      scope.groupId = "other-group";
      scope.accountId = "other-account";
      scope.portalId = "other-chat";
    }
    if (context.scenario.startsWith("resume-scope-") && context.scenario !== "resume-scope-version") {
      const field = context.scenario.slice("resume-scope-".length);
      const value: Record<string, unknown> = {
        controlOrigin: "https://other.example.test",
        actorId: "foreign-actor",
        installationId: "foreign-installation",
        registrationId: "foreign-registration",
        sourceLinkId: "foreign-source-link",
        ownerConnectionId: "foreign-owner-connection",
        connectionId: "3".repeat(48),
        network: "instagram",
        accountId: "foreign-account",
        linkEpoch: "4".repeat(48),
        groupId: "foreign-group",
        portalId: "foreign-chat",
        accessRevision: 999,
        ruleRevision: 999,
        selectionMode: "all",
        assignmentId: "foreign-assignment",
        assignmentEpoch: 999,
      };
      scope[field] = value[field];
    }
    if (context.scenario === "resume-scope-version") scope.version = 2;
    const lookup = {
      registrationId: freshScope.registrationId,
      sourceLinkId: freshScope.sourceLinkId,
      ownerConnectionId: freshScope.ownerConnectionId,
      localConnectionId: connectionId,
      connectionGeneration: context.scenario === "resume-old-generation" ? "3".repeat(48) : generation,
      linkEpoch: freshScope.linkEpoch,
      batchId,
      windowId: "17",
      windowIdentityDigest: "a".repeat(64),
      bodySha256: savedBodySha256,
    };
    const saved: Record<string, unknown> = {
      version: 1,
      kind: "saved_ready",
      connectionId,
      generation,
      scope,
      scopeId: "9",
      windowId: "17",
      windowAfter: context.scenario === "resume-window-after-drift" ? "16" : "17",
      windowThrough: adjustedSavedWindowThrough,
      windowIdentityDigest: "a".repeat(64),
      subsetAfter: savedSubsetAfter,
      originalGeneration: lookup.connectionGeneration,
      originalTransport: { sessionId: "saved-session", reservationId: "saved-reservation", workerFence: 1, leaseId: "saved-lease", leaseGeneration: 0 },
      subsetThrough: adjustedSavedWindowThrough,
      encoderVersion: 1,
      batchId,
      bodyJson: savedBodyJson,
      bodySha256: savedBodySha256,
      bodyBytes: new TextEncoder().encode(savedBodyJson).byteLength,
      observationCount: 1,
      lookup,
      lookupDigest: "c".repeat(64),
      bindingDigest: "d".repeat(64),
      memberDigest: "e".repeat(64),
    };
    if (context.scenario === "resume-scope-version") saved.scope = { ...scope, version: 2 };
    if (context.scenario === "resume-window-through-drift") saved.windowThrough = "19";
    return JSON.stringify(saved);
  },
  async recordPaidChatUploadResult(...args: unknown[]): Promise<void> {
    nativeCalls.push({ method: "recordPaidChatUploadResult", args });
  },
  async recordPaidChatTerminal(...args: unknown[]): Promise<void> {
    nativeCalls.push({ method: "recordPaidChatTerminal", args });
  },
};

mock.module(secureStoreSpecifier, () => secureStore);
mock.module(cryptoSpecifier, () => crypto);
mock.module(expoSpecifier, () => ({ requireNativeModule: () => native }));
mock.module(expoFetchSpecifier, () => ({
  fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    globalThis.fetch(input, init),
}));
const { preparePaidChat, uploadPaidChat } = await import(ingestSpecifier);
const {
  LocalPaidPreparationResult,
  LocalPaidUploadResult,
} = await import(connectorContractsSpecifier);

test("real composition scenario", async () => {
  const current = {
    actorId: context.actorId, sessionId: context.sessionId, groupId: context.groupId,
    accessRevision: context.accessRevision, ruleRevision: context.ruleRevision,
    connectionId: context.connectionId, generation: context.generation,
    foreground: true,
  };
  const proposed = {
    origin: context.origin,
    actorId: context.actorId,
    sessionId: context.sessionId,
    account: { accountId: context.accountId, connection: {
      version: 1, network: "whatsapp", connectionId: context.connectionId,
      generation: context.generation,
    } },
    chat: context.chat,
    groupId: context.groupId,
    expectedAccessRevision: context.accessRevision,
    expectedRuleRevision: context.ruleRevision,
    selectionMode: "explicit",
    expectedAfterSequence: context.scenario === "resume-nonzero" ? "17" : "0",
  };
  const controller = new AbortController();
  const fetcher = globalThis.fetch;
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const response = await fetcher(input, init);
    if (url.pathname === "/v1/me") {
      events.push("http:me");
      await gate("me");
      if (context.scenario === "actor-mismatch") {
        return Response.json({ id: "different-actor", name: "Synthetic", email: "owner@example.test" });
      }
    }
    if (url.pathname === "/v1/ingest/devices") {
      events.push("http:device");
      await gate("device");
      if (response.ok) {
        const registered = await response.clone().json() as { registrationId: string };
        freshRegistrationId = registered.registrationId;
      }
    }
    if (url.pathname === "/v1/ingest/source-links") {
      events.push("http:source-link");
      await gate("source");
      if (context.scenario === "source-echo-mismatch" && response.status === 200) {
        const payload = await response.json() as Record<string, unknown>;
        payload.ownerId = "foreign-owner";
        return Response.json(payload, { status: 200 });
      }
      if (response.ok) {
        const registered = await response.clone().json() as {
          sourceLinkId: string; ownerConnectionId: string; assignmentId: string;
          assignmentEpoch: number; accessRevision: number; ruleRevision: number;
          selectionMode: "all" | "explicit"; chat: typeof context.chat;
        };
        freshScope = {
          version: 1,
          controlOrigin: context.origin,
          actorId: context.actorId,
          installationId: context.installationId,
          registrationId: freshRegistrationId,
          sourceLinkId: registered.sourceLinkId,
          ownerConnectionId: registered.ownerConnectionId,
          connectionId: context.connectionId,
          network: "whatsapp",
          accountId: context.accountId,
          linkEpoch: "b".repeat(48),
          groupId: context.groupId,
          portalId: context.chat.conversationId,
          accessRevision: registered.accessRevision,
          ruleRevision: registered.ruleRevision,
          selectionMode: registered.selectionMode,
          assignmentId: registered.assignmentId,
          assignmentEpoch: registered.assignmentEpoch,
        };
      }
    }
    return response;
  }, { preconnect: fetcher.preconnect });

  const pending = preparePaidChat(
    { getCookie: async (): Promise<string> => { events.push("cookie"); await gate("cookie"); return context.cookie; } },
    proposed,
    controller.signal,
    () => current.foreground &&
      current.actorId === context.actorId && current.sessionId === context.sessionId &&
      current.groupId === context.groupId && current.accessRevision === context.accessRevision &&
      current.ruleRevision === context.ruleRevision && current.connectionId === context.connectionId &&
      current.generation === context.generation,
  );
  const settled = pending.then(
    (value) => ({ value, rejection: null as string | null }),
    (cause: unknown) => ({
      value: null,
      rejection: cause instanceof Error ? cause.message : String(cause),
    }),
  );
  if (
    context.scenario.startsWith("cancel-") ||
    context.scenario === "timeout-native-link" ||
    context.scenario === "timeout-pending-list" ||
    context.scenario === "timeout-saved-read"
  ) {
    await gateStarted.promise;
    if (context.scenario.startsWith("timeout-")) {
      await new Promise<void>((resolve) => setTimeout(resolve, 30_050));
    } else {
      controller.abort();
    }
    gateRelease.resolve();
    const outcome = await settled;
    result = outcome.value;
    error = outcome.rejection;
    expect(error).toBe("Preparation cancelled");
  } else if (context.scenario === "mutate-input") {
    await gateStarted.promise;
    proposed.actorId = "mutated-actor";
    proposed.origin = "https://attacker.example.test";
    proposed.groupId = "mutated-group";
    proposed.expectedAccessRevision = 999;
    proposed.expectedRuleRevision = 999;
    proposed.chat.accountId = "mutated-account";
    proposed.chat.conversationId = "mutated-chat";
    proposed.account.accountId = "mutated-account";
    proposed.account.connection.connectionId = "3".repeat(48);
    proposed.account.connection.generation = "4".repeat(48);
    gateRelease.resolve();
    const outcome = await settled;
    result = outcome.value;
    error = outcome.rejection;
    expect(error).toBeNull();
  } else if (context.scenario === "switch-group" || context.scenario === "switch-native") {
    await gateStarted.promise;
    if (context.scenario === "switch-group") current.groupId = "new-group";
    else current.connectionId = "3".repeat(48);
    gateRelease.resolve();
    const outcome = await settled;
    result = outcome.value;
    error = outcome.rejection;
    expect(error).toBe("Preparation cancelled");
  } else if (
    context.scenario === "switch-pending-list" ||
    context.scenario === "switch-saved-read"
  ) {
    await gateStarted.promise;
    current.connectionId = "3".repeat(48);
    gateRelease.resolve();
    const outcome = await settled;
    result = outcome.value;
    error = outcome.rejection;
    expect(error).toBe("Preparation cancelled");
  } else {
    const outcome = await settled;
    result = outcome.value;
    error = outcome.rejection;
  }
  globalThis.fetch = fetcher;

  if (
    context.scenario.startsWith("upload-unresolved-") ||
    context.scenario.startsWith("upload-lease-")
  ) {
    const preparation = LocalPaidPreparationResult.assert(JSON.parse(readFileSync(nativePath, "utf8")));
    if (preparation.kind === "empty") throw new Error("Missing prepared native window");
    const local = preparation.scope;
    const ingestScope = {
      actorId: local.actorId,
      sessionId: context.sessionId,
      registrationId: local.registrationId,
      sourceLinkId: local.sourceLinkId,
      ownerConnectionId: local.ownerConnectionId,
      connectionId: local.connectionId,
      connectionGeneration: preparation.generation,
      linkEpoch: local.linkEpoch,
      groupId: local.groupId,
      chat: { network: "whatsapp", accountId: local.accountId, conversationId: local.portalId },
      accessRevision: local.accessRevision,
      ruleRevision: local.ruleRevision,
      assignmentId: local.assignmentId,
      assignmentEpoch: local.assignmentEpoch,
    };
    const resource = { slotId: "slot-a", workerId: "worker-a", machineId: "machine-a", volumeId: "volume-a", resourceGeneration: 1 };
    const reservationUntil = new Date(Date.now() + 60_000).toISOString();
    const uploadSocketUntil = new Date(Date.now() + 30_000).toISOString();
    const reservation = {
      kind: "reserved", scope: ingestScope, resource, reservationId: "reservation-a",
      reservationUntil, workerFence: 3, workerURL: "wss://worker.example.test/upload",
    };
    const ticket = {
      ...reservation, kind: "ticket", grantId: "grant-a", ticket: "a".repeat(64),
      ticketUntil: new Date(Date.now() + 30_000).toISOString(),
    };
    const uploadGrant = {
      scope: ingestScope,
      resource,
      reservationId: "reservation-a",
      reservationUntil,
      workerFence: 3,
      grantId: "grant-a",
      socketId: "socket-a",
      socketUntil: uploadSocketUntil,
    };
    const fetchPaths: string[] = [];
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      fetchPaths.push(url.pathname);
      if (url.pathname === "/v1/me") return Response.json({ id: context.actorId, name: "Actor", email: "owner@example.test" });
      if (url.pathname === "/v1/ingest/reservations") return Response.json(reservation);
      if (url.pathname === "/v1/ingest/tickets") return Response.json(ticket);
      if (url.pathname === "/v1/ingest/context-tickets") return Response.json({ kind: "not_authorized" }, { status: 403 });
      if (url.pathname === "/v1/ingest/terminals/lookup") return Response.json({
        version: 1,
        kind: "committed",
        disposition: "complete_for_job",
        historyCoverage: "local_partial",
        lookupDigest: "b".repeat(64),
        bindingDigest: "c".repeat(64),
        observationCount: 1,
        memberDigest: "d".repeat(64),
        candidateId: "e".repeat(64),
        candidateDigest: "f".repeat(64),
        acceptanceId: "1".repeat(64),
        acceptanceDigest: "2".repeat(64),
        acceptedAt: new Date().toISOString(),
      });
      throw new Error("Unexpected upload control request: " + url.pathname);
    }, { preconnect: fetcher.preconnect });
    let monotonicNow = 1_000;
    Object.defineProperty(globalThis.performance, "now", {
      configurable: true,
      value: () => monotonicNow,
    });
    class UploadSocket {
      static OPEN = 1;
      readyState = 0;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_url: string, _protocols: undefined, _options: { headers: Record<string, string> }) {
        queueMicrotask(() => {
          this.readyState = UploadSocket.OPEN;
          this.emit({ kind: "connected", grant: uploadGrant });
        });
      }
      emit(frame: unknown): void { this.onmessage?.({ data: JSON.stringify(frame) }); }
      send(encoded: string | Uint8Array): void {
        if (typeof encoded !== "string") {
          this.sendBody(encoded);
          return;
        }
        uploadEvidence.sent.push(encoded);
        const frame = JSON.parse(encoded) as { kind: string };
        if (frame.kind === "lease") {
          const expiredRecovery = context.scenario === "upload-lease-expired-reuse";
          queueMicrotask(() => this.emit({
            kind: "lease",
            lease: {
              leaseId: expiredRecovery ? "fresh-lease-b" : "live-lease-a",
              generation: expiredRecovery ? 2 : 1,
              remainingMs: expiredRecovery ? 20_000 : 30_000,
            },
          }));
        } else if (frame.kind === "declare") {
          queueMicrotask(() => this.emit({
            kind: "ready_for_body",
            admission: {
              claimId: "synthetic-claim-a",
              grant: uploadGrant,
              declaration: JSON.parse(encoded),
              remainingMs: 5_000,
            },
          }));
        }
      }
      sendBody(_body: Uint8Array): void {
        uploadEvidence.sent.push("<binary-body>");
        queueMicrotask(() => this.emit({
          kind: "received",
          batchId: "synthetic-batch-a",
          workerFence: 3,
          reservationUntil,
        }));
      }
      close(): void { this.readyState = 3; this.onclose?.(); }
    }
    globalThis.WebSocket = UploadSocket as unknown as typeof WebSocket;
    const controller = new AbortController();
    const uploadLocal = preparation.scope;
    const chat = {
      network: "whatsapp",
      accountId: uploadLocal.accountId,
      conversationId: uploadLocal.portalId,
    };
    const scopeIdentity = JSON.stringify([
      uploadLocal.actorId,
      context.sessionId,
      uploadLocal.registrationId,
      uploadLocal.sourceLinkId,
      uploadLocal.ownerConnectionId,
      uploadLocal.connectionId,
      preparation.generation,
      uploadLocal.linkEpoch,
      uploadLocal.groupId,
      JSON.stringify([chat.network, chat.accountId, null, chat.conversationId]),
      uploadLocal.accessRevision,
      uploadLocal.ruleRevision,
      uploadLocal.assignmentId,
      uploadLocal.assignmentEpoch,
    ]);
    const expiredRecovery = context.scenario === "upload-lease-expired-reuse";
    const oldDeadline = expiredRecovery ? 999 : 5_000;
    const owned = {
      current: {
        identity: JSON.stringify([
          uploadLocal.controlOrigin,
          uploadLocal.installationId,
          uploadLocal.selectionMode,
          scopeIdentity,
        ]),
        reservationOperationId: "seeded-reservation-operation",
        leaseOperationId: "seeded-lease-operation",
        reservation: null,
        reservationDeadline: 0,
        lease: {
          leaseId: expiredRecovery ? "expired-lease-a" : "live-lease-a",
          generation: 1,
      },
        leaseDeadline: oldDeadline,
      },
    };
    let upload: unknown = null;
    let uploadError: string | null = null;
    try {
      upload = await uploadPaidChat(
        { getCookie: async () => context.cookie },
        { sessionId: context.sessionId, preparation, subsetAfter: "0" },
        owned,
        controller.signal,
        () => true,
      );
    } catch (cause) {
      uploadError = cause instanceof Error ? cause.message : String(cause);
    }
    result = {
      preparation,
      upload,
      uploadError,
      evidence: {
        sent: uploadEvidence.sent,
        fetchPaths,
        nativeMethods: nativeCalls.map((call) => call.method),
        initialDeadline: oldDeadline,
        finalDeadline: owned.current?.leaseDeadline ?? null,
        leaseOperationId: owned.current?.leaseOperationId ?? null,
      },
    };
  }

  if (context.scenario === "success") {
    expect(error).toBeNull();
    expect(result).toMatchObject({ kind: "prepared", scope: { groupId: context.groupId }, cursorSequence: "3" });
  }
  if (context.scenario === "mutate-input") {
    expect(error).toBeNull();
    expect(result).toMatchObject({ kind: "prepared", scope: { groupId: context.groupId } });
  }
  if (context.scenario === "switch-group" || context.scenario === "switch-native")
    expect(error).toBe("Preparation cancelled");
  if (context.scenario === "candidate-failure") expect(error).toBe("no linked local account");
  if (context.scenario === "storage-failure") expect(error).toBe("synthetic protected storage failure");
  if (context.scenario === "actor-mismatch") expect(error).toBe("Account session changed");
  if (context.scenario === "source-echo-mismatch") expect(error).toBe("Control source link response mismatch");
  if (context.scenario === "native-scope-mismatch") expect(error).toBe("Native preparation returned a foreign scope");
  if (context.scenario === "group-denied") expect(error).toBe("Group preparation access changed");

  writeFileSync(reportPath, JSON.stringify({ error, events, nativeCalls, result }));
}, context.scenario.startsWith("timeout-") ? 40_000 : 15_000);
`;

async function runWorker(
  app: re<Fixture>,
  owner: re<ReadyOwner>,
  scenario: string,
): Promise<WorkerReport> {
  const directory = await makeTempDir("telephone-preparation-worker-");
  directories.push(directory);
  const contextPath = join(directory, "context.json");
  const reportPath = join(directory, "report.json");
  const securePath = join(directory, "installation-id");
  const nativePath = join(directory, "native-result.json");
  const context: WorkerContext = {
    actorId: owner.actorId,
    accountId: owner.chat.accountId,
    accessRevision: owner.accessRevision,
    chat: owner.chat,
    connectionId: "1".repeat(48),
    generation: "2".repeat(48),
    groupId: owner.groupId,
    origin: app.origin,
    ruleRevision: owner.ruleRevision,
    sessionId: owner.sessionId,
    cookie: owner.cookie,
    installationId: crypto.randomUUID(),
    scenario,
  };
  try {
    writeFileSync(contextPath, JSON.stringify(context));
    writeFileSync(join(directory, "worker.test.ts"), workerProgram);
    const child = Bun.spawn(
      [process.execPath, "test", join(directory, "worker.test.ts")],
      {
        cwd: repository,
        env: {
          ...process.env,
          PREP_CONTEXT: contextPath,
          PREP_REPORT: reportPath,
          PREP_SECURE_STORE: securePath,
          PREP_NATIVE_STATE: nativePath,
          PREP_SECURE_MODULE: secureStoreModule,
          PREP_CRYPTO_MODULE: cryptoModule,
          PREP_EXPO_MODULE: expoModule,
          PREP_EXPO_FETCH_MODULE: expoFetchModule,
          PREP_INGEST_MODULE: ingestModule,
          PREP_CONNECTOR_CONTRACTS_MODULE: connectorContractsModule,
        },
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    const exitCode = await child.exited;
    if (exitCode !== 0)
      throw new Error(`isolated ${scenario} worker failed (${exitCode})`);
    return JSON.parse(await Bun.file(reportPath).text()) as WorkerReport;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function callsFor(app: re<Fixture>, scenarioStart: number): HttpObservation[] {
  return app.requests.slice(scenarioStart);
}

test("paid-chat preparation composes native lineage and snapshots mutable inputs", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const initialDeviceRows = await app.db
      .selectFrom("ingest_devices")
      .selectAll()
      .execute();
    expect(initialDeviceRows).toEqual([]);

    const beforeSuccess = app.requests.length;
    const success = await runWorker(app, owner, "success");
    const successCalls = callsFor(app, beforeSuccess);
    expect(success.error).toBeNull();
    expect(success.events).toEqual([
      "native:link",
      "secure:available",
      "secure:get",
      "secure:set",
      "secure:get",
      "cookie",
      "http:me",
      "http:device",
      "http:source-link",
      "native:window",
    ]);
    expect(
      success.nativeCalls.map(
        (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
      ),
    ).toEqual([
      "readWhatsAppPreparationLink",
      "listPendingPaidChatTerminals",
      "preparePaidChatWindow",
    ]);
    expect(
      successCalls.map(
        (call: r<HttpObservation>) => `${call.method} ${call.path}`,
      ),
    ).toEqual([
      "GET /v1/me",
      "POST /v1/ingest/devices",
      "POST /v1/ingest/source-links",
    ]);
    const deviceBody = successCalls[1]?.body as Record<string, unknown>;
    expect(Object.keys(deviceBody).sort()).toEqual(["installationId"]);
    const sourceBody = successCalls[2]?.body as Record<string, unknown>;
    expect(Object.keys(sourceBody).sort()).toEqual([
      "chat",
      "expectedAccessRevision",
      "expectedRuleRevision",
      "groupId",
      "linkEpoch",
      "localConnectionId",
      "registrationId",
    ]);
    expect(sourceBody.chat).toEqual(owner.chat);
    expect(success.nativeCalls[0]?.args).toEqual([
      "1".repeat(48),
      "2".repeat(48),
      owner.chat.accountId,
    ]);
    const nativeScope = success.nativeCalls[2]?.args[2] as Record<
      string,
      unknown
    >;
    expect(nativeScope).toMatchObject({
      actorId: owner.actorId,
      groupId: owner.groupId,
      portalId: owner.chat.conversationId,
      selectionMode: "explicit",
      connectionId: "1".repeat(48),
      accountId: owner.chat.accountId,
    });
    expect(success.nativeCalls[2]?.args[3]).toBe("0");
    expect(success.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { count: 3, selected: 2, deferred: 1 },
    });
    expect(
      await app.db.selectFrom("ingest_devices").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await app.db.selectFrom("device_source_links").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await app.db.selectFrom("owner_source_connections").selectAll().execute(),
    ).toHaveLength(1);

    const beforeMutation = app.requests.length;
    const mutatedInput = await runWorker(app, owner, "mutate-input");
    const mutationCalls = callsFor(app, beforeMutation);
    expect(mutatedInput.error).toBeNull();
    expect((mutationCalls[2]?.body as Record<string, unknown>).chat).toEqual(
      owner.chat,
    );
    expect(mutatedInput.nativeCalls[0]?.args).toEqual([
      "1".repeat(48),
      "2".repeat(48),
      owner.chat.accountId,
    ]);
    expect(
      (mutatedInput.nativeCalls[2]?.args[2] as Record<string, unknown>).groupId,
    ).toBe(owner.groupId);
  }));

test(
  "normal preparation rehydrates the single exact saved upload from a later bounded page",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const start = app.requests.length;
      const resumed = await runWorker(app, owner, "resume-later-page");
      expect(resumed.error).toBeNull();
      expect(resumed.result).toMatchObject({
        kind: "replayed",
        scopeId: "9",
        window: {
          windowId: "17",
          afterSequence: "17",
          throughSequence: "18",
          identityDigest: "a".repeat(64),
        },
        continuation: {
          kind: "blocked",
          subsetAfter: "17",
          reason: "pending_receipt",
          unresolvedReceipts: true,
        },
      });
      const pages = resumed.nativeCalls.filter(
        (call: r<WorkerReport["nativeCalls"][number]>) =>
          call.method === "listPendingPaidChatTerminals",
      );
      expect(pages).toHaveLength(2);
      expect(pages[0]?.args[5]).toBe("");
      expect(pages[0]?.args[6]).toBe(10);
      expect(pages[1]?.args[5]).toBe((9).toString(16).padStart(64, "0"));
      expect(pages[1]?.args[6]).toBe(10);
      expect(
        resumed.nativeCalls.filter(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        ),
      ).toHaveLength(1);
      const prepared = resumed.nativeCalls.find(
        (call: r<WorkerReport["nativeCalls"][number]>) =>
          call.method === "preparePaidChatWindow",
      );
      expect(prepared?.args[3]).toBe("17");
      expect(
        callsFor(app, start).map((call: r<HttpObservation>) => call.path),
      ).toEqual(["/v1/me", "/v1/ingest/devices", "/v1/ingest/source-links"]);

      const noPending = await runWorker(app, owner, "resume-none");
      expect(noPending.error).toBeNull();
      expect(
        noPending.nativeCalls.map(
          (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
        ),
      ).toEqual([
        "readWhatsAppPreparationLink",
        "listPendingPaidChatTerminals",
        "preparePaidChatWindow",
      ]);
      expect(noPending.nativeCalls[2]?.args[3]).toBe("0");

      const laterCursor = await runWorker(app, owner, "resume-nonzero");
      expect(laterCursor.error).toBeNull();
      expect(
        laterCursor.nativeCalls.map(
          (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
        ),
      ).toEqual(["readWhatsAppPreparationLink", "preparePaidChatWindow"]);
      expect(laterCursor.nativeCalls[1]?.args[3]).toBe("17");

      const oldGeneration = await runWorker(
        app,
        owner,
        "resume-old-generation",
      );
      expect(oldGeneration.error).toBeNull();
      expect(oldGeneration.result).toMatchObject({ kind: "replayed" });
      expect(
        oldGeneration.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        ),
      ).toBe(true);
    }),
  60_000,
);

test(
  "normal preparation refuses ambiguous, unbounded, foreign, and blocked saved uploads",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      for (const [
        scenario,
        expectedError,
        expectedPageCount,
        savedReadCount,
      ] of [
        ["resume-limit", "Saved preparation selection unavailable", 10, 0],
        ["resume-ambiguous", "Saved preparation selection unavailable", 1, 0],
        ["resume-foreign-scope", "Saved preparation scope changed", 1, 1],
        ["resume-saved-blocked", "Saved preparation source unavailable", 1, 1],
      ] as const) {
        const start = app.requests.length;
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe(expectedError);
        const pages = report.nativeCalls.filter(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "listPendingPaidChatTerminals",
        );
        expect(pages).toHaveLength(expectedPageCount);
        expect(
          pages.every(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.args[6] === 10,
          ),
        ).toBe(true);
        if (scenario === "resume-limit") {
          expect(pages[9]?.args[5]).toBe((89).toString(16).padStart(64, "0"));
          expect(pages[0]?.args[5]).toBe("");
        }
        expect(
          report.nativeCalls.filter(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "readSavedPaidChatUpload",
          ),
        ).toHaveLength(savedReadCount);
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "preparePaidChatWindow",
          ),
        ).toBe(false);
        expect(
          callsFor(app, start).map((call: r<HttpObservation>) => call.path),
        ).toEqual(["/v1/me", "/v1/ingest/devices", "/v1/ingest/source-links"]);
      }
    }),
  60_000,
);

test(
  "normal preparation rejects saved scope, window, subset, and replay drift",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const fields = [
        "controlOrigin",
        "actorId",
        "installationId",
        "registrationId",
        "sourceLinkId",
        "ownerConnectionId",
        "connectionId",
        "network",
        "accountId",
        "linkEpoch",
        "groupId",
        "portalId",
        "accessRevision",
        "ruleRevision",
        "selectionMode",
        "assignmentId",
        "assignmentEpoch",
        "version",
      ];
      const nativeFields = new Set([
        "controlOrigin",
        "actorId",
        "installationId",
        "registrationId",
        "sourceLinkId",
        "ownerConnectionId",
        "connectionId",
        "linkEpoch",
      ]);
      const schemaFields = new Set(["network", "version"]);
      const scenarios = [
        ...fields.map(
          (field) =>
            [
              `resume-scope-${field}`,
              schemaFields.has(field)
                ? "Native saved upload result invalid"
                : nativeFields.has(field)
                  ? "Native saved upload returned foreign evidence"
                  : "Saved preparation scope changed",
              false,
            ] as const,
        ),
        ["resume-window-id-drift", "Saved preparation window changed", true],
        [
          "resume-window-after-drift",
          "Native preparation window mismatch",
          true,
        ],
        [
          "resume-window-through-drift",
          "Saved preparation window changed",
          true,
        ],
        [
          "resume-window-digest-drift",
          "Saved preparation window changed",
          true,
        ],
        ["resume-subset-drift", "Saved preparation window changed", true],
        ["resume-continuation-drift", "Saved preparation window changed", true],
        [
          "resume-continuation-not-blocked",
          "Saved preparation window changed",
          true,
        ],
        [
          "resume-continuation-complete",
          "Saved preparation window changed",
          true,
        ],
        ["resume-result-prepared", "Saved preparation window changed", true],
      ] as const;
      for (const [scenario, expectedError, shouldPrepare] of scenarios) {
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe(expectedError);
        const didPrepare = report.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        );
        if (didPrepare !== shouldPrepare)
          throw new Error(
            `${scenario}: expected prepare=${shouldPrepare}, got ${didPrepare} (${report.error})`,
          );
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "readSavedPaidChatUpload",
          ),
        ).toBe(true);
        expect(report.result).toBeNull();
      }
    }),
  120_000,
);

test(
  "normal preparation cancellation fences pending lookup and saved read, with its deadline",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      for (const scenario of [
        "cancel-pending-list",
        "cancel-saved-read",
        "switch-pending-list",
        "switch-saved-read",
      ]) {
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe("Preparation cancelled");
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "preparePaidChatWindow",
          ),
        ).toBe(false);
      }
      const timedOut = await runWorker(app, owner, "timeout-pending-list");
      expect(timedOut.error).toBe("Preparation cancelled");
      expect(
        timedOut.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        ),
      ).toBe(false);
    }),
  45_000,
);

test("paid-chat preparation restores native continuation across remount and validates its boundary", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const firstMount = await runWorker(app, owner, "continuation-ready");
    const remount = await runWorker(app, owner, "continuation-ready");
    expect(firstMount.error).toBeNull();
    expect(remount.error).toBeNull();
    expect(firstMount.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: {
        kind: "ready",
        subsetAfter: "1",
        unresolvedReceipts: true,
      },
    });
    expect(remount.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: {
        kind: "ready",
        subsetAfter: "1",
        unresolvedReceipts: true,
      },
    });
    expect(remount.nativeCalls[2]?.args[3]).toBe("0");
    const firstContinuation = (firstMount.result as { continuation: unknown })
      .continuation;
    expect(remount.result).toMatchObject({
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: firstContinuation,
    });

    for (const scenario of [
      "continuation-pending",
      "continuation-source-changed",
    ]) {
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBeNull();
      expect(report.result).toMatchObject({
        continuation: {
          kind: "blocked",
          subsetAfter: "0",
          reason:
            scenario === "continuation-pending"
              ? "pending_receipt"
              : "source_changed",
          unresolvedReceipts: true,
        },
      });
    }

    const complete = await runWorker(app, owner, "continuation-complete");
    expect(complete.error).toBeNull();
    expect(complete.result).toMatchObject({
      continuation: { kind: "complete", unresolvedReceipts: true },
    });
    expect(JSON.stringify(complete.result)).not.toContain("subsetAfter");

    for (const scenario of [
      "continuation-invalid-boundary",
      "continuation-invalid-blocked",
    ]) {
      const report = await runWorker(app, owner, scenario);
      expect(report.result).toBeNull();
      expect(report.error).not.toBeNull();
    }
  }));

test("saved upload races return their reason before declaration, body, or provider work", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    for (const [scenario, reason] of [
      ["upload-unresolved-pending", "pending_receipt"],
      ["upload-unresolved-source-changed", "source_changed"],
    ] as const) {
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBeNull();
      expect(report.result).toMatchObject({
        upload: { kind: "saved_upload_unresolved", reason },
      });
      const reportValue = report.result as {
        preparation: {
          generation: string;
          scope: {
            connectionId: string;
            controlOrigin: string;
            actorId: string;
            installationId: string;
          };
        };
        evidence: {
          sent: string[];
          fetchPaths: string[];
          nativeMethods: string[];
        };
      };
      expect(
        reportValue.evidence.sent.map(
          (encoded) => (JSON.parse(encoded) as { kind: string }).kind,
        ),
      ).toEqual(["lease"]);
      expect(reportValue.evidence.fetchPaths.sort()).toEqual([
        "/v1/ingest/context-tickets",
        "/v1/ingest/reservations",
        "/v1/ingest/tickets",
        "/v1/me",
      ]);
      expect(reportValue.evidence.nativeMethods).toContain(
        "readPaidChatUpload",
      );
      expect(reportValue.evidence.nativeMethods).not.toContain(
        "recordPaidChatUploadResult",
      );
      expect(reportValue.evidence.nativeMethods).not.toContain(
        "recordPaidChatTerminal",
      );
      expect(report.nativeCalls).not.toContainEqual(
        expect.objectContaining({ method: "recordPaidChatUploadResult" }),
      );
      expect(report.nativeCalls).not.toContainEqual(
        expect.objectContaining({ method: "recordPaidChatTerminal" }),
      );
      expect(reportValue.evidence.fetchPaths).not.toContain(
        "/v1/ingest/terminals/lookup",
      );
      if (scenario === "upload-unresolved-pending") {
        expect(reportValue.evidence.nativeMethods).toEqual([
          "readWhatsAppPreparationLink",
          "listPendingPaidChatTerminals",
          "preparePaidChatWindow",
          "readWhatsAppPreparationLink",
          "readPaidChatUpload",
          "listPendingPaidChatTerminals",
          "readSavedPaidChatUpload",
        ]);
        const pendingList = report.nativeCalls.find(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "listPendingPaidChatTerminals",
        );
        expect(pendingList?.args).toEqual([
          reportValue.preparation.scope.connectionId,
          reportValue.preparation.generation,
          reportValue.preparation.scope.controlOrigin,
          reportValue.preparation.scope.actorId,
          reportValue.preparation.scope.installationId,
          "",
          10,
        ]);
        const savedRead = report.nativeCalls.find(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        );
        expect(savedRead?.args).toEqual([
          reportValue.preparation.scope.connectionId,
          reportValue.preparation.generation,
          reportValue.preparation.scope.controlOrigin,
          reportValue.preparation.scope.actorId,
          reportValue.preparation.scope.installationId,
          "a".repeat(64),
        ]);
      } else {
        expect(reportValue.evidence.nativeMethods).toEqual([
          "readWhatsAppPreparationLink",
          "listPendingPaidChatTerminals",
          "preparePaidChatWindow",
          "readWhatsAppPreparationLink",
          "readPaidChatUpload",
        ]);
      }
    }
  }));

test("an expired saved lease uses a fresh deadline through terminal ACK", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const report = await runWorker(app, owner, "upload-lease-expired-reuse");
    expect(report.error).toBeNull();
    const result = report.result as {
      upload: unknown;
      uploadError: string | null;
      evidence: {
        sent: string[];
        nativeMethods: string[];
        initialDeadline: number;
        finalDeadline: number | null;
        leaseOperationId: string | null;
      };
    };
    expect(result.uploadError).toBeNull();
    expect(result.upload).toMatchObject({
      kind: "committed",
      batchId: "synthetic-batch-a",
    });
    expect(result.evidence.sent).toHaveLength(3);
    const declaration = JSON.parse(result.evidence.sent[1]!) as {
      kind: string;
      leaseId: string;
      leaseGeneration: number;
    };
    expect(declaration).toMatchObject({
      kind: "declare",
      leaseId: "fresh-lease-b",
      leaseGeneration: 2,
    });
    expect(result.evidence.sent[2]).toBe("<binary-body>");
    expect(result.evidence.finalDeadline).toBeGreaterThan(
      result.evidence.initialDeadline,
    );
    expect(result.evidence.leaseOperationId).not.toBe("seeded-lease-operation");
    expect(result.evidence.nativeMethods).toContain(
      "recordPaidChatUploadResult",
    );
    expect(result.evidence.nativeMethods).toContain("recordPaidChatTerminal");
  }));

test("a live lease operation replay never extends its original deadline", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const report = await runWorker(app, owner, "upload-lease-live-replay");
    expect(report.error).toBeNull();
    const result = report.result as {
      upload: unknown;
      uploadError: string | null;
      evidence: {
        sent: string[];
        initialDeadline: number;
        finalDeadline: number | null;
        leaseOperationId: string | null;
      };
    };
    expect(result.uploadError).toBeNull();
    expect(result.upload).toMatchObject({ kind: "committed" });
    expect(result.evidence.sent[2]).toBe("<binary-body>");
    expect(result.evidence.finalDeadline).toBe(result.evidence.initialDeadline);
    const leaseRequest = JSON.parse(result.evidence.sent[0]!) as {
      operationId: string;
    };
    expect(leaseRequest.operationId).toBe("seeded-lease-operation");
    expect(result.evidence.leaseOperationId).toBe("seeded-lease-operation");
  }));

test("paid-chat preparation stops on failed identity, storage, native, and group checks", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const failedScenarios = [
      "candidate-failure",
      "storage-failure",
      "actor-mismatch",
      "source-echo-mismatch",
      "native-scope-mismatch",
      "group-denied",
    ];
    for (const scenario of failedScenarios) {
      if (scenario === "group-denied") {
        await app.db
          .updateTable("paid_groups")
          .set({ status: "paused" })
          .where("id", "=", owner.groupId)
          .execute();
      }
      const from = app.requests.length;
      const report = await runWorker(app, owner, scenario);
      const calls = callsFor(app, from);
      if (scenario === "candidate-failure" || scenario === "storage-failure") {
        expect(calls).toEqual([]);
      } else if (scenario === "actor-mismatch") {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
        ]);
      } else if (scenario === "group-denied") {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
          "/v1/ingest/devices",
          "/v1/ingest/source-links",
        ]);
      } else {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
          "/v1/ingest/devices",
          "/v1/ingest/source-links",
        ]);
      }
      expect(
        report.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        ),
      ).toBe(scenario === "native-scope-mismatch");
    }
  }));

test("paid-chat preparation cancels when group or native identity changes", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    for (const scenario of ["switch-group", "switch-native"]) {
      const from = app.requests.length;
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBe("Preparation cancelled");
      expect(callsFor(app, from)).toEqual([]);
      expect(report.events).toEqual(["native:link"]);
    }
  }));

test(
  "paid-chat preparation cancellation fences every awaited boundary and its 30-second deadline",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const scenarios = [
        "cancel-native-link",
        "cancel-secure-get",
        "cancel-cookie",
        "cancel-me",
        "cancel-device",
        "cancel-source",
        "cancel-native-window",
        "timeout-native-link",
      ];
      for (const scenario of scenarios) {
        const from = app.requests.length;
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe("Preparation cancelled");
        const paths = callsFor(app, from).map(
          (call: r<HttpObservation>) => call.path,
        );
        if (
          scenario === "cancel-native-link" ||
          scenario === "cancel-secure-get" ||
          scenario === "cancel-cookie"
        )
          expect(paths).toEqual([]);
        if (scenario === "cancel-me") expect(paths).toEqual(["/v1/me"]);
        if (scenario === "cancel-device")
          expect(paths).toEqual(["/v1/me", "/v1/ingest/devices"]);
        if (scenario === "cancel-source")
          expect(paths).toEqual([
            "/v1/me",
            "/v1/ingest/devices",
            "/v1/ingest/source-links",
          ]);
        if (scenario === "timeout-native-link") expect(paths).toEqual([]);
        if (scenario === "cancel-native-window")
          expect(paths).toEqual([
            "/v1/me",
            "/v1/ingest/devices",
            "/v1/ingest/source-links",
          ]);
        expect(report.result).toBeNull();
      }
    }),
  45_000,
);
