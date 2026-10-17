import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  FIRST_SUGGESTION_READY,
  SetupReports,
  type FactReport,
} from "../../../packages/client/messenger/src/features/sync/setup-report";

// The app reports the facts it owns to every open connection's sync service.

const open = (network: LocalConnection["network"], generation = "g1") =>
  ({
    version: 1,
    network,
    connectionId: `${network}-connection`,
    generation,
  }) satisfies LocalConnection;

const space: FactReport = {
  fact: "space_active",
  state: "done",
  code: null,
  counts: [{ name: "spaces", value: 1 }],
};

function harness() {
  const sent: { network: string; generation: string; request: unknown }[] = [];
  const errors: unknown[] = [];
  let refuse: string | null = null;
  const bridge = {
    reportSetupFact: async (
      request: r<{
        network: string;
        generation: string;
      }>,
    ) => {
      if (refuse === request.network) throw new Error("refused");
      sent.push({
        network: request.network,
        generation: request.generation,
        request,
      });
      return { facts: [] };
    },
  };
  return {
    bridge: bridge as never,
    sent,
    errors,
    onError: (error: unknown) => errors.push(error),
    refuse: (network: string | null) => (refuse = network),
  };
}

test("a fact goes to every open connection with its connection, state, code and counts", async () => {
  const { bridge, sent, onError } = harness();
  const reports = new SetupReports();
  reports.attach(bridge, [open("whatsapp"), open("instagram")], onError);
  await reports.report({
    fact: "push_registered",
    state: "failing",
    code: "relay_unreachable",
    counts: [],
  });
  expect(sent.map((item) => item.network)).toEqual(["whatsapp", "instagram"]);
  expect(sent[0]?.request).toEqual({
    network: "whatsapp",
    connectionId: "whatsapp-connection",
    generation: "g1",
    fact: "push_registered",
    state: "failing",
    code: "relay_unreachable",
    counts: [],
  });
  await reports.report(space);
  // A done fact carries no code.
  expect(sent[2]?.request).not.toHaveProperty("code");
});

test("a repeat of what a connection already has costs no call, and a change is sent", async () => {
  const { bridge, sent, onError } = harness();
  const reports = new SetupReports();
  reports.attach(bridge, [open("whatsapp")], onError);
  await reports.report(space);
  await reports.report(space);
  await Promise.all([
    reports.report(FIRST_SUGGESTION_READY),
    reports.report(FIRST_SUGGESTION_READY),
  ]);
  expect(sent).toHaveLength(2);
  await reports.report({ ...space, counts: [{ name: "spaces", value: 2 }] });
  expect(sent).toHaveLength(3);
});

test("a fact known before its connector opened goes to it once it does, and to a connector opened again", async () => {
  const { bridge, sent, onError } = harness();
  const reports = new SetupReports();
  await reports.report(space);
  expect(sent).toEqual([]);
  reports.attach(bridge, [open("whatsapp")], onError);
  await Promise.resolve();
  expect(sent.map((item) => item.network)).toEqual(["whatsapp"]);
  // The same connection attached again is not told again; a connector with a new generation is.
  reports.attach(bridge, [open("whatsapp")], onError);
  reports.attach(bridge, [open("whatsapp", "g2"), open("instagram")], onError);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sent.map((item) => `${item.network}/${item.generation}`)).toEqual([
    "whatsapp/g1",
    "whatsapp/g2",
    "instagram/g1",
  ]);
});

test("a refused report is reported, not thrown, and is sent again by the next one", async () => {
  const { bridge, sent, errors, onError, refuse } = harness();
  const reports = new SetupReports();
  reports.attach(bridge, [open("whatsapp"), open("instagram")], onError);
  refuse("whatsapp");
  await reports.report(space);
  expect(errors).toHaveLength(1);
  expect(sent.map((item) => item.network)).toEqual(["instagram"]);
  refuse(null);
  await reports.report(space);
  expect(sent.map((item) => item.network)).toEqual(["instagram", "whatsapp"]);
});

test("signing out forgets every fact, so the next account's are its own", async () => {
  const { bridge, sent, onError } = harness();
  const reports = new SetupReports();
  reports.attach(bridge, [open("whatsapp")], onError);
  await reports.report(space);
  reports.clear();
  reports.attach(bridge, [open("whatsapp")], onError);
  await Promise.resolve();
  expect(sent).toHaveLength(1);
  await reports.report(space);
  expect(sent).toHaveLength(2);
});
