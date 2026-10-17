import { CreateGroupResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import type { ControlDb } from "@server/common/control-db/client";
import { type } from "arktype";
import { expect, test } from "bun:test";
import type { createAuthRequest } from "../../support/auth-harness-process";
import { makeProvisioningFixture } from "../../support/provisioning-fixture";
import { expectProvisioned } from "../../support/provisioning-assertions";
import { seedGroupChats } from "../../support/groups-fixture";

// One request makes the Space with its chats and answers it active when its database is ready in time (C131).

const READY_WAIT_MS = 5000;

async function answer(response: Response) {
  const body = parseResponse(CreateGroupResult, await response.json());
  if (body instanceof type.errors) throw new Error("Invalid create answer");
  return { status: response.status, body };
}

async function assigned(control: ControlDb, groupId: string) {
  return control.db
    .selectFrom("group_assignments")
    .select(["mode", "chat_key"])
    .where("group_id", "=", groupId)
    .orderBy("chat_key")
    .execute();
}

function create(
  request: r<ReturnType<typeof createAuthRequest>>,
  operationId: string,
  selection: object,
) {
  return request("/v2/groups", {
    operationId,
    name: "Synthetic Space",
    selection,
  });
}

test("one request makes the Space with Select All and answers it active, and a retry answers the same Space", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const api = await fixture.start(1000, false, READY_WAIT_MS);
    const request = await fixture.signIn(api.newSession);
    const created = await answer(
      await create(request, "all-once", { mode: "all" }),
    );
    // The database was made while the request waited: the answer is the active Space.
    expect(created.status).toBe(201);
    if (created.body.kind !== "created") throw new Error("Expected created");
    expect(created.body.status).toBe("active");
    await expectProvisioned(
      fixture.control,
      fixture.users[0]!.userId,
      created.body.groupId,
    );
    expect(await assigned(fixture.control, created.body.groupId)).toEqual([
      { mode: "select_all", chat_key: null },
    ]);
    expect(
      api.lines.some((line) => line.includes('"event":"group.create_wait"')),
    ).toBe(true);

    const retried = await answer(
      await create(request, "all-once", { mode: "all" }),
    );
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ ...created.body, kind: "existing" });
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(1);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("id")
        .where("kind", "=", "provision_tenant")
        .execute(),
    ).toHaveLength(1);
    expect(fixture.platform.fake.createdCount).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("registered chats picked one by one are the Space's chats; an unknown chat or a repeated one is refused before anything is made", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const owner = fixture.users[0]!.userId;
    const keys = await seedGroupChats(fixture.control, owner, 4);
    const api = await fixture.start(1000, false, READY_WAIT_MS);
    const request = await fixture.signIn(api.newSession);

    const unknown = await create(request, "unknown-chat", {
      mode: "explicit",
      chatKeys: [keys[0]!, "d".repeat(64)],
    });
    expect(await answer(unknown)).toEqual({
      status: 400,
      body: { kind: "unknown_chat" },
    });
    const repeated = await create(request, "repeated-chat", {
      mode: "explicit",
      chatKeys: [keys[0]!, keys[0]!],
    });
    expect(repeated.status).toBe(400);
    expect(await repeated.json()).toEqual({ kind: "invalid_request" });
    for (const table of ["groups", "group_assignments", "jobs"] as const)
      expect(
        await fixture.control.db.selectFrom(table).selectAll().execute(),
      ).toHaveLength(0);
    expect(fixture.platform.fake.createdCount).toBe(0);

    const picked = [keys[2]!, keys[1]!];
    const created = await answer(
      await create(request, "picked-chats", {
        mode: "explicit",
        chatKeys: picked,
      }),
    );
    if (created.body.kind !== "created") throw new Error("Expected created");
    expect(created.body.status).toBe("active");
    expect(await assigned(fixture.control, created.body.groupId)).toEqual(
      [...picked].sort().map((chat_key) => ({ mode: "chat", chat_key })),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("past its wait the request answers provisioning, and the Space is active once the database is made", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const held = fixture.platform.fake.holdCreate();
    const api = await fixture.start(1000, false, 300);
    const request = await fixture.signIn(api.newSession);
    const started = performance.now();
    const created = await answer(
      await create(request, "slow-platform", { mode: "all" }),
    );
    expect(performance.now() - started).toBeGreaterThanOrEqual(250);
    expect(created.status).toBe(201);
    if (created.body.kind !== "created") throw new Error("Expected created");
    expect(created.body.status).toBe("provisioning");
    // The chats committed with the Space even though its database is not ready.
    expect(await assigned(fixture.control, created.body.groupId)).toHaveLength(
      1,
    );

    await held;
    fixture.platform.fake.releaseCreate();
    await api.wait((records) =>
      records.some((record) => record.event === "job.complete"),
    );
    await expectProvisioned(
      fixture.control,
      fixture.users[0]!.userId,
      created.body.groupId,
    );
    const retried = await answer(
      await create(request, "slow-platform", { mode: "all" }),
    );
    expect(retried.body).toEqual({
      ...created.body,
      kind: "existing",
      status: "active",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("the API killed while the database is being made: the retry on the restarted API answers the same Space, active, with its chats", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const keys = await seedGroupChats(
      fixture.control,
      fixture.users[0]!.userId,
      3,
    );
    const selection = { mode: "explicit", chatKeys: keys };
    const held = fixture.platform.fake.holdCreate();
    const first = await fixture.start(1000, false, READY_WAIT_MS);
    const request = await fixture.signIn(first.newSession);
    // The app's request is in flight, waiting for the database, when the API is killed.
    const inFlight = create(request, "killed-api", selection).then(
      () => "answered",
      () => "connection lost",
    );
    await held;
    expect((await first.stop(true)).code).toBe(137);
    expect(await inFlight).toBe("connection lost");
    // The Space and its chats committed before the kill, in the one batch.
    const made = await fixture.control.db
      .selectFrom("groups")
      .select(["id", "status"])
      .executeTakeFirstOrThrow();
    expect(made.status).toBe("provisioning");
    expect(await assigned(fixture.control, made.id)).toHaveLength(3);

    fixture.platform.fake.releaseCreate();
    const restarted = await fixture.start(2000, false, READY_WAIT_MS);
    await restarted.wait((records) =>
      records.some((record) => record.event === "job.reap"),
    );
    const retry = fixture
      .signIn(restarted.newSession)
      .then((again) => create(again, "killed-api", selection));
    restarted.tick(2001);
    const retried = await answer(await retry);
    if (retried.body.kind !== "existing") throw new Error("Expected existing");
    expect(retried.body.groupId).toBe(made.id);
    expect(retried.body.status).toBe("active");
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(1);
    expect(await assigned(fixture.control, made.id)).toHaveLength(3);
    expect(fixture.platform.fake.createdCount).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});
