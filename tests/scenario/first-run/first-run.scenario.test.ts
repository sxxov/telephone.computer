import { afterAll, beforeAll, test } from "bun:test";
import {
  firstRun,
  report,
} from "../../client/messenger/first-run-steps.support";
import { World } from "../../client/messenger/first-run-world.support";

// The first run, end to end, as the owner's phone does it: sign in, link WhatsApp by pairing code, receive
// the phone's first history (300 conversations, 50,000 messages, in ten payloads), see the chats, create a
// Space with Select All, find the device and the chats registered, the Space active, a history run making
// progress and the first suggestion for a replyable message ready. The messenger core is the real Go
// runtime on its own process against a fake WhatsApp server and its phone; the API is the real one with
// local workers and a fake model; the app is its own TypeScript modules without React (tests/support/
// first-run, tests/client/messenger/first-run-*.support.ts). Nothing calls a paid service. Each step ends
// within its budget on the run's clock, and the run records the times to chats, to Space active and to
// first suggestion as metrics, not gates. The history keeps importing while the test ends: the test
// asserts progress, not completion. The steps are first-run-steps.support.ts: a card that fixes a first-run
// fault adds its case in a file of its own, running them with a fault at a step.

let world: World;

beforeAll(async () => {
  world = await World.start();
}, 120_000);

afterAll(async () => {
  await world.stop();
}, 60_000);

test(
  "the first run: link, history, chats, Space, a history run and the first suggestion",
  async () => {
    await firstRun(world);
    process.stdout.write(`${report(world)}\n`);
  },
  40 * 60_000,
);
