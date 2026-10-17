// Sample setup checklist values for the native bridge tests (native/setup.ts).

export const setupFact = {
  fact: "history_received",
  state: "working",
  code: "receiving",
  since: "2026-10-17T08:00:00Z",
  budgetMs: 600_000,
  stuck: false,
  counts: [
    { name: "conversations", value: 312 },
    { name: "chats", value: 120 },
  ],
};

/** A checklist read: one fact done, one working. */
export const setupStatus = {
  facts: [
    { ...setupFact, fact: "signed_in", state: "done", code: null, counts: [] },
    setupFact,
  ],
};

/** One valid request and response of each setup method. */
export function setupMethodSamples(connection: r<object>) {
  return {
    readSetupStatus: { request: { ...connection }, response: setupStatus },
    reportSetupFact: {
      request: {
        ...connection,
        fact: "push_registered",
        state: "failing",
        code: "relay_unreachable",
        counts: [],
      },
      response: setupStatus,
    },
  };
}

/** Requests of the setup methods the contract refuses. */
export function invalidSetupRequests(connection: r<object>, chatKey: string) {
  const report = (body: r<Record<string, unknown>>) => ({
    ...connection,
    ...body,
  });
  return {
    readSetupStatus: [{ ...connection, chatKey }, { network: "whatsapp" }],
    reportSetupFact: [
      // The app does not report a fact the sync service owns.
      report({ fact: "device_registered", state: "done", counts: [] }),
      report({ fact: "space_active", state: "ready", counts: [] }),
      report({ fact: "space_active", state: "done", code: "Up", counts: [] }),
      report({ fact: "space_active", state: "done", counts: [{ name: "x" }] }),
      report({ fact: "space_active", state: "done" }),
    ],
  };
}
