import { makeTempDir } from "../../../tests/support/tmp.js";
import "../../../tests/client/messenger/expo-fetch-mock.js";

import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { RegisterIngestDeviceResult } from "@common/contracts/control";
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
import { registerIngestDevice as registerOnServer } from "../../packages/control/src/ingest-devices.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";
const { registerIngestDevice } =
  await import("../../../packages/client/messenger/src/data/control.js");

interface Fixture {
  db: Kysely<ControlSchema>;
  handle(request: r<Request>): Promise<Response>;
  origin: string;
  resetPassword(email: string, newPassword: string): Promise<void>;
  signIn(email: string): Promise<string>;
  sessionId(cookie: string): Promise<string>;
}

const databases: Kysely<ControlSchema>[] = [];
const ingests: IngestReservationService[] = [];
const directories: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  for (const server of servers) await server.stop();
  for (const ingest of ingests) await ingest.close();
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  servers.length = 0;
  ingests.length = 0;
  databases.length = 0;
  directories.length = 0;
});

async function fixture(): Promise<Fixture> {
  const directory = await makeTempDir("telephone-devices-");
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
  const handle = createControlHandler(auth, db, new GroupService(db), ingest);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request: r<Request>): Promise<Response> {
      return handle(request);
    },
  });
  servers.push(server);
  const origin = server.url.origin;
  const registeredEmails = new Set<string>();

  const signUp = async (email: string): Promise<void> => {
    const response = await handle(
      new Request("http://localhost:8080/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Device Test",
          email,
          password: "long-device-password-123",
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
          password: "long-device-password-123",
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
    handle,
    origin,
    async resetPassword(email: string, newPassword: string): Promise<void> {
      const requested = await auth.api.requestPasswordReset({
        body: { email, redirectTo: "telephone-computer://reset" },
      });
      expect(requested.status).toBe(true);
      const mail = emails.at(-1);
      if (mail === undefined) throw new Error("Password reset email missing");
      const token = new URL(mail.url).pathname.split("/").at(-1);
      if (token === undefined) throw new Error("Password reset token missing");
      const reset = await auth.api.resetPassword({
        body: { token, newPassword },
      });
      expect(reset.status).toBe(true);
    },
    async signIn(email: string): Promise<string> {
      if (!registeredEmails.has(email)) {
        await signUp(email);
        registeredEmails.add(email);
      }
      return signIn(email);
    },
    async sessionId(cookie: string): Promise<string> {
      const session = await auth.api.getSession({
        headers: new Headers({ cookie }),
      });
      if (session === null) throw new Error("Session missing");
      return session.session.id;
    },
  };
}

function cookieClient(cookie: string): { getCookie(): Promise<string> } {
  return {
    async getCookie(): Promise<string> {
      return cookie;
    },
  };
}

const current = (): boolean => true;

test("registration is idempotent across authenticated sessions", async () => {
  const app = await fixture();
  const firstCookie = await app.signIn("first@example.test");
  const firstClient = cookieClient(firstCookie);
  const controller = new AbortController();
  const first = await registerIngestDevice(
    firstClient,
    app.origin,
    { installationId: "installation-a" },
    controller.signal,
    current,
  );
  expect(first.kind).toBe("registered");
  if (first.kind !== "registered") throw new Error("Registration failed");
  expect(first.registrationId.length).toBeGreaterThan(0);

  const secondCookie = await app.signIn("first@example.test");
  const replay = await registerIngestDevice(
    cookieClient(secondCookie),
    app.origin,
    { installationId: "installation-a" },
    controller.signal,
    current,
  );
  expect(replay).toEqual(first);

  const explicitReplay = await registerIngestDevice(
    cookieClient(secondCookie),
    app.origin,
    {
      installationId: "installation-a",
      registrationId: first.registrationId,
    },
    controller.signal,
    current,
  );
  expect(explicitReplay).toEqual(first);
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(1);
  expect(await app.db.selectFrom("tenants").selectAll().execute()).toHaveLength(
    0,
  );
  expect(
    await app.db.selectFrom("paid_groups").selectAll().execute(),
  ).toHaveLength(0);
});

test("request input is captured before waiting for the cookie", async () => {
  const app = await fixture();
  const cookie = await app.signIn("snapshot@example.test");
  let releaseCookie: (() => void) | undefined;
  const cookiePending = new Promise<string>(
    (resolve: r<(value: string) => void>) => {
      releaseCookie = () => resolve(cookie);
    },
  );
  const proposed = { installationId: "before-cookie" };
  const pending = registerIngestDevice(
    { getCookie: (): Promise<string> => cookiePending },
    app.origin,
    proposed,
    new AbortController().signal,
    current,
  );
  proposed.installationId = "after-cookie";
  const release = releaseCookie;
  if (release === undefined) throw new Error("Cookie was not requested");
  release();
  const result = await pending;
  expect(result.kind).toBe("registered");
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select("installation_id")
      .executeTakeFirstOrThrow(),
  ).toEqual({ installation_id: "before-cookie" });
});

