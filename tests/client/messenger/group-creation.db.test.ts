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
} from "../../../packages/client/messenger/src/features/groups/creation";
import { GroupSessionError } from "../../../packages/client/messenger/src/features/groups/requests";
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

test("a creation whose answer was lost is retried after a restart with the same operation id", async () => {
  let db = await open();
  const first = scriptedClient([lost]);
  await expect(
    createPaidGroup(
      new PendingGroupCreation(db, ids("operation-1")),
      first.client,
      scope,
      " Friends ",
    ),
  ).rejects.toThrow("Network request failed");
  expect(first.bodies).toEqual([
    { operationId: "operation-1", name: "Friends" },
  ]);

  db = await restart(db);
  const store = new PendingGroupCreation(db, ids("operation-2"));
  expect(await store.read(scope)).toEqual({
    operationId: "operation-1",
    name: "Friends",
  });
  const retry = scriptedClient([
    () =>
      Response.json(
        {
          kind: "existing",
          groupId: "group-a",
          status: "provisioning",
          accessEpoch: 2,
          addedLater: true,
        },
        { status: 200 },
      ),
    () =>
      Response.json(
        {
          kind: "created",
          groupId: "group-b",
          status: "active",
          accessEpoch: 2,
        },
        { status: 201 },
      ),
  ]);
  // The saved intent wins over a name typed after the restart.
  expect(
    await createPaidGroup(store, retry.client, scope, "Another name"),
  ).toEqual({ kind: "created", groupId: "group-a" });
  expect(await store.read(scope)).toBeNull();
  // Paid groups are always new (C46): the next creation is another operation.
  expect(await createPaidGroup(store, retry.client, scope, "Work")).toEqual({
    kind: "created",
    groupId: "group-b",
  });
  expect(retry.bodies).toEqual([
    { operationId: "operation-1", name: "Friends" },
    { operationId: "operation-2", name: "Work" },
  ]);
});

test("a refused creation is forgotten; an unanswered one is kept", async () => {
  const db = await open();
  const store = new PendingGroupCreation(
    db,
    ids("operation-1", "operation-2", "operation-3"),
  );
  const api = scriptedClient([
    () => Response.json({ kind: "entitlement_required" }, { status: 403 }),
    () =>
      Response.json(
        { kind: "internal_error", requestId: "request-a" },
        { status: 503 },
      ),
    () => Response.json({ kind: "unauthenticated" }, { status: 401 }),
    () => Response.json({ kind: "operation_conflict" }, { status: 409 }),
  ]);
  expect(await createPaidGroup(store, api.client, scope, "Team")).toEqual({
    kind: "entitlement_required",
  });
  expect(await store.read(scope)).toBeNull();
  const busy = createPaidGroup(store, api.client, scope, "Team");
  await expect(busy).rejects.toBeInstanceOf(ApiError);
  await expect(busy).rejects.toMatchObject({ status: 503 });
  expect(await store.read(scope)).toEqual({
    operationId: "operation-2",
    name: "Team",
  });
  await expect(
    createPaidGroup(store, api.client, scope, "Team"),
  ).rejects.toBeInstanceOf(GroupSessionError);
  expect((await store.read(scope))?.operationId).toBe("operation-2");
  expect(await createPaidGroup(store, api.client, scope, "Team")).toEqual({
    kind: "operation_conflict",
  });
  expect(await store.read(scope)).toBeNull();
});

test("a pending creation belongs to one API origin and account", async () => {
  const db = await open();
  const store = new PendingGroupCreation(db, ids("operation-1", "operation-2"));
  await store.beginOrRead(scope, "Mine");
  expect(await store.read({ origin: ORIGIN, ownerId: "user-b" })).toBeNull();
  expect(
    await store.read({
      origin: "https://other.example.test",
      ownerId: "user-a",
    }),
  ).toBeNull();
  expect(await store.beginOrRead(scope, "Ignored")).toEqual({
    operationId: "operation-1",
    name: "Mine",
  });
});
