import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import { ensureAllPush } from "../../../packages/client/messenger/src/features/push/ensure";
import type {
  PushDeps,
  PushOutcome,
} from "../../../packages/client/messenger/src/features/push/registration";
import { perNetwork } from "../../../packages/client/messenger/src/features/push/registration";
import {
  PUSH_ERROR,
  pushFact,
} from "../../../packages/client/messenger/src/features/push/setup-fact";
import type { FactReport } from "../../../packages/client/messenger/src/features/sync/setup-report";

// Push registration's result is the checklist's "push registered" fact (C131),
// no longer dropped, and the registration runs for every open connection.

const registered = (
  sourceRegistered = 1,
  kind: "registered" | "rotated" | "unchanged" = "registered",
): PushOutcome => ({
  kind,
  armed: true,
  sourceRegistered,
  sourceLoggedOut: 0,
});
const refused = (reason: string): PushOutcome => ({
  kind: "not_registered",
  reason,
});

test("every connection registered is done, with the networks and sources counted", () => {
  expect(pushFact([registered(2), registered(0, "unchanged")])).toEqual({
    fact: "push_registered",
    state: "done",
    code: null,
    counts: [
      { name: "networks", value: 2 },
      { name: "sources", value: 2 },
    ],
  });
});

test("a phone the API does not know yet is working, because it runs again when the device registered turns done", () => {
  expect(pushFact([registered(), refused("device_required")])).toMatchObject({
    state: "working",
    code: "waiting_for_device",
  });
});

test("an ended session is the person's to fix; any other refusal fails with its reason", () => {
  expect(
    pushFact([refused("device_required"), refused("unauthenticated")]),
  ).toMatchObject({ state: "needs_user", code: "sign_in" });
  expect(pushFact([refused("platform_unavailable")])).toMatchObject({
    state: "failing",
    code: "push_platform_unavailable",
  });
  // A failure shows over a wait: the wait ends by itself, the failure does not.
  expect(
    pushFact([refused("device_required"), refused("registration_revoked")]),
  ).toMatchObject({ state: "failing", code: "push_registration_revoked" });
  expect(pushFact([{ kind: "push_unavailable" }])).toMatchObject({
    state: "failing",
    code: "push_no_token",
  });
});

test("a reason the checklist cannot carry as written becomes a code it can", () => {
  expect(pushFact([refused("Bad Reason-9")])).toMatchObject({
    code: "push_bad_reason__",
  });
});

const open = (network: LocalConnection["network"]): LocalConnection => ({
  version: 1,
  network,
  connectionId: `${network}-connection`,
  generation: "g",
});

function harness(readToken: () => Promise<string | null>) {
  const reported: FactReport[] = [];
  const errors: unknown[] = [];
  const calls: string[] = [];
  const deps = {
    readToken: async () => {
      calls.push("token");
      return readToken();
    },
    store: { read: async () => null },
    capability: async () => ({ kind: "device_required" as const }),
  } as unknown as PushDeps;
  return {
    deps,
    reported,
    errors,
    calls,
    run: (connections: readonly LocalConnection[]) =>
      ensureAllPush(
        deps,
        connections,
        perNetwork(),
        async (fact) => {
          reported.push(fact);
        },
        (error) => errors.push(error),
      ),
  };
}

test("registration runs for every open connection, linked or not, and its result is reported once", async () => {
  const { reported, calls, run } = harness(async () => "token");
  await run([open("whatsapp"), open("instagram")]);
  // The API answers device_required for each: the phone is not registered yet.
  expect(calls).toEqual(["token", "token"]);
  expect(reported).toEqual([
    {
      fact: "push_registered",
      state: "working",
      code: "waiting_for_device",
      counts: [],
    },
  ]);
});

test("a build with no push token reports it, and a registration that throws is reported and fails the fact", async () => {
  const none = harness(async () => null);
  await none.run([open("whatsapp")]);
  expect(none.reported[0]).toMatchObject({
    state: "failing",
    code: "push_no_token",
  });
  const broken = harness(async () => {
    throw new Error("keychain");
  });
  await broken.run([open("whatsapp")]);
  expect(broken.errors).toHaveLength(1);
  expect(broken.reported).toEqual([PUSH_ERROR]);
});
