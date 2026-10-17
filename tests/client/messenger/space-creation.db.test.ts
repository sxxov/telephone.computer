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
import {
  CreationTimeout,
  PendingGroupCreation,
} from "../../../packages/client/messenger/src/features/groups/creation";
import type { CreatedProgress } from "../../../packages/client/messenger/src/features/groups/draft";
import {
  liveCreationSteps,
  resumeSpaceCreation,
  startSpaceCreation,
  type CreationRun,
  type SpaceRequest,
} from "../../../packages/client/messenger/src/features/groups/space-creation";
import { GROUP_CREATE_CHATS_MAX } from "@common/contracts/limits";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

// Creating a Space: one request makes it with its chats (C131), then its icon,
// invitations and link, each confirmed in the local database, over a scripted
// API and the real saved-creation store.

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

const never = new AbortController().signal;

/** A run over the scripted API: the real store on `db`, the live steps, and the hints the sync services heard. */
function runOver(
  db: SqliteConnection,
  client: ApiClient,
  sent: readonly r<Sent>[],
) {
  const hints: number[] = [];
  const run: CreationRun = {
    store: new PendingGroupCreation(db, () => "operation-1"),
    scope: SCOPE,
    steps: liveCreationSteps({
      client,
      settled: () => hints.push(sent.length),
    }),
  };
  return { run, hints };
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

/** Closes the database as a killed app leaves it, then reopens it with a new run over the same files. */
async function restart(db: SqliteConnection): Promise<SqliteConnection> {
  opened = opened.filter((item: SqliteConnection) => item !== db);
  await db.closeAsync();
  return open();
}

function progressRecorder() {
  const seen: CreatedProgress[] = [];
  return {
    seen,
    onProgress: (now: r<CreatedProgress>) =>
      seen.push({ ...now, invited: [...now.invited] }),
  };
}

const stored = (db: SqliteConnection) =>
  new PendingGroupCreation(db, () => "x").read(SCOPE);

test("Select All registers the loaded chats, then one request makes the Space with every chat", async () => {
  const db = await open();
  const api = scriptedApi();
  const { run, hints } = runOver(db, api.client, api.sent);
  const recorder = progressRecorder();
  const result = await startSpaceCreation(
    run,
    request({
      all: true,
      chats: [chat(1), chat(2), chat(3)],
      emails: ["mei@example.com"],
    }),
    recorder.onProgress,
    never,
  );
  expect(result).toEqual({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "mei@example.com", token: TOKEN }],
    link: null,
  });
  // No epoch read and no mode change: the Space and its selection are one request.
  expect(lines(api.sent)).toEqual([
    "PUT /v2/chats",
    "POST /v2/groups",
    "POST /v2/groups/group-a/invitations",
  ]);
  expect((api.sent[0]!.body as { chats: unknown[] }).chats).toHaveLength(3);
  expect(api.sent[1]!.body).toEqual({
    operationId: "operation-1",
    name: "Family",
    selection: { mode: "all" },
  });
  // The sync services hear the Space and its chats settled, once.
  expect(hints).toEqual([2]);
  expect(recorder.seen).toEqual([
    {
      groupId: "group-a",
      selected: true,
      icon: false,
      invited: [],
      link: false,
    },
    {
      groupId: "group-a",
      selected: true,
      icon: false,
      invited: ["mei@example.com"],
      link: false,
    },
  ]);
  // A finished creation is forgotten.
  expect(await stored(db)).toBeNull();
});

test("chosen chats are registered once and named in the creation request, with no assignment after", async () => {
  const db = await open();
  const api = scriptedApi();
  const { run } = runOver(db, api.client, api.sent);
  const result = await startSpaceCreation(
    run,
    request(),
    () => undefined,
    never,
  );
  expect(result.kind).toBe("created");
  expect(lines(api.sent)).toEqual(["PUT /v2/chats", "POST /v2/groups"]);
  expect((api.sent[0]!.body as { chats: unknown[] }).chats).toEqual([
    chat(1).chat,
    chat(2).chat,
  ]);
  expect(api.sent[1]!.body).toEqual({
    operationId: "operation-1",
    name: "Family",
    selection: {
      mode: "explicit",
      chatKeys: [chat(1).chatKey, chat(2).chatKey],
    },
  });
});

