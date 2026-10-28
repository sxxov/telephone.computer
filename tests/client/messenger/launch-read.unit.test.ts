import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The package is the app's dependency, not the test's: it is resolved from the module that uses it.
const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/connections/launch-read.ts",
    import.meta.url,
  ),
);
type ReadConnection = {
  network: "whatsapp";
  connectionId: string;
  generation: string;
};

/** The parts of TanStack's client this test reads. */
type QueryRig = {
  prefetchInfiniteQuery(options: unknown): Promise<void>;
  getQueryData(key: readonly unknown[]):
    | {
        pages: readonly {
          accounts: readonly unknown[];
          connection: ReadConnection;
        }[];
      }
    | undefined;
};
const { QueryClient } = (await import(
  realpathSync(Bun.resolveSync("@tanstack/react-query", anchor))
)) as { QueryClient: new () => QueryRig };

const opened: string[] = [];
const listed: string[] = [];
let linked = new Set<string>(["whatsapp"]);
let failing = new Set<string>();

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      open: async (network: string) => {
        opened.push(network);
        if (failing.has(network)) throw new Error("the connector did not open");
        return JSON.stringify({
          version: 1,
          network,
          connectionId: `${network[0] ?? "c"}`.repeat(48),
          generation: "g".repeat(48),
        });
      },
      listLinkedAccounts: async (
        network: string,
        connectionId: string,
        generation: string,
      ) => {
        listed.push(network);
        return JSON.stringify({
          version: 1,
          network,
          connectionId,
          generation,
          accounts: linked.has(network) ? [{ accountId: "a".repeat(48) }] : [],
        });
      },
    },
  }),
);

const { holdForPhoneRead, readPhoneAtLaunch } =
  await import("../../../packages/client/messenger/src/features/connections/launch-read.js");
const { accountsQuery } =
  await import("../../../packages/client/messenger/src/features/connections/accounts-query.js");
const { chatListQuery } =
  await import("../../../packages/client/messenger/src/native/queries.js");

type Listed = { network: string };
const chatReads: Listed[] = [];
const readModel = {
  bridge: {
    listChats: async (request: r<Listed>) => {
      chatReads.push(request);
      return { chats: [], nextCursor: null };
    },
  },
} as never;

test("the launch opens the networks in order and reads the first chats of each linked one into the cache the screens read", async () => {
  opened.length = 0;
  listed.length = 0;
  chatReads.length = 0;
  linked = new Set(["whatsapp", "instagram"]);
  const client = new QueryClient();
  await readPhoneAtLaunch(client as never, readModel);
  expect(opened).toEqual(["whatsapp", "facebook_messenger", "instagram"]);
  expect(chatReads.map((read) => read.network).sort()).toEqual([
    "instagram",
    "whatsapp",
  ]);
  // The screens' read finds the accounts and the first page of chats in the cache, fresh: it asks for neither again.
  const whatsapp = client.getQueryData(accountsQuery("whatsapp").queryKey);
  expect(whatsapp?.pages[0]?.accounts).toHaveLength(1);
  const connection = whatsapp?.pages[0]?.connection;
  if (connection === undefined) throw new Error("no connection was read");
  expect(
    client.getQueryData(chatListQuery(readModel, connection).queryKey)?.pages,
  ).toHaveLength(1);
  const before = chatReads.length;
  await client.prefetchInfiniteQuery(accountsQuery("whatsapp"));
  await client.prefetchInfiniteQuery(chatListQuery(readModel, connection));
  expect(chatReads).toHaveLength(before);
  expect(listed.filter((network) => network === "whatsapp")).toHaveLength(1);
});

test("a network with no linked account reads no chats", async () => {
  chatReads.length = 0;
  linked = new Set();
  const client = new QueryClient();
  await readPhoneAtLaunch(client as never, readModel);
  expect(chatReads).toEqual([]);
});

test("a connector that does not open ends the launch read without an error and leaves the other networks read", async () => {
  chatReads.length = 0;
  linked = new Set(["whatsapp", "instagram"]);
  failing = new Set(["facebook_messenger"]);
  const client = new QueryClient();
  await readPhoneAtLaunch(client as never, readModel);
  failing = new Set();
  expect(chatReads.map((read) => read.network).sort()).toEqual([
    "instagram",
    "whatsapp",
  ]);
  expect(
    client.getQueryData(accountsQuery("facebook_messenger").queryKey),
  ).toBeUndefined();
});

test("the hold ends when the read does, or at the budget", async () => {
  const started = Date.now();
  await holdForPhoneRead(Promise.resolve(), 5_000);
  expect(Date.now() - started).toBeLessThan(1_000);
  const slow = new Promise<void>(() => undefined);
  const heldAt = Date.now();
  await holdForPhoneRead(slow, 30);
  expect(Date.now() - heldAt).toBeGreaterThanOrEqual(25);
});
