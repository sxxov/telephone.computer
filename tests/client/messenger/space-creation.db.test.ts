import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import {
  createApiClient,
  type ApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { PendingGroupCreation } from "../../../packages/client/messenger/src/features/groups/creation";
import type { CreatedProgress } from "../../../packages/client/messenger/src/features/groups/draft";
import {
  createSpace,
  liveCreationSteps,
  type SpaceRequest,
} from "../../../packages/client/messenger/src/features/groups/space-creation";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// Creating a Space through the pilot-grant creation that already exists: the
// new group, its chats and its invitations, over a scripted API and the real
// pending-creation store on a local database (UI-07).

const ORIGIN = "https://api.example.test";
const SCOPE = { origin: ORIGIN, ownerId: "user-a" };
const TOKEN = "T".repeat(43);
const LINK_TOKEN = "L".repeat(43);

let directory: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  directory = await makeTempDir("space-creation-");
  opened = [];
});

afterEach(async () => {
  for (const db of opened) await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

async function open(): Promise<SqliteConnection> {
  const db = await openLocalDatabase(fileSqliteDriver(directory));
  opened.push(db);
  return db;
}

function chat(index: number) {
  return {
    chatKey: index.toString(16).padStart(64, "0"),
    chat: {
      network: "whatsapp" as const,
      accountId: "60123456789",
      conversationId: `${String(index)}@s.whatsapp.net`,
    },
  };
}

type Sent = { method: string; path: string; body: unknown };

/** What the API answers to a call it is sent: its own Response, or the default. */
type Answer = (request: r<Sent>) => Response | undefined;

/** The app client over a scripted API: it makes the group and applies what it is sent. */
function scriptedApi(answer: Answer = () => undefined) {
  const sent: Sent[] = [];
  const fetch: ApiFetch = async (url, init) => {
    const parsed = new URL(url);
    const request = {
      method: init.method,
      path: parsed.pathname,
      body:
        init.body === undefined
          ? undefined
          : (JSON.parse(init.body) as unknown),
    };
    sent.push(request);
    const scripted = answer(request);
    if (scripted !== undefined) return scripted;
    if (request.path === "/v2/groups")
      return Response.json(
        {
          kind: "created",
          groupId: "group-a",
          status: "provisioning",
          accessEpoch: 1,
        },
        { status: 201 },
      );
    if (request.path === "/v2/chats") {
      const chats = (request.body as { chats: { conversationId: string }[] })
        .chats;
      return Response.json({
        kind: "registered",
        items: chats.map((one) => ({
          chatKey: Number.parseInt(one.conversationId, 10)
            .toString(16)
            .padStart(64, "0"),
        })),
      });
    }
    if (request.path.endsWith("/selection") && request.method === "GET")
      return Response.json({
        kind: "selection",
        mode: "explicit",
        accessEpoch: 2,
        items: [],
        next: null,
      });
    if (request.path.endsWith("/invitations"))
      return Response.json(
        {
          kind: "invited",
          invitationId: "invitation-1",
          token: TOKEN,
          expiresAt: 9,
        },
        { status: 201 },
      );
    if (request.path.endsWith("/invite-links"))
      return Response.json(
        {
          kind: "created",
          linkId: "link-1",
          token: LINK_TOKEN,
          expiresAt: 99,
          maxUses: 50,
        },
        { status: 201 },
      );
    return Response.json({ kind: "changed", accessEpoch: 3 });
  };
  const memory = new Map<string, string>();
  const client: ApiClient = createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    fetch,
    cookies: createSessionCookies(
      {
        getItemAsync: async (key: string) => memory.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => {
          memory.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          memory.delete(key);
        },
      },
      ORIGIN,
      () => 1_000,
    ),
    onEvent: () => undefined,
  });
  return { client, sent };
}

const lines = (sent: readonly r<Sent>[]) =>
  sent.map((request) => `${request.method} ${request.path}`);