test("a pick longer than one request carries shares the rest after the Space exists, and a failure there is carried on after a restart", async () => {
  let db = await open();
  const picked = Array.from(
    { length: GROUP_CREATE_CHATS_MAX + 3 },
    (_, index) => chat(index + 1),
  );
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.method === "PUT" && sent.path.includes("/assignments/")
      ? Response.json({ kind: "conflict" }, { status: 409 })
      : undefined,
  );
  const first = runOver(db, api.client, api.sent);
  expect(
    await startSpaceCreation(
      first.run,
      request({ chats: picked }),
      () => undefined,
      never,
    ),
  ).toEqual({ kind: "select_failed", outcome: "conflict" });
  expect(await stored(db)).toMatchObject({
    operationId: "operation-1",
    progress: { groupId: "group-a", selected: false },
  });

  // The app is killed here; the next start carries on from the saved progress.
  db = await restart(db);
  refuse = false;
  const second = runOver(db, api.client, api.sent);
  expect(
    await resumeSpaceCreation(second.run, () => undefined, never),
  ).toMatchObject({ kind: "created", groupId: "group-a" });
  const sent = lines(api.sent);
  expect(sent.filter((line) => line === "POST /v2/groups")).toHaveLength(1);
  // The creation carried the first page; the last three are assigned, the refused one again.
  const assigned = sent.filter((line) => line.includes("/assignments/"));
  expect(assigned.slice(-3)).toEqual(
    picked
      .slice(-3)
      .map((item) => `PUT /v2/groups/group-a/assignments/${item.chatKey}`),
  );
  expect(await stored(db)).toBeNull();
});

test("an invitation that fails is the only one tried again, and none is sent twice", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse &&
    sent.path.endsWith("/invitations") &&
    (sent.body as { email: string }).email === "late@example.com"
      ? Response.json({ kind: "not_authorized" }, { status: 403 })
      : undefined,
  );
  const { run } = runOver(db, api.client, api.sent);
  const emails = ["early@example.com", "late@example.com"];
  expect(
    await startSpaceCreation(run, request({ emails }), () => undefined, never),
  ).toEqual({ kind: "invite_failed", email: "late@example.com" });
  expect((await stored(db))?.progress).toMatchObject({
    invited: ["early@example.com"],
  });
  refuse = false;
  expect(await resumeSpaceCreation(run, () => undefined, never)).toEqual({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "late@example.com", token: TOKEN }],
    link: null,
  });
  expect(
    api.sent
      .filter((sent) => sent.path.endsWith("/invitations"))
      .map((sent) => (sent.body as { email: string }).email),
  ).toEqual(["early@example.com", "late@example.com", "late@example.com"]);
  expect(await stored(db)).toBeNull();
});

test("a refused creation stops there, forgets its record, and nothing is shared or invited", async () => {
  for (const kind of ["entitlement_required", "unknown_chat"] as const) {
    const db = await open();
    const api = scriptedApi((sent) =>
      sent.path === "/v2/groups"
        ? Response.json(
            { kind },
            { status: kind === "unknown_chat" ? 400 : 403 },
          )
        : undefined,
    );
    const { run } = runOver(db, api.client, api.sent);
    expect(
      await startSpaceCreation(
        run,
        request({ emails: ["mei@example.com"] }),
        () => undefined,
        never,
      ),
    ).toEqual({ kind: "create_failed", outcome: kind });
    expect(lines(api.sent)).toEqual(["PUT /v2/chats", "POST /v2/groups"]);
    // Nothing exists under the operation id, so the person may start again.
    expect(await stored(db)).toBeNull();
  }
});

