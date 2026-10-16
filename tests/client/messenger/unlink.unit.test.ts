import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../../packages/client/messenger/src/connectors/runtime";
import {
  eraseConnectors,
  refreshAfterUnlink,
  unlinkAccount,
  type UnlinkDeps,
} from "../../../packages/client/messenger/src/features/connections/unlink";
import {
  unlinkQuestion,
  unlinkText,
} from "../../../packages/client/messenger/src/features/connections/unlink-text";
import { connection } from "./read-model.support";

// Unlinking an account and erasing the connectors (M10, P3-15): what the app
// asks the connector runtime, in what order, and what a failure leaves.

function accountOf(network: SourceNetwork): LinkedLocalAccount {
  const { connectionId, generation } = connection(network);
  const local: LocalConnection = {
    version: 1,
    network,
    connectionId,
    generation,
  };
  return { connection: local, accountId: "15550100001" };
}

function rig(
  options: {
    unlink?: () => Promise<unknown>;
    close?: () => Promise<void>;
    push?: () => Promise<"removed" | "none">;
  } = {},
) {
  const events: string[] = [];
  const reported: unknown[] = [];
  const requests: unknown[] = [];
  const deps: UnlinkDeps = {
    bridge: {
      unlinkAccount: async (request) => {
        requests.push(request);
        events.push("unlink");
        await options.unlink?.();
        return { unlinkedAccounts: 1 };
      },
    },
    close: async (network) => {
      events.push(`close ${network}`);
      await options.close?.();
    },
    removePushRegistration: async (network) => {
      events.push(`push ${network}`);
      return (await options.push?.()) ?? "removed";
    },
    report: (error) => reported.push(error),
  };
  return { deps, events, reported, requests };
}

test("an unlink asks the runtime to unlink the one account, then lets go of the connector and the push registration", async () => {
  const run = rig();
  const account = accountOf("instagram");
  expect(await unlinkAccount(run.deps, account)).toEqual({
    pushRegistration: "removed",
  });
  expect(run.events).toEqual(["unlink", "close instagram", "push instagram"]);
  expect(run.requests).toEqual([
    {
      network: "instagram",
      connectionId: account.connection.connectionId,
      generation: account.connection.generation,
      accountId: "15550100001",
    },
  ]);
  expect(run.reported).toEqual([]);
});

test("an unlink the runtime refuses changes nothing else", async () => {
  const run = rig({
    unlink: () =>
      Promise.reject(new Error("account is not the one linked here")),
  });
  await expect(unlinkAccount(run.deps, accountOf("whatsapp"))).rejects.toThrow(
    "not the one linked",
  );
  // Neither the connector's hold nor the push registration was touched.
  expect(run.events).toEqual(["unlink"]);
});

test("a connector that will not close and a relay that cannot be reached are reported, and the account stays unlinked", async () => {
  const closing = rig({
    close: () => Promise.reject(new Error("pending drain")),
  });
  expect(await unlinkAccount(closing.deps, accountOf("whatsapp"))).toEqual({
    pushRegistration: "removed",
  });
  expect(closing.reported).toHaveLength(1);

  const offline = rig({
    push: () => Promise.reject(new TypeError("Network request failed")),
  });
  expect(await unlinkAccount(offline.deps, accountOf("whatsapp"))).toEqual({
    pushRegistration: "kept",
  });
  expect(offline.reported).toHaveLength(1);

  const none = rig({ push: () => Promise.resolve("none") });
  expect(await unlinkAccount(none.deps, accountOf("whatsapp"))).toEqual({
    pushRegistration: "none",
  });
});

test("the words name what an unlink erases and what it could not switch off", () => {
  const question = unlinkQuestion("Instagram");
  for (const named of [
    "logged out",
    "erases its chats",
    "memories",
    "link it again",
  ])
    expect(question).toContain(named);
  expect(unlinkText("Instagram", { isError: false, data: undefined })).toBe("");
  expect(unlinkText("Instagram", { isError: true, data: undefined })).toContain(
    "Nothing was changed",
  );
  expect(
    unlinkText("Instagram", {
      isError: false,
      data: { pushRegistration: "removed" },
    }),
  ).toBe("Instagram is unlinked.");
  expect(
    unlinkText("Instagram", {
      isError: false,
      data: { pushRegistration: "kept" },
    }),
  ).toContain("Notifications for it could not be switched off");
});

test("what the app cached about an unlinked network is dropped and its accounts are read again", async () => {
  const removed: unknown[] = [];
  const invalidated: unknown[] = [];
  await refreshAfterUnlink(
    {
      removeQueries: (filters) => removed.push(filters.queryKey),
      invalidateQueries: async (filters) => {
        invalidated.push(filters.queryKey);
      },
    },
    "instagram",
  );
  expect(removed).toEqual([["readModel", "instagram"]]);
  expect(invalidated).toEqual([["connections", "accounts", "instagram"]]);
});

function eraser(failing: readonly SourceNetwork[] = []) {
  const events: string[] = [];
  const reported: unknown[] = [];
  return {
    events,
    reported,
    deps: {
      bridge: {
        eraseLocalData: async (request: r<{ network: SourceNetwork }>) => {
          events.push(`erase ${request.network}`);
          if (failing.includes(request.network))
            throw new Error("connector busy");
          return { unlinkedAccounts: 1 };
        },
      },
      open: async (network: SourceNetwork): Promise<LocalConnection> => {
        events.push(`open ${network}`);
        const { connectionId, generation } = connection(network);
        return { version: 1, network, connectionId, generation };
      },
      close: async (network: SourceNetwork) => {
        events.push(`close ${network}`);
      },
      report: (error: unknown) => reported.push(error),
    },
  };
}

test("an account's deletion erases every network's connector in turn and lets go of each", async () => {
  const run = eraser();
  expect(await eraseConnectors(run.deps)).toEqual([]);
  expect(run.events).toEqual(
    (["whatsapp", "facebook_messenger", "instagram"] as const).flatMap(
      (network) => [`open ${network}`, `erase ${network}`, `close ${network}`],
    ),
  );
});

test("a connector that cannot be erased is named, reported, and does not stop the others", async () => {
  const run = eraser(["facebook_messenger"]);
  expect(await eraseConnectors(run.deps)).toEqual(["facebook_messenger"]);
  expect(run.reported).toHaveLength(1);
  // The failed one is still let go of, and the next network still erased.
  expect(run.events).toEqual([
    "open whatsapp",
    "erase whatsapp",
    "close whatsapp",
    "open facebook_messenger",
    "erase facebook_messenger",
    "close facebook_messenger",
    "open instagram",
    "erase instagram",
    "close instagram",
  ]);
});
