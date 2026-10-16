import { migrateControlDb } from "@server/common/control-db/migrate";
import { removeUserRows } from "@server/common/control-db/queries/account-erasure";
import {
  createRememberQueries,
  finishRememberRequest,
} from "@server/common/control-db/queries/remember-requests";
import { expect, test } from "bun:test";
import { makeControlDb } from "../../../support/control-db-fixture";

// The remember request rows (P3-18): one open request per message, the owner's only, ended once, erased with
// the account.
const SIGNAL = new AbortController().signal;
const CHAT = "c".repeat(64);
const TTL = 1_000;

async function fixture() {
  const made = await makeControlDb();
  await migrateControlDb(made.control.db);
  const requests = createRememberQueries(made.control);
  const create = (
    id: string,
    userId: string,
    message: string,
    now: number,
    maxOpen = 32,
  ) =>
    requests.create(
      {
        id,
        userId,
        chatKey: CHAT,
        sourceMessageId: message,
        now,
        expiresBefore: now - TTL,
        maxOpen,
      },
      SIGNAL,
    );
  return { ...made, requests, create };
}

test("concurrent requests for one message make one request, and each user's open requests are counted apart", async () => {
  const f = await fixture();
  try {
    const answers = await Promise.all(
      ["a", "b", "c", "d"].map((id) => f.create(id, "user-1", "m-1", 100)),
    );
    expect(
      answers.filter((answer) => answer.kind === "requested"),
    ).toHaveLength(1);
    const open = answers.find((answer) => answer.kind === "requested")!;
    expect(
      answers.every(
        (answer) =>
          answer.kind === "requested" ||
          (answer.kind === "existing" &&
            "id" in open &&
            answer.id === open.id &&
            answer.status === "pending"),
      ),
    ).toBe(true);
    // The cap counts one user's waiting requests; another user's are their own.
    expect(await f.create("e", "user-1", "m-2", 100, 2)).toMatchObject({
      kind: "requested",
    });
    expect(await f.create("f", "user-1", "m-3", 100, 2)).toEqual({
      kind: "too_many_open",
    });
    expect(await f.create("g", "user-2", "m-3", 100, 2)).toMatchObject({
      kind: "requested",
    });
  } finally {
    await f.cleanup();
  }
});

test("only the owner reads a request; one ends once, and an expired one reads as failed and gives way to a new request", async () => {
  const f = await fixture();
  try {
    const expiry = (now: number) => ({ expiresBefore: now - TTL });
    await f.create("r-1", "user-1", "m-1", 100);
    expect(await f.requests.read("user-2", "r-1", expiry(200))).toBeNull();
    expect(await f.requests.read("user-1", "r-1", expiry(200))).toMatchObject({
      id: "r-1",
      status: "pending",
      memoryId: null,
    });
    expect(await f.requests.pending("user-2", expiry(200), 32)).toEqual([]);
    expect(
      (await f.requests.pending("user-1", expiry(200), 32)).map(
        (row) => row.id,
      ),
    ).toEqual(["r-1"]);
    // The commit ends it with the memory; a replay or a later end changes nothing.
    await f.control.run(
      finishRememberRequest(f.control, {
        requestId: "r-1",
        memoryId: "memory-1",
        now: 300,
      }),
    );
    await f.control.run(
      finishRememberRequest(f.control, {
        requestId: "r-1",
        memoryId: null,
        now: 400,
      }),
    );
    expect(await f.requests.read("user-1", "r-1", expiry(500))).toMatchObject({
      status: "done",
      memoryId: "memory-1",
    });
    expect(await f.requests.pending("user-1", expiry(500), 32)).toEqual([]);
    // A finished request does not block the next for the same message.
    expect(await f.create("r-2", "user-1", "m-1", 500)).toEqual({
      kind: "requested",
      id: "r-2",
    });
    // Past its life an open request reads as failed, leaves the list and is closed by the next ask.
    expect(
      await f.requests.read("user-1", "r-2", expiry(500 + TTL + 1)),
    ).toMatchObject({ status: "failed" });
    expect(
      await f.requests.pending("user-1", expiry(500 + TTL + 1), 32),
    ).toEqual([]);
    expect(await f.create("r-3", "user-1", "m-1", 500 + TTL + 1)).toEqual({
      kind: "requested",
      id: "r-3",
    });
    expect(
      await f.requests.read("user-1", "r-2", expiry(500 + TTL + 2)),
    ).toMatchObject({ status: "failed" });
  } finally {
    await f.cleanup();
  }
});

test("erasing an account removes its requests, a bounded batch at a time, and nobody else's", async () => {
  const f = await fixture();
  try {
    for (const message of ["m-1", "m-2", "m-3"])
      await f.create(`gone-${message}`, "gone", message, 100);
    await f.create("kept", "kept", "m-1", 100);
    const left = () =>
      f.control.db.selectFrom("remember_requests").select("user_id").execute();
    // Batches of two rows per table: the three of the deleted user go in two calls.
    await removeUserRows(
      f.control,
      { userId: "gone", limit: 2, relay: false },
      SIGNAL,
    );
    expect((await left()).filter((row) => row.user_id === "gone")).toHaveLength(
      1,
    );
    await removeUserRows(
      f.control,
      { userId: "gone", limit: 2, relay: false },
      SIGNAL,
    );
    expect(await left()).toEqual([{ user_id: "kept" }]);
  } finally {
    await f.cleanup();
  }
});
