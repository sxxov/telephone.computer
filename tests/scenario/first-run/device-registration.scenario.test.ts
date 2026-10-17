import { afterAll, beforeAll, expect, test } from "bun:test";
import { failRoute } from "../../client/messenger/first-run-faults.support";
import {
  deviceRegistered,
  signedIn,
  whatsappLinked,
  historyReceived,
  spaceCreated,
  historyRunProgress,
  firstSuggestion,
} from "../../client/messenger/first-run-steps.support";
import { World } from "../../client/messenger/first-run-world.support";
import type { HistoryPlan } from "../../support/first-run/device";

// FT-03's case. The owner's first run showed a phone that was never registered as a device: the app registered
// it once at sign-in, and one refused request left it unregistered until the first chat was shared. The sync
// service now keeps the device as a fact of its setup checklist, runs its ensure right after sign-in on the
// runtime with no chat app linked, and retries a failing fact with bounded backoff. One refused
// `POST /v2/devices` at sign-in is therefore seen as the fact failing with a reason code, and the phone is
// registered by itself a moment later, with nothing else done: the first run then goes on to its first
// suggestion.

// Twenty chats busy enough (a day and a half each, on average) for the history run to have days to import.
const FIRST_SYNC: HistoryPlan = {
  conversations: 20,
  messages: 8_000,
  payloads: 2,
  seed: 4,
};

let world: World;

beforeAll(async () => {
  world = await World.start();
}, 120_000);

afterAll(async () => {
  await world.stop();
}, 60_000);

test(
  "one refused device registration at sign-in is retried by the checklist, and the first run goes on",
  async () => {
    failRoute(world, "^POST /v2/devices$", 1, { status: 503 });
    const userId = await signedIn(world);

    // The refusal is visible: the fact is failing, with a reason code, never a silent gap.
    const failing = await world.run.step("device_failing", 10_000, (wait) =>
      wait(
        "the device fact failing",
        async () =>
          (await world.shell.setupFacts()).find(
            (fact) =>
              fact.fact === "device_registered" && fact.state === "failing",
          ),
        50,
      ),
    );
    expect(failing.code).toMatch(/^[a-z_]+$/);
    expect(failing.stuck).toBe(false);

    // It registers by itself after the backoff: the fact is done and the API holds the phone.
    await deviceRegistered(world, userId);
    const registrations = world.stack.faults.seen.filter(
      (request) => request.route === "POST /v2/devices",
    );
    expect(registrations[0]).toMatchObject({ status: 503, faulted: true });
    expect(
      registrations.some(
        (request) => !request.faulted && request.status === 201,
      ),
    ).toBe(true);

    // Nothing else was needed: the rest of the first run passes.
    await whatsappLinked(world);
    await historyReceived(world, FIRST_SYNC);
    const groupId = await spaceCreated(world, userId, FIRST_SYNC);
    await historyRunProgress(world);
    await firstSuggestion(world, groupId);
  },
  10 * 60_000,
);