test("foreign and changed registration IDs conflict without exposing ownership", async () => {
  const app = await fixture();
  const ownerCookie = await app.signIn("owner@example.test");
  const otherCookie = await app.signIn("other@example.test");
  const controller = new AbortController();
  const owner = await registerIngestDevice(
    cookieClient(ownerCookie),
    app.origin,
    { installationId: "owner-installation" },
    controller.signal,
    current,
  );
  expect(owner.kind).toBe("registered");
  if (owner.kind !== "registered") throw new Error("Registration failed");

  const changedId = await registerIngestDevice(
    cookieClient(ownerCookie),
    app.origin,
    { installationId: "owner-installation", registrationId: "other-id" },
    controller.signal,
    current,
  );
  expect(changedId).toEqual({ kind: "registration_conflict" });

  const foreignId = await registerIngestDevice(
    cookieClient(otherCookie),
    app.origin,
    {
      installationId: "owner-installation",
      registrationId: owner.registrationId,
    },
    controller.signal,
    current,
  );
  if (foreignId.kind !== "registration_conflict")
    throw new Error("Foreign registration ID was not rejected");
  expect(RegisterIngestDeviceResult.assert(foreignId)).toEqual({
    kind: "registration_conflict",
  });
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(1);
});

test("supplied IDs require an active row for the same installation", async () => {
  const app = await fixture();
  const cookie = await app.signIn("id-check@example.test");
  const client = cookieClient(cookie);
  const controller = new AbortController();
  const absent = await registerIngestDevice(
    client,
    app.origin,
    { installationId: "missing-installation", registrationId: "missing-id" },
    controller.signal,
    current,
  );
  expect(absent).toEqual({ kind: "registration_conflict" });

  const created = await registerIngestDevice(
    client,
    app.origin,
    { installationId: "registered-installation" },
    controller.signal,
    current,
  );
  if (created.kind !== "registered") throw new Error("Registration failed");
  const wrongInstallation = await registerIngestDevice(
    client,
    app.origin,
    {
      installationId: "different-installation",
      registrationId: created.registrationId,
    },
    controller.signal,
    current,
  );
  expect(wrongInstallation).toEqual({ kind: "registration_conflict" });
  const row = await app.db
    .selectFrom("ingest_devices")
    .select(["id", "installation_id", "revoked_at"])
    .executeTakeFirstOrThrow();
  expect(row).toEqual({
    id: created.registrationId,
    installation_id: "registered-installation",
    revoked_at: null,
  });
});

test("revoked device rows cannot be reactivated by registration replay", async () => {
  const app = await fixture();
  const cookie = await app.signIn("device-revoked@example.test");
  const controller = new AbortController();
  const created = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "retired-installation" },
    controller.signal,
    current,
  );
  if (created.kind !== "registered") throw new Error("Registration failed");
  await app.db
    .updateTable("ingest_devices")
    .set({ revoked_at: "2026-10-01T00:00:00.000Z" })
    .where("id", "=", created.registrationId)
    .execute();

  const replay = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "retired-installation" },
    controller.signal,
    current,
  );
  expect(replay).toEqual({ kind: "registration_conflict" });
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select("revoked_at")
      .where("id", "=", created.registrationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ revoked_at: "2026-10-01T00:00:00.000Z" });
});

test("expired session state is checked by the registration transaction", async () => {
  const app = await fixture();
  const cookie = await app.signIn("expired@example.test");
  const sessionId = await app.sessionId(cookie);
  const device = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "expired-device" },
    new AbortController().signal,
    current,
  );
  if (device.kind !== "registered") throw new Error("Registration failed");
  const actor = await sql<{
    userId: string;
  }>`select userId from session where id = ${sessionId}`.execute(app.db);
  await sql`update session set expiresAt = '2000-01-01T00:00:00.000Z' where id = ${sessionId}`.execute(
    app.db,
  );

  const result = await registerOnServer(
    app.db,
    actor.rows[0]?.userId ?? "",
    sessionId,
    {
      installationId: "expired-device",
    },
  );
  expect(result).toEqual({ kind: "unauthorized" });
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select("id")
      .where("id", "=", device.registrationId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ id: device.registrationId });
});

