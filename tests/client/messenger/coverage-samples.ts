// Sample import coverage values for the native bridge tests (native/sync.ts).

const chatCounts = {
  chatKey: "a".repeat(64),
  discovered: 100,
  fetched: 100,
  processed: 80,
  failed: 5,
  unavailable: 5,
};

/** One valid request and response of each coverage method: a connection's total, then one page of its chats. */
export function coverageMethodSamples(connection: r<object>) {
  return {
    readImportCoverage: {
      request: { ...connection },
      response: {
        discovered: 1000,
        fetched: 990,
        processed: 900,
        failed: 40,
        unavailable: 50,
      },
    },
    readChatCoverage: {
      request: { ...connection, cursor: "b".repeat(64), limit: 100 },
      response: {
        chats: [chatCounts, { ...chatCounts, chatKey: "c".repeat(64) }],
        nextCursor: "c".repeat(64),
      },
    },
  };
}

/** Requests of the coverage methods the contract refuses. */
export function invalidCoverageRequests(
  connection: r<object>,
  chatKey: string,
) {
  return {
    readImportCoverage: [{ ...connection, chatKey }],
    readChatCoverage: [
      // A page has a limit, between one chat and the native page maximum.
      { ...connection },
      { ...connection, limit: 0 },
      { ...connection, limit: 101 },
      { ...connection, limit: 1.5 },
      { ...connection, limit: 10, cursor: "" },
      { ...connection, limit: 10, cursor: "x".repeat(513) },
      { ...connection, limit: 10, chatKey: "a".repeat(64) },
      { network: "whatsapp", limit: 10 },
    ],
  };
}
