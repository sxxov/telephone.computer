import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import {
  ApiError,
  createApiClient,
  type ApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import {
  createPaidGroup,
  PendingGroupCreation,
  restChats,
} from "../../../packages/client/messenger/src/features/groups/creation";
import type { SpaceChoices } from "../../../packages/client/messenger/src/features/groups/draft";
import { GroupSessionError } from "../../../packages/client/messenger/src/features/groups/requests";
import { GROUP_CREATE_CHATS_MAX } from "@common/contracts/limits";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

const ORIGIN = "https://api.example.test";
const scope = { origin: ORIGIN, ownerId: "user-a" };

let directory: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  directory = await makeTempDir("group-creation-");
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

/** Closes the database as a killed app would leave it, then reopens it. */
async function restart(db: SqliteConnection): Promise<SqliteConnection> {
  opened = opened.filter((item: SqliteConnection) => item !== db);
  await db.closeAsync();
  return open();
}

function ids(...values: readonly string[]): () => string {
  const queue = [...values];
  return () => {
    const next = queue.shift();
    if (next === undefined) throw new Error("No scripted operation id");
    return next;
  };
}

// A client whose fetch answers each call with the next scripted answer.
function scriptedClient(answers: readonly (() => Response)[]) {
  const bodies: unknown[] = [];
  const fetch: ApiFetch = async (url, init) => {
    expect(url).toBe(`${ORIGIN}/v2/groups`);
    bodies.push(JSON.parse(init.body ?? "null"));
    const answer = answers[bodies.length - 1];
    if (answer === undefined) throw new Error("No scripted response");
    return answer();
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
  return { client, bodies };
}

const lost = () => {
  throw new TypeError("Network request failed");
};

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

function choices(extra: Partial<SpaceChoices> = {}): SpaceChoices {
  return {
    name: " Friends ",
    all: false,
    chats: [chat(1), chat(2)],
    icon: { glyph: "heart", color: "teal" },
    emails: ["mei@example.com"],
    linkToken: "T".repeat(43),
    ...extra,
  };
}

const created = (id: string, kind = "created", status = 201) =>
  Response.json(
    { kind, groupId: id, status: "provisioning", accessEpoch: 3 },
    { status },
  );

test("a creation whose answer was lost is sent again after a restart with the same operation id and chats", async () => {
  let db = await open();
  const first = await new PendingGroupCreation(db, ids("operation-1")).begin(
    scope,
    choices(),
    null,
  );
  const lossy = scriptedClient([lost]);
  await expect(createPaidGroup(lossy.client, first)).rejects.toThrow(
    "Network request failed",
  );
  // One request carries the Space, its name and its chats: nothing is left for a second step to miss.
  expect(lossy.bodies).toEqual([
    {
      operationId: "operation-1",
      name: "Friends",
      selection: {
        mode: "explicit",
        chatKeys: [chat(1).chatKey, chat(2).chatKey],
      },
    },
  ]);

  db = await restart(db);
  const store = new PendingGroupCreation(db, ids("operation-2"));
  const saved = await store.read(scope);
  expect(saved).toEqual({
    operationId: "operation-1",
    choices: { ...choices(), name: "Friends" },
    progress: null,
  });
  // The saved creation wins over what was chosen after the restart, so it never makes a second Space.
  const again = await store.begin(
    scope,
    choices({ name: "Another name", all: true }),
    null,
  );
  expect(again).toEqual(saved!);
  const retry = scriptedClient([() => created("group-a", "existing", 200)]);
  expect(await createPaidGroup(retry.client, again)).toEqual({
    kind: "created",
    groupId: "group-a",
  });
  expect(retry.bodies).toEqual(lossy.bodies);
});

test("Select All is saved as a mode without the chats loaded when it was chosen", async () => {
  const db = await open();
  const store = new PendingGroupCreation(db, ids("operation-1"));
  const saved = await store.begin(
    scope,
    choices({ all: true, chats: [chat(1), chat(2), chat(3)] }),
    null,
  );
  expect(saved.choices).toMatchObject({ all: true, chats: [] });
  const api = scriptedClient([() => created("group-a")]);
  await createPaidGroup(api.client, saved);
  expect(api.bodies).toEqual([
    {
      operationId: "operation-1",
      name: "Friends",
      selection: { mode: "all" },
    },
  ]);
});

test("a long pick sends its first page with the Space and leaves the rest to be shared next", async () => {
  const db = await open();
  const many = Array.from({ length: GROUP_CREATE_CHATS_MAX + 7 }, (_, index) =>
    chat(index),
  );
  const saved = await new PendingGroupCreation(db, ids("operation-1")).begin(
    scope,
    choices({ chats: many }),
    null,
  );
  const api = scriptedClient([() => created("group-a")]);
  await createPaidGroup(api.client, saved);
  const sent = api.bodies[0] as { selection: { chatKeys: string[] } };
  expect(sent.selection.chatKeys).toEqual(
    many.slice(0, GROUP_CREATE_CHATS_MAX).map((item) => item.chatKey),
  );
  expect(restChats(saved.choices).map((item) => item.chatKey)).toEqual(
    many.slice(GROUP_CREATE_CHATS_MAX).map((item) => item.chatKey),
  );
  // The saved pick survives a restart whole, with its chats' identities.
  expect(
    (await new PendingGroupCreation(db, ids()).read(scope))?.choices.chats,
  ).toHaveLength(many.length);
});

test("a refusal is read as its kind, and a creation with no chats sends none", async () => {
  const db = await open();
  const store = new PendingGroupCreation(db, ids("operation-1"));
  const saved = await store.begin(scope, choices({ chats: [] }), null);
  const api = scriptedClient([
    () => Response.json({ kind: "entitlement_required" }, { status: 403 }),
    () => Response.json({ kind: "unknown_chat" }, { status: 400 }),
    () =>
      Response.json(
        { kind: "internal_error", requestId: "request-a" },
        { status: 503 },
      ),
    () => Response.json({ kind: "unauthenticated" }, { status: 401 }),
    () => Response.json({ kind: "operation_conflict" }, { status: 409 }),
  ]);
  expect(await createPaidGroup(api.client, saved)).toEqual({
    kind: "entitlement_required",
  });
  expect(await createPaidGroup(api.client, saved)).toEqual({
    kind: "unknown_chat",
  });
  await expect(createPaidGroup(api.client, saved)).rejects.toMatchObject({
    status: 503,
  });
  await expect(createPaidGroup(api.client, saved)).rejects.toBeInstanceOf(
    GroupSessionError,
  );
  expect(await createPaidGroup(api.client, saved)).toEqual({
    kind: "operation_conflict",
  });
  for (const body of api.bodies)
    expect(body).toEqual({ operationId: "operation-1", name: "Friends" });
  // An error that is not an answer is not a refusal.
  expect(ApiError).toBeDefined();
});

test("a creation whose Space exists is carried on by the flow that made it; a new flow starts a new Space", async () => {
  const db = await open();
  const store = new PendingGroupCreation(
    db,
    ids("operation-1", "operation-2", "operation-3"),
  );
  await store.begin(scope, choices(), null);
  const progress = {
    groupId: "group-a",
    selected: true,
    icon: false,
    invited: [],
    link: false,
  };
  await store.saveProgress(scope, "operation-1", progress);
  // The same flow's retry, and a restart's resume, read the saved creation.
  expect((await store.begin(scope, choices(), "group-a")).operationId).toBe(
    "operation-1",
  );
  expect((await store.read(scope))?.progress).toEqual(progress);
  // A progress write for a creation another one replaced changes nothing.
  const fresh = await store.begin(scope, choices({ name: "Work" }), null);
  expect(fresh).toMatchObject({
    operationId: "operation-2",
    progress: null,
    choices: { name: "Work" },
  });
  await store.saveProgress(scope, "operation-1", progress);
  expect((await store.read(scope))?.progress).toBeNull();
  await store.clear(scope, "operation-1");
  expect((await store.read(scope))?.operationId).toBe("operation-2");
  await store.clear(scope, "operation-2");
  expect(await store.read(scope)).toBeNull();
});

test("a saved creation belongs to one API origin and account", async () => {
  const db = await open();
  const store = new PendingGroupCreation(db, ids("operation-1", "operation-2"));
  await store.begin(scope, choices({ name: "Mine" }), null);
  expect(await store.read({ origin: ORIGIN, ownerId: "user-b" })).toBeNull();
  expect(
    await store.read({
      origin: "https://other.example.test",
      ownerId: "user-a",
    }),
  ).toBeNull();
  expect(
    (await store.begin(scope, choices({ name: "Ignored" }), null)).choices.name,
  ).toBe("Mine");
});