async function steps(
  db: SqliteConnection,
  client: ApiClient,
  sent: readonly r<Sent>[],
) {
  const hints: number[] = [];
  return {
    live: liveCreationSteps({
      client,
      store: new PendingGroupCreation(db, () => "operation-1"),
      scope: SCOPE,
      installation: {
        read: async () => "phone-1",
        forget: async () => undefined,
      },
      settled: () => hints.push(sent.length),
    }),
    hints,
  };
}

function request(extra: Partial<SpaceRequest> = {}): SpaceRequest {
  return {
    name: "Family",
    all: false,
    chats: [chat(1), chat(2)],
    icon: null,
    emails: [],
    link: false,
    created: null,
    ...extra,
  };
}

test("Select All creates the group, registers every loaded chat, then switches the group to all chats", async () => {
  const db = await open();
  const api = scriptedApi();
  const { live, hints } = await steps(db, api.client, api.sent);
  const progress: CreatedProgress[] = [];
  const result = await createSpace(
    live,
    request({
      all: true,
      chats: [chat(1), chat(2), chat(3)],
      emails: ["mei@example.com"],
    }),
    (now) => progress.push({ ...now, invited: [...now.invited] }),
  );
  expect(result).toEqual({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "mei@example.com", token: TOKEN }],
    link: null,
  });
  expect(lines(api.sent)).toEqual([
    "POST /v2/groups",
    "GET /v2/groups/group-a/selection",
    "PUT /v2/chats",
    "PATCH /v2/groups/group-a/selection",
    "POST /v2/groups/group-a/invitations",
  ]);
  // The creation is the existing operation: an operation id and the trimmed name.
  expect(api.sent[0]!.body).toEqual({
    operationId: "operation-1",
    name: "Family",
  });
  expect((api.sent[2]!.body as { chats: unknown[] }).chats).toHaveLength(3);
  // The mode change names the epoch the group was read at.
  expect(api.sent[3]!.body).toEqual({ mode: "all", expectedAccessEpoch: 2 });
  expect(api.sent[4]!.body).toEqual({
    email: "mei@example.com",
    role: "member",
  });
  // The sync services hear the selection settled, once.
  expect(hints).toEqual([4]);
  expect(progress).toEqual([
    { groupId: "group-a", selected: false, icon: false, invited: [] },
    { groupId: "group-a", selected: true, icon: false, invited: [] },
    {
      groupId: "group-a",
      selected: true,
      icon: false,
      invited: ["mei@example.com"],
    },
  ]);
  // The confirmed creation is forgotten.
  expect(await new PendingGroupCreation(db, () => "x").read(SCOPE)).toBeNull();
});

test("chosen chats are registered once and assigned one by one, with no mode change", async () => {
  const db = await open();
  const api = scriptedApi();
  const { live } = await steps(db, api.client, api.sent);
  const result = await createSpace(live, request(), () => undefined);
  expect(result.kind).toBe("created");
  expect(lines(api.sent)).toEqual([
    "POST /v2/groups",
    "PUT /v2/chats",
    `PUT /v2/groups/group-a/assignments/${chat(1).chatKey}`,
    `PUT /v2/groups/group-a/assignments/${chat(2).chatKey}`,
  ]);
  expect((api.sent[1]!.body as { chats: unknown[] }).chats).toEqual([
    chat(1).chat,
    chat(2).chat,
  ]);
});

