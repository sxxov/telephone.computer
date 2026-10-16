import { expect, test } from "bun:test";
import { CHAT_REGISTRATION_MAX } from "@common/contracts/limits";
import {
  ApiError,
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import {
  memberRow,
  readMembers,
  type Member,
  type MembersPage,
} from "../../../packages/client/messenger/src/features/groups/members";
import {
  changeRegisteredSelection,
  type ChatIdentity,
} from "../../../packages/client/messenger/src/features/groups/registration";
import {
  chatsToRegister,
  type Selection,
} from "../../../packages/client/messenger/src/features/groups/selection";

function member(
  memberTenantId: string,
  role: Member["role"],
  joinedAt = 1000,
): Member {
  return { memberTenantId, name: null, role, status: "ready", joinedAt };
}

function page(
  items: readonly Member[],
  accessEpoch = 7,
  next: string | null = null,
): MembersPage {
  return { kind: "members", accessEpoch, items, next };
}

test("member pages combine only at one access epoch", () => {
  const owner = member("owner", "owner", 1000);
  const admin = member("admin", "admin", 1002);
  expect(readMembers(undefined)).toEqual({ kind: "loading" });
  expect(
    readMembers([page([admin], 7, "7.1002.admin"), page([owner])]),
  ).toEqual({ kind: "ready", members: [admin, owner] });
  expect(
    readMembers([page([admin], 7, "7.1002.admin"), page([owner], 8)]),
  ).toEqual({ kind: "changed" });
  expect(
    readMembers([page([admin], 7, "7.1002.admin"), { kind: "access_changed" }]),
  ).toEqual({ kind: "changed" });
  expect(readMembers([{ kind: "access_changed" }])).toEqual({
    kind: "changed",
  });
  expect(readMembers([{ kind: "not_authorized" }])).toEqual({
    kind: "not_authorized",
  });
});

test("roles allow the P1-04 member actions only", () => {
  const owner = member("owner", "owner");
  const admin = member("admin", "admin");
  const plain = member("plain", "member");
  const as = (role: Member["role"], selfId: string) => ({
    role,
    expired: false,
    selfId,
  });
  const removable = (who: r<Member>, viewer: r<ReturnType<typeof as>>) =>
    memberRow(who, viewer).removable;
  expect(removable(admin, as("owner", "owner"))).toBe(true);
  expect(removable(plain, as("owner", "owner"))).toBe(true);
  expect(removable(owner, as("owner", "owner"))).toBe(false);
  expect(removable(plain, as("admin", "admin"))).toBe(true);
  expect(removable(member("other-admin", "admin"), as("admin", "admin"))).toBe(
    false,
  );
  expect(removable(owner, as("admin", "admin"))).toBe(false);
  expect(removable(admin, as("admin", "admin"))).toBe(false);
  expect(removable(plain, as("member", "someone"))).toBe(false);
  expect(memberRow(admin, as("owner", "owner")).makeRole).toBe("member");
  expect(memberRow(plain, as("owner", "owner")).makeRole).toBe("admin");
  expect(memberRow(owner, as("owner", "owner")).makeRole).toBeNull();
  expect(memberRow(plain, as("admin", "admin")).makeRole).toBeNull();
});

function identity(index: number): ChatIdentity {
  return {
    chatKey: index.toString(16).padStart(64, "0"),
    chat: {
      network: "whatsapp",
      accountId: "60123456789",
      conversationId: `${index}@s.whatsapp.net`,
    },
  };
}

test("one chat is registered for a listed change; Select All registers every loaded chat", () => {
  const loaded = [identity(1), identity(2), identity(3)];
  const explicit: Selection = {
    mode: "explicit",
    accessEpoch: 3,
    keys: new Set([loaded[0]!.chatKey]),
    complete: true,
  };
  const all: Selection = { ...explicit, mode: "all" };
  const chatKey = loaded[1]!.chatKey;
  expect(
    chatsToRegister(explicit, { kind: "assign", chatKey }, loaded),
  ).toEqual([loaded[1]!]);
  expect(
    chatsToRegister(explicit, { kind: "unassign", chatKey }, loaded),
  ).toEqual([loaded[1]!]);
  // Removing one chat from Select All keeps the others shared (C55).
  expect(chatsToRegister(all, { kind: "unassign", chatKey }, loaded)).toEqual(
    loaded,
  );
  expect(
    chatsToRegister(
      explicit,
      { kind: "mode", mode: "all", expectedAccessEpoch: 3 },
      loaded,
    ),
  ).toEqual(loaded);
});

/** The app client over a scripted API that registers what it is sent. */
function scriptedApi(
  options: r<{
    deviceRequired: boolean;
    wrongKey?: boolean;
    /** Installation ids the account revoked; registering one answers `device_revoked`. */
    revoked?: readonly string[];
    /** How the group answers a change; it applies it by default. */
    group?: "conflict" | "unavailable";
  }>,
) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  let device = !options.deviceRequired;
  const fetch: ApiFetch = async (url, init) => {
    const body: unknown =
      init.body === undefined ? undefined : JSON.parse(init.body);
    const path = new URL(url).pathname;
    sent.push({ method: init.method, path, body });
    if (
      path === "/v2/devices" &&
      options.revoked?.includes(
        (body as { installationId: string }).installationId,
      ) === true
    )
      return Response.json({ kind: "device_revoked" }, { status: 403 });
    if (path === "/v2/devices") {
      device = true;
      return Response.json(
        { kind: "registered", deviceId: "device-1" },
        {
          status: 201,
        },
      );
    }
    if (path.startsWith("/v2/groups/") && options.group === "conflict")
      return Response.json({ kind: "conflict" }, { status: 409 });
    if (path.startsWith("/v2/groups/") && options.group === "unavailable")
      return new Response("busy", { status: 503 });
    if (path.startsWith("/v2/groups/"))
      return Response.json({ kind: "changed", accessEpoch: 2 });
    if (!device)
      return Response.json(
        { kind: "device_registration_required" },
        { status: 409 },
      );
    const chats = (body as { chats: { conversationId: string }[] }).chats;
    return Response.json({
      kind: "registered",
      items: chats.map((chat) => ({
        chatKey: options.wrongKey
          ? "f".repeat(64)
          : Number.parseInt(chat.conversationId, 10)
              .toString(16)
              .padStart(64, "0"),
      })),
    });
  };
  const client = createApiClient({
    origin: "https://api.example.test",
    appVersion: "1.2.3",
    fetch,
    cookies: createSessionCookies(
      {
        getItemAsync: async () => null,
        setItemAsync: async () => undefined,
        deleteItemAsync: async () => undefined,
      },
      "https://api.example.test",
      () => 1_000_000,
    ),
    onEvent: () => undefined,
  });
  return { client, sent };
}