test("a busy service keeps the creation, and the retry sends the same operation id with the same chats", async () => {
  const db = await open();
  let busy = true;
  const api = scriptedApi((sent) =>
    busy && sent.path === "/v2/groups"
      ? Response.json(
          { kind: "internal_error", requestId: "request-a" },
          { status: 503 },
        )
      : undefined,
  );
  const { run } = runOver(db, api.client, api.sent);
  await expect(
    startSpaceCreation(run, request(), () => undefined, never),
  ).rejects.toMatchObject({ status: 503 });
  busy = false;
  // A retry names other chats; the saved creation wins, so the request is the same.
  const retry = await startSpaceCreation(
    run,
    request({ name: "Other", chats: [chat(9)] }),
    () => undefined,
    never,
  );
  expect(retry.kind).toBe("created");
  const creations = api.sent.filter((sent) => sent.path === "/v2/groups");
  expect(creations).toHaveLength(2);
  expect(creations[1]!.body).toEqual(creations[0]!.body);
});

test("killed before the create answer: the restart sends the same operation, and the Space is made once with its chats", async () => {
  let db = await open();
  let lost = true;
  let made = 0;
  const api = scriptedApi((sent) => {
    if (sent.path !== "/v2/groups") return undefined;
    made += 1;
    if (!lost) return undefined;
    // The API makes the Space; its answer never reaches the app, which is killed.
    lost = false;
    throw new TypeError("Network request failed");
  });
  const first = runOver(db, api.client, api.sent);
  await expect(
    startSpaceCreation(
      first.run,
      request({ emails: ["mei@example.com"], link: true }),
      () => undefined,
      never,
    ),
  ).rejects.toThrow("Network request failed");
  expect(await stored(db)).toMatchObject({ progress: null });

  db = await restart(db);
  const second = runOver(db, api.client, api.sent);
  expect(
    await resumeSpaceCreation(second.run, () => undefined, never),
  ).toMatchObject({
    kind: "created",
    groupId: "group-a",
    invitations: [{ email: "mei@example.com", token: TOKEN }],
    link: { linkId: "link-1" },
  });
  expect(made).toBe(2);
  const bodies = api.sent
    .filter((sent) => sent.path === "/v2/groups")
    .map((sent) => sent.body);
  expect(bodies[1]).toEqual(bodies[0]);
  expect(await stored(db)).toBeNull();
});

test("killed after the create answer: the restart does the icon, invitations and link once, and makes no second Space", async () => {
  let db = await open();
  const killed = { now: true };
  const api = scriptedApi((sent) => {
    if (killed.now && sent.path.endsWith("/icon"))
      throw new TypeError("Network request failed");
    return undefined;
  });
  const choices = {
    icon: { glyph: "heart", color: "teal" } as const,
    emails: ["mei@example.com", "li@example.com"],
    link: true,
  };
  const first = runOver(db, api.client, api.sent);
  await expect(
    startSpaceCreation(first.run, request(choices), () => undefined, never),
  ).rejects.toThrow("Network request failed");
  // The Space was confirmed before the app died; nothing after it was.
  expect((await stored(db))?.progress).toEqual({
    groupId: "group-a",
    selected: true,
    icon: false,
    invited: [],
    link: false,
  });

  killed.now = false;
  db = await restart(db);
  const second = runOver(db, api.client, api.sent);
  const recorder = progressRecorder();
  expect(
    await resumeSpaceCreation(second.run, recorder.onProgress, never),
  ).toMatchObject({
    kind: "created",
    groupId: "group-a",
    invitations: [
      { email: "mei@example.com", token: TOKEN },
      { email: "li@example.com", token: TOKEN },
    ],
    link: { linkId: "link-1", token: LINK_TOKEN },
  });
  const sent = lines(api.sent);
  expect(sent.filter((line) => line === "POST /v2/groups")).toHaveLength(1);
  expect(sent.filter((line) => line.endsWith("/icon"))).toHaveLength(2);
  expect(sent.filter((line) => line.endsWith("/invitations"))).toHaveLength(2);
  expect(sent.filter((line) => line.endsWith("/invite-links"))).toHaveLength(1);
  expect(
    recorder.seen.map((now) => [now.icon, now.invited.length, now.link]),
  ).toEqual([
    [true, 0, false],
    [true, 1, false],
    [true, 2, false],
    [true, 2, true],
  ]);
  expect(await stored(db)).toBeNull();
});