test("a failure after the group exists never makes a second group: the retry carries on from where it stopped", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.method === "PUT" && sent.path.includes("/assignments/")
      ? Response.json({ kind: "conflict" }, { status: 409 })
      : undefined,
  );
  const { live } = await steps(db, api.client, api.sent);
  const state: { progress: CreatedProgress | null } = { progress: null };
  const remember = (now: r<CreatedProgress>) => {
    state.progress = { ...now, invited: [...now.invited] };
  };
  const first = await createSpace(live, request(), remember);
  expect(first).toEqual({ kind: "select_failed", outcome: "conflict" });
  expect(state.progress).toEqual({
    groupId: "group-a",
    selected: false,
    icon: false,
    invited: [],
  });

  refuse = false;
  const second = await createSpace(
    live,
    request({ created: state.progress }),
    remember,
  );
  expect(second).toMatchObject({ kind: "created", groupId: "group-a" });
  // One creation, two tries at the chats.
  expect(
    lines(api.sent).filter((line) => line === "POST /v2/groups"),
  ).toHaveLength(1);
  expect(state.progress).toEqual({
    groupId: "group-a",
    selected: true,
    icon: false,
    invited: [],
  });
});

test("an invitation that fails is the only one tried again, and none is sent twice", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.path.endsWith("/invitations")
      ? (sent.body as { email: string }).email === "late@example.com"
        ? Response.json({ kind: "not_authorized" }, { status: 403 })
        : undefined
      : undefined,
  );
  const { live } = await steps(db, api.client, api.sent);
  const state: { progress: CreatedProgress | null } = { progress: null };
  const remember = (now: r<CreatedProgress>) => {
    state.progress = { ...now, invited: [...now.invited] };
  };
  const emails = ["early@example.com", "late@example.com"];
  expect(await createSpace(live, request({ emails }), remember)).toEqual({
    kind: "invite_failed",
    email: "late@example.com",
  });
  expect(state.progress).toMatchObject({ invited: ["early@example.com"] });
  refuse = false;
  const retry = await createSpace(
    live,
    request({ emails, created: state.progress }),
    remember,
  );
  expect(retry).toEqual({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "late@example.com", token: TOKEN }],
    link: null,
  });
  const invited = api.sent
    .filter((sent) => sent.path.endsWith("/invitations"))
    .map((sent) => (sent.body as { email: string }).email);
  expect(invited).toEqual([
    "early@example.com",
    "late@example.com",
    "late@example.com",
  ]);
});

test("a refused creation stops there: no chats are shared and nobody is invited", async () => {
  const db = await open();
  const api = scriptedApi((sent) =>
    sent.path === "/v2/groups"
      ? Response.json({ kind: "entitlement_required" }, { status: 403 })
      : undefined,
  );
  const { live } = await steps(db, api.client, api.sent);
  const result = await createSpace(
    live,
    request({ emails: ["mei@example.com"] }),
    () => undefined,
  );
  expect(result).toEqual({
    kind: "create_failed",
    outcome: "entitlement_required",
  });
  expect(lines(api.sent)).toEqual(["POST /v2/groups"]);
  // Nothing exists under the operation id, so it is forgotten and the person may try again.
  expect(await new PendingGroupCreation(db, () => "x").read(SCOPE)).toBeNull();
});

test("a creation whose answer is lost is kept and sent again with the same operation id", async () => {
  const db = await open();
  let lost = true;
  const api = scriptedApi((sent) => {
    if (sent.path === "/v2/groups" && lost) {
      lost = false;
      throw new TypeError("Network request failed");
    }
    return undefined;
  });
  const { live } = await steps(db, api.client, api.sent);
  await expect(createSpace(live, request(), () => undefined)).rejects.toThrow(
    "Network request failed",
  );
  expect(await new PendingGroupCreation(db, () => "x").read(SCOPE)).toEqual({
    operationId: "operation-1",
    name: "Family",
  });
  const retry = await createSpace(live, request(), () => undefined);
  expect(retry.kind).toBe("created");
  const creations = api.sent.filter((sent) => sent.path === "/v2/groups");
  expect(creations.map((sent) => sent.body)).toEqual([
    { operationId: "operation-1", name: "Family" },
    { operationId: "operation-1", name: "Family" },
  ]);
});