test("a change registers its chats a page at a time, registering this phone once when asked", async () => {
  const chats = Array.from({ length: 2 * CHAT_REGISTRATION_MAX + 1 }, (_, i) =>
    identity(i + 1),
  );
  const change = { kind: "unassign", chatKey: chats[0]!.chatKey } as const;
  const api = scriptedApi({ deviceRequired: true });
  let reads = 0;
  const installation = {
    read: async () => {
      reads += 1;
      return "phone-installation";
    },
    forget: async () => undefined,
  };
  // The sync hint: how many requests were sent when it ran.
  const hints: number[] = [];
  const hint = () => {
    hints.push(api.sent.length);
  };
  expect(
    await changeRegisteredSelection(
      api.client,
      "group-1",
      change,
      chats,
      installation,
      hint,
    ),
  ).toBe("changed");
  expect(reads).toBe(1);
  // Once, after the change itself.
  expect(hints).toEqual([6]);
  expect(
    api.sent.map((request) => `${request.method} ${request.path}`),
  ).toEqual([
    "PUT /v2/chats",
    "POST /v2/devices",
    "PUT /v2/chats",
    "PUT /v2/chats",
    "PUT /v2/chats",
    `DELETE /v2/groups/group-1/assignments/${change.chatKey}`,
  ]);
  const pages = api.sent
    .filter((request) => request.path === "/v2/chats")
    .map((request) => (request.body as { chats: unknown[] }).chats.length);
  expect(pages).toEqual([
    CHAT_REGISTRATION_MAX,
    CHAT_REGISTRATION_MAX,
    CHAT_REGISTRATION_MAX,
    1,
  ]);
  expect(api.sent[1]!.body).toEqual({ installationId: "phone-installation" });
  expect(api.sent[0]!.body).toEqual({
    chats: chats.slice(0, CHAT_REGISTRATION_MAX).map((chat) => chat.chat),
  });

  // A key the server derives differently is never assigned.
  const mismatched = scriptedApi({ deviceRequired: false, wrongKey: true });
  await expect(
    changeRegisteredSelection(
      mismatched.client,
      "group-1",
      change,
      chats.slice(0, 1),
      installation,
      hint,
    ),
  ).rejects.toBeInstanceOf(ApiError);
  expect(mismatched.sent.map((request) => request.path)).toEqual(["/v2/chats"]);

  // An id the account revoked is forgotten once; if the next is refused too, nothing reaches the sync.
  const revoked = scriptedApi({
    deviceRequired: true,
    revoked: ["phone-installation"],
  });
  expect(
    await changeRegisteredSelection(
      revoked.client,
      "group-1",
      change,
      chats.slice(0, 1),
      installation,
      hint,
    ),
  ).toBe("device_revoked");
  expect(revoked.sent.map((request) => request.path)).toEqual([
    "/v2/chats",
    "/v2/devices",
    "/v2/devices",
  ]);
  expect(hints).toEqual([6]);
});