test("session expiry and caller input are read after the transaction waits", async () => {
  const app = await fixture();
  const cookie = await app.signIn("transaction-expiry@example.test");
  const sessionId = await app.sessionId(cookie);
  const session = await sql<{
    userId: string;
  }>`select userId from session where id = ${sessionId}`.execute(app.db);
  const actorId = session.rows[0]?.userId;
  if (actorId === undefined) throw new Error("Session owner missing");
  const expiresAt = new Date(Date.now() + 300).toISOString();
  await sql`update session set expiresAt = ${expiresAt} where id = ${sessionId}`.execute(
    app.db,
  );

  let waitingOnSessionRead = false;
  let enteredSessionRead: (() => void) | undefined;
  let releaseSessionRead: (() => void) | undefined;
  const sessionRead = new Promise<void>((resolve: r<() => void>) => {
    enteredSessionRead = resolve;
  });
  const sessionReadGate = new Promise<void>((resolve: r<() => void>) => {
    releaseSessionRead = resolve;
  });
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = app.db.getExecutor().compileQuery(args.node, args.queryId);
      waitingOnSessionRead = query.sql.includes('from "session"');
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (waitingOnSessionRead) {
        waitingOnSessionRead = false;
        enteredSessionRead?.();
        await sessionReadGate;
      }
      return args.result;
    },
  };
  const proposed = { installationId: "before-transaction-read" };
  const pending = registerOnServer(
    app.db.withPlugin(plugin),
    actorId,
    sessionId,
    proposed,
  );
  await sessionRead;
  proposed.installationId = "after-transaction-read";
  const delay = Math.max(0, Date.parse(expiresAt) - Date.now() + 10);
  await new Promise<void>((resolve: r<() => void>) =>
    setTimeout(resolve, delay),
  );
  const release = releaseSessionRead;
  if (release === undefined) throw new Error("Session read gate missing");
  release();

  expect(await pending).toEqual({ kind: "unauthorized" });
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(0);
});

test("registration identifiers are captured before the transaction read yields", async () => {
  const app = await fixture();
  const cookie = await app.signIn("transaction-input@example.test");
  const sessionId = await app.sessionId(cookie);
  const session = await sql<{
    userId: string;
  }>`select userId from session where id = ${sessionId}`.execute(app.db);
  const actorId = session.rows[0]?.userId;
  if (actorId === undefined) throw new Error("Session owner missing");
  const created = await registerOnServer(app.db, actorId, sessionId, {
    installationId: "owned-installation",
  });
  if (created.kind !== "registered") throw new Error("Registration failed");

  let waitingOnSessionRead = false;
  let enteredSessionRead: (() => void) | undefined;
  let releaseSessionRead: (() => void) | undefined;
  const sessionRead = new Promise<void>((resolve: r<() => void>) => {
    enteredSessionRead = resolve;
  });
  const sessionReadGate = new Promise<void>((resolve: r<() => void>) => {
    releaseSessionRead = resolve;
  });
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = app.db.getExecutor().compileQuery(args.node, args.queryId);
      waitingOnSessionRead = query.sql.includes('from "session"');
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (waitingOnSessionRead) {
        waitingOnSessionRead = false;
        enteredSessionRead?.();
        await sessionReadGate;
      }
      return args.result;
    },
  };
  const proposed = {
    installationId: "owned-installation",
    registrationId: created.registrationId,
  };
  const pending = registerOnServer(
    app.db.withPlugin(plugin),
    actorId,
    sessionId,
    proposed,
  );
  await sessionRead;
  proposed.installationId = "mutated-installation";
  proposed.registrationId = "mutated-registration";
  const release = releaseSessionRead;
  if (release === undefined) throw new Error("Session read gate missing");
  release();

  expect(await pending).toEqual(created);
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select(["id", "installation_id"])
      .executeTakeFirstOrThrow(),
  ).toEqual({
    id: created.registrationId,
    installation_id: "owned-installation",
  });
});

