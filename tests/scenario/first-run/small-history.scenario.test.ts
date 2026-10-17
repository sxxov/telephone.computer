import { afterAll, beforeAll, expect, test } from "bun:test";
import { syncState } from "../../client/messenger/first-run-flows.support";
import {
  chatCoverage,
  chosenProgress,
  selectAllProgress,
} from "../../client/messenger/first-run-progress.support";
import {
  historyReceived,
  signedIn,
  spaceCreated,
  whatsappLinked,
} from "../../client/messenger/first-run-steps.support";
import { World } from "../../client/messenger/first-run-world.support";
import type { HistoryPlan } from "../../support/first-run/device";

// FT-10's case, from FT-02's finding: the planner sends a chat with 100 or fewer pending messages as one live
// window, not a history run, and import coverage once summed history runs only. A person with a few small
// chats had every message read while the coverage stayed at nought, and the Space's memory progress never
// moved. Twenty chats of about fifty messages each (seven to ninety-seven, none past a live window's hundred)
// make no history run at all: the coverage counts their live windows, the progress moves to every message
// read, the API's `window` jobs succeed, and the per-chat coverage a Space with chosen chats adds up adds up
// to the same total.

const SMALL_ACCOUNT: HistoryPlan = {
  conversations: 20,
  messages: 1_000,
  payloads: 2,
  seed: 1,
};

const MINUTE = 60_000;

let world: World;

beforeAll(async () => {
  world = await World.start();
}, 120_000);

afterAll(async () => {
  await world.stop();
}, 60_000);

test(
  "a Space of small chats shows its memory progress move to every message read, from live windows alone",
  async () => {
    const userId = await signedIn(world);
    await whatsappLinked(world);
    await historyReceived(world, SMALL_ACCOUNT);
    await spaceCreated(world, userId, SMALL_ACCOUNT);
    await world.run.step("memory_progress", 5 * MINUTE, async (wait) => {
      const started = world.run.clock.now();
      const moved = await wait(
        "a reading that moved",
        async () => {
          const read = await selectAllProgress(world.shell);
          return read.coverage.processed > 0 ? read : undefined;
        },
        500,
      );
      expect(moved.shown?.state).toMatch(/reading|done/);
      world.run.mark("timeToMemoryProgress", started);
      const finished = await wait(
        "every message read",
        async () => {
          const read = await selectAllProgress(world.shell);
          return read.shown?.state === "done" ? read : undefined;
        },
        500,
      );
      expect(finished.coverage).toMatchObject({
        discovered: SMALL_ACCOUNT.messages,
        processed: SMALL_ACCOUNT.messages,
        failed: 0,
        unavailable: 0,
      });
      expect(finished.shown?.text).toBe("1,000 of 1,000 messages read");
      world.run.mark("timeToMemoryRead", started);
    });
    // No chat was big enough for a history run, and the API's window jobs did the reading.
    const jobs = (kind: string, state: string) =>
      world.stack.readControl<{ n: number }>(
        "SELECT COUNT(*) AS n FROM jobs WHERE kind = ? AND state = ?",
        kind,
        state,
      )[0]!.n;
    expect(jobs("window", "succeeded")).toBe(SMALL_ACCOUNT.conversations);
    expect(jobs("window", "failed_final")).toBe(0);
    expect(jobs("history", "queued") + jobs("history", "succeeded")).toBe(0);
    expect((await syncState(world.shell)).status.historyRuns).toBe(0);
    // Per chat: every chat is listed, and a Space with chosen chats adds up to its own share.
    const chats = await chatCoverage(world.shell);
    expect(chats.size).toBe(SMALL_ACCOUNT.conversations);
    expect(
      [...chats.values()].reduce((sum, chat) => sum + chat.processed, 0),
    ).toBe(SMALL_ACCOUNT.messages);
    const chosen = new Set([...chats.keys()].slice(0, 3));
    const own = [...chosen].reduce(
      (sum, key) => sum + (chats.get(key)?.discovered ?? 0),
      0,
    );
    expect(chosenProgress(chats, chosen)).toMatchObject({
      state: "done",
      found: own,
      read: own,
    });
  },
  15 * MINUTE,
);
