import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  everyChat,
  syncState,
} from "../../client/messenger/first-run-flows.support";
import { chatCoverage } from "../../client/messenger/first-run-progress.support";
import {
  controlHistory,
  deviceStatus,
  spaceUsage,
  usageStatus,
} from "../../client/messenger/first-run-usage.support";
import {
  historyReceived,
  signedIn,
  spaceCreated,
  whatsappLinked,
} from "../../client/messenger/first-run-steps.support";
import { World } from "../../client/messenger/first-run-world.support";
import type { HistoryPlan } from "../../support/first-run/device";

// BP-04's case on FT-02's harness: a large history auto-pauses at the gift plus its share of the month's messages,
// and Continue lets it go on. An operator grant gives the Space 4,000 messages a month (enterprise, one seat: a
// gift of 10,000), so history may use 10,000 and then 2,000 (half the 4,000) before the Space pauses it, and live
// windows keep the other 2,000 (the tails of the big chats, under a window's hundred, are live windows too, about a
// thousand). The phone's first sync is 40 conversations and 16,000 messages, more than the 12,900 or so that the
// gift and the whole month hold, so after Continue the Space runs out. The history lane goes through the chats newest
// first (the fake phone's later conversations are the newer), the live window of a message that arrives meanwhile is
// not held back, nothing asks the API again while history is paused, and the app's status model (usage-status.ts,
// which BP-05 draws) shows each state with its action.

const PLAN: HistoryPlan = {
  conversations: 40,
  messages: 16_000,
  payloads: 4,
  seed: 1,
};
const QUOTA = 4_000;
const GIFT = 10_000;
const MINUTE = 60_000;

let world: World;

beforeAll(async () => {
  world = await World.start();
}, 120_000);

afterAll(async () => {
  await world.stop();
}, 60_000);

function historyRunStarts() {
  return world.stack.faults.seen.filter((request) =>
    /^POST \/v2\/chats\/[^/]+\/history-runs$/.test(request.route),
  ).length;
}

