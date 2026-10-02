import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
  createControlAuth,
  type AuthEmail,
} from "../../packages/control/src/auth.js";
import { GroupService } from "../../packages/control/src/groups.js";
import { createControlHandler } from "../../packages/control/src/http.js";
import { IngestReservationService } from "../../packages/control/src/ingest-reservations.js";
import { createTursoProvider } from "../../packages/control/src/turso.js";
import { openControlDatabase } from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

test("session-backed group routes enforce grants, selection and revocation", async () => {
  const directory = mkdtempSync(join("/private/tmp", "telephone-http-"));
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
