import { makeTempDir } from "../../../tests/support/tmp.js";
import { expect, test, vi } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  ControlMe,
  ControlWriteError,
  ChangeChatSelectionResult,
  ChatSelectionPage,
  ChatSelectionReadError,
  CreatePaidGroupResult,
  PaidGroupPage,
  RegisterChatBindingsResult,
} from "@telephone/contracts/control";
import { canonicalChatKey } from "@telephone/contracts/source";
import {
  MAX_OBSERVED_GROUP_MATERIAL_BYTES,
  MAX_OBSERVED_READ_BYTES,
  ObservedGroupMaterial,
  ObservedPriorHeads,
  ObservedWorkStep,
  type ObservedGroupMaterial as GroupMaterial,
} from "@telephone/contracts/observed-work";
import {
  ClaimAdmittedContinuation,
  MAX_ADMITTED_CONTINUATION_BYTES,
} from "@telephone/contracts/ingest";

import {
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
import { openControlDatabase } from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

test("continuation claim route enforces bounded authenticated requests", async () => {
  const directory = await makeTempDir("telephone-claim-http-");
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  let ingest: IngestReservationService | undefined;
  try {
    await migrateControl(db);
    const emails: AuthEmail[] = [];
    const origin = "http://localhost:8080";
    const auth = createControlAuth(
      db,
      origin,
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
    ingest = new IngestReservationService(
      db,
      createTursoProvider(turso, async () => {
        throw new Error("Unexpected synthetic Turso provider request");
      }),
      turso,
      "synthetic-ingest-rpc-master-secret-with-32-characters",
      async () => {
        throw new Error("Unexpected owner database open");
      },
      async () => {
        throw new Error("Unexpected ingest worker RPC");
      },
      origin,
    );
    const handle = createControlHandler(auth, db, new GroupService(db), ingest);
    const claimSpy = vi.spyOn(ingest, "claimAdmittedContinuation");
    claimSpy.mockImplementation(async () => ({ kind: "pending_original" }));

    const signup = await handle(
      new Request(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Owner",
          email: "claim-owner@example.test",
          password: "long-password-123",
        }),
      }),
    );
    expect(signup.status).toBe(200);
    const verification = emails[0]?.url;
    if (verification === undefined) throw new Error("Verification URL missing");
    expect((await handle(new Request(verification))).status).toBe(302);
    const signIn = await handle(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "claim-owner@example.test",
          password: "long-password-123",
        }),
      }),
    );
    const cookie = signIn.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) throw new Error("Session cookie missing");

    const claim = ClaimAdmittedContinuation.assert({
      version: 1,
      operationId: "claim-operation",
      batchId: "claim-batch",
      windowId: "1",
      windowIdentityDigest: "a".repeat(64),
      bodySha256: "b".repeat(64),
      reservationId: "claim-reservation",
    });
    const route = (
      body: string,
      authenticated: boolean = false,
    ): Promise<Response> =>
      handle(
        new Request(`${origin}/v1/ingest/continuations/claim`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authenticated ? { cookie } : {}),
          },
          body,
        }),
      );

    const unauthenticated = await route(JSON.stringify(claim));
    expect(unauthenticated.status).toBe(401);
    expect(claimSpy).not.toHaveBeenCalled();

    const accepted = await route(JSON.stringify(claim), true);
    expect(accepted.status).toBe(409);
    expect(await accepted.json()).toEqual({ kind: "pending_original" });
    expect(claimSpy).toHaveBeenCalledTimes(1);
    expect(
      new TextEncoder().encode(JSON.stringify({ kind: "pending_original" }))
        .byteLength,
    ).toBeLessThanOrEqual(MAX_ADMITTED_CONTINUATION_BYTES);

    const oversizedBody = JSON.stringify({
      ...claim,
      padding: "x".repeat(MAX_ADMITTED_CONTINUATION_BYTES),
    });
    expect(new TextEncoder().encode(oversizedBody).byteLength).toBeGreaterThan(
      MAX_ADMITTED_CONTINUATION_BYTES,
    );
    const oversized = await route(oversizedBody, true);
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toEqual({ error: "invalid_body" });
    expect(claimSpy).toHaveBeenCalledTimes(1);
  } finally {
    await ingest?.close();
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("session-backed group routes enforce grants, selection and revocation", async () => {
  const directory = await makeTempDir("telephone-http-");
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  let ingest: IngestReservationService | undefined;
  try {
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
    ingest = new IngestReservationService(
      db,
      createTursoProvider(turso, async () => {
        throw new Error("Unexpected synthetic Turso provider request");
      }),
      turso,
      "synthetic-ingest-rpc-master-secret-with-32-characters",
      async () => {
        throw new Error(
          "Unexpected owner database open in empty inventory test",
        );
      },
      async () => {
        throw new Error("Unexpected ingest worker RPC in empty inventory test");
      },
      "http://localhost:8080",
    );
    const handle = createControlHandler(auth, db, new GroupService(db), ingest);
    const observedService = ingest;
    if (observedService === undefined)
      throw new Error("Ingest service was not created");
    const observedSpy = vi.spyOn(observedService, "observedWorkStep");
    try {
      const route = (step: r<ObservedWorkStep>): Promise<Response> =>
        handle(
          new Request("http://localhost:8080/internal/ingest/observed-work", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${"a".repeat(64)}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(step),
          }),
        );
      const groupChat = {
        network: "whatsapp" as const,
        accountId: "account-a",
        conversationId: "chat-a",
      };
      const parsedGroupStep = ObservedWorkStep.assert({
        kind: "group_material",
        reservationId: "reservation-a",
        grantId: "grant-a",
        socketId: "socket-a",
        claimId: "claim-a",
        batchId: "batch-a",
        memberIndex: 0,
        digestVersion: 1,
        semanticDigest: "a".repeat(64),
        workKey: "b".repeat(64),
        classificationReceiptId: "c".repeat(64),
      });
      if (parsedGroupStep.kind !== "group_material")
        throw new Error("Expected group material work step");
      const groupStep = parsedGroupStep;
      const baseMaterial = ObservedGroupMaterial.assert({
        kind: "group_material",
        workKey: groupStep.workKey,
        classificationReceiptId: groupStep.classificationReceiptId,
        effectiveReplyable: true,
        materialDigest: "d".repeat(64),
        target: {
          groupId: "group-a",
          targetKey: "target-a",
          mappings: [
            {
              ownerTenantId: "owner-a",
              chatKey: canonicalChatKey(groupChat),
              sourceRefId: "source-a",
            },
          ],
          sourceRevision: "source-v1",
          contextRevision: "context-v1",
          memoryRevision: "memory-v1",
          modelRevision: "model-v1",
          promptRevision: "prompt-v1",
          replyLanguage: "en",
        },
        window: {
          kind: "candidates",
          scope: { actorId: "owner-a", groupId: "group-a", accessRevision: 1 },
          candidates: [
            {
              assignmentId: "assignment-a",
              assignmentEpoch: 1,
              ownerTenantId: "owner-a",
              chat: groupChat,
              memory: {
                id: "memory-a",
                content: "",
                recordedAt: "2026-10-03T01:02:03.123Z",
                sourceStartAt: "2026-10-03T01:00:00.000Z",
                sourceEndAt: "2026-10-03T02:00:00.000Z",
                extractionVersion: "extract-v1",
                sourceRefIds: ["source-a"],
              },
            },
          ],
          coverage: {
            knownChats: 1,
            readyChats: 1,
            visitedChats: 1,
            readChats: 1,
            unavailableChats: 0,
            unvisitedChats: 0,
            furtherMemoryPages: 0,
            overBudgetChats: 0,
          },
          next: null,
        },
        heads: [
          {
            chat: groupChat,
            memories: [
              {
                memoryId: "memory-a",
                projectionDigest: "e".repeat(64),
                headDigest: "f".repeat(64),
              },
            ],
          },
        ],
      });
      const materialWithContent = (content: string): GroupMaterial => ({
        ...baseMaterial,
        window: {
          ...baseMaterial.window,
          candidates: [
            {
              ...baseMaterial.window.candidates[0]!,
              memory: {
                ...baseMaterial.window.candidates[0]!.memory,
                content,
              },
            },
          ],
        },
      });
      const overhead = new TextEncoder().encode(
        JSON.stringify(materialWithContent("")),
      ).byteLength;
      const remainingBytes = MAX_OBSERVED_GROUP_MATERIAL_BYTES - overhead;
      const exactContent =
        "é".repeat(Math.floor(remainingBytes / 2)) +
        (remainingBytes % 2 === 0 ? "" : "x");
      const exactMaterial = materialWithContent(exactContent);
      expect(
        new TextEncoder().encode(JSON.stringify(exactMaterial)).byteLength,
      ).toBe(MAX_OBSERVED_GROUP_MATERIAL_BYTES);
      observedSpy.mockImplementation(async () => exactMaterial);
      const exactResponse = await route(groupStep);
      expect(exactResponse.status).toBe(200);
      expect(await exactResponse.json()).toEqual(exactMaterial);

      const oversizedMaterial = materialWithContent(`${exactContent}x`);
      observedSpy.mockImplementation(async () => oversizedMaterial);
      const oversizedResponse = await route(groupStep);
      expect(oversizedResponse.status).toBe(200);
      expect(await oversizedResponse.json()).toEqual({ kind: "pending" });

      const parsedOrdinaryStep = ObservedWorkStep.assert({
        kind: "reserve_extraction",
        reservationId: "reservation-a",
        grantId: "grant-a",
        socketId: "socket-a",
        claimId: "claim-a",
        batchId: "batch-a",
        memberIndex: 0,
        digestVersion: 1,
        semanticDigest: "a".repeat(64),
        workKey: "b".repeat(64),
        inputDigest: "c".repeat(64),
        deadlineAt: "2026-10-07T00:00:00.000Z",
      });
      if (parsedOrdinaryStep.kind !== "reserve_extraction")
        throw new Error("Expected ordinary extraction work step");
      const ordinaryStep = parsedOrdinaryStep;
      const largeOrdinaryResult = ObservedPriorHeads.assert({
        kind: "prior_heads",
        workKey: ordinaryStep.workKey,
        memories: [
          {
            id: "memory-a",
            connectionId: "connection-a",
            chat: groupChat,
            content: "x".repeat(MAX_OBSERVED_READ_BYTES + 1),
            recordedAt: "2026-10-03T01:02:03.123Z",
            sourceStartAt: "2026-10-03T01:00:00.000Z",
            sourceEndAt: "2026-10-03T02:00:00.000Z",
            extractionVersion: "extract-v1",
            sourceRefIds: ["source-a"],
            calendarHeadIds: [],
            superseded: false,
            sourceInvalid: false,
          },
        ],
        calendarEntries: [],
      });
      expect(MAX_OBSERVED_READ_BYTES).toBe(4096);
      observedSpy.mockImplementation(async () => largeOrdinaryResult);
      const ordinaryResponse = await route(ordinaryStep);
      expect(ordinaryResponse.status).toBe(200);
      expect(await ordinaryResponse.json()).toEqual({ kind: "pending" });
    } finally {
      observedSpy.mockRestore();
    }
    const origin = "http://localhost:8080";
    const signup = await handle(
      new Request(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Owner",
          email: "owner@example.test",
          password: "long-password-123",
        }),
      }),
    );
    expect(signup.status).toBe(200);
    const verification = emails[0]?.url;
    if (verification === undefined) throw new Error("Verification URL missing");
    expect((await handle(new Request(verification))).status).toBe(302);
    expect((await handle(new Request(`${origin}/v1/me`))).status).toBe(401);
    const signIn = await handle(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "owner@example.test",
          password: "long-password-123",
        }),
      }),
    );
    const cookie = signIn.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) throw new Error("Session cookie missing");
    const sessionHeaders = new Headers({ cookie });
    const me = await handle(
      new Request(`${origin}/v1/me`, { headers: sessionHeaders }),
    );
    expect(me.status).toBe(200);
    const actor = ControlMe.assert(await me.json()).id;
    expect(actor.length).toBeGreaterThan(0);

    const createBody = { operationId: "create-a", name: "Friends" };
    const createRequest = (): Request =>
      new Request(`${origin}/v1/groups`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(createBody),
      });
    const denied = await handle(createRequest());
    expect(denied.status).toBe(403);
    expect(CreatePaidGroupResult.assert(await denied.json())).toEqual({
      kind: "entitlement_required",
    });
    await db
      .insertInto("pilot_creation_grants")
      .values({
        id: "grant-a",
        tenant_id: actor,
        issued_at: "2026-09-29T00:00:00.000Z",
        consumed_group_id: null,
      })
      .execute();
    const createdResponse = await handle(createRequest());
    expect(createdResponse.status).toBe(201);
    const created = CreatePaidGroupResult.assert(await createdResponse.json());
    if (created.kind !== "created")
      throw new Error("New group was not created");
    expect(created.status).toBe("provisioning");
    const repeated = await handle(createRequest());
    expect(repeated.status).toBe(200);
    const existing = CreatePaidGroupResult.assert(await repeated.json());
    if (existing.kind !== "existing")
      throw new Error("Group replay was not existing");
    expect(existing.groupId).toBe(created.groupId);
    const changedBody = await handle(
      new Request(`${origin}/v1/groups`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ operationId: "create-a", name: "Changed" }),
      }),
    );
    expect(changedBody.status).toBe(409);
    expect(CreatePaidGroupResult.assert(await changedBody.json())).toEqual({
      kind: "operation_conflict",
    });
    const invalidBody = await handle(
      new Request(`${origin}/v1/groups`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ operationId: "create-b", name: "" }),
      }),
    );
    expect(invalidBody.status).toBe(400);
    expect(ControlWriteError.assert(await invalidBody.json())).toEqual({
      error: "invalid_body",
    });
    const groups = await handle(
      new Request(`${origin}/v1/groups?limit=1`, {
        headers: sessionHeaders,
      }),
    );
    expect(groups.status).toBe(200);
    expect(PaidGroupPage.assert(await groups.json()).items).toHaveLength(1);

    const chat = {
      network: "whatsapp" as const,
      accountId: '"'.repeat(256),
      realmId: '"'.repeat(256),
      conversationId: "\\".repeat(256),
    };
    const secondChat = {
      network: "whatsapp" as const,
      accountId: "account-a",
      conversationId: "chat-b",
    };
    const thirdChat = {
      network: "whatsapp" as const,
      accountId: "account-a",
      conversationId: "chat-c",
    };
    const longChatKey = canonicalChatKey(chat);
    expect(longChatKey.length).toBeGreaterThan(1024);
    const bindings = await handle(
      new Request(`${origin}/v1/me/chat-bindings`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ chats: [chat, secondChat] }),
      }),
    );
    expect(bindings.status).toBe(200);
    expect(RegisterChatBindingsResult.assert(await bindings.json())).toEqual({
      kind: "registered",
    });
    const selectionPath = `${origin}/v1/groups/${created.groupId}/selection`;
    const select = await handle(
      new Request(selectionPath, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          operationId: "select-a",
          expectedRevision: 0,
          mode: "all",
        }),
      }),
    );
    expect(select.status).toBe(200);
    expect(ChangeChatSelectionResult.assert(await select.json())).toEqual({
      kind: "changed",
      revision: 1,
    });

    const firstPageResponse = await handle(
      new Request(`${selectionPath}?limit=1`, { headers: sessionHeaders }),
    );
    expect(firstPageResponse.status).toBe(200);
    const firstPage = ChatSelectionPage.assert(await firstPageResponse.json());
    expect(firstPage.items).toHaveLength(1);
    const firstItem = firstPage.items[0];
    if (firstItem === undefined) throw new Error("Selection page item missing");
    expect([longChatKey, canonicalChatKey(secondChat)]).toContain(
      firstItem.chat_key,
    );
    const firstCursor = firstPage.next;
    if (firstCursor === null) throw new Error("Expected selection page cursor");
    expect(firstCursor).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const newBinding = await handle(
      new Request(`${origin}/v1/me/chat-bindings`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ chats: [thirdChat] }),
      }),
    );
    expect(newBinding.status).toBe(200);
    expect(RegisterChatBindingsResult.assert(await newBinding.json())).toEqual({
      kind: "registered",
    });
    const stalePageResponse = await handle(
      new Request(
        `${selectionPath}?limit=1&after=${encodeURIComponent(firstCursor)}`,
        { headers: sessionHeaders },
      ),
    );
    expect(stalePageResponse.status).toBe(200);
    const continuedAfterRegistration = ChatSelectionPage.assert(
      await stalePageResponse.json(),
    );
    expect(continuedAfterRegistration.revision).toBe(firstPage.revision);
    expect(continuedAfterRegistration.access_revision).toBeGreaterThan(
      firstPage.access_revision,
    );
    const revisions = await db
      .selectFrom("chat_selection_rules")
      .innerJoin(
        "paid_groups",
        "paid_groups.id",
        "chat_selection_rules.group_id",
      )
      .select([
        "chat_selection_rules.revision as selectionRevision",
        "paid_groups.access_revision as accessRevision",
      ])
      .where("chat_selection_rules.group_id", "=", created.groupId)
      .executeTakeFirstOrThrow();
    expect(revisions).toEqual({ selectionRevision: 1, accessRevision: 3 });

    const refreshedResponse = await handle(
      new Request(`${selectionPath}?limit=1`, { headers: sessionHeaders }),
    );
    expect(refreshedResponse.status).toBe(200);
    const refreshed = ChatSelectionPage.assert(await refreshedResponse.json());
    expect(refreshed.revision).toBe(firstPage.revision);
    expect(refreshed.access_revision).toBeGreaterThan(
      firstPage.access_revision,
    );
    expect(refreshed.next).not.toBeNull();
    if (refreshed.next === null) throw new Error("Expected refreshed cursor");
    const secondPageResponse = await handle(
      new Request(
        `${selectionPath}?limit=1&after=${encodeURIComponent(refreshed.next)}`,
        { headers: sessionHeaders },
      ),
    );
    expect(secondPageResponse.status).toBe(200);
    const secondPage = ChatSelectionPage.assert(
      await secondPageResponse.json(),
    );
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.revision).toBe(refreshed.revision);
    expect(secondPage.access_revision).toBe(refreshed.access_revision);

    const removeChat = await handle(
      new Request(selectionPath, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          operationId: "remove-b",
          expectedRevision: 1,
          remove: [secondChat],
        }),
      }),
    );
    expect(removeChat.status).toBe(200);
    expect(ChangeChatSelectionResult.assert(await removeChat.json())).toEqual({
      kind: "changed",
      revision: 2,
    });
    const inactivePageResponse = await handle(
      new Request(`${selectionPath}?limit=100`, { headers: sessionHeaders }),
    );
    expect(inactivePageResponse.status).toBe(200);
    const inactivePage = ChatSelectionPage.assert(
      await inactivePageResponse.json(),
    );
    const inactive = inactivePage.items.find(
      (item: r<(typeof inactivePage.items)[number]>) =>
        item.chat_key === canonicalChatKey(secondChat),
    );
    expect(inactive?.active).toBe(0);

    const forbiddenSelection = await handle(
      new Request(`${origin}/v1/groups/nonexistent-group/selection`, {
        headers: sessionHeaders,
      }),
    );
    expect(forbiddenSelection.status).toBe(403);
    expect(
      ChatSelectionReadError.assert(await forbiddenSelection.json()),
    ).toEqual({ error: "forbidden" });
    const invalidGroupSelection = await handle(
      new Request(`${origin}/v1/groups/${"x".repeat(257)}/selection`, {
        headers: sessionHeaders,
      }),
    );
    expect(invalidGroupSelection.status).toBe(400);
    expect(
      ChatSelectionReadError.assert(await invalidGroupSelection.json()),
    ).toEqual({ error: "invalid_group" });

    const invalidPageResponse = await handle(
      new Request(`${selectionPath}?limit=0`, { headers: sessionHeaders }),
    );
    expect(invalidPageResponse.status).toBe(400);
    expect(
      ChatSelectionReadError.assert(await invalidPageResponse.json()),
    ).toEqual({
      error: "invalid_page",
    });

    await db
      .updateTable("paid_groups")
      .set({ status: "paused" })
      .where("id", "=", created.groupId)
      .execute();
    const pausedReplay = await handle(createRequest());
    expect(pausedReplay.status).toBe(200);
    const paused = CreatePaidGroupResult.assert(await pausedReplay.json());
    if (paused.kind !== "existing")
      throw new Error("Paused replay was not existing");
    expect(paused.status).toBe("paused");

    await auth.api.signOut({ headers: sessionHeaders });
    const signedOutSelection = await handle(
      new Request(selectionPath, { headers: sessionHeaders }),
    );
    expect(signedOutSelection.status).toBe(401);
    expect(
      ChatSelectionReadError.assert(await signedOutSelection.json()),
    ).toEqual({ error: "unauthorized" });
    const signedOutCreate = await handle(createRequest());
    expect(signedOutCreate.status).toBe(401);
    expect(ControlWriteError.assert(await signedOutCreate.json())).toEqual({
      error: "unauthorized",
    });
  } finally {
    await ingest?.close();
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});