test(
  "a large history pauses itself at the gift and half the month, newest chats first, and Continue lets it go on until the month's messages are spent",
  async () => {
    const userId = await signedIn(world, {
      plan: "enterprise",
      seats: 1,
      monthlyMessages: QUOTA,
    });
    await whatsappLinked(world);
    await historyReceived(world, PLAN);
    // Every chat has its first run or window planned and set aside (no Space funds them yet) before the Space
    // exists, so when it does the lane has every chat's work to choose from. (A chat's later runs are planned once it
    // may be asked about, which is after the Space.)
    await world.run.step("every_chat_planned", 5 * MINUTE, (wait) =>
      wait(
        "every chat planned",
        async () =>
          (await chatCoverage(world.shell)).size === PLAN.conversations
            ? true
            : undefined,
        500,
      ),
    );
    const groupId = await spaceCreated(world, userId, PLAN);
    const usage = () => spaceUsage(world.shell, groupId);
    expect(await usage()).toMatchObject({
      quota: QUOTA,
      giftTotal: GIFT,
      historyLimit: QUOTA / 2,
      canContinue: true,
    });

    // History runs until it has used the gift and its share: then the Space pauses it by itself.
    const paused = await world.run.step(
      "history_auto_pauses",
      25 * MINUTE,
      async (wait) => {
        const started = world.run.clock.now();
        const read = await wait(
          "history paused to save usage",
          async () => {
            const current = await usage();
            return current.historyState === "auto_paused" ? current : undefined;
          },
          1_000,
        );
        world.run.mark("timeToAutoPause", started);
        return read;
      },
    );
    expect(paused.historyUsed).toBeGreaterThanOrEqual(GIFT + QUOTA / 2);
    // The last run took what was left and its last window counted in full; no run started after the line.
    expect(paused.historyUsed).toBeLessThanOrEqual(GIFT + QUOTA / 2 + 1_000);
    expect(paused.quotaLeft).toBeGreaterThan(0);

    // The phone's sync follows: the chats' history waits (no chat is parked, live windows go on), and the app's
    // status model says paused to save usage with Continue for the owner.
    const waiting = await world.run.step("history_parks", 5 * MINUTE, (wait) =>
      wait(
        "every chat's history parked and nothing left to do",
        async () => {
          const current = await deviceStatus(world.shell);
          return current.historyPaused > 0 && current.working === 0
            ? current
            : undefined;
        },
        500,
      ),
    );
    expect(waiting).toMatchObject({ quotaExhausted: 0, notEntitled: 0 });
    expect(usageStatus(paused, waiting)).toMatchObject({
      state: "auto_paused",
      action: "continue",
      upgrade: false,
    });

    // The newest chats were memorised first: the chat list is in order of activity, newest first, which is the order
    // the history lane takes the chats in. Of the chats big enough to surely have a history run (a chat under two
    // hundred may have been planned in live windows alone while its messages were still arriving; the tails of the
    // others, under a window's hundred, are live windows too, and not in the lane), those the API has read history of
    // are the first ones, with no gap (the chat the line fell in may be half done).
    const chats = (await everyChat(world.shell)).map((chat) => ({
      conversation: chat.conversationId.split("@")[0]!,
      chatKey: chat.chatKey,
    }));
    const coverage = await chatCoverage(world.shell);
    const read = new Map(
      world.stack
        .readControl<{ chat_key: string; n: number }>(
          "SELECT chat_key, SUM(processed_messages) AS n FROM history_runs GROUP BY chat_key",
        )
        .map((row) => [row.chat_key, row.n]),
    );
    const big = chats
      .filter((chat) => (coverage.get(chat.chatKey)?.discovered ?? 0) > 200)
      .map((chat) => ({ ...chat, read: read.get(chat.chatKey) ?? 0 }));
    expect(big.length).toBeGreaterThan(10);
    const pattern = big.map((chat) => (chat.read > 0 ? "1" : "0")).join("");
    expect(pattern).toMatch(/^1+0+$/);

    // Nothing asks the API about history while it is paused (no polling), and a live message still syncs: the
    // oldest big chat has history waiting, and its new message is a live window.
    const asked = historyRunStarts();
    const historyJobs = () =>
      world.stack.readControl<{ n: number }>(
        "SELECT COUNT(*) AS n FROM jobs WHERE kind = 'history'",
      )[0]!.n;
    const jobsBefore = historyJobs();
    const oldest = big.at(-1)!;
    const liveBefore = world.stack.readControl<{ n: number }>(
      "SELECT COUNT(*) AS n FROM jobs WHERE kind = 'window' AND state = 'succeeded'",
    )[0]!.n;
    await world.device.receive(
      oldest.conversation,
      "BP04-LIVE-1",
      "Are we still on for dinner tonight?",
    );
    await world.run.step("live_goes_on", 5 * MINUTE, (wait) =>
      wait(
        "the live window of the new message",
        async () =>
          world.stack.readControl<{ n: number }>(
            "SELECT COUNT(*) AS n FROM jobs WHERE kind = 'window' AND state = 'succeeded'",
          )[0]!.n > liveBefore
            ? true
            : undefined,
        500,
      ),
    );
    expect(historyRunStarts()).toBe(asked);
    expect(historyJobs()).toBe(jobsBefore);
    expect((await usage()).historyState).toBe("auto_paused");

    // The owner continues: history may use the rest of the month, the hint reaches the phone at once, and the
    // lane takes the chats it had set aside.
    const processedAtPause = (await syncState(world.shell)).coverage.processed;
    const continued = await controlHistory(world.shell, groupId, "continue");
    expect(continued).toMatchObject({ continued: true, historyLimit: QUOTA });
    await world.run.step("history_goes_on", 10 * MINUTE, (wait) =>
      wait(
        "history that went on after the pause",
        async () =>
          (await syncState(world.shell)).coverage.processed >
          processedAtPause + 200
            ? true
            : undefined,
        500,
      ),
    );

    // The gift and the whole month are spent: the Space says so, history stops without losing anything, and
    // the chats left wait for the month to end.
    const spent = await world.run.step("month_spent", 15 * MINUTE, (wait) =>
      wait(
        "the Space's messages spent",
        async () => {
          const current = await usage();
          return current.historyState === "exhausted" ? current : undefined;
        },
        1_000,
      ),
    );
    expect(spent.quotaLeft).toBe(0);
    expect(spent.historyUsed).toBeLessThanOrEqual(GIFT + QUOTA + 1_000);
    const stopped = await world.run.step("device_waits", 5 * MINUTE, (wait) =>
      wait(
        "the chats left waiting",
        async () => {
          const current = await deviceStatus(world.shell);
          return current.historyPaused + current.quotaExhausted > 0
            ? current
            : undefined;
        },
        500,
      ),
    );
    expect(usageStatus(spent, stopped)).toMatchObject({
      state: "exhausted",
      action: null,
      upgrade: true,
    });
    // Nothing is lost: no window failed, and what was not read is still there, waiting for the month to end.
    const final = (await syncState(world.shell)).coverage;
    expect(final.failed).toBe(0);
    expect(final.processed).toBeLessThan(PLAN.messages);
    process.stdout.write(`${world.run.report({ plan: PLAN, quota: QUOTA })}\n`);
  },
  60 * MINUTE,
);
