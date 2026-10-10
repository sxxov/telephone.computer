import { expect, test } from "bun:test";
import { RegisterIngestSourceLinkResult, sql, GroupService, fixture, registerDevice, activeOwner, requestBody, postLink, linkRows, expectDeniedWithoutMapping } from "./ingest-source-links.support.js";
import type { KyselyPlugin, PluginTransformQueryArgs, PluginTransformResultArgs } from "./ingest-source-links.support.js";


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
