import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  killApp,
  killRuntime,
  networkAway,
  networkBack,
  refusePush,
  revokeThisDevice,
} from "../../client/messenger/first-run-faults.support";
import {
  historyReceived,
  signedIn,
  whatsappLinked,
} from "../../client/messenger/first-run-steps.support";
import { everyChat } from "../../client/messenger/first-run-flows.support";
import { World } from "../../client/messenger/first-run-world.support";
import type { HistoryPlan } from "../../support/first-run/device";

// The first-run harness's faults that need the messenger core (first-run-faults.support.ts): each is run on a
// phone that has signed in, linked and received a small history, and checked for what the fault itself does,
// not for what the product does after it. A card's case runs the golden path with the fault at a step and
// asserts the product's answer; these show the faults it can reach are real: the runtime killed with
// SIGKILL comes back on the same data, the app on its stored state, another phone revokes this device, the
// network goes and returns, and a refused push is refused.

const SMALL: HistoryPlan = {
  conversations: 12,
  messages: 600,
  payloads: 3,
  seed: 2,
};

let world: World;
let userId = "";

beforeAll(async () => {
  world = await World.start();
  userId = await signedIn(world);
  await whatsappLinked(world);
  await historyReceived(world, SMALL);
}, 180_000);

afterAll(async () => {
  await world.stop();
}, 60_000);

test("the runtime killed with SIGKILL comes back on the same data", async () => {
  const before = world.device.identity;
  await killRuntime(world);
  expect(world.device.identity.connectionId).toBe(before.connectionId);
  expect(world.device.identity.generation).not.toBe(before.generation);
  expect(await everyChat(world.shell)).toHaveLength(SMALL.conversations);
  expect((await world.device.stats()).events).toBe(SMALL.messages);
  expect(world.device.logged("sync.started")).toHaveLength(1);
}, 60_000);

test("the app killed and started again keeps its session, its installation id and its databases", async () => {
  const installation = await world.app.installation.read();
  await killApp(world);
  expect(await world.app.userId()).toBe(userId);
  expect(await world.app.installation.read()).toBe(installation);
  expect(await everyChat(world.shell)).toHaveLength(SMALL.conversations);
  const devices = world.stack.readControl<{ n: number }>(
    "SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL",
    userId,
  );
  expect(devices[0]!.n).toBe(1);
}, 60_000);

test("the network goes away from the API and WhatsApp and comes back", async () => {
  await networkAway(world);
  await expect(fetch(`${world.stack.origin}/v2/me`)).rejects.toThrow();
  await networkBack(world);
  expect(await world.app.userId()).toBe(userId);
});

test("a refused push is refused until the fault is cleared", async () => {
  refusePush(world);
  const refused = await fetch(
    `${world.stack.origin}/v2/devices/push-capability`,
    {
      method: "POST",
    },
  );
  expect(refused.status).toBe(503);
  world.stack.faults.clearFaults();
  const answered = await fetch(
    `${world.stack.origin}/v2/devices/push-capability`,
    { method: "POST" },
  );
  expect(answered.status).not.toBe(503);
});

test("another phone of the account revokes this device", async () => {
  await revokeThisDevice(world);
  const revoked = world.stack.readControl<{ n: number }>(
    "SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NOT NULL",
    userId,
  );
  expect(revoked[0]!.n).toBe(1);
  const standing = world.stack.readControl<{ n: number }>(
    "SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL",
    userId,
  );
  expect(standing[0]!.n).toBe(1);
});