test("malformed and missing stored sessions cannot register", async () => {
  const app = await fixture();
  const cookie = await app.signIn("bad-session@example.test");
  const sessionId = await app.sessionId(cookie);
  const session = await sql<{
    userId: string;
  }>`select userId from session where id = ${sessionId}`.execute(app.db);
  const actorId = session.rows[0]?.userId;
  if (actorId === undefined) throw new Error("Session owner missing");
  const proposed = { installationId: "bad-session-device" };

  await sql`update session set expiresAt = '2099-01-01' where id = ${sessionId}`.execute(
    app.db,
  );
  expect(await registerOnServer(app.db, actorId, sessionId, proposed)).toEqual({
    kind: "unauthorized",
  });
  await sql`delete from session where id = ${sessionId}`.execute(app.db);
  expect(await registerOnServer(app.db, actorId, sessionId, proposed)).toEqual({
    kind: "unauthorized",
  });
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(0);
});

test("password reset revokes an existing device registration session", async () => {
  const app = await fixture();
  const email = "password-reset-device@example.test";
  const cookie = await app.signIn(email);
  const existing = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "reset-existing-device" },
    new AbortController().signal,
    current,
  );
  if (existing.kind !== "registered") throw new Error("Registration failed");

  await app.resetPassword(email, "new-long-device-password-456");
  const result = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "reset-existing-device" },
    new AbortController().signal,
    current,
  );
  expect(result).toEqual({ kind: "unauthorized" });
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select("id")
      .executeTakeFirstOrThrow(),
  ).toEqual({ id: existing.registrationId });
});

test("revoked sessions cannot register a device", async () => {
  const app = await fixture();
  const cookie = await app.signIn("revoked@example.test");
  const existing = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "existing-before-revoke" },
    new AbortController().signal,
    current,
  );
  if (existing.kind !== "registered") throw new Error("Registration failed");
  const headers = new Headers({ cookie });
  expect(
    await app
      .handle(
        new Request("http://localhost:8080/api/auth/sign-out", {
          method: "POST",
          headers,
        }),
      )
      .then((response: r<Response>) => response.status),
  ).toBe(200);

  const result = await registerIngestDevice(
    cookieClient(cookie),
    app.origin,
    { installationId: "revoked-installation" },
    new AbortController().signal,
    current,
  );
  expect(result).toEqual({ kind: "unauthorized" });
  expect(
    await app.db
      .selectFrom("ingest_devices")
      .select("id")
      .executeTakeFirstOrThrow(),
  ).toEqual({ id: existing.registrationId });
});

test("invalid and over-limit request bodies are rejected before mutation", async () => {
  const app = await fixture();
  const cookie = await app.signIn("body@example.test");
  const request = (body: string): Request =>
    new Request(`${app.origin}/v1/ingest/devices`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body,
    });
  const invalid = await app.handle(
    request('{"installationId":"x","extra":true}'),
  );
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "invalid_body" });

  let streamCancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller: r<ReadableStreamDefaultController<Uint8Array>>) {
      controller.enqueue(new Uint8Array(4097).fill(32));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const oversizedRequest = new Request(`${app.origin}/v1/ingest/devices`, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      "content-length": "1",
    },
    body,
  });
  const oversized = await app.handle(oversizedRequest);
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);

  const invalidUtf8 = new ReadableStream<Uint8Array>({
    start(controller: r<ReadableStreamDefaultController<Uint8Array>>) {
      controller.enqueue(new Uint8Array([0xff]));
      controller.close();
    },
  });
  const invalidEncoding = await app.handle(
    new Request(`${app.origin}/v1/ingest/devices`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: invalidUtf8,
    }),
  );
  expect(invalidEncoding.status).toBe(400);
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(0);
});

test("aborting a stalled request cancels its body before registration", async () => {
  const app = await fixture();
  const cookie = await app.signIn("aborted-body@example.test");
  let enterRead: (() => void) | undefined;
  const readStarted = new Promise<void>((resolve: r<() => void>) => {
    enterRead = resolve;
  });
  let streamCancelled = false;
  const body = new ReadableStream<Uint8Array>({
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
    new Request(`${app.origin}/v1/ingest/devices`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body,
      signal: controller.signal,
    }),
  );
  await readStarted;
  controller.abort();
  const response = await pending;
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_body" });
  expect(streamCancelled).toBe(true);
  expect(
    await app.db.selectFrom("ingest_devices").selectAll().execute(),
  ).toHaveLength(0);
});
