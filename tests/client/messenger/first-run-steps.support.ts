import { expect } from "bun:test";
import type { HistoryPlan } from "../../support/first-run/device";
import { SCENARIO_USER } from "../../support/first-run/stack";
import {
  everyChat,
  newSpace,
  replyableTarget,
  spaces,
  suggestion,
  syncState,
} from "./first-run-flows.support";
import { chatIdentity } from "./first-run-shell.support";
import { FIRST_SYNC, type World } from "./first-run-world.support";

// The first run's steps, one function each, so a card adds its fault case by running the golden path with a
// fault at a step (`world.run.at("history_received", "after", ...)`, first-run-faults.support.ts) and asserting
// what its fix gives. Each step asserts its outcome within its budget on the run's clock; `firstRun` runs them
// in order, as a person does, and records the time to chats, to Space active and to first suggestion.

const MINUTE = 60_000;
const SPACE = "Everything";

/** What the first run made: the account and the Space. */
export type FirstRun = { readonly userId: string; readonly groupId: string };

/**
 * The person signs in (the fake Google), holding one pilot grant, with the plan terms given (the default plan
 * otherwise); the app opens with its session.
 */
export function signedIn(
  world: r<World>,
  grant?: Parameters<World["stack"]["grantPilot"]>[3],
): Promise<string> {
  return world.run.step("signed_in", 30_000, async () => {
    expect(await world.app.signIn()).toEqual({ kind: "done" });
    const userId = (await world.app.userId()) ?? "";
    expect(userId).not.toBe("");
    expect(world.stack.userId(SCENARIO_USER.email)).toBe(userId);
    world.stack.grantPilot(userId, 1, undefined, grant);
    await world.shell.signedIn();
    return userId;
  });
}

/**
 * The phone is a device of the account from sign-in, before it has a chat: the sync service's checklist says
 * `device_registered` is done (the service registers the phone itself, on the unlinked runtime), and the API
 * holds one device that is not revoked.
 */
export function deviceRegistered(world: r<World>, userId: string) {
  return world.run.step("device_registered", 30_000, async (wait) => {
    await wait("the checklist's device fact done", async () =>
      (await world.shell.setupFacts()).find(
        (fact) => fact.fact === "device_registered",
      )?.state === "done"
        ? true
        : undefined,
    );
    const rows = world.stack.readControl<{ n: number }>(
      "SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL",
      userId,
    );
    expect(rows[0]!.n).toBe(1);
  });
}

/** WhatsApp is linked by pairing code: the number, the code on screen, the owner typing it on the phone. */
export function whatsappLinked(world: r<World>) {
  return world.run.step("whatsapp_linked", MINUTE, async (wait) => {
    const login = world.app.whatsAppLogin(world.device.login, () => {
      void world.shell.linked().catch(world.app.report);
    });
    await login.start();
    await wait("the phone number prompt", async () =>
      login.getState().phoneRequired ? true : undefined,
    );
    login.setPhoneNumber("+60123456890");
    const finished = login.submitPhone();
    const code = await wait("the pairing code", async () =>
      login.getState().pairingCode === ""
        ? undefined
        : login.getState().pairingCode,
    );
    expect(code).toMatch(/^[1-9A-HJ-NP-TV-Z]{4}-[1-9A-HJ-NP-TV-Z]{4}$/);
    await world.device.enterCode(code);
    await finished;
    expect(login.getState()).toMatchObject({ outcome: "linked" });
    expect(world.app.displayCalls).toEqual(["start", "show", "end"]);
  });
}

/** The phone's first history arrives in payloads: every conversation is a chat and every message is in the read model. */
export function historyReceived(
  world: r<World>,
  plan: r<HistoryPlan> = FIRST_SYNC,
) {
  const { run } = world;
  return run.step("history_received", 10 * MINUTE, async (wait) => {
    const started = run.clock.now();
    for (let payload = 0; payload < plan.payloads; payload++)
      await world.device.sendHistory(plan, payload);
    await wait(
      "the chats of the first sync",
      async () => {
        const listed = await everyChat(world.shell);
        if (listed.length > 0 && run.metrics.timeToFirstChat === undefined)
          run.mark("timeToFirstChat", started);
        return listed.length === plan.conversations ? true : undefined;
      },
      500,
    );
    run.mark("timeToChats", started);
    await wait(
      "every message in the read model",
      async () =>
        (await world.device.stats()).events === plan.messages
          ? true
          : undefined,
      500,
    );
    run.mark("timeToMessages", started);
  });
}

