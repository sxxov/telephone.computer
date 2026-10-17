import { afterEach, expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { ReadChatCoverageResponse } from "@common/contracts/native/sync";
import {
  chatCoverageKey,
  readChatCoverage,
  readImportCoverage,
} from "../../../packages/client/messenger/src/features/sync/coverage";
import { CHAT_COVERAGE_PAGE } from "../../../packages/client/messenger/src/limits";
import { queryHarness } from "./query.support";
import { connection } from "./read-model.support";

const harness = queryHarness();
afterEach(() => harness.reset());

// Import coverage (M10, history-import.md): the five counts kept apart, as
// the bridge reads them. The first run's import screen shows them.

test("a connection's coverage is read by its handle", async () => {
  const requests: unknown[] = [];
  const { connectionId, generation } = connection("whatsapp");
  const local: LocalConnection = {
    version: 1,
    network: "whatsapp",
    connectionId,
    generation,
  };
  const coverage = await readImportCoverage(
    {
      readImportCoverage: async (request) => {
        requests.push(request);
        return {
          discovered: 10,
          fetched: 9,
          processed: 7,
          failed: 1,
          unavailable: 1,
        };
      },
    },
    local,
  );
  expect(coverage.processed).toBe(7);
  expect(requests).toEqual([{ network: "whatsapp", connectionId, generation }]);
});

// Per-chat coverage (FT-10): the bridge answers a page of chats at a time.

const chatKey = (index: number) => index.toString(16).padStart(64, "0");
const chatCounts = (index: number, processed = index) => ({
  chatKey: chatKey(index),
  discovered: 100,
  fetched: 100,
  processed,
  failed: 0,
  unavailable: 0,
});

/** A bridge holding `total` chats, paged by cursor (the last chat key of the previous page). */
function chatBridge(total: number, requests: unknown[] = []) {
  return {
    readChatCoverage: async (
      request: r<{ cursor?: string; limit: number }>,
    ): Promise<ReadChatCoverageResponse> => {
      requests.push(request);
      const start =
        request.cursor === undefined ? 0 : Number.parseInt(request.cursor, 16);
      const end = Math.min(start + request.limit, total);
      return {
        chats: Array.from({ length: end - start }, (_, index) =>
          chatCounts(start + index + 1),
        ),
        nextCursor: end < total ? chatKey(end) : null,
      };
    },
  };
}

const whatsapp = (): LocalConnection => {
  const { connectionId, generation } = connection("whatsapp");
  return { version: 1, network: "whatsapp", connectionId, generation };
};

test("every page of a connection's chats is read, from the first, by cursor and at the page limit", async () => {
  const requests: { cursor?: string; limit: number }[] = [];
  const chats = await readChatCoverage(
    chatBridge(250, requests),
    whatsapp(),
    new AbortController().signal,
  );
  expect(chats.size).toBe(250);
  expect(chats.get(chatKey(1))).toEqual(chatCounts(1));
  expect(chats.get(chatKey(250))).toEqual(chatCounts(250));
  expect(requests.map((request) => request.cursor)).toEqual([
    undefined,
    chatKey(CHAT_COVERAGE_PAGE),
    chatKey(2 * CHAT_COVERAGE_PAGE),
  ]);
  expect(
    requests.every((request) => request.limit === CHAT_COVERAGE_PAGE),
  ).toBe(true);
  expect(requests[0]).toMatchObject({
    network: "whatsapp",
    connectionId: whatsapp().connectionId,
    generation: whatsapp().generation,
  });
});

test("a connection with no chat imports, or exactly one page, is read in one request", async () => {
  const requests: unknown[] = [];
  const none = await readChatCoverage(
    chatBridge(0, requests),
    whatsapp(),
    new AbortController().signal,
  );
  const full = await readChatCoverage(
    chatBridge(CHAT_COVERAGE_PAGE, requests),
    whatsapp(),
    new AbortController().signal,
  );
  expect([none.size, full.size]).toEqual([0, CHAT_COVERAGE_PAGE]);
  expect(requests).toHaveLength(2);
});

test("a read that is restarted stops between pages, and a cursor that does not move on ends in an error", async () => {
  const abort = new AbortController();
  const requests: unknown[] = [];
  const bridge = chatBridge(500, requests);
  const read = readChatCoverage(
    {
      readChatCoverage: async (request) => {
        const page = await bridge.readChatCoverage(request);
        abort.abort(new Error("restarted"));
        return page;
      },
    },
    whatsapp(),
    abort.signal,
  );
  await expect(read).rejects.toThrow("restarted");
  expect(requests).toHaveLength(1);
  const stuck = {
    readChatCoverage: async (): Promise<ReadChatCoverageResponse> => ({
      chats: [chatCounts(1)],
      nextCursor: chatKey(1),
    }),
  };
  await expect(
    readChatCoverage(stuck, whatsapp(), new AbortController().signal),
  ).rejects.toThrow("did not move on");
});

test("the per-chat coverage is read through the key a sync status hint invalidates, all its pages again", async () => {
  let processed = 1;
  const requests: unknown[] = [];
  const bridge = {
    readChatCoverage: async (
      request: r<{ cursor?: string; limit: number }>,
    ) => {
      requests.push(request);
      return {
        chats: [chatCounts(1, processed)],
        nextCursor: null,
      };
    },
  };
  const watched = harness.watch({
    queryKey: chatCoverageKey(whatsapp()),
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      readChatCoverage(bridge, whatsapp(), signal),
  });
  const now = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return (
      watched.getCurrentResult().data as ReadonlyMap<
        string,
        { processed: number }
      >
    ).get(chatKey(1))?.processed;
  };
  expect(await now()).toBe(1);
  processed = 90;
  await harness.client().invalidateQueries({
    queryKey: chatCoverageKey(whatsapp()),
    exact: true,
  });
  expect(await now()).toBe(90);
  expect(requests).toHaveLength(2);
});