test("a phone the account revoked forgets its installation id and registers as a new device", async () => {
  let current = "revoked-installation";
  let forgotten = 0;
  const installation = {
    read: async () => current,
    forget: async () => {
      forgotten += 1;
      current = "fresh-installation";
    },
  };
  const api = scriptedApi({
    deviceRequired: true,
    revoked: ["revoked-installation"],
  });
  const change = { kind: "assign", chatKey: identity(1).chatKey } as const;
  expect(
    await changeRegisteredSelection(
      api.client,
      "group-1",
      change,
      [identity(1)],
      installation,
      () => undefined,
    ),
  ).toBe("changed");
  expect(forgotten).toBe(1);
  expect(
    api.sent
      .filter((request) => request.path === "/v2/devices")
      .map((request) => request.body),
  ).toEqual([
    { installationId: "revoked-installation" },
    { installationId: "fresh-installation" },
  ]);
  expect(api.sent.at(-1)).toMatchObject({
    method: "PUT",
    path: `/v2/groups/group-1/assignments/${identity(1).chatKey}`,
  });
});

test("every change that passes registration tells the sync once it settles, whatever the answer", async () => {
  const installation = {
    read: async () => "phone-installation",
    forget: async () => undefined,
  };
  const selectAll = {
    kind: "mode",
    mode: "all",
    expectedAccessEpoch: 1,
  } as const;
  const changes: { group?: "conflict" | "unavailable" }[] = [
    {},
    { group: "conflict" },
    { group: "unavailable" },
  ];
  const answers: unknown[] = [];
  for (const options of changes) {
    const api = scriptedApi({ deviceRequired: false, ...options });
    // The requests sent when the hint ran.
    const hints: string[][] = [];
    const run = changeRegisteredSelection(
      api.client,
      "group-1",
      selectAll,
      // Select All funds chats this phone has not loaded too: the parked ones
      // the sync service holds are asked about again.
      [],
      installation,
      () => {
        hints.push(
          api.sent.map((request) => `${request.method} ${request.path}`),
        );
      },
    );
    answers.push(await run.catch((error: unknown) => error));
    expect(hints).toEqual([["PATCH /v2/groups/group-1/selection"]]);
  }
  expect(answers[0]).toBe("changed");
  expect(answers[1]).toBe("conflict");
  expect(answers[2]).toBeInstanceOf(ApiError);
});

test("a phone that can name its model sends it when it registers, and one that cannot sends none", async () => {
  const change = { kind: "assign", chatKey: identity(1).chatKey } as const;
  const registeredBody = async (model: string | null | undefined) => {
    const api = scriptedApi({ deviceRequired: true });
    await changeRegisteredSelection(
      api.client,
      "group-1",
      change,
      [identity(1)],
      {
        read: async () => "phone-installation",
        forget: async () => undefined,
        ...(model === undefined ? {} : { model }),
      },
      () => undefined,
    );
    return api.sent.find((request) => request.path === "/v2/devices")?.body;
  };
  expect(await registeredBody("Pixel 8")).toEqual({
    installationId: "phone-installation",
    model: "Pixel 8",
  });
  expect(await registeredBody(null)).toEqual({
    installationId: "phone-installation",
  });
  expect(await registeredBody(undefined)).toEqual({
    installationId: "phone-installation",
  });
});