/** A Space with Select All: the device and every chat registered, the Space active. */
export function spaceCreated(
  world: r<World>,
  userId: string,
  plan: r<HistoryPlan> = FIRST_SYNC,
) {
  const { run, stack } = world;
  return run.step("space_created", 5 * MINUTE, async (wait) => {
    const started = run.clock.now();
    const chats = await everyChat(world.shell);
    const result = await newSpace(
      world.shell,
      {
        name: SPACE,
        all: true,
        chats: chats.map(chatIdentity),
        icon: null,
        emails: [],
        linkToken: null,
        created: null,
      },
      userId,
    );
    if (result.kind !== "created") throw new Error(`Space ${result.kind}`);
    const count = (table: string, column: string) =>
      stack.readControl<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`,
        userId,
      )[0]!.n;
    expect(count("chats", "owner_tenant_id")).toBe(plan.conversations);
    expect(
      stack.readControl<{ n: number }>(
        "SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL",
        userId,
      )[0]!.n,
    ).toBe(1);
    await wait("the Space active", async () =>
      (await spaces(world.shell)).find(
        (space) => space.groupId === result.groupId,
      )?.status === "active"
        ? true
        : undefined,
    );
    run.mark("timeToSpaceActive", started);
    return result.groupId;
  });
}

/** The history run makes progress: the service runs and the import's coverage counts processed windows. */
export function historyRunProgress(world: r<World>) {
  const { run } = world;
  return run.step("history_run_progress", 10 * MINUTE, async (wait) => {
    const started = run.clock.now();
    await wait(
      "a history run that made progress",
      async () => {
        const { status, coverage } = await syncState(world.shell);
        return status.state === "running" && coverage.processed > 0
          ? true
          : undefined;
      },
      500,
    );
    run.mark("timeToHistoryProgress", started);
  });
}

/**
 * The first suggestion: a person opens a chat with a question in it that the API has flagged replyable (the
 * fake model finds a question replyable), and the app reads that message's target and its suggestion. The
 * chats are taken one at a time from the API's flagged messages, oldest classification first, until one has
 * a flagged message in the part of its timeline the app loads (its newest hundred events).
 */
export function firstSuggestion(world: r<World>, groupId: string) {
  const { run, stack } = world;
  return run.step("first_suggestion", 10 * MINUTE, async (wait) => {
    const started = run.clock.now();
    const opened = await wait(
      "a chat with a replyable message in view",
      async () => {
        const flagged = stack.readControl<{ canonical_chat_id: string }>(
          "SELECT canonical_chat_id FROM replyable_targets GROUP BY canonical_chat_id ORDER BY MIN(classified_at)",
        );
        if (
          flagged.length > 0 &&
          run.metrics.timeToFirstReplyable === undefined
        )
          run.mark("timeToFirstReplyable", started);
        const chats = await everyChat(world.shell);
        for (const { canonical_chat_id: chatKey } of flagged) {
          const chat = chats.find((item) => item.chatKey === chatKey);
          const target =
            chat === undefined
              ? null
              : await replyableTarget(world.shell, groupId, chat);
          if (chat !== undefined && target !== null) return { chat, target };
        }
        return undefined;
      },
      500,
    );
    const options = await wait(
      "the suggestion options",
      async () => {
        const read = await suggestion(
          world.shell,
          groupId,
          opened.chat,
          opened.target,
        );
        return read.kind === "ready" ? read.options : undefined;
      },
      500,
    );
    expect(options.length).toBeGreaterThan(0);
    run.mark("timeToFirstSuggestion", started);
  });
}

/** The whole first run, in order, as a person lives it; `plan` is the phone's first sync. */
export async function firstRun(
  world: r<World>,
  plan: r<HistoryPlan> = FIRST_SYNC,
): Promise<FirstRun> {
  const userId = await signedIn(world);
  await deviceRegistered(world, userId);
  await whatsappLinked(world);
  await historyReceived(world, plan);
  const groupId = await spaceCreated(world, userId, plan);
  await historyRunProgress(world);
  await firstSuggestion(world, groupId);
  return { userId, groupId };
}

/** The evidence of a run, as one content-free JSON line: step times, metrics and what the model was asked. */
export function report(world: r<World>): string {
  return world.run.report({
    conversations: FIRST_SYNC.conversations,
    messages: FIRST_SYNC.messages,
    modelCalls: world.stack.modelCalls(),
    note: "time to chats excludes the connector's 1-minute dispatch wait (kept at 500 ms here)",
  });
}