test("a plan with no seat for an invitation says so, and records nothing as invited", async () => {
  const db = await open();
  const api = scriptedApi((sent) =>
    sent.path.endsWith("/invitations")
      ? Response.json({ kind: "seat_limit" }, { status: 403 })
      : undefined,
  );
  const { run } = runOver(db, api.client, api.sent);
  expect(
    await startSpaceCreation(
      run,
      request({ emails: ["mei@example.com"] }),
      () => undefined,
      never,
    ),
  ).toEqual({
    kind: "invite_failed",
    email: "mei@example.com",
    reason: "seat_limit",
  });
  // The Space exists, so a later try carries on from it.
  expect((await stored(db))?.progress).toMatchObject({
    groupId: "group-a",
    invited: [],
  });
});

test("a plan with no seat for an invite link says so, once the people invited were sent", async () => {
  const db = await open();
  const api = scriptedApi((sent) =>
    sent.path.endsWith("/invite-links")
      ? Response.json({ kind: "seat_limit" }, { status: 403 })
      : undefined,
  );
  const { run } = runOver(db, api.client, api.sent);
  expect(
    await startSpaceCreation(
      run,
      request({ emails: ["mei@example.com"], link: true }),
      () => undefined,
      never,
    ),
  ).toEqual({ kind: "link_failed", reason: "seat_limit" });
  expect((await stored(db))?.progress).toMatchObject({
    invited: ["mei@example.com"],
    link: false,
  });
});

test("a link that fails is the only stage tried again", async () => {
  const db = await open();
  let refuse = true;
  const api = scriptedApi((sent) =>
    refuse && sent.path.endsWith("/invite-links")
      ? Response.json({ kind: "not_authorized" }, { status: 403 })
      : undefined,
  );
  const { run } = runOver(db, api.client, api.sent);
  const first = request({
    emails: ["mei@example.com"],
    icon: { glyph: "home", color: "green" },
    link: true,
  });
  expect(await startSpaceCreation(run, first, () => undefined, never)).toEqual({
    kind: "link_failed",
  });
  refuse = false;
  expect(await resumeSpaceCreation(run, () => undefined, never)).toMatchObject({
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

test("a creation past its budget stops between calls with a timeout, keeps its progress, and the next try carries on", async () => {
  const db = await open();
  const budget = new AbortController();
  const api = scriptedApi((sent) => {
    // The budget runs out just as the Space is confirmed.
    if (sent.path === "/v2/groups") budget.abort();
    return undefined;
  });
  const { run } = runOver(db, api.client, api.sent);
  const choices = { icon: { glyph: "star", color: "blue" } as const };
  await expect(
    startSpaceCreation(run, request(choices), () => undefined, budget.signal),
  ).rejects.toBeInstanceOf(CreationTimeout);
  expect(lines(api.sent)).toEqual(["PUT /v2/chats", "POST /v2/groups"]);
  expect((await stored(db))?.progress).toMatchObject({ groupId: "group-a" });
  const next = await resumeSpaceCreation(run, () => undefined, never);
  expect(next).toMatchObject({ kind: "created", groupId: "group-a" });
  expect(
    lines(api.sent).filter((line) => line === "POST /v2/groups"),
  ).toHaveLength(1);
  expect(await stored(db)).toBeNull();
});

test("a call that fails after the budget ran out is a timeout, not an unknown failure", async () => {
  const db = await open();
  const budget = new AbortController();
  const api = scriptedApi((sent) => {
    if (sent.path === "/v2/groups") {
      budget.abort();
      throw new TypeError("Aborted");
    }
    return undefined;
  });
  const { run } = runOver(db, api.client, api.sent);
  await expect(
    startSpaceCreation(run, request(), () => undefined, budget.signal),
  ).rejects.toBeInstanceOf(CreationTimeout);
  // Sent, and unanswered: it stays unconfirmed for the next try to send again.
  expect((await stored(db))?.progress).toBeNull();
});

test("resuming with nothing saved does nothing", async () => {
  const db = await open();
  const api = scriptedApi();
  const { run } = runOver(db, api.client, api.sent);
  expect(await resumeSpaceCreation(run, () => undefined, never)).toBeNull();
  expect(api.sent).toEqual([]);
});
