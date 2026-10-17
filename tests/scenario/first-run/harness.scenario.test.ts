import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createManualClock } from "../../support/clock";
import { App, isApiError } from "../../client/messenger/first-run-app.support";
import { SCENARIO_USER, FirstRunStack } from "../../support/first-run/stack";
import {
  createRun,
  StepBudgetExceeded,
  type StepClock,
} from "../../support/first-run/steps";
import { makeTempDir } from "../../support/tmp";

// The first-run harness's own hooks (tests/support/first-run), checked without the messenger core: the step
// runner's budgets and faults on an injected clock, and the faults between the phone and the API (a failed or
// held route, the network gone and back, kill -9 of the API and its restart, a stale session). The first-run
// scenario drives the golden path; these show the hooks later cards put under their cases work.

let root: string;
let stack: FirstRunStack;
let app: App;

beforeAll(async () => {
  root = await makeTempDir("first-run-hooks-");
  stack = await FirstRunStack.start(join(root, "stack"));
  app = await App.create(stack, join(root, "app"));
  expect(await app.signIn()).toEqual({ kind: "done" });
}, 60_000);

afterAll(async () => {
  await app.close();
  await stack.stop();
  rmSync(root, { recursive: true, force: true });
}, 30_000);

beforeEach(() => {
  stack.faults.clearFaults();
  stack.faults.networkUp();
});

const me = () => app.me();

/** What a promise rejects with; the test fails if it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the promise resolved");
}

test("a route fails the number of times asked and then answers", async () => {
  stack.faults.failRoute("^GET /v2/me$", 2, { status: 503 });
  expect(isApiError(await rejection(me()))).toBe(true);
  expect(isApiError(await rejection(me()))).toBe(true);
  const answered = await me();
  expect(answered.kind).toBe("response");
  const faulted = stack.faults.seen.filter(
    (request) => request.route === "GET /v2/me" && request.faulted,
  );
  expect(faulted).toHaveLength(2);
});

test("a held route answers nothing until the client gives up or it is released", async () => {
  stack.faults.failRoute("^GET /v2/me$", 1, "hang");
  const held = fetch(`${stack.origin}/v2/me`, {
    signal: AbortSignal.timeout(300),
  });
  await rejection(held);
  stack.faults.releaseHung();
  expect((await me()).kind).toBe("response");
});

test("the network goes away and comes back on the same port", async () => {
  stack.faults.networkDown();
  await rejection(me());
  stack.faults.networkUp();
  expect((await me()).kind).toBe("response");
});

test("kill -9 of the API loses nothing the databases hold, and the phone's session still stands after the restart", async () => {
  const before = await app.userId();
  await stack.killApi();
  expect(isApiError(await rejection(me()))).toBe(true);
  expect(stack.faults.seen.at(-1)?.status).toBe(502);
  await stack.startApi();
  expect(await app.userId()).toBe(before);
  expect(stack.userId(SCENARIO_USER.email)).toBe(before!);
}, 60_000);

test("a stale session in the keychain is not the API's: the client signs the app out", async () => {
  const directory = await makeTempDir("first-run-stale-");
  const stale = await App.create(stack, directory);
  try {
    await stale.seedStaleSession();
    expect(await stale.userId()).toBeNull();
    expect(stale.events).toEqual([{ kind: "session_ended" }]);
    expect(await stale.session()).toBeNull();
  } finally {
    await stale.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

function manualClock(): StepClock & { advance(ms: number): void } {
  const clock = createManualClock();
  return {
    now: clock.now,
    advance: clock.advance,
    sleep: async (ms: number) => clock.advance(ms),
  };
}

test("a step that waits past its budget on the injected clock fails naming what it waited for", async () => {
  const run = createRun(manualClock());
  const failure = run.step("history_received", 1_000, (wait) =>
    wait("the chats", async () => undefined, 100),
  );
  await expect(failure).rejects.toBeInstanceOf(StepBudgetExceeded);
  await expect(failure).rejects.toThrow(/history_received.*the chats/);
  expect(run.records).toEqual([]);
});

test("a step records its time, and faults run once, before or after the step they name", async () => {
  const clock = manualClock();
  const run = createRun(clock);
  const order: string[] = [];
  run.at("link", "before", async () => void order.push("before"));
  run.at("link", "after", async () => void order.push("after"));
  await run.step("link", 10_000, async (wait) => {
    order.push("work");
    clock.advance(250);
    return wait("done", async () => true);
  });
  await run.step("link", 10_000, async () => void order.push("again"));
  expect(order).toEqual(["before", "work", "after", "again"]);
  expect(run.records.map((record) => record.ms)).toEqual([250, 0]);
  run.mark("timeToChats");
  expect(run.metrics.timeToChats).toBe(250);
});