test("the chosen icon is stored after the chats and the invite link is made last, its token handed to the owner", async () => {
  const db = await open();
  const api = scriptedApi();
  const { live } = await steps(db, api.client, api.sent);
  const progress: CreatedProgress[] = [];
  const result = await createSpace(
    live,
    request({
      icon: { glyph: "heart", color: "teal" },
      emails: ["mei@example.com"],
      link: true,
    }),
    (now) => progress.push({ ...now, invited: [...now.invited] }),
  );
  expect(result).toEqual({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "mei@example.com", token: TOKEN }],
    link: {
      groupId: "group-a",
      linkId: "link-1",
      token: LINK_TOKEN,
      expiresAt: 99,
      maxUses: 50,
    },
  });
  expect(lines(api.sent)).toEqual([
    "POST /v2/groups",
    "PUT /v2/chats",
    `PUT /v2/groups/group-a/assignments/${chat(1).chatKey}`,
    `PUT /v2/groups/group-a/assignments/${chat(2).chatKey}`,
    "PUT /v2/groups/group-a/icon",
    "POST /v2/groups/group-a/invitations",
    "POST /v2/groups/group-a/invite-links",
  ]);
  expect(api.sent[4]!.body).toEqual({
    icon: { glyph: "heart", color: "teal" },
  });
  // The link is the last stage, so it reports no progress of its own.
  expect(progress.map((now) => [now.selected, now.icon, now.invited])).toEqual([
    [false, false, []],
    [true, false, []],
    [true, true, []],
    [true, true, ["mei@example.com"]],
  ]);
});

test("an icon the server refuses stops the creation there, and the retry stores it without repeating the earlier stages", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.path.endsWith("/icon")
      ? Response.json({ kind: "not_authorized" }, { status: 403 })
      : undefined,
  );
  const { live } = await steps(db, api.client, api.sent);
  const state: { progress: CreatedProgress | null } = { progress: null };
  const remember = (now: r<CreatedProgress>) => {
    state.progress = { ...now, invited: [...now.invited] };
  };
  const icon = { glyph: "star", color: "blue" } as const;
  expect(await createSpace(live, request({ icon }), remember)).toEqual({
    kind: "icon_failed",
  });
  expect(state.progress).toMatchObject({ selected: true, icon: false });
  refuse = false;
  const retry = await createSpace(
    live,
    request({ icon, created: state.progress }),
    remember,
  );
  expect(retry).toMatchObject({ kind: "created", link: null });
  expect(state.progress).toMatchObject({ icon: true });
  const sent = lines(api.sent);
  expect(sent.filter((line) => line === "POST /v2/groups")).toHaveLength(1);
  expect(sent.filter((line) => line.includes("/assignments/"))).toHaveLength(2);
  expect(sent.filter((line) => line.endsWith("/icon"))).toHaveLength(2);
});

test("a link that fails is the only stage tried again", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.path.endsWith("/invite-links")
      ? Response.json({ kind: "not_authorized" }, { status: 403 })
      : undefined,
  );
  const { live } = await steps(db, api.client, api.sent);
  const state: { progress: CreatedProgress | null } = { progress: null };
  const remember = (now: r<CreatedProgress>) => {
    state.progress = { ...now, invited: [...now.invited] };
  };
  const emails = ["mei@example.com"];
  const icon = { glyph: "home", color: "green" } as const;
  const first = request({ emails, icon, link: true });
  expect(await createSpace(live, first, remember)).toEqual({
    kind: "link_failed",
  });
  refuse = false;
  const retry = await createSpace(
    live,
    { ...first, created: state.progress },
    remember,
  );
  expect(retry).toMatchObject({
    kind: "created",
    invitations: [],
    link: { linkId: "link-1", token: LINK_TOKEN },
  });
  const sent = lines(api.sent);
  expect(sent.filter((line) => line === "POST /v2/groups")).toHaveLength(1);
  expect(sent.filter((line) => line.endsWith("/invitations"))).toHaveLength(1);
  expect(sent.filter((line) => line.endsWith("/icon"))).toHaveLength(1);
  expect(sent.filter((line) => line.endsWith("/invite-links"))).toHaveLength(2);
});
