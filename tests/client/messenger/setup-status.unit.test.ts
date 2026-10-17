import { afterEach, expect, test } from "bun:test";
import type { SetupFact } from "@common/contracts/native/setup";
import {
  findFact,
  invalidateSetupStatus,
  newlyStuck,
  setupStatusOf,
  setupStatusQuery,
} from "../../../packages/client/messenger/src/features/sync/setup-status";
import { queryHarness } from "./query.support";
import { connection } from "./read-model.support";

// The setup checklist the app reads (target §10): each connection's own list,
// and the account's, by the union rule.

const harness = queryHarness();
afterEach(() => harness.reset());

function fact(
  id: SetupFact["fact"],
  state: SetupFact["state"],
  more: Partial<SetupFact> = {},
): SetupFact {
  return {
    fact: id,
    state,
    code: state === "done" ? null : "waiting",
    since: "2026-10-17T08:00:00Z",
    budgetMs: 0,
    stuck: false,
    counts: [],
    ...more,
  };
}

const whatsapp = connection("whatsapp");
const instagram = connection("instagram");

/** The account's list from each connection's facts: the union rule, through the status. */
const unionFacts = (lists: readonly (readonly r<SetupFact>[] | undefined)[]) =>
  setupStatusOf(
    lists.map(() => whatsapp),
    lists.map((facts) => ({
      data: facts === undefined ? undefined : { facts },
      isPending: false,
    })),
  ).facts;

test("an account fact is done when any connection has it done, whatever the others say", () => {
  const union = unionFacts([
    [
      fact("device_registered", "failing", { code: "network" }),
      fact("chat_app_linked", "needs_user", { code: "link_a_chat_app" }),
    ],
    [
      fact("device_registered", "done"),
      fact("chat_app_linked", "needs_user", { code: "link_a_chat_app" }),
    ],
  ]);
  expect(findFact(union, "device_registered")?.state).toBe("done");
  expect(findFact(union, "chat_app_linked")?.state).toBe("needs_user");
  // A connection that reads before another says done does not hide it.
  expect(
    unionFacts([
      [fact("chat_app_linked", "done")],
      [fact("chat_app_linked", "needs_user")],
    ])[0]?.state,
  ).toBe("done");
});

test("without a done, the state that asks the most of the person is shown: needs_user, then failing, then working", () => {
  const states = (
    ...of: readonly SetupFact["state"][]
  ): SetupFact["state"] | undefined =>
    unionFacts(of.map((state) => [fact("history_received", state)]))[0]?.state;
  expect(states("working", "failing", "needs_user")).toBe("needs_user");
  expect(states("working", "failing")).toBe("failing");
  expect(states("failing", "working")).toBe("failing");
  expect(states("working", "working")).toBe("working");
});

test("among equal states the fact past its budget wins, then the older one", () => {
  const pick = (
    a: r<{ stuck?: boolean; since?: string }>,
    b: r<{ stuck?: boolean; since?: string }>,
  ) =>
    unionFacts([
      [fact("history_received", "working", { code: "first", ...a })],
      [fact("history_received", "working", { code: "second", ...b })],
    ])[0]?.code;
  expect(pick({}, { stuck: true })).toBe("second");
  expect(pick({ stuck: true }, {})).toBe("first");
  expect(pick({ since: "2026-10-17T09:00:00Z" }, {})).toBe("second");
  expect(pick({}, { since: "2026-10-17T09:00:00Z" })).toBe("first");
});

test("the account's list keeps the checklist order, and an empty read adds nothing", () => {
  const union = unionFacts([
    undefined,
    [fact("signed_in", "done"), fact("device_registered", "working")],
    [],
    [fact("signed_in", "done"), fact("sync_running", "working")],
  ]);
  expect(union.map((each) => each.fact)).toEqual([
    "signed_in",
    "device_registered",
    "sync_running",
  ]);
  expect(unionFacts([])).toEqual([]);
});

test("the status holds each connection's own list beside the account's, and is ready once every read settled", () => {
  const history = (conversations: number) =>
    fact("history_received", "working", {
      counts: [{ name: "conversations", value: conversations }],
    });
  const status = setupStatusOf(
    [whatsapp, instagram],
    [
      { data: { facts: [history(312)] }, isPending: false },
      { data: { facts: [history(40)] }, isPending: false },
    ],
  );
  expect(status.ready).toBe(true);
  expect(status.connections.map((each) => each.connection.network)).toEqual([
    "whatsapp",
    "instagram",
  ]);
  expect(
    status.connections.map(
      (each) => findFact(each.facts, "history_received")?.counts[0]?.value,
    ),
  ).toEqual([312, 40]);
  expect(findFact(status.facts, "history_received")).toBeDefined();
  // A read still pending, or no connector open, is not ready; a failed read has no facts but is.
  expect(
    setupStatusOf(
      [whatsapp, instagram],
      [
        { data: { facts: [history(1)] }, isPending: false },
        { data: undefined, isPending: true },
      ],
    ).ready,
  ).toBe(false);
  expect(setupStatusOf([], [])).toEqual({
    ready: false,
    facts: [],
    connections: [],
  });
  const failed = setupStatusOf(
    [whatsapp],
    [{ data: undefined, isPending: false }],
  );
  expect(failed.ready).toBe(true);
  expect(failed.facts).toEqual([]);
});

test("a connection's checklist is read through the bridge, stands until a hint names it, and is then read again", async () => {
  let device_registered: SetupFact["state"] = "working";
  const calls: unknown[] = [];
  const bridge = {
    readSetupStatus: async (request: object) => {
      calls.push(request);
      return { facts: [fact("device_registered", device_registered)] };
    },
  };
  const watched = harness.watch(setupStatusQuery(bridge, whatsapp));
  const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return watched.getCurrentResult().data as { facts: SetupFact[] };
  };
  expect((await settled()).facts[0]?.state).toBe("working");
  expect(calls).toEqual([whatsapp]);
  // A hint for another connection changes nothing; one for this connection reads again.
  device_registered = "done";
  await invalidateSetupStatus(harness.client(), instagram);
  expect((await settled()).facts[0]?.state).toBe("working");
  await invalidateSetupStatus(harness.client(), whatsapp);
  expect((await settled()).facts[0]?.state).toBe("done");
  expect(calls).toHaveLength(2);
});

test("a fact past its budget is reported once, and again only when it enters another state or reason", () => {
  const seen = new Set<string>();
  const stuck = fact("history_received", "working", {
    code: "waiting_for_phone",
    stuck: true,
  });
  expect(newlyStuck([stuck, fact("signed_in", "done")], seen)).toEqual([stuck]);
  expect(newlyStuck([stuck], seen)).toEqual([]);
  const later = { ...stuck, since: "2026-10-17T09:00:00Z" };
  expect(newlyStuck([later], seen)).toEqual([later]);
  expect(newlyStuck([fact("history_received", "working")], seen)).toEqual([]);
});
